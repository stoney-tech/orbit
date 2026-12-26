const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const baseline = path.resolve(__dirname, '../../baseline');
const exportedBaseline = path.resolve(__dirname, '../../linux-release/work/orbit-ui-native/baseline');
const {Library} = require(path.join(fs.existsSync(baseline) ? baseline : exportedBaseline, 'library-db.cjs'));
const {describeMedia, listMedia} = require('../library-pagination.cjs');

test('library paging matches the checkpoint and eliminates per-item queries', () => {
 const library = new Library(':memory:');
 const {db} = library;
 try {
  db.prepare('INSERT INTO sources VALUES (?,?,?)').run('test-source', '/media/qa', 'mixed');
  const insert = db.prepare(`INSERT INTO media
   (id,source_id,path,kind,title,size,missing,corrections,favorite,added)
   VALUES (?,?,?,?,?,?,?,?,?,?)`);
  db.exec('BEGIN');
  for (let index = 0; index < 1200; index++) {
   const id = 'test-' + index;
   insert.run(id, 'test-source', '/media/qa/' + id, index % 11 ? 'music' : 'video', 'Title ' + index,
    128, Number(index % 9 === 0), index % 4 === 0 ? '{"artist":"Corrected artist"}' : '{}',
    Number(index % 3 === 0), index);
   if (index % 2 === 0) library.enrich(id, {artist:'Original artist', album:'Test album', duration:91, title:'Tagged ' + index});
  }
  db.exec('COMMIT');
  library.setArtwork('test-6','file:///test-art.jpg');
  const options = [
   {limit:200}, {limit:200,offset:600}, {kind:'video',sort:'recent'}, {artist:'Corrected artist'},
   {album:'Test album',sort:'artist'}, {favoriteOnly:true,availableOnly:true,sort:'played'},
   {search:'Tagged',sort:'album',limit:13}, {offset:3000},
  ];
  for (const page of options) assert.deepEqual(listMedia(db,page), library.list(page));
  assert.deepEqual(describeMedia(db,'test-6'), library.describe('test-6'));
  assert.equal(describeMedia(db,'missing-id'),null);
  const {path,...item} = listMedia(db,{limit:1},{includePath:true}).items[0];
  assert.equal(path,library.file(item.id).path);
  assert.deepEqual(item,library.describe(item.id));
  const countQueries = action => {
   const original = db.prepare;
   let queries = 0;
   db.prepare = function (...args) {
    queries++;
    return original.apply(this,args);
   };
   try { action();return queries; }
   finally { db.prepare = original; }
  };
  const previous = countQueries(() => library.list({limit:200}).items.forEach(row => library.file(row.id)));
  const current = countQueries(() => listMedia(db,{limit:200},{includePath:true}));
  assert.equal(previous,602);
  assert.equal(current,2);
  console.log('Prepared statements for 200 desktop library entries:', previous, '→', current);
 } finally {
  db.close();
 }
});
