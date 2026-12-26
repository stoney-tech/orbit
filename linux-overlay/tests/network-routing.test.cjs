const assert = require('node:assert/strict');
const {EventEmitter, once} = require('node:events');
const fs = require('node:fs/promises');
const {existsSync} = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const {test} = require('node:test');

const source = path.resolve(__dirname, '..');
const baseline = path.resolve(source, '../baseline');
const exportedBaseline = path.resolve(source, '../linux-release/work/orbit-ui-native/baseline');
const fixtureHash = 'a'.repeat(40);

async function temporaryDirectory(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'orbit-network-test-'));
  t.after(() => fs.rm(directory, {recursive: true, force: true}));
  return directory;
}

test('native playback warms the configured resolver and plays its authorized reference on normal routing', async t => {
  const folder = await temporaryDirectory(t);
  const resolver = path.join(folder, 'resolver.py');
  await fs.writeFile(resolver, `
import json, signal, sys

request = json.loads(sys.stdin.readline())
assert request['torboxToken'] == 'fixture-token' and 'vpnAddress' not in request

if request.get('mode') == 'warm':
    with open(request['cachePath'], 'w') as fixture:
        fixture.write('warm')
else:
    with open(request['cachePath']) as fixture:
        assert fixture.read() == 'warm'
    print(json.dumps({'release': 'urn:btih:${fixtureHash}'}), flush=True)
    print(json.dumps({'provider': 'torbox', 'url': 'https://orbit-source.invalid/fixture.mp4'}), flush=True)
    signal.pause()
`);
  const app = new EventEmitter();
  app.getPath = () => folder;
  t.after(() => app.emit('before-quit'));
  const win = {isDestroyed: () => false, webContents: {send() {}}};
  let playback;
  const mpv = {
    async play(options) {
      playback = options;
      return {id: 'fixture-player'};
    },
    command(id, action) {
      assert.equal(id, 'fixture-player');
      assert.equal(action, 'stop');
      playback.onExit({reason: 'quit', started: true, code: 0});
      return true;
    },
  };
  const createPlayer = require(path.join(source, 'torrent-player.cjs'));
  const player = createPlayer({app, win, mpv, scriptPath: resolver, torbox: {get: async () => 'fixture-token'}});
  const media = {title: 'Fixture Orbit', year: 2026, imdbId: 'tt1234567'};
  assert.equal(player.warm(media), true);
  const {id} = await player.play(media);
  assert.equal(playback.url, 'https://orbit-source.invalid/fixture.mp4');
  assert.equal(playback.title, media.title);
  assert.equal(player.command(id, 'stop'), true);
  assert.equal(player.command(id, 'stop'), null);
});

test('Linux Stream checks the private library before falling back to indexer results', async t => {
  const directory = await temporaryDirectory(t);
  const resolver = path.join(directory, 'resolver.py');
  const marker = path.join(directory, 'fallback-started');
  const cloudUrl = 'https://orbit-source.invalid/owned.mp4';
  const fallbackUrl = 'https://orbit-source.invalid/cached.mp4';
  await fs.writeFile(resolver, `
import json, pathlib, signal, sys

request = json.loads(sys.stdin.readline())
pathlib.Path(request['cachePath']).with_name('fallback-started').touch()
print(json.dumps({'release': 'urn:btih:${fixtureHash}'}), flush=True)
print(json.dumps({'provider': 'torbox', 'url': '${fallbackUrl}'}), flush=True)
signal.pause()
`);
  const app = new EventEmitter();
  app.getPath = () => directory;
  t.after(() => app.emit('before-quit'));
  const win = {isDestroyed: () => false, webContents: {send() {}}};
  const media = {title: 'Fixture Orbit', year: '2026', season: 0, episode: 0};
  const pending = Promise.withResolvers();
  const lookupStarted = Promise.withResolvers();
  let playback;
  let state = 'owned';
  const player = require(path.join(source, 'torrent-player.cjs'))({
    app, win, scriptPath: resolver, torbox: {get: async () => 'fixture-token'},
    resolveOwned: async (lookup, token, signal) => {
      assert.deepEqual(lookup, {title: media.title, year: 2026});
      assert.equal(token, 'fixture-token');
      assert.equal(signal.aborted, false);
      if (state === 'missing') throw Object.assign(new Error('Missing'), {reason: 'not-found'});
      if (state === 'cancel') {
        lookupStarted.resolve(signal);
        return pending.promise;
      }
      return {source: cloudUrl};
    },
    mpv: {
      async play(options) {
        playback = options;
        return {id: 'fixture-player'};
      },
      command() {
        playback.onExit({reason: 'quit', started: true, code: 0});
        return true;
      },
    },
  });
  assert.equal(player.warm(media), false);
  const owned = await player.play(media);
  assert.equal(playback.url, cloudUrl);
  await assert.rejects(fs.stat(marker), {code: 'ENOENT'});
  assert.equal(player.command(owned.id, 'stop'), true);

  state = 'cancel';
  const cancelled = player.play(media);
  const signal = await lookupStarted.promise;
  await assert.rejects(fs.stat(marker), {code: 'ENOENT'});
  playback = undefined;
  assert.equal(player.cancel(), true);
  assert.equal(signal.aborted, true);
  pending.resolve({source: cloudUrl});
  await assert.rejects(cancelled, /Playback cancelled/);
  assert.equal(playback, undefined);
  await assert.rejects(fs.stat(marker), {code: 'ENOENT'});

  state = 'missing';
  const fallback = await player.play(media);
  assert.equal(playback.url, fallbackUrl);
  assert.equal((await fs.stat(marker)).isFile(), true);
  assert.equal(player.command(fallback.id, 'stop'), true);
});

test('the configured source lookup works on normal routing and blocks redirects', async t => {
  const folder = await temporaryDirectory(t);
  const native = path.join(folder, 'app.asar.unpacked', 'norbits');
  await fs.mkdir(native, {recursive: true});
  await Promise.all([
    fs.copyFile(path.join(source, 'connector-source-offers.cjs'), path.join(folder, 'connector-source-offers.cjs')),
    fs.copyFile(path.join(existsSync(baseline) ? baseline : exportedBaseline, 'connector-video-match.cjs'), path.join(folder, 'connector-video-match.cjs')),
    fs.writeFile(path.join(native, 'norbits_torrent_search.py'), `
from urllib.parse import urlencode
from urllib.request import urlopen

def indexer_config():
    return {}

def search(endpoint, key, query, *, title_query):
    with urlopen(endpoint + '?' + urlencode({'q': query, 'apikey': key})) as result:
        assert result.read(MAX_RESPONSE) == b'fixture'
    return [{'title': 'Fixture.Orbit.2026.1080p', 'resolution': 1080},
            {'title': 'Unrelated.2026.1080p', 'resolution': 1080}]
`),
    fs.writeFile(path.join(native, 'orbit_torrent.py'), `
def eligible(items, *args):
    return [('urn:btih:' + hex_digit * 40, item) for hex_digit, item in zip('ab', items)]
`),
  ]);
  const previousResources = process.resourcesPath;
  process.resourcesPath = folder;
  t.after(() => {
    if (previousResources === undefined) delete process.resourcesPath;
    else process.resourcesPath = previousResources;
  });
  const requests = [];
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    requests.push(url);
    if (url.pathname === '/redirect') {
      response.writeHead(302, {location: '/unexpected'});
      response.end();
    } else {
      response.end('fixture');
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const lookup = {title: 'Fixture Orbit', year: 2026};
  const {configuredSourceOffers} = require(path.join(folder, 'connector-source-offers.cjs'));
  const env = {NORBITS_TORZNAB_KEY: 'fixture-credential'};
  const direct = {...env, NORBITS_TORZNAB_URL: origin + '/index'};
  const redirect = {...env, NORBITS_TORZNAB_URL: origin + '/redirect'};
  assert.deepEqual(await configuredSourceOffers(lookup, undefined, {env: direct}),
    [{hash: fixtureHash, name: 'Fixture.Orbit.2026.1080p', quality: '1080p'}]);
  assert.deepEqual(await configuredSourceOffers(lookup, undefined, {env: redirect}), []);
  assert.deepEqual(await configuredSourceOffers(lookup, AbortSignal.abort(), {env: direct}), []);
  assert.deepEqual(requests.map(url => url.pathname), ['/index', '/redirect']);
  assert.equal(requests[0].searchParams.get('q'), 'Fixture Orbit');
  assert.equal(requests[0].searchParams.get('apikey'), 'fixture-credential');
});
