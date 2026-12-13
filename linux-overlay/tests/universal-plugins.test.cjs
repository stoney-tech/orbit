const assert=require('node:assert/strict');
const {test}=require('node:test');
const {generateKeyPairSync,sign}=require('node:crypto');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {EventEmitter}=require('node:events');
const {
 officialPlugins,PluginHost,PluginError,readManifest,mediaIdentity,JellyfinAdapter,signInJellyfin,jellyfinRecord,readM3u,
 signerFingerprint,openSignedEnvelope,readPluginPackage,updatePermissions,KodiAdapter,kodiConnection,readXmltv
}=require(process.env.ORBIT_TEST_PLUGIN_CORE);

const local=officialPlugins.find(item=>item.id==='orbit.local');
const jf=officialPlugins.find(item=>item.id==='orbit.jellyfin');
const movie={key:'local-1',title:'Orbit Test Film',kind:'movie',ids:{imdb:'tt1111111'}};

test('manifest compatibility and explicit permissions gate lazy initialization',async()=>{
 assert.throws(()=>readManifest({...jf,permissions:[]}),/invalid manifest/);
 assert.throws(()=>readManifest({...jf,dependencies:[jf.id]}),/invalid manifest/);
 let loads=0;
 const host=new PluginHost('linux','1.5.3-beta.1',()=>undefined,[
  {manifest:jf,initialize:async()=>{loads++;await new Promise(resolve=>setTimeout(resolve,10));return {browse:async()=>({items:[movie]})};}},
 ]);
 assert.equal(loads,0);
 assert.throws(()=>host.enable(jf.id,true,['configured-server']),/permissions/);
 host.enable(jf.id,true,jf.permissions);
 const signal=new AbortController().signal;
 const both=await Promise.all([host.page(jf.id,'browse',{},signal),host.page(jf.id,'browse',{},signal)]);
 assert.equal(loads,1);
 assert.equal(both[0].items[0].title,movie.title);
 assert.equal(host.list()[0].state,'suspended');
 host.enable(jf.id,false,[]);
 await assert.rejects(host.page(jf.id,'browse',{},signal),{code:'disabled'});
 const foreign=new PluginHost('web','1.5.3',()=>undefined,[{manifest:jf,initialize:()=>{throw Error();}}]);
 assert.equal(foreign.list()[0].state,'incompatible');
});

test('signed local package supports install, enable, update, disable, removal and tamper checks',async t=>{
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'orbit-plugin-package-'));
 t.after(()=>fs.rm(folder,{recursive:true,force:true}));
 const file=path.join(folder,'fixture.orbit-plugin.json');
 const keys=generateKeyPairSync('ed25519');
 const publicKey=keys.publicKey.export({format:'pem',type:'spki'});
 const fingerprint=signerFingerprint(publicKey);
 const manifest={...local,id:'fixture.local-video',name:'Fixture video shelf',
  updates:{channel:'repository'},integrity:{kind:'signed'}};
 const body=version=>({format:1,manifest:{...manifest,version},profile:{adapter:'local-library',media:'video'}});
 const envelope=payload=>{
  const bytes=Buffer.from(JSON.stringify(payload));
  return JSON.stringify({payload:bytes.toString('base64'),signature:sign(null,bytes,keys.privateKey).toString('base64')});
 };
 const signed=envelope(body('1.0.0'));
 assert.equal(readPluginPackage(openSignedEnvelope(signed,publicKey,fingerprint)).manifest.id,manifest.id);
 assert.throws(()=>openSignedEnvelope(signed,publicKey,'a'.repeat(64)),{code:'permission'});
 const altered=JSON.parse(signed);
 altered.payload=Buffer.from(JSON.stringify(body('1.2.0'))).toString('base64');
 assert.throws(()=>openSignedEnvelope(JSON.stringify(altered),publicKey,fingerprint),{code:'permission'});
 assert.deepEqual(updatePermissions(manifest,{...manifest,version:'1.2.0',permissions:['local-library','configured-server']}),['configured-server']);
 assert.throws(()=>readPluginPackage({...body('1.2.0'),profile:{adapter:'javascript',code:'example'}}),{code:'invalid'});
 const app=new EventEmitter();
 app.getPath=()=>folder;
 app.getVersion=()=>'1.5.3';
 const {openOrbitPlugins}=require(path.join(path.dirname(process.env.ORBIT_TEST_PLUGIN_CORE),'universal-plugins.cjs'));
 const run=await openOrbitPlugins({app,library:{list:()=>({items:[{id:'fixture-1',title:'Fixture'}],total:1})},
  win:{isDestroyed:()=>true},dialog:{showOpenDialog:async()=>({canceled:false,filePaths:[file]}),showMessageBox:async()=>({response:1})}});
 t.after(()=>app.emit('before-quit'));
 await fs.writeFile(file,signed);
 const installed=await run('plugins-install-package',{publicKey,fingerprint});
 const plugin=() => run('plugins-list',{}).then(state=>state.plugins.find(row=>row.manifest.id===manifest.id));
 assert.ok(installed.plugins.some(row=>row.manifest.id===manifest.id&&row.state==='disabled'));
 await run('plugins-toggle',{id:manifest.id,enabled:true,granted:['local-library']});
 const page=await run('plugins-browse',{id:manifest.id,request:'10000000-0000-0000-0000-000000000011'});
 assert.equal(page.items[0].title,'Fixture');
 await fs.writeFile(file,envelope(body('1.1.0')));
 await run('plugins-install-package',{publicKey,fingerprint});
 assert.equal((await plugin()).manifest.version,'1.1.0');
 assert.equal((await plugin()).enabled,true);
 await run('plugins-toggle',{id:manifest.id,enabled:false,granted:[]});
 assert.equal((await plugin()).enabled,false);
 await run('plugins-uninstall-package',{id:manifest.id});
 assert.equal(await plugin(),undefined);
});

test('a previously watched Jellyfin title retains a new resume position',()=>{
 assert.equal(jellyfinRecord({Id:'fixture',Type:'Movie',Name:'Orbit Test Film',
  UserData:{Played:true,PlaybackPositionTicks:550000000}}).positionMs,55000);
});

test('IPTV playlist parsing groups authorized addresses and treats HLS as one stream',()=>{
 const base=new URL('https://example.invalid/path/index.m3u');
 const content=['#EXTM3U','#EXTINF:-1 group-title="Test, Group",Channel 1',
  '#EXTVLCOPT:network-caching=999999','/live/one.m3u8','#EXTINF:-1,Blocked file','file:///etc/passwd'].join('\n');
 const items=readM3u(content,base,'Fixture');
 assert.equal(items.length,1);
 assert.equal(items[0].name,'Channel 1');
 assert.equal(items[0].group,'Test, Group');
 assert.equal(items[0].url.href,'https://example.invalid/live/one.m3u8');
 assert.equal(readM3u('#EXTM3U\n#EXT-X-ENDLIST\n',base,'Fixture').length,1);
});

test('XMLTV returns current and next programs and rejects document types',async()=>{
 const signal=new AbortController().signal;
 const tick=Date.parse('2026-12-03T00:30:00Z');
 const data=Buffer.from('<tv><programme channel="orbit" start="20261203000000 +0000" stop="20261203010000 +0000"><title>Current</title></programme>'+
  '<programme channel="orbit" start="20261203010000 +0000" stop="20261203013000 +0000"><title>Next</title></programme></tv>');
 assert.deepEqual((await readXmltv(data,'orbit',tick,signal)).map(slot=>slot.title),['Current','Next']);
 await assert.rejects(readXmltv(Buffer.from('<!DOCTYPE tv><tv/>'),'orbit',tick,signal),{code:'response'});
});

test('Kodi bridge reads its configured library and starts only verified item references remotely',async()=>{
 const requests=[];
 const fixture=kodiConnection('Kodi fixture','http://127.0.0.1:8080','','');
 const transport=async(url,init)=>{
  assert.equal(new URL(url).pathname,'/jsonrpc');
  assert.equal(init.redirect,'error');
  const body=JSON.parse(init.body);
  const respond=({id,method,params})=>{
   requests.push({method,params});
   const result=method==='JSONRPC.Ping'?'pong':method==='Player.Open'?'OK':
    method==='VideoLibrary.GetMovies'?{movies:[{movieid:12,title:'Orbit Fixture',year:2025}]}:{tvshows:[]};
   return {jsonrpc:'2.0',id,result};
  };
  return Response.json(Array.isArray(body)?body.map(respond):respond(body));
 };
 const scope=new AbortController().signal;
 const kodi=new KodiAdapter(()=>fixture,transport);
 await kodi.test('fixture',scope);
 assert.equal((await kodi.search({text:'Orbit'},scope)).items[0].key,'movie:12');
 await kodi.remotePlay('fixture','movie:12',scope);
 assert.deepEqual(requests.at(-1),{method:'Player.Open',params:{item:{movieid:12},options:{resume:true}}});
 await assert.rejects(kodi.remotePlay('fixture','plugin://some-addon/',scope),{code:'invalid'});
});

test('search yields healthy providers first, groups source references and cancels obsolete work',async()=>{
 const remote={...movie,key:'remote-2'};
 const host=new PluginHost('linux','1.9.0',()=>undefined,[
  {manifest:local,defaultEnabled:true,initialize:()=>({search:async()=>({items:[movie]})})},
  {manifest:jf,defaultEnabled:true,initialize:()=>({search:async(query,signal)=>{
   if(query.connection==='down')throw new PluginError('offline','Server offline.');
   if(query.connection==='slow')return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
   return {items:[remote]};
  }})},
 ]);
 const signal=new AbortController().signal;
 const batches=[];
 const matches=await host.search([{plugin:local.id},{plugin:jf.id,connection:'ready'},
  {plugin:jf.id,connection:'down'}],'Orbit',signal,(items,issue)=>batches.push({items,issue}));
 assert.ok(batches.some(batch=>batch.items[0]?.record.key===movie.key));
 assert.ok(batches.some(batch=>batch.issue==='Server offline.'));
 assert.equal(matches.length,1);
 assert.deepEqual(matches[0].sources.map(source=>source.key).sort(),['local-1','remote-2']);
 assert.notEqual(mediaIdentity({...movie,edition:'Director’s Cut'},'local'),mediaIdentity(remote,'remote'));
 assert.notEqual(mediaIdentity({...movie,kind:'episode'},'local'),mediaIdentity(remote,'remote'));
 const controller=new AbortController();
 const waiting=host.search([{plugin:jf.id,connection:'slow'}],'old',controller.signal,()=>assert.fail('obsolete search published data'));
 controller.abort();
 assert.deepEqual(await waiting,[]);
});

test('Jellyfin protects account credentials on playback addresses and rejects cross-server responses',async()=>{
 const token='fixture-token-value-0123456789';
 const movieId='fixture-film-12',user='test-user';
 const calls=[];
 let crossOrigin=false;
 const transport=async(address,options={})=>{
  const target=new URL(address);
  calls.push({target,options});
  if(target.pathname.endsWith('/AuthenticateByName'))return Response.json({AccessToken:token,User:{Id:user}});
  if(target.pathname.endsWith('/PlaybackInfo'))return Response.json({PlaySessionId:'session-123',MediaSources:[{
   Id:'media-source',SupportsTranscoding:true,
   TranscodingUrl:crossOrigin?'//unrelated.invalid/Videos/fixture.mp4':
    '/Videos/'+movieId+'/stream.mp4?ApiKey='+token+'&api_key='+token+'&DeviceId=fixture',
  }]});
  if(target.pathname.endsWith('stream.mp4'))return new Response('video');
  return Response.json({Id:movieId,Type:'Movie',Name:'Orbit Test Film'});
 };
 const signal=new AbortController().signal;
 const account=await signInJellyfin('http://127.0.0.1:8096','fixture','generated', 'test-device',signal,transport);
 const adapter=new JellyfinAdapter(()=>account,transport);
 const source=await adapter.resolve('fixture',movieId,{method:'Transcode'},signal);
 assert.equal(source.method,'Transcode');
 assert.ok(!source.url.href.includes(token));
 assert.equal(await (await source.fetch(source.url,{signal})).text(),'video');
 assert.match(calls.at(-1).options.headers.get('Authorization'),new RegExp(token));
 assert.equal(calls.at(-1).options.redirect,'error');
 crossOrigin=true;
 await assert.rejects(adapter.resolve('fixture',movieId,{method:'Transcode'},signal),{code:'response'});
 await assert.rejects(signInJellyfin('http://192.168.1.10','fixture','generated','test-device',signal,transport),{code:'invalid'});
});
