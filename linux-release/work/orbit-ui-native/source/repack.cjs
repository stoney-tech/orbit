const fs = require('node:fs');
const {createHash} = require('node:crypto');
const {join} = require('node:path');
const [asarModule, input, output, ...paths] = process.argv.slice(2);
const asar = require(asarModule);
const archive = fs.readFileSync(input);
const {header, headerSize} = asar.getRawHeader(input);
const originalData = archive.subarray(8 + headerSize);
const hash = buffer => createHash('sha256').update(buffer).digest('hex');
const entry = (path, root = header) => path.split('/').reduce((directory, name) => directory?.files?.[name], root);
const allowedAdditions = new Set(['mpv-settings.cjs','mpv-x11-surface.py','music-sync-server.cjs',
  'music-sync-desktop.cjs','music-sync-youtube.cjs','youtube-local.cjs','watching-client.cjs','desktop-ui/visuals/orbit-orb-worker.js','desktop-ui/visuals/orbit-channel-topology.js','library-pagination.cjs','universal-core.cjs','universal-plugins.cjs',
  'playback-extras.cjs','playback-markers.cjs','playback-extras/orbit_extras_worker.py','playback-extras/orbit_playback_context.py',
  'playback-extras/orbit_subtitles.py','playback-extras/orbit_skip_markers.py','playback-extras/orbit_anime_episodes.json',
  'source-quality.cjs','source-quality-discovery.py','audio-policy.cjs']);
const unpackedRoot=process.env.ORBIT_DESKTOP_UNPACKED_ROOT;
// Exact already-qualified H97 B provider payloads from the maintained checkpoint.
const checkpointProviderDigests={
 'norbits/norbits_torbox.py':'7dd3da11540f5860e6047a1ae41297dd45f0849b94dd217b08bbbee3a9d30b33',
 'norbits/orbit_torrent.py':'15bb96ecf7c3c79c34ba086a5e834e46882e7f8c081700cff447da4459c2345d',
};
function recordUnpackedPayload(directory,prefix=''){
 for(const [name,file] of Object.entries(directory.files)){
  const location=prefix+name;
  if(file.files){recordUnpackedPayload(file,location+'/');continue;}
  if(!file.unpacked||file.link)continue;
  const bytes=fs.readFileSync(join(unpackedRoot,location));
  const digest=hash(bytes);
  if(digest===file.integrity.hash&&bytes.length===file.size)continue;
  // The maintained desktop checkpoint already contains the updated unpacked
  // dispatcher. Keep its bytes and account for the legacy header digest.
  if(location!=='autostream.py'&&checkpointProviderDigests[location]!==digest)throw Error('Unexpected unpacked payload change: '+location);
  file.size=bytes.length;
  file.integrity.hash=digest;
  file.integrity.blocks=[];
  for(let offset=0;offset<bytes.length;offset+=file.integrity.blockSize){
   file.integrity.blocks.push(hash(bytes.subarray(offset,offset+file.integrity.blockSize)));
  }
 }
}
if(unpackedRoot)recordUnpackedPayload(header);

const additions = [];
const replacements = paths.filter(path => {
  if (entry(path) || !allowedAdditions.has(path)) return true;
  additions.push({path, data: fs.readFileSync(process.env.ORBIT_PATCH_ROOT + '/' + path)});
  return false;
}).map(path => {
  const file = entry(path);
  if (!file?.integrity || file.unpacked || file.offset === undefined) throw Error(path);
  return {file, path, offset: Number(file.offset), size: file.size,
    data: fs.readFileSync(process.env.ORBIT_PATCH_ROOT + '/' + path)};
}).sort((left, right) => left.offset - right.offset);

function updateOffsets(directory) {
  for (const file of Object.values(directory.files)) {
    if (file.files) updateOffsets(file);
    else if (file.offset !== undefined) {
      const oldOffset = Number(file.offset);
      const difference = replacements.filter(change => change.offset < oldOffset)
        .reduce((sum, change) => sum + change.data.length - change.size, 0);
      file.offset = String(oldOffset + difference);
    }
  }
}
updateOffsets(header);

const chunks = [];
let cursor = 0;
for (const {file, data, offset, size} of replacements) {
  if (cursor > offset) throw Error('Overlapping archive entries');
  chunks.push(originalData.subarray(cursor, offset), data);
  cursor = offset + size;
  file.size = data.length;
  file.integrity.hash = hash(data);
  file.integrity.blocks = [];
  for (let i = 0; i < data.length; i += file.integrity.blockSize) {
    file.integrity.blocks.push(hash(data.subarray(i, i + file.integrity.blockSize)));
  }
}
chunks.push(originalData.subarray(cursor));
let endOffset = chunks.reduce((size, chunk) => size + chunk.length, 0);
for (const {path, data} of additions) {
  if (entry(path)) throw Error('Archive entry already exists: ' + path);
  const separator = path.lastIndexOf('/');
  if (path.startsWith('playback-extras/') && !header.files['playback-extras']) header.files['playback-extras'] = {files:{}};
  const directory = separator === -1 ? header : entry(path.slice(0, separator));
  if (!directory?.files) throw Error('Archive directory is missing: ' + path);
  const name = path.slice(separator + 1);
  const blockSize = 4 * 1024 * 1024;
  const blocks = [];
  for (let i = 0; i < data.length; i += blockSize) blocks.push(hash(data.subarray(i, i + blockSize)));
  directory.files[name] = {size: data.length, offset: String(endOffset), integrity: {algorithm: 'SHA256', hash: hash(data), blockSize, blocks}};
  chunks.push(data);
  endOffset += data.length;
}

const json = Buffer.from(JSON.stringify(header));
const paddedLength = Math.ceil(json.length / 4) * 4;
const pickles = Buffer.alloc(16 + paddedLength);
pickles.writeUInt32LE(4, 0);
pickles.writeUInt32LE(8 + paddedLength, 4);
pickles.writeUInt32LE(4 + paddedLength, 8);
pickles.writeUInt32LE(json.length, 12);
json.copy(pickles, 16);
fs.writeFileSync(output, Buffer.concat([pickles, ...chunks]));

for (const name of asar.listPackage(input)) {
  const path = name.slice(1);
  const before = asar.statFile(input, path);
  const after = asar.statFile(output, path);
  if (before.unpacked !== after.unpacked) throw Error(path);
  if (before.files || before.unpacked || before.link) continue;
  const expected = replacements.find(change => change.path === path)?.data || asar.extractFile(input, path);
  if (!expected.equals(asar.extractFile(output, path))) throw Error(path);
}
for (const {path, data} of additions) {
  if (!data.equals(asar.extractFile(output, path))) throw Error(path);
}
console.log('Archive contents verified');
