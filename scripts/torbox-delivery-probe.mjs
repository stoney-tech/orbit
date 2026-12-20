#!/usr/bin/env node
// Server-side only. Set TORBOX_API_KEY privately, then pass <torrent_id> <file_id> [origin].
import {pathToFileURL} from 'node:url';

const cdn = /(?:^|\.)tb-cdn\.(?:io|cx|st|earth|pw|to)$/;
class ProbeError extends Error {}

function downloadUrl(value, key) {
  if (typeof value !== 'string' || value.length > 4096 || /[\x00-\x20]/.test(value)) throw new ProbeError('Invalid download response');
  // WHATWG parsing folds Unicode and drops empty userinfo. Validate the raw authority first.
  if (!/^https:\/\/[a-z0-9.-]+(?::443)?(?:[/?#]|$)/i.test(value))
    throw new ProbeError('Untrusted download destination');
  const bytes = Buffer.from(key);
  const secrets = [key, bytes.toString('base64').replace(/=+$/, ''),
    bytes.toString('base64url'), bytes.toString('hex')].map(part => part.toLowerCase());
  // Every longer leak contains an eight-character window of the original key.
  const fragments = new Set();
  for (let i = 0; i + 8 <= key.length; i++) fragments.add(key.slice(i, i + 8).toLowerCase());
  const leaksKey = text => {
    const lower = text.toLowerCase();
    if (secrets.some(secret => lower.includes(secret))) return true;
    for (let i = 0; i + 8 <= lower.length; i++) {
      if (fragments.has(lower.slice(i, i + 8))) return true;
    }
    return false;
  };
  // Check before URL normalization, including nested percent escapes.
  let decoded = value;
  for (let depth = 0; ; depth++) {
    if (leaksKey(decoded)) throw new ProbeError('Account key in download URL. Request blocked');
    if (!/%[0-9a-f]{2}/i.test(decoded)) break;
    if (depth === 4) throw new ProbeError('Excessive URL encoding');
    decoded = decoded.replace(/%([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  }
  const url = URL.parse(value);
  if (!url || leaksKey(url.href) || url.protocol !== 'https:' || url.port || url.username || url.password || url.hash ||
      /(?:^|\.)api\.torbox\.app$/.test(url.hostname) || !(url.hostname.endsWith('.torbox.app') || cdn.test(url.hostname))) {
    throw new ProbeError('Untrusted download destination');
  }
  return url;
}

// Discard upstream messages, stacks and causes, including JSON.parse input excerpts.
// Never propagate the original exception, even when it is immutable.
function safeFailure(error, message) {
  if (error instanceof Error) {
    try {
      error.message = message;
      error.stack = message;
      delete error.cause;
    } catch { /* The replacement below has no reference to the original. */ }
  }
  return new ProbeError(message);
}

async function boundedBody(response, limit) {
  if (Number(response.headers.get('content-length')) > limit) throw new ProbeError('Body too large');
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    if (size > limit) throw new ProbeError('Body too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

export async function probe(args, key, {fetchImpl = fetch, log = console.log, timeoutMs = 12000} = {}) {
  const [torrentId, fileId, origin = 'https://orbitmedia.app'] = args;
  // Only local messages, numbers and booleans reach the logger. Never echo upstream text.
  const report = (...parts) => {
    const line = parts.join(' ');
    log(key && line.includes(key) ? '[redacted]' : line);
  };
  if (!key || !/^\d+$/.test(torrentId ?? '') || !/^\d+$/.test(fileId ?? '') ||
      args.some(arg => arg.includes(key))) {
    report('Set TORBOX_API_KEY and pass <torrent_id> <file_id> [origin].');
    return 2;
  }

  async function request(url, options, inspect) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url, {...options, redirect:'manual', signal:controller.signal});
      if (response.status >= 300 && response.status < 400) throw new ProbeError('Redirect blocked');
      return await inspect(response);
    } catch (error) {
      if (controller.signal.aborted) throw safeFailure(error, 'Request timed out');
      if (error instanceof ProbeError) throw error;
      const stage = options.headers.Authorization ? 'API' : options.method === 'HEAD' ? 'HEAD' : 'Range';
      throw safeFailure(error, stage + ' request failed');
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }

  try {
    const api = new URL('https://api.torbox.app/v1/api/torrents/requestdl');
    api.search = new URLSearchParams({torrent_id:torrentId, file_id:fileId, redirect:'false'});
    const url = await request(api, {headers:{Authorization:'Bearer ' + key}}, async response => {
      if (!response.ok) throw new ProbeError('requestdl HTTP ' + response.status);
      const body = await boundedBody(response, 64 * 1024);
      let reply;
      try {
        reply = JSON.parse(body.toString());
      } catch (error) {
        throw safeFailure(error, 'Invalid API JSON');
      }
      if (reply?.success === false) throw new ProbeError('Download request rejected');
      return downloadUrl(reply?.data, key);
    });

    const size = await request(url, {method:'HEAD', headers:{Origin:origin}}, response => {
      if (!response.ok) throw new ProbeError('HEAD HTTP ' + response.status);
      const length = Number(response.headers.get('content-length'));
      if (!Number.isSafeInteger(length) || length <= 0) throw new ProbeError('Invalid file size');
      const allow = response.headers.get('access-control-allow-origin');
      report('HEAD', response.status, 'size', length, 'accepts bytes',
        response.headers.get('accept-ranges') === 'bytes', 'origin allowed', allow === '*' || allow === origin,
        'exposes range', /\bcontent-range\b/i.test(response.headers.get('access-control-expose-headers') ?? ''));
      return length;
    });

    for (const range of ['bytes=0-0', 'bytes=0-1023', 'bytes=-1024', 'bytes=' + size + '-']) {
      await request(url, {headers:{Origin:origin, Range:range}}, async response => {
        // Only the deliberately out-of-bounds control should receive 416.
        if (range === 'bytes=' + size + '-') {
          if (response.status !== 416 || response.headers.get('content-range') !== 'bytes */' + size)
            throw new ProbeError('Unexpected EOF response HTTP ' + response.status);
          report(range, 416, 'expected EOF');
          return;
        }
        if (response.status !== 206) throw new ProbeError('Range HTTP ' + response.status);
        const body = await boundedBody(response, 1024);
        const start = range === 'bytes=-1024' ? Math.max(0, size - 1024) : 0;
        const end = range === 'bytes=0-0' ? 0 : Math.min(start + 1023, size - 1);
        const expected = 'bytes ' + start + '-' + end + '/' + size;
        if (response.headers.get('content-range') !== expected || body.length !== end - start + 1)
          throw new ProbeError('Range mismatch');
        report(range, response.status, expected, 'body', body.length);
      });
    }
    return 0;
  } catch (error) {
    report(error instanceof ProbeError ? error.message : 'Request or response processing failed');
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await probe(process.argv.slice(2), process.env.TORBOX_API_KEY);
}
