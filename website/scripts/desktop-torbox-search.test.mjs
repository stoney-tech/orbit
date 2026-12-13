import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';

test('TorBox library searches travel only between the signed-in user and the assigned computer',async context => {
 const sql = new DatabaseSync(':memory:');
 const origin = 'https://orbit.test';
 const device = 'ed7a5baf-076e-4352-be3d-0c444e671594';
 const other = 'dee4c765-67a4-4f80-9917-ba797ae4c146';
 const deviceBearer = '11'.repeat(32);
 const otherBearer = '22'.repeat(32);
 const digest = async value => Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))).toString('hex');
 sql.exec(`
  CREATE TABLE orbit_users (id TEXT PRIMARY KEY);
  INSERT INTO orbit_users VALUES ('alice'),('bob');
  CREATE TABLE orbit_user_access (user_id TEXT PRIMARY KEY,blocked INTEGER);
 `);
 for (const name of ['0020_desktop_video_jobs','0021_desktop_video_local_lookup','0022_paired_torbox_search']) {
  sql.exec(readFileSync(new URL('../drizzle/'+name+'.sql',import.meta.url),'utf8'));
 }
 function prepared(statement) {
  return {
   bind(...args) {
    return {
     first:async () => sql.prepare(statement).get(...args) ?? null,
     run:async () => ({meta:sql.prepare(statement).run(...args)}),
    };
   },
   run:async () => ({meta:sql.prepare(statement).run()}),
  };
 }
 globalThis.orbitTorBoxSearchFixture = {DB:{prepare:prepared}};
 const source = code => ({url:'data:text/javascript,'+encodeURIComponent(code),shortCircuit:true});
 const hook = registerHooks({resolve(specifier,metadata,next) {
  if (specifier === 'cloudflare:workers') return source('export const env=globalThis.orbitTorBoxSearchFixture;');
  if (specifier.endsWith('/accounts')) return source(`
    export {boundedJson} from ${JSON.stringify(new URL('../lib/http-json.ts',import.meta.url).href)};
    export const session=async req=>req.headers.has('x-orbit-user') ? {id:req.headers.get('x-orbit-user')} : null;
    export const digest=async value=>Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))).toString('hex');
    export const rateLimit=async()=>true;
    export const sameOrigin=req=>req.headers.get('Origin')===new URL(req.url).origin;
  `);
  if (specifier.startsWith('.') && /\/(desktop-(?:video|torbox-search)|http-json|peer-device|stream-orion|stream-owner-keys|stream-playback-lookup|stream-skip-segments|stream-tmdb|stream-torbox|stream-torbox-ref)$/.test(specifier)) {
   return next(specifier+'.ts',metadata);
  }
  return next(specifier,metadata);
 }});
 context.after(() => {hook.deregister();sql.close();delete globalThis.orbitTorBoxSearchFixture;});
 context.mock.method(globalThis,'fetch',() => assert.fail('The website must not contact TorBox for a paired computer search.'));
 const {deviceTable} = await import('../lib/peer-device.ts');
 const {GET,POST} = await import('../app/api/connect/torbox-search/route.ts');
 await deviceTable();
 const now = Date.now();
 for (const [id,key] of [[device,deviceBearer],[other,otherBearer]]) {
  sql.prepare("INSERT INTO orbit_peer_devices VALUES (?,?,NULL,'alice',?)").run(id,await digest(key),now+60_000);
 }
 sql.prepare("INSERT INTO orbit_video_workers (device_id,owner,seen,local_torbox) VALUES (?,'alice',?,1)").run(device,now);
 const browser = {'X-Orbit-User':'alice'};
 const outsider = {'X-Orbit-User':'bob'};
 const pc = {Authorization:'Bearer '+deviceBearer};
 const otherPc = {Authorization:'Bearer '+otherBearer};
 const url = origin+'/api/connect/torbox-search';
 const post = (body,headers=browser,requestOrigin=origin) => POST(new Request(url,{
  method:'POST',headers:{Origin:requestOrigin,'Content-Type':'application/json',...headers},body:JSON.stringify(body),
 }));
 const get = (id,headers=browser) => GET(new Request(url+'?id='+id,{headers}));
 const start = {action:'start',query:'home recording'};
 assert.equal((await post(start,{})).status,401);
 assert.equal((await post(start,browser,'https://other.test')).status,403);
 assert.equal((await post({...start,cursor:device+':1.-2,-,3'})).status,400);
 assert.equal((await post({...start,cursor:device+':-,-,-'})).status,400);
 assert.equal((await post({...start,cursor:device+':10001,-,3'})).status,400);
 const old = await post(start);
 assert.equal(old.status,409);
 assert.equal((await old.json()).code,'computer-offline');
 assert.deepEqual(await (await post({action:'claim',localTorBox:true},pc)).json(),{job:null});
 assert.equal((await post(start,outsider)).status,409);

 const response = await post({...start,query:'  home recording  ',cursor:device+':1.7,-,3'});
 assert.equal(response.status,201);
 assert.equal(response.headers.get('Cache-Control'),'private, no-store');
 const {id,status} = await response.json();
 assert.equal(status,'queued');
 assert.equal((await get(id,outsider)).status,404);
 assert.equal((await get(id,{...browser,...pc})).status,401);
 assert.deepEqual(await (await post({action:'claim',localTorBox:true},otherPc)).json(),{job:null});
 assert.deepEqual(await (await post({action:'claim',localTorBox:true},pc)).json(),{job:{id,query:'home recording',cursor:'1.7,-,3'}});
 assert.deepEqual(await (await post({action:'claim',localTorBox:true},pc)).json(),{job:null});
 assert.deepEqual(await (await post({action:'active',id},pc)).json(),{active:true});
 assert.deepEqual(await (await post({action:'active',id},otherPc)).json(),{active:false});

 const video = {kind:'webdl',torrentId:31,fileId:5,name:'Home Recording.webm',url:'https://sensitive.invalid/private'};
 const finish = {action:'complete',id,videos:[video,video],nextCursor:'2,-,8',partial:true};
 assert.equal((await post(finish,otherPc)).status,404);
 assert.equal((await post({...finish,videos:[{...video,name:video.url}]},pc)).status,400);
 assert.equal((await post({...finish,videos:Array(41).fill(video)},pc)).status,400);
 assert.deepEqual(await (await post(finish,pc)).json(),{ok:true});
 assert.deepEqual(await (await get(id)).json(),{id,status:'complete',
  videos:[{kind:'webdl',torrentId:31,fileId:5,title:'Home Recording.webm'}],nextCursor:device+':2,-,8',partial:true});
 assert.equal((await post(finish,pc)).status,404);

 assert.equal(sql.prepare('SELECT seen FROM orbit_video_workers WHERE device_id=?').get(other).seen,0);
 const follow = {...start,cursor:device+':2,-,8'};
 const queued = [];
 for (let index=0; index<4; index++) queued.push((await (await post(follow)).json()).id);
 assert.equal((await post(follow)).status,429);
 const current = (await (await post({action:'claim',localTorBox:true},pc)).json()).job.id;
 assert.ok(queued.includes(current));
 await post({action:'cancel',id:current},outsider);
 assert.deepEqual(await (await post({action:'active',id:current},pc)).json(),{active:true});
 await post({action:'cancel',id:current});
 assert.equal((await get(current)).status,404);
 assert.deepEqual(await (await post({action:'active',id:current},pc)).json(),{active:false});
 assert.equal((await post({...finish,id:current},pc)).status,404);

 const next = (await (await post({action:'claim',localTorBox:true},pc)).json()).job.id;
 assert.equal((await post({action:'fail',id:next,reason:'credentials'},pc)).status,200);
 assert.equal((await (await get(next)).json()).code,'computer-key-required');
 await post({action:'claim',localTorBox:false},pc);
 assert.equal((await post(follow)).status,409);
 assert.equal((await post(start)).status,201);
});
