// Run after building the site. Uses an isolated D1 database and synthetic credentials.
import assert from 'node:assert/strict';
import {createHash, randomBytes, webcrypto} from 'node:crypto';
import {readdirSync} from 'node:fs';
import {Miniflare} from 'miniflare';
import {resolve} from 'node:path';

const origin = 'https://orbitmedia.app';
const path = '/api/account/provider-transfer';
const masterKey = randomBytes(32).toString('hex');
const {subtle} = webcrypto;
const hash = value => createHash('sha256').update(value).digest('hex');
const modulesRoot = resolve('dist/server');
const modules = ['index.js', ...readdirSync(modulesRoot,{recursive:true})
  .filter(path => path !== 'index.js' && /\.(?:js|mjs)$/.test(path))];
const mf = new Miniflare({
  modules: modules.map(path => ({type:'ESModule',path:resolve(modulesRoot,path)})), modulesRoot,
  compatibilityDate:'2026-05-15', compatibilityFlags:['nodejs_compat'],
  bindings:{STREAM_CREDENTIAL_SECRET:masterKey}, d1Databases:['DB'], r2Buckets:['BUCKET'],
});

try {
  const db = await mf.getD1Database('DB');
  await db.batch([
    'CREATE TABLE orbit_users(id TEXT PRIMARY KEY, username TEXT, avatar TEXT)',
    'CREATE TABLE orbit_sessions(token_hash TEXT PRIMARY KEY, user_id TEXT, expires_at INTEGER)',
    'CREATE TABLE orbit_user_access(user_id TEXT PRIMARY KEY, blocked INTEGER)',
    'CREATE TABLE orbit_owner_claim(id TEXT PRIMARY KEY, user_id TEXT)',
    'CREATE TABLE admin_unlock_attempts(key TEXT PRIMARY KEY, attempts INTEGER, expires_at INTEGER)',
    'CREATE TABLE orbit_stream_providers(id TEXT PRIMARY KEY, user_id TEXT, provider TEXT, sealed_key TEXT)',
  ].map(sql => db.prepare(sql)));
  const activeCookie = randomBytes(32).toString('hex');
  const otherCookie = randomBytes(32).toString('hex');
  const expected = {torbox:'torbox-fixture-key-0001',imdb:'imdb-fixture-key-0001',tmdb:'tmdb-fixture-key-0001'};
  await db.batch([['ownerFixture',activeCookie],['otherFixture',otherCookie]].flatMap(([id,cookie]) => [
    db.prepare('INSERT INTO orbit_users VALUES(?,?,NULL)').bind(id,id),
    db.prepare('INSERT INTO orbit_sessions VALUES(?,?,?)').bind(hash(cookie),id,Date.now()+60_000),
  ]));
  const key = await subtle.importKey('raw',Buffer.from(masterKey,'hex'),'AES-GCM',false,['encrypt']);
  for (const [user,entries] of [
    ['ownerFixture',Object.entries(expected)],['otherFixture',[['torbox','different-fixture-key-0001']]],
  ]) {
    for (const [provider,value] of entries) {
      const id = user + ':' + provider;
      const nonce = randomBytes(12);
      const encrypted = await subtle.encrypt({
        name:'AES-GCM',iv:nonce,additionalData:Buffer.from('orbit:torbox:v1:'+id),
      },key,Buffer.from(value));
      const sealed = 'v1.' + Buffer.concat([nonce,Buffer.from(encrypted)]).toString('base64');
      await db.prepare('INSERT INTO orbit_stream_providers VALUES(?,?,?,?)').bind(id,user,provider,sealed).run();
    }
  }
  const post = (body,headers={}) => mf.dispatchFetch(origin+path,{
    method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body),
  });
  const recipient = await subtle.generateKey({
    name:'RSA-OAEP',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256',
  },true,['encrypt','decrypt']);
  const publicKey = Buffer.from(await subtle.exportKey('spki',recipient.publicKey)).toString('base64');
  const proof = randomBytes(32).toString('hex');
  const authorization = {Authorization:'Bearer '+proof};
  const browser = {Origin:origin,Cookie:'__Host-orbit-session='+activeCookie};
  const register = await post({action:'register',proofHash:hash(proof),publicKey});
  assert.equal(register.status,200);
  const {code} = await register.json();
  assert.match(code,/^[A-HJ-NP-Z2-9]{10}$/);
  assert.equal((await post({action:'claim'},authorization)).status,202);
  assert.equal((await post({action:'claim'},browser)).status,401);
  assert.equal((await post({action:'approve',code,confirm:true},{...browser,Origin:'https://elsewhere.example'})).status,403);
  assert.equal((await post({action:'approve',code,confirm:true},{Origin:origin})).status,401);
  assert.equal((await post({action:'approve',code},browser)).status,400);
  assert.equal((await post({action:'approve',code,confirm:true},browser)).status,200);
  assert.equal((await post({action:'approve',code,confirm:true},{
    Origin:origin,Cookie:'__Host-orbit-session='+otherCookie,
  })).status,409);
  const claims = await Promise.all([post({action:'claim'},authorization),post({action:'claim'},authorization)]);
  assert.deepEqual(claims.map(response=>response.status).sort(),[200,410]);
  const delivered = claims.find(response=>response.status===200);
  assert.match(delivered.headers.get('Cache-Control'),/no-store/);
  const raw = await delivered.text();
  for (const value of Object.values(expected)) assert.ok(!raw.includes(value));
  const envelope = JSON.parse(raw);
  assert.equal(envelope.version,1);
  const contentKey = await subtle.decrypt({name:'RSA-OAEP'},recipient.privateKey,Buffer.from(envelope.wrapped,'base64'));
  const verifyingKey = await subtle.importKey('raw',contentKey,'AES-GCM',false,['decrypt']);
  const result = await subtle.decrypt({
    name:'AES-GCM',iv:Buffer.from(envelope.nonce,'base64'),
  },verifyingKey,Buffer.from(envelope.payload,'base64'));
  assert.deepEqual(JSON.parse(Buffer.from(result).toString()),{keys:expected});

  const secondProof = randomBytes(32).toString('hex');
  const second = await post({action:'register',proofHash:hash(secondProof),publicKey});
  assert.equal(second.status,200);
  const secondCode = (await second.json()).code;
  assert.equal((await post({action:'approve',code:secondCode,confirm:true},browser)).status,200);
  await db.prepare('DELETE FROM orbit_sessions WHERE token_hash=?').bind(hash(activeCookie)).run();
  assert.equal((await post({action:'claim'},{Authorization:'Bearer '+secondProof})).status,401);
  const page = await mf.dispatchFetch(origin+'/account-sync/provider-transfer');
  assert.equal(page.status,200);
  assert.match(await page.text(),/Transfer provider credentials/);
  console.log('PASS: account scope, explicit approval, encrypted claim, one-time use and session revocation');
} finally {
  await mf.dispose();
}
