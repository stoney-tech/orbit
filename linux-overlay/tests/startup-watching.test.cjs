const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function readRenderer(name, storage = new Map()) {
 const source = fs.readFileSync(path.join(__dirname, '../renderer', name), 'utf8');
 const renderer = vm.createContext({localStorage:{getItem:key=>storage.get(key) ?? null}});
 vm.runInContext(source, renderer);
 return expression=>JSON.parse(JSON.stringify(vm.runInContext(expression, renderer)));
}

test('old Music startup opens Library and explicit Stream startup keeps its catalogue', () => {
 const storage = new Map([['orbit-native-startup-v1','Music']]);
 const read = readRenderer('desktop-startup.js', storage);
 assert.deepEqual(read('readDesktopStartup()'), {
  destination:'Library', route:{screen:'Music',view:'Library'}, welcome:false,
 });
 storage.set('orbit-native-startup-v1','Last visited');
 storage.set('orbit-native-last-section-v1','TV Shows');
 assert.deepEqual(read('readDesktopStartup().route'), {screen:'Stream',tab:'TV Shows'});
 assert.deepEqual(read('desktopStartupRoute("Stream")'), {screen:'Stream',tab:'Home'});
 assert.deepEqual(read('desktopStartupRoute("Now Playing")'), {screen:'Music',view:'Now Playing'});
 storage.clear();
 assert.equal(read('readDesktopStartup().welcome'), true);
});

test('synced near-end progress and explicit watched state remain episode-specific', () => {
 const read = readRenderer('watching-progress.js');
 const rows = read(`withSyncedWatching([], [
  {key:'fixture-watched',identity:{imdb:'tt9900001',kind:'episode',season:1,episode:1},
   status:'watched',position:0,duration:100000,updated:1},
  {key:'fixture-progress',identity:{imdb:'tt9900001',kind:'episode',season:1,episode:2},
   status:'progress',position:99500,duration:100000,updated:2},
 ], new Map())`);
 assert.deepEqual(rows.map(row=>[row.season,row.episode,row.progress.position,row.progress.completed]), [
  [1,1,100,true], [1,2,99.5,false],
 ]);
});
