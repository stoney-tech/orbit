#!/usr/bin/env node
// TorBox delivery probe (server-side only). Usage:
//   TORBOX_API_KEY=... node scripts/torbox-delivery-probe.mjs <torrent_id> <file_id> [origin]
// Prints statuses and header checks. Never prints the key or a full signed URL.
const key = process.env.TORBOX_API_KEY;
const [torrentId, fileId, origin = 'https://orbitmedia.app'] = process.argv.slice(2);
if (!key || !/^\d+$/.test(torrentId ?? '') || !/^\d+$/.test(fileId ?? '')) {
  console.error('Set TORBOX_API_KEY and pass <torrent_id> <file_id>.');
  process.exit(2);
}
const redact = value => String(value ?? '').split(key).join('[KEY]');
const query = new URLSearchParams({token: key, torrent_id: torrentId, file_id: fileId, redirect: 'false'});
const reply = await (await fetch('https://api.torbox.app/v1/api/torrents/requestdl?' + query)).json();
if (typeof reply.data !== 'string') { console.log('requestdl failed', redact(reply.error)); process.exit(1); }
const url = new URL(reply.data);
let decoded = url.href;
for (let i = 0; i < 3; i++) decoded = decodeURIComponent(decoded);
console.log('host', url.host, 'path', url.pathname.split('/')[1], 'query keys', [...url.searchParams.keys()].join(','));
console.log('account key in URL', url.href.includes(key) || decoded.includes(key));
const head = await fetch(url, {method: 'HEAD', headers: {Origin: origin}});
const size = Number(head.headers.get('content-length'));
console.log('HEAD', head.status, 'size', size, 'accept-ranges', head.headers.get('accept-ranges'),
  'ACAO', head.headers.get('access-control-allow-origin'), 'expose', head.headers.get('access-control-expose-headers'));
for (const range of ['bytes=0-0', 'bytes=0-1023', 'bytes=-1024', 'bytes=' + size + '-']) {
  const response = await fetch(url, {headers: {Origin: origin, Range: range}});
  const body = await response.arrayBuffer();
  console.log(range, response.status, response.headers.get('content-range'), 'body', body.byteLength);
}
