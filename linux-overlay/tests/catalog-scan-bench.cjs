// Run with Node 24. Optional argument: path to a checkout to benchmark.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {tmpdir} = require('node:os');
const {EventEmitter} = require('node:events');
const {createRequire} = require('node:module');
const {setTimeout: delay} = require('node:timers/promises');

const root = path.resolve(process.argv[2] || path.join(__dirname, '../..'));
const overlay = path.join(root, 'linux-overlay');
const local = createRequire(path.join(overlay, 'library-desktop.cjs'));
const dbModule = require(path.join(root, 'linux-release/work/orbit-ui-native/baseline/library-db.cjs'));
const read = name => fs.readFileSync(path.join(overlay, name), 'utf8');
const main = read('personal-main.cjs');
const start = main.indexOf('\n', main.indexOf("ipcMain.handle('desktop-interface'"));
const end = main.indexOf(' const supportEmail=', start);
assert.ok(main.indexOf('win=new BrowserWindow(') < start && start < end && end < main.lastIndexOf('win.loadFile('));

// Count committed SQLite writes, not OS syscalls. A commit frame has nonzero database size.
function commits(db, file) {
 const wal = fs.readFileSync(file + '-wal');
 let count = 0;
 if (wal.length) {
  const stride = 24 + wal.readUInt32BE(8);
  for (let offset = 32; offset < wal.length; offset += stride) {
   if (wal.readUInt32BE(offset + 4)) count++;
  }
 }
 db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
 return count;
}

async function run(size, change) {
 const dir = fs.mkdtempSync(path.join(tmpdir(), 'orbit-scan-'));
 const music = path.join(dir, 'music');
 const file = path.join(dir, 'library.sqlite');
 const app = Object.assign(new EventEmitter(), {getPath: () => dir});
 const win = Object.assign(new EventEmitter(), {
  isDestroyed: () => false, webContents: Object.assign(new EventEmitter(), {send(){}})
 });
 const stubs = {
  './library-db.cjs': dbModule,
  './library-location.cjs': {libraryLocation: () => dir},
  './music-sync-desktop.cjs': {musicSyncDesktop: () => ({changed(){}})},
  './media-metadata': {createMetadataService: () => async () => ({artist:'Fixture'})},
  './video-library.cjs': () => {}
 };
 const load = name => stubs[name] ?? local(name);
 const mod = {};
 new Function('require','module','__dirname',read('library-desktop.cjs'))(load, mod, overlay);
 const library = mod.exports({app,win,ipcMain:{handle(){}}});
 const {db} = library;
 try {
  fs.mkdirSync(music);
  const track = i => path.join(music, 'Album-' + Math.floor(i/25), i + '.mp3');
  for (let i = 0; i < size; i++) {
   if (i%25 === 0) fs.mkdirSync(path.dirname(track(i)));
   fs.writeFileSync(track(i), 'fixture');
  }
  await library.addSource(music, 'music');
  // Seed the same previously indexed rows for both versions without starting watchers.
  db.exec('BEGIN');
  await dbModule.Library.prototype.scan.call(library);
  db.exec("INSERT INTO media_metadata(id,value,size,mtime) SELECT id,'{}',size,mtime FROM media; COMMIT");
  assert.equal(db.prepare('SELECT count(*) AS n FROM media').get().n,size);
  assert.equal(library.pendingMetadata().length, 0);
  db.exec('PRAGMA wal_autocheckpoint=0; PRAGMA wal_checkpoint(TRUNCATE)');
  let tick, active, scans = 0, writes = 0, startupMs = 0, syncMs = 0;
  let loaded = false;
  const scan = library.scanCatalog.bind(library);
  library.scanCatalog = () => {
   const now = performance.now();
   scans++;
   active = scan().then(report => {
    if (scans === 1) startupMs = performance.now() - now;
    assert.deepEqual(report.warnings, []);
    return report;
   });
   if (!loaded) syncMs += performance.now() - now;
   return active;
  };
  const schedule = new Function('app','win','library','config','testing','setInterval','clearInterval','require','quitting',main.slice(start,end));
  schedule(app,win,library,{autoScan:true},false,(fn,ms) => {assert.equal(ms,300000);tick=fn;return 1;},()=>{},load,false);
  loaded = true;
  const beforeLoad = scans;
  win.webContents.emit('did-finish-load');
  await active;
  assert.equal(scans,1);
  const startupWrites = commits(db,file);
  for (let n=1; n<=12; n++) {
   if (change && n===6) {
    fs.appendFileSync(track(0),'!');
    await delay(50); // deliver real filesystem events before the simulated tick
   }
   tick();
   await active;
   writes += commits(db,file);
  }
  assert.equal(db.prepare('SELECT size FROM media WHERE path=?').get(track(0)).size,change?8:7);
  assert.equal(library.pendingMetadata().length,0);
  if (library.scanPending) {
   assert.equal(beforeLoad,0);
   assert.equal(startupWrites,0);
   assert.equal(scans-1,change?1:0);
   assert.equal(writes,change?2:0);
  }
  console.log({size,change,beforeLoad,syncMs:+syncMs.toFixed(3),startupMs:+startupMs.toFixed(3),startupWrites,pollsScanned:scans-1,writes});
 } finally {
  app.emit('before-quit');
  db.close();
  fs.rmSync(dir,{recursive:true,force:true});
 }
}
(async()=>{for(const size of [500,5000])for(const change of [false,true])await run(size,change);})();
