import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import test from 'node:test';
import {probe} from '../scripts/torbox-delivery-probe.mjs';

// Exercise distinct standard and URL-safe alphabets, including padding.
const key = randomUUID() + '~~~abcd';
const link = 'https://fixture.tb-cdn.io/dld/file?signature=private-fixture';
const args = ['12', '3'];
const reply = (data = link) => Response.json({success:true, data});
const head = () => new Response(null, {headers:{'Content-Length':'2048', 'Access-Control-Allow-Origin':key,
  'Access-Control-Expose-Headers':link, 'Accept-Ranges':key}});

function fixture(index) {
  if (index === 0) return reply();
  if (index === 1) return head();
  if (index === 5) return new Response(null, {status:416, headers:{'Content-Range':'bytes */2048'}});
  const [start, end] = [[0,0], [0,1023], [1024,2047]][index - 2];
  return new Response(new Uint8Array(end - start + 1), {status:206,
    headers:{'Content-Range':'bytes ' + start + '-' + end + '/2048'}});
}

async function run(override, timeoutMs) {
  const calls = [], lines = [];
  const code = await probe(args, key, {
    timeoutMs, log:line => lines.push(line),
    fetchImpl(url, options) {
      const index = calls.length;
      calls.push({url:new URL(url), ...options});
      return override?.(index, options) ?? fixture(index);
    },
  });
  const output = lines.join('\n');
  assert.ok(!output.includes(key) && !output.includes('private-fixture') && !output.includes('https://'));
  return {code, calls, output};
}

test('only the API gets bearer auth, and valid range and EOF controls succeed', async () => {
  const {code, calls} = await run();
  assert.equal(code, 0);
  assert.equal(calls.length, 6);
  assert.equal(calls[0].url.hostname, 'api.torbox.app');
  assert.ok(calls[0].headers.Authorization === 'Bearer ' + key);
  assert.ok(!calls[0].url.searchParams.has('token'));
  assert.ok(calls.every(call => !call.url.href.includes(key) && call.redirect === 'manual'));
  assert.ok(calls.slice(1).every(call => !new Headers(call.headers).has('authorization')));
  assert.deepEqual(calls.slice(2).map(c => c.headers.Range), ['bytes=0-0','bytes=0-1023','bytes=-1024','bytes=2048-']);
});

test('never logs raw exceptions, API errors, malformed JSON or reflected headers', async () => {
  for (const fail of [
    () => { throw new Error(link + key); },
    () => Response.json({success:false, error:key + link}),
    () => new Response(key + link),
    i => i === 2 ? new Response('a', {status:206, headers:{'Content-Range':key + link}}) : undefined,
  ]) assert.equal((await run(fail)).code, 1);
});

test('blocks returned account credentials even through repeated percent encoding', async () => {
  for (const secret of [key, key.replaceAll('-', '%252D')]) {
    const {code, calls} = await run(() => reply(link + '&value=' + secret));
    assert.equal(code, 1);
    assert.equal(calls.length, 1);
  }
});

const bytes = Buffer.from(key);
for (const [form, secret] of [
  ['Base64', bytes.toString('base64')],
  ['unpadded Base64', bytes.toString('base64').replace(/=+$/, '')],
  ['Base64URL', bytes.toString('base64url')],
  ['hex', bytes.toString('hex')],
  ['uppercase hex', bytes.toString('hex').toUpperCase()],
  ['all but the first character', key.slice(1)],
  ['all but the last character', key.slice(0, -1)],
  ['middle eight characters', key.slice(12, 20)],
]) {
  test('blocks ' + form + ' before forwarding any request', async () => {
    const escaped = [...secret].map(c => '%' + c.charCodeAt(0).toString(16)).join('');
    for (const value of [secret, escaped, encodeURIComponent(encodeURIComponent(escaped))]) {
      const {code, calls, output} = await run(() => reply(link + '&value=' + value));
      assert.equal(code, 1);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].url.hostname, 'api.torbox.app');
      assert.ok(!output.includes(secret));
    }
  });
}

for (const [form, fragment] of [
  ['first six', key.slice(0, 6)],
  ['last six', key.slice(-6)],
  ['middle seven', key.slice(12, 19)],
  ['Base64 of first six', Buffer.from(key.slice(0, 6)).toString('base64')],
]) {
  test('allows ' + form + ' in an otherwise trusted destination', async () => {
    const {code, calls} = await run(i => i === 0 ? reply(link + '&value=' + fragment) : undefined);
    assert.equal(code, 0);
    assert.equal(calls.length, 6);
  });
}

for (const [stage, at] of [['API', 0], ['Range', 2]]) {
  test(stage + ' network exception is scrubbed before propagation', async () => {
    const failure = new Error(key + link, {cause:new Error(key)});
    const {code, calls, output} = await run(i => {
      if (i === at) throw failure;
    });
    assert.equal(code, 1);
    assert.equal(calls.length, at + 1);
    assert.ok(output.endsWith(stage + ' request failed'));
    assert.ok(!failure.message.includes(key) && !failure.stack.includes(key) && !failure.cause);
  });
}

test('malformed API JSON cannot retain the parser input excerpt', async () => {
  const parse = JSON.parse;
  let caught;
  const malformed = '!' + key;
  JSON.parse = function (input, ...rest) {
    try { return parse(input, ...rest); }
    catch (error) {
      if (input === malformed) caught = error;
      throw error;
    }
  };
  try {
    const {code, calls, output} = await run(() => new Response(malformed));
    assert.equal(code, 1);
    assert.equal(calls.length, 1);
    assert.equal(output, 'Invalid API JSON');
    assert.ok(caught instanceof SyntaxError && caught.message === output && caught.stack === output);
  } finally {
    JSON.parse = parse;
  }
});

for (const [kind, host] of [
  ['API subdomain', 'x.api.torbox.app'],
  ['nested API subdomain', 'a.b.api.torbox.app'],
  ['fullwidth host', 'ｆixture.tb-cdn.io'],
  ['Unicode separator', 'fixture。tb-cdn.io'],
  ['encoded fullwidth host', '%EF%BD%86ixture.tb-cdn.io'],
  ['empty userinfo', '@fixture.tb-cdn.io'],
]) {
  test('blocks ' + kind + ' before contacting a download host', async () => {
    const {code, calls} = await run(() => reply('https://' + host + '/file'));
    assert.equal(code, 1);
    assert.equal(calls.length, 1);
  });
}

test('rejects untrusted destinations before any CDN request', async () => {
  for (const url of ['https://tb-cdn.io.invalid/', 'https://nottorbox.app/', 'http://a.tb-cdn.io/',
    'https://user@a.tb-cdn.io/', 'https://a.tb-cdn.io:8443/', 'https://api.torbox.app/', 'bad URL']) {
    const {code, calls} = await run(() => reply(url));
    assert.equal(code, 1);
    assert.equal(calls.length, 1);
  }
});

test('never follows redirects from API, HEAD or ranges', async () => {
  for (const at of [0,1,2]) {
    const {code, calls} = await run(i => i === at
      ? new Response(null, {status:307, headers:{location:'https://untrusted.invalid/' + key}}) : undefined);
    assert.equal(code, 1);
    assert.equal(calls.length, at + 1);
    assert.equal(calls[at].redirect, 'manual');
  }
});

test('API, HEAD, range and EOF HTTP failures all return nonzero', async () => {
  for (const [at, status] of [[0,401],[1,403],[2,416],[3,500],[4,200],[5,502],[5,416]]) {
    const {code, calls} = await run(i => i === at ? new Response(key, {status}) : undefined);
    assert.equal(code, 1);
    assert.equal(calls.length, at + 1);
  }
});

test('the CLI exits nonzero on an HTTP failure without exposing the failure body', () => {
  const mock = 'globalThis.fetch = async () => new Response(process.env.TORBOX_API_KEY,{status:503})';
  const result = spawnSync(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(mock),
    'scripts/torbox-delivery-probe.mjs', ...args], {encoding:'utf8', env:{TORBOX_API_KEY:key}});
  assert.equal(result.status, 1);
  assert.match(result.stdout, /HTTP 503/);
  assert.ok(!(result.stdout + result.stderr).includes(key));
});

test('deadline aborts stalled headers and body reads', async () => {
  for (const body of [false, true]) {
    const result = await run((i, {signal}) => {
      if (!body) return new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error(key)), {once:true});
      });
      return new Response(new ReadableStream({start(controller) {
        signal.addEventListener('abort', () => controller.error(new Error(key)), {once:true});
      }}));
    }, 15);
    assert.equal(result.code, 1);
    assert.match(result.output, /timed out/);
    assert.ok(result.calls[0].signal.aborted);
  }
});

test('declared and streamed oversized API and range bodies are stopped', async () => {
  for (const [at, limit] of [[0,65536],[2,1024]]) {
    for (const declared of [false, true]) {
      let cancelled = false;
      const {code, output, calls} = await run(i => i === at ? new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array(limit));
          controller.enqueue(new Uint8Array(1));
        },
        cancel() { cancelled = true; },
      }), {status:at ? 206 : 200, headers:declared ? {'Content-Length':String(limit + 1)} : {}}) : undefined);
      assert.equal(code, 1);
      assert.match(output, /Body too large/);
      assert.ok(calls[at].signal.aborted);
      if (!declared) assert.ok(cancelled);
    }
  }
});
