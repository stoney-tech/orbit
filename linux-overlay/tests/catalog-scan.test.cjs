const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const {tmpdir} = require('node:os');
const {EventEmitter} = require('node:events');
const {installScanner} = require('../library-scan.cjs');
const {Library} = require(fs.existsSync(path.join(__dirname,'../../baseline/library-db.cjs'))
 ? '../../baseline/library-db.cjs' : '../../linux-release/work/orbit-ui-native/baseline/library-db.cjs');

function fixture(t) {
 const folder = fs.mkdtempSync(path.join(tmpdir(),'orbit-library-'));
 const app = new EventEmitter();
 const library = new Library(':memory:');
 installScanner(library,app);
 t.after(()=>{
  app.emit('before-quit');
  library.db.close();
  fs.rmSync(folder,{recursive:true,force:true});
 });
 const row = file => library.db.prepare('SELECT * FROM media WHERE path=?').get(file);
 const changes = () => library.db.prepare('SELECT total_changes() AS n').get().n;
 return {folder,library,row,changes};
}

test('nested sources keep ownership, edits and exclusions across manual rescans',async t=>{
 const {folder,library,row,changes}=fixture(t);
 const album=path.join(folder,'album');
 fs.mkdirSync(album);
 const file=path.join(album,'song.mp3');
 fs.writeFileSync(file,'track');
 fs.writeFileSync(path.join(folder,'movie.mkv'),'movie');
 await library.addSource(folder,'music');
 const sources=await library.addSource(album,'music');
 await library.scan();
 assert.equal(row(file).source_id,sources[1].id);
 assert.equal(row(path.join(folder,'movie.mkv')),undefined);
 library.edit(row(file).id,{title:'Edited'});
 const before=changes();
 await library.scan();
 assert.equal(changes(),before);
 assert.equal(JSON.parse(row(file).corrections).title,'Edited');
 library.removeTrack(row(file).id);
 await library.scan();
 assert.equal(row(file).source_id,null);
});

test('explicit imports track changes, disappearance and reappearance without repeated writes',async t=>{
 const {folder,library,row,changes}=fixture(t);
 const file=path.join(folder,'song.mp3');
 fs.writeFileSync(file,'a');
 await library.importFiles([file]);
 await library.scan();
 const before=changes();
 await library.scan();
 assert.equal(changes(),before);
 fs.appendFileSync(file,'b');
 await library.scan();
 assert.equal(row(file).size,2);
 fs.unlinkSync(file);
 await library.scan();
 assert.equal(row(file).missing,1);
 const missing=changes();
 await library.scan();
 assert.equal(changes(),missing);
 fs.writeFileSync(file,'abc');
 await library.scan();
 assert.equal(row(file).missing,0);
});

test('watch events during traversal stay pending, and watcher errors queue a retry',async t=>{
 const {folder,library}=fixture(t);
 const watcher=new EventEmitter();
 watcher.close=t.mock.fn();
 const warn=t.mock.method(console,'warn',()=>{});
 t.mock.method(fs,'watch',(_dir,_opts,notify)=>{
  watcher.on('change',notify);
  return watcher;
 });
 await library.addSource(folder,'mixed');
 const scan=library.scan();
 watcher.emit('change');
 await scan;
 assert.equal(library.scanPending(),true);
 await library.scan();
 assert.equal(library.scanPending(),false);
 watcher.emit('error',Error('watch unavailable'));
 assert.equal(library.scanPending(),true);
 assert.ok(warn.mock.callCount());
 assert.ok(watcher.close.mock.callCount());
});

test('an inaccessible root never marks its contents missing and is retried',async t=>{
 const {folder,library,row}=fixture(t);
 const root=path.join(folder,'media');
 fs.mkdirSync(root);
 const file=path.join(root,'clip.mkv');
 fs.writeFileSync(file,'x');
 await library.addSource(root,'mixed');
 await library.scan();
 const warn=t.mock.method(console,'warn',()=>{});
 fs.renameSync(root,root+'-offline');
 assert.ok((await library.scan()).warnings.length);
 assert.equal(row(file).missing,0);
 assert.equal(library.scanPending(),true);
 assert.ok(warn.mock.callCount());
 fs.mkdirSync(root);
 await library.scan();
 assert.equal(row(file).missing,1);
});

const main=fs.readFileSync(path.join(__dirname,'../personal-main.cjs'),'utf8');
test('first load, busy and disabled guards, errors and shutdown',async t=>{
 const app=new EventEmitter(),win={webContents:new EventEmitter()};
 const config={autoScan:false};
 const log=t.mock.method(console,'error',()=>{});
 const library={scanPending:()=>true,invalidateScan:t.mock.fn(),scanCatalog:t.mock.fn(async()=>{throw Error('disk');})};
 let tick,cleared;
 const schedule=main.slice(main.indexOf(' let scanTimer;'),main.indexOf(' const supportEmail='));
 new Function('app','win','config','library','quitting','testing','setInterval','clearInterval',schedule)(
  app,win,config,library,false,false,(fn,ms)=>{assert.equal(ms,300000);tick=fn;return 9;},id=>{cleared=id;});
 assert.equal(tick,undefined);
 win.webContents.emit('did-finish-load');
 tick();
 config.autoScan=true;
 library.scanning=true;
 tick();
 library.scanning=false;
 library.cataloging=true;
 tick();
 library.cataloging=false;
 assert.equal(library.scanCatalog.mock.callCount(),0);
 tick();
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(log.mock.callCount(),1);
 assert.equal(library.invalidateScan.mock.callCount(),1);
 app.emit('before-quit');
 assert.equal(cleared,9);
});

test('identical settings skip the temporary write and atomic rename',()=>{
 let configure,content,writes=0,renames=0;
 const stub={existsSync:()=>content!==undefined,readFileSync:()=>content,
  writeFileSync:(_file,value)=>{content=value;writes++;},renameSync:()=>renames++};
 const handler=main.slice(main.indexOf(" ipcMain.handle('personal-configure'"),main.indexOf(" ipcMain.handle('personal-home'"));
 new Function('ipcMain','trusted','fs','config','configFile','library',handler)(
  {handle:(_,fn)=>{configure=fn;}},()=>true,stub,{},'settings.json',{pauseScanWatches(){}});
 for (const autoScan of [true,true,false,false]) configure({}, {autoScan});
 assert.deepEqual([writes,renames],[2,2]);
});

test('cancelled or failed metadata stays queued and progress notifications survive',async t=>{
 const source=fs.readFileSync(path.join(__dirname,'../library-desktop.cjs'),'utf8');
 const scan=source.slice(source.indexOf(' library.scanCatalog='),source.indexOf(' const videoAction='));
 const send=t.mock.fn(),warn=t.mock.method(console,'warn',()=>{});
 const win={isDestroyed:()=>false,webContents:{send}};
 let cancel=true;
 const library={
  scan:async()=>{library.cancelCatalog=cancel; return {indexed:1};},
  pendingMetadata:after=>after?[]:[{id:'file'}],
  invalidateScan:t.mock.fn()
 };
 new Function('library','win','enrichMetadata',scan)(library,win,async()=>{throw Error('metadata');});
 assert.equal((await library.scanCatalog()).cancelled,true);
 cancel=false;
 assert.equal((await library.scanCatalog()).enriched,0);
 assert.equal(library.cataloging,false);
 assert.equal(library.invalidateScan.mock.callCount(),2);
 assert.equal(warn.mock.callCount(),1);
 assert.deepEqual(send.mock.calls.map(call=>call.arguments[0]),
  ['personal-library-change','personal-scan-progress','personal-library-change']);
});

test('changes from a second SQLite connection queue a scan',async t=>{
 const dir=fs.mkdtempSync(path.join(tmpdir(),'orbit-external-'));
 const db=path.join(dir,'library.sqlite');
 const library=new Library(db),other=new Library(db);
 const app=new EventEmitter();
 t.after(()=>{
  app.emit('before-quit');
  library.db.close();
  other.db.close();
  fs.rmSync(dir,{recursive:true,force:true});
 });
 installScanner(library,app);
 await library.scan();
 assert.equal(library.scanPending(),false);
 await other.addSource(dir,'mixed');
 assert.equal(library.scanPending(),true);
});
