const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const ts = require('typescript');

function load(name, dependencies) {
  const module = {exports:{}};
  const source = fs.readFileSync(new URL(`../lib/project/${name}.ts`, `file://${__filename}`), 'utf8');
  const code = ts.transpileModule(source, {compilerOptions:{module:ts.ModuleKind.CommonJS, esModuleInterop:true}}).outputText;
  new Function('module','exports','require',code)(module,module.exports,id=>{
    assert.ok(Object.hasOwn(dependencies,id), `Unrecognized test dependency ${id}`);
    return dependencies[id];
  });
  return module.exports;
}

const config = load('config', {'./project-config.json':require('../lib/project/project-config.json')});
const input = require('../lib/project/release-manifest.json');
const {parseReleaseManifest} = load('releases', {'./config':config, './release-manifest.json':input});
const repo = 'orbit-fixture/media-center';

function heldFixture() {
  const entry = (id, platform, channel, version, applicationId, abi) => ({
    id, platform, channel, version, applicationId, versionCode:1, architectures:[abi],
    minimumOs:'Fixture API 34', assetFilename:`Orbit-${id}.apk`, bytes:1024,
    sha256:'1'.repeat(64), signerSha256:'2'.repeat(64),
    source:{commit:null, tag:null, provenance:'Fixture source snapshot', evidenceSha256:'3'.repeat(64)},
    verification:'Fixture verification', knownIssues:[], installation:'Fixture installation', publication:null,
  });
  const android = entry('android-beta', 'android', 'beta', '0.0.1-beta.1', 'com.example.orbittv.beta', 'arm64-v8a');
  const tv = entry('fire-tv-preview', 'fire-tv', 'preview', '0.0.1-preview.1', 'com.example.orbittv.firetv', 'armeabi-v7a');
  const experimental = entry('fire-tv-experimental', 'fire-tv', 'experimental', '0.0.1-preview.2', 'com.example.orbittv.firetv', 'armeabi-v7a');
  const selection = (recommended, experiment = null) => ({recommended, experimental:experiment, previous:[], availabilityNote:'Fixture availability'});
  return {schemaVersion:1, platforms:{android:selection(android.id), 'fire-tv':selection(tv.id,experimental.id), linux:selection(null)},
    releases:[android,tv,experimental]};
}

function publishableFixture() {
  const manifest = heldFixture();
  const row = manifest.releases.find(release => release.platform === 'android');
  const tag = `android-${row.version}`;
  const base = `https://github.com/${repo}/releases`;
  row.source.commit = 'a'.repeat(40);
  row.source.tag = tag;
  row.publication = {
    date: '2026-12-12',
    downloadUrl: `${base}/download/${tag}/${row.assetFilename}`,
    notesUrl: `${base}/tag/${tag}`,
    checksumsUrl: `${base}/download/${tag}/SHA256SUMS`,
    readback: {verifiedAt:'2026-12-12T16:01:20Z', bytes:row.bytes, sha256:row.sha256},
  };
  return {manifest, row};
}

test('validate the shipped three-platform manifest and keep private archives unlinked', () => {
  const data = parseReleaseManifest(input, config.repository?.slug ?? null);
  assert.deepEqual(Object.keys(data), ['android','fire-tv','linux']);
  assert.ok(data.android.recommended?.publication);
  assert.ok(data['fire-tv'].experimental?.publication);
  assert.ok(data.linux.experimental?.publication);
  for (const row of input.releases) {
    if (row.publication === null) {
      assert.equal(Object.hasOwn(row, 'downloadUrl'), false);
    }
  }
});

test('select exact versioned assets with complete readback evidence and no network dependency', () => {
  const {manifest,row} = publishableFixture();
  const data = parseReleaseManifest(manifest,repo);
  assert.equal(data.android.recommended.version,row.version);
  assert.equal(data.android.recommended.publication.downloadUrl,row.publication.downloadUrl);
  assert.equal(data.android.recommended.publication.readback.sha256,row.sha256);
  assert.equal(data['fire-tv'].experimental.publication,null);
  assert.equal(data.linux.recommended,null);
  assert.throws(()=>parseReleaseManifest(manifest,null),/verified repository/);
});

test('reject a draft-shaped record, incomplete source or mismatched readback receipt', () => {
  for (const mutate of [
    row => {delete row.publication.readback;},
    row => {row.publication.readback.bytes++;},
    row => {row.publication.readback.sha256 = '0'.repeat(64);},
    row => {row.source.commit = null;},
    row => {row.publication.date = '2026-02-30';},
  ]) {
    const {manifest,row} = publishableFixture();
    mutate(row);
    assert.throws(()=>parseReleaseManifest(manifest,repo),/Release manifest:/);
  }
});

test('reject latest redirects, another repository, mismatched tag or filename and signed URL queries', () => {
  for (const mutate of [
    row => {row.publication.downloadUrl = `https://github.com/${repo}/releases/latest/download/${row.assetFilename}`;},
    row => {row.publication.downloadUrl = row.publication.downloadUrl.replace(repo, 'elsewhere/another-app');},
    row => {row.publication.notesUrl = row.publication.notesUrl.replace('android-', 'linux-');},
    row => {row.source.tag = row.source.tag.replace('android-', 'firetv-');},
    row => {row.publication.downloadUrl += '?unexpected=value';},
    row => {row.publication.downloadUrl = row.publication.downloadUrl.replace(row.assetFilename, 'other.apk');},
  ]) {
    const {manifest,row} = publishableFixture();
    mutate(row);
    assert.throws(()=>parseReleaseManifest(manifest,repo),/Release manifest:/);
  }
});

test('reject cross-platform selections, implicit promotion, duplicates and unindexed releases', () => {
  for (const mutate of [
    m => {m.platforms.android.recommended = m.platforms['fire-tv'].recommended;},
    m => {m.platforms['fire-tv'].recommended = m.platforms['fire-tv'].experimental; m.platforms['fire-tv'].experimental = null;},
    m => {m.platforms.android.previous.push(m.platforms.android.recommended);},
    m => {m.platforms.android.recommended = null;},
    m => {m.releases.push(structuredClone(m.releases[0]));},
    m => {delete m.platforms.linux;},
  ]) {
    const manifest = heldFixture();
    mutate(manifest);
    assert.throws(()=>parseReleaseManifest(manifest,null),/Release manifest:/);
  }
});

test('reject a QA APK, a lab ABI or a standalone Linux overlay', () => {
  for (const mutate of [
    row => {row.applicationId = 'com.example.orbittv.firetv.uitest';},
    row => {row.architectures = ['x86_64'];},
    row => {row.assetFilename = 'Orbit-UI-Test-Preview.apk';},
  ]) {
    const manifest = heldFixture();
    mutate(manifest.releases.find(release => release.platform === 'fire-tv'));
    assert.throws(()=>parseReleaseManifest(manifest,null),/Release manifest:/);
  }
  const manifest = heldFixture();
  const row = manifest.releases.pop();
  manifest.platforms['fire-tv'].experimental = null;
  manifest.platforms.linux.recommended = row.id;
  Object.assign(row,{platform:'linux', channel:'beta', versionCode:null, signerSha256:null, applicationId:'orbit-media',
    architectures:['x86_64'], assetFilename:'app.asar'});
  manifest.releases.push(row);
  assert.throws(()=>parseReleaseManifest(manifest,null),/regular application package/);
});

test('Linux Debian records carry their immutable package-manager version', () => {
  const manifest = heldFixture();
  const row = manifest.releases.pop();
  manifest.platforms['fire-tv'].experimental = null;
  manifest.platforms.linux.experimental = 'linux-1.5.3-beta.1.stability.3';
  Object.assign(row,{id:manifest.platforms.linux.experimental, platform:'linux', channel:'experimental',
    version:'1.5.3-beta.1.stability.3', versionCode:null, signerSha256:null, applicationId:'orbit-media-linux',
    architectures:['x86_64'], assetFilename:'Orbit-Linux-1.5.3-beta.1.stability.3-ubuntu-26.04-amd64.deb',
    minimumOs:'Ubuntu 26.04 LTS', debianVersion:'1.5.3~beta.1.stability.3-1'});
  row.source.tag = null;
  manifest.releases.push(row);
  const approved = parseReleaseManifest(manifest,null).linux.experimental;
  assert.equal(approved.debianVersion,'1.5.3~beta.1.stability.3-1');
  row.architectures.push('aarch64');
  assert.throws(()=>parseReleaseManifest(manifest,null),/exact Debian package version and architecture/);
  row.architectures.pop();
  delete row.debianVersion;
  assert.throws(()=>parseReleaseManifest(manifest,null),/Debian package version/);
});
