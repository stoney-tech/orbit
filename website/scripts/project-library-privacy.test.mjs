import {createHash, randomBytes} from 'node:crypto';
import {readFile, readdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import test from 'node:test';
import {Miniflare} from 'miniflare';

const root = fileURLToPath(new URL('../', import.meta.url));
const server = resolve(root, 'dist/server');
const config = JSON.parse(await readFile(resolve(server, 'wrangler.json'), 'utf8'));
const entrypoint = resolve(server, config.main);
const modules = [{type:'ESModule', path:entrypoint}];
for (const file of await readdir(server, {recursive:true, withFileTypes:true})) {
  const path = resolve(file.parentPath, file.name);
  if (file.isFile() && /\.m?js$/.test(file.name) && path !== entrypoint) modules.push({type:'ESModule',path});
}
const audio = Buffer.from(Array.from({length: 96}, (_, n) => n));
const cover = Buffer.from([255, 216, 255, 217]);
const fixtureId = 'a'.repeat(24);
const uploadId = 'u-aa393957-2af0-4166-b83d-414b376d0b32';
const hash = value => createHash('sha256').update(value).digest('hex');

function fixtureArchive() {
  const catalogue = [{id: fixtureId, title: 'Private fixture', artist: 'Test', album: 'Test', duration: 1,
    mime: 'audio/mpeg', size: audio.length, cover: [0, cover.length]}];
  const index = Buffer.from(JSON.stringify(catalogue));
  const header = Buffer.alloc(4);
  header.writeUInt32BE(index.length);
  return Buffer.concat([header, index, cover]);
}

async function applyMigrations(db) {
  const folder = resolve(root, 'drizzle');
  for (const name of (await readdir(folder)).filter(entry => /^\d.*\.sql$/.test(entry)).sort()) {
    const migration = await readFile(resolve(folder, name), 'utf8');
    const statements = migration.replaceAll('--> statement-breakpoint', '').split(';').map(part => part.trim()).filter(Boolean);
    if (statements.length) await db.batch(statements.map(statement => db.prepare(statement)));
  }
}

async function exerciseArchive(archive, isFixture) {
  const token = randomBytes(32).toString('hex');
  const ownerToken = randomBytes(32).toString('hex');
  const guestToken = randomBytes(32).toString('hex');
  const ownerId = 'test-owner';
  const now = Date.now();
  const origin = 'http://orbit.test';
  const context = new Miniflare({modules, modulesRoot:server,
    compatibilityDate:config.compatibility_date, compatibilityFlags:config.compatibility_flags,
    d1Databases:['DB'], r2Buckets:['BUCKET'],
    assets:{directory:resolve(root,'dist/client'),routerConfig:{has_user_worker:true}},
    bindings:{ORBIT_LIBRARY_RESTORE:JSON.stringify({tokenHash:hash(token), archiveHash:hash(archive), bytes:archive.length, expiresAt:now + 60_000})},
  });
  const authorization = value => ({Origin:origin,Cookie:`__Host-orbit-session=${value}`});
  const owner = authorization(ownerToken);
  const member = authorization(guestToken);
  const fetch = (path, options) => context.dispatchFetch(origin+path, options);
  const list = async headers => {
    const response = await fetch('/api/library',{headers});
    assert.equal(response.status,200);
    assert.equal(response.headers.get('Cache-Control'),'no-store');
    return response.json();
  };
  try {
    const db = await context.getD1Database('DB');
    await applyMigrations(db);
    for (const [id, username, session] of [[ownerId,'OrbitFixtureOwner',ownerToken],['member','OrbitFixtureMember',guestToken]]) {
      await db.prepare('INSERT INTO orbit_users(id,username,salt,password_hash,created_at) VALUES(?,?,?,?,?)').bind(id,username,'test','test',now).run();
      await db.prepare('INSERT INTO orbit_sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').bind(hash(session),id,now+60_000).run();
    }
    await db.prepare('INSERT INTO orbit_owner_claim(id,username,token_hash,expires_at,user_id) VALUES(?,?,?,?,?)').bind('owner','OrbitFixtureOwner','test',now,ownerId).run();
    await db.prepare('INSERT INTO uploaded_tracks(id,fingerprint,title,artist,album,duration,size,mime,status,created_at,owner_id,visibility) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(uploadId,'old-fingerprint','Old default upload','Test','Test',1,audio.length,'audio/mpeg','ready',now,ownerId,'public').run();
    assert.equal((await list()).length,0);
    assert.equal((await list(member)).length,0);
    assert.deepEqual((await list(owner)).map(item=>item.id),[uploadId]);

    const url = '/api/admin/library-archive';
    const headers = {Authorization:`Bearer ${token}`,'Content-Length':String(archive.length)};
    assert.equal((await fetch(url,{method:'PUT',body:archive})).status,404);
    const tampered = Buffer.from(archive);
    tampered[tampered.length-1] ^= 1;
    assert.equal((await fetch(url,{method:'PUT',headers,body:tampered})).status,400);
    assert.equal((await fetch(url,{method:'PUT',headers,body:archive})).status,204);
    assert.equal((await fetch(url,{method:'PUT',headers,body:archive})).status,204);
    assert.equal((await list()).length,0);
    assert.equal((await list(member)).length,0);
    const index = JSON.parse(archive.subarray(4,4+archive.readUInt32BE(0)).toString('utf8'));
    const owned = await list(owner);
    assert.equal(owned.length,index.length+1);
    assert.ok(owned.every(track=>track.visibility==='private'), 'All historical media remains private');

    const track = index.find(entry=>entry.cover);
    assert.ok(track);
    const art = `/api/artwork/${track.id}`;
    const stream = `/api/audio/${track.id}`;
    assert.equal((await fetch(art)).status,404);
    assert.equal((await fetch(stream,{headers:member})).status,404);
    const image = await fetch(art,{headers:owner});
    assert.equal(image.status,200);
    assert.equal(image.headers.get('Content-Type'),'image/jpeg');
    assert.equal(image.headers.get('Cache-Control'),'private, no-store');
    const [offset,size] = track.cover;
    const start = 4+archive.readUInt32BE(0)+offset;
    assert.ok(Buffer.from(await image.arrayBuffer()).equals(archive.subarray(start,start+size)), 'Owner artwork matches the original bytes');
    if (isFixture) {
      const bucket = await context.getR2Bucket('BUCKET');
      await bucket.put(`music/${track.id}/0`,audio);
      const partial = await fetch(stream,{headers:{...owner,Range:'bytes=3-11'}});
      assert.equal(partial.status,206);
      assert.equal(partial.headers.get('Cache-Control'),'private, no-store');
      assert.ok(Buffer.from(await partial.arrayBuffer()).equals(audio.subarray(3,12)));
    }

    for (const visibility of ['public','private']) {
      const response = await fetch('/api/admin/files',{method:'PATCH',headers:{...owner,'Content-Type':'application/json'},
        body:JSON.stringify({id:uploadId,visibility})});
      assert.equal(response.status,204);
      assert.deepEqual((await list()).map(item=>item.id),visibility==='public'?[uploadId]:[]);
    }
    const created = await fetch('/api/import',{method:'POST',headers:{...owner,'Content-Type':'application/json'},
      body:JSON.stringify({fingerprint:'d'.repeat(64),mime:'audio/mpeg',size:audio.length,title:'New fixture upload'})});
    assert.equal(created.status,200);
    const newId = (await created.json()).id;
    const createdRecord = await db.prepare('SELECT visibility FROM uploaded_tracks WHERE id=?').bind(newId).first();
    assert.equal(createdRecord.visibility,'private');
    await db.prepare('INSERT INTO library_deletions(id) VALUES(?)').bind(track.id).run();
    assert.equal((await list(owner)).length,owned.length-1);
    assert.equal((await fetch(art,{headers:owner})).status,404);
  } finally {await context.dispose();}
}

test('guest, account, and owner library access with a locally packaged Worker', async () => exerciseArchive(fixtureArchive(),true));
if (process.env.ORBIT_TEST_EXISTING_ARCHIVE) {
  test('verify the private migration archive on an isolated Worker', async () => {
    await exerciseArchive(await readFile(process.env.ORBIT_TEST_EXISTING_ARCHIVE),false);
  });
}
