import assert from 'node:assert/strict';
import {readFileSync,existsSync,writeFileSync} from 'node:fs';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';

const [profile,out,loginPath]=process.argv.slice(2);
const login=loginPath&&JSON.parse(readFileSync(loginPath,'utf8'));
async function until(label,check,ms=16000){
 const end=Date.now()+ms;
 do{const found=await check();if(found)return found;await delay(100);}while(Date.now()<end);
 throw Error('Timed out waiting for '+label);
}
const port=await until('debug port',()=>existsSync(profile+'/DevToolsActivePort')&&readFileSync(profile+'/DevToolsActivePort','utf8').split('\n')[0]);
const endpoint='http://127.0.0.1:'+port;
const target=await until('renderer',async()=>(await(await fetch(endpoint+'/json/list')).json()).find(t=>t.url.includes('/desktop-ui/')));
const socket=new WebSocket(target.webSocketDebuggerUrl);
await once(socket,'open');
let sequence=0;
let exceptions=0;
const pending=new Map();
socket.addEventListener('message',event=>{
 const data=JSON.parse(event.data);
 if(data.method==='Runtime.exceptionThrown')exceptions++;
 if(data.method==='Page.javascriptDialogOpening')void send('Page.handleJavaScriptDialog',{accept:true});
 if(pending.has(data.id)){pending.get(data.id)(data);pending.delete(data.id);}
});
async function send(method,params={}){
 const id=++sequence;
 const reply=new Promise(resolve=>pending.set(id,resolve));
 socket.send(JSON.stringify({id,method,params}));
 const value=await reply;
 if(value.error)throw Error(method+' failed');
 return value.result;
}
async function page(expression){
 const value=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
 if(value.exceptionDetails)throw Error(value.exceptionDetails.exception?.description?.split('\n')[0]??'The renderer evaluation failed.');
 return value.result.value;
}
const exists=selector=>page('Boolean(document.querySelector('+JSON.stringify(selector)+'))');
const bridge=(key,args)=>page('window.orbitDesktop.entertainment('+JSON.stringify(key)+','+JSON.stringify(args??{})+')');
const click=label=>page(`(()=>{
 const label=${JSON.stringify(label)};
 const hit=[...document.querySelectorAll('button')].find(b=>(b.textContent.trim()===label||b.getAttribute('aria-label')===label)&&b.getClientRects().length);
 if(!hit)return false;hit.click();return true;
})()`);
const screen=name=>until(name+' screen',()=>exists('.orbit-desktop-shell[data-orbit-screen="'+name+'"]'));
const programStart=Date.now();
const qs=text=>JSON.stringify(text);
try{
 await send('Page.enable');await send('Runtime.enable');
 await until('Orbit shell',()=>exists('.orbit-desktop-shell'));
 const detectionMs=Date.now()-programStart;
 if(await exists('.orbit-shell-welcome[open]'))assert.ok(await click('Skip setup'));
 await until('setup close',async()=>!(await exists('.orbit-shell-welcome[open]')));
 const timings=[];
 for(let i=0;i<Number(process.env.ORBIT_TEST_NAVIGATION_PAIRS??10);i++){
  const before=performance.now();assert.ok(await click('Stream'));await screen('stream');
  const toStream=performance.now()-before;
  const returning=performance.now();assert.ok(await click('Music'));await screen('music');
  timings.push({toStream:Math.round(toStream),toMusic:Math.round(performance.now()-returning)});
 }
 const data={shellDetectionMs:detectionMs,transitions:timings};
 if(login){
  assert.ok(await click('Settings'));await screen('settings');
  assert.ok(await click('Plugins'));
  await until('plugin settings',()=>exists('.orbit-plugin-card'));
  assert.ok(await click('Enable Jellyfin'));
  await until('Jellyfin sign-in form',()=>exists('.orbit-plugin-form'));
  await page(`(()=>{
   const form=document.querySelector('.orbit-plugin-form');
   const data=${qs(login)};
   form.elements.name.value='Orbit test server';
   form.elements.server.value=data.server;
   form.elements.username.value=data.username;
   form.elements.password.value=data.password;
   form.requestSubmit();
  })()`);
  try{await until('connected Jellyfin',()=>exists('.orbit-plugin-connection'),13000);}
  catch(error){
   const reason=await page('document.querySelector(".orbit-plugins [role=status]")?.textContent');
   throw Error(reason||error.message);
  }
  const info=await bridge('plugins-list');
  assert.equal(info.connections.length,1);
  assert.ok(!JSON.stringify(info).includes(login.password));
  assert.ok(await click('Back to Music'));await screen('music');
  assert.ok(await click('Stream'));await screen('stream');
  assert.ok(await click('Media sources'));
  await until('media sources dialog',()=>exists('.orbit-plugin-dialog[open]'));
  const search=await page(`(()=>{
   const field=document.querySelector('.orbit-plugin-search input');
   const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
   setter.call(field,'Orbit Test Signal');field.dispatchEvent(new Event('input',{bubbles:true}));
   return true;
  })()`);
  assert.ok(search);
  await until('Search button',()=>click('Search'));
  await until('search result from fixture',()=>exists('.orbit-plugin-result-group'));
  assert.ok(await click('Orbit test server'));
  await until('video title page',()=>exists('.orbit-plugin-title-columns'));
  await until('title is ready for playback',()=>exists('.orbit-plugin-dialog .catalog-primary-play:not(:disabled)'));
  const screenshot=await send('Page.captureScreenshot',{format:'png'});
  writeFileSync(out+'/jellyfin-title.png',Buffer.from(screenshot.data,'base64'));
  const findPlayback=()=>bridge('native-player-state');
  assert.ok(await click('Play')||await click('Resume'));
  const direct=await until('Jellyfin video to advance',async()=>{
   const state=await findPlayback();
   return state?.sourceInfo?.label?.includes('Direct Play')&&state.position>1&&state;
  },22000);
  await bridge('native-player-command',{id:direct.id,action:'seek',value:55});
  await until('Jellyfin seeking',async()=>{
   const state=await findPlayback();
   return state?.id===direct.id&&state.position>54.5;
  });
  await bridge('native-player-command',{id:direct.id,action:'stop'});
  await until('native player stops',async()=>!(await findPlayback()));
  const connection=info.connections[0].id;
  const searchPage=await bridge('plugins-search',{request:crypto.randomUUID(),text:'Orbit Test Signal'});
  const key=searchPage[0].sources.find(source=>source.connection===connection).key;
  const resumed=await until('server resume update',async()=>{
   const item=await bridge('plugins-detail',{id:'orbit.jellyfin',key,connection,request:crypto.randomUUID()});
   return item.positionMs>50000&&item.positionMs;
  });
  await bridge('plugins-play',{id:'orbit.jellyfin',key,connection,method:'Transcode',positionMs:0,request:crypto.randomUUID()});
  const transcoded=await until('transcoded video to advance',async()=>{
   const state=await findPlayback();
   return state?.sourceInfo?.label?.includes('Transcoding')&&state.position>1&&state;
  },25000);
  await bridge('native-player-command',{id:transcoded.id,action:'stop'});
  await until('transcode player stops',async()=>!(await findPlayback()));
  await bridge('plugins-toggle',{id:'orbit.jellyfin',enabled:false,granted:[]});
  const after=await bridge('plugins-list');
  assert.equal(after.plugins.find(item=>item.manifest.id==='orbit.jellyfin').state,'disabled');
  await bridge('plugins-remove-connection',{connection});
  assert.equal((await bridge('plugins-list')).connections.length,0);
  Object.assign(data,{signIn:true,search:true,directVideo:true,seek:true,positionReportedMs:resumed,transcodedVideo:true,disable:true,remove:true});
  const iptv=process.env.ORBIT_TEST_IPTV_URL;
  if(iptv){
   assert.ok(await click('Media sources'));
   await until('media sources dialog',()=>exists('.orbit-plugin-dialog[open]'));
   assert.equal(await click('Live TV · Fixture channels'),false);
   assert.ok(await click('Close'));
   await bridge('plugins-toggle',{id:'orbit.iptv',enabled:true,granted:['configured-server','stream-origins','plugin-credentials']});
   const guide=process.env.ORBIT_TEST_XMLTV_URL;
   const model=await bridge('plugins-add-playlist',{name:'Fixture channels',source:iptv,guide});
   assert.equal(model.playlists.length,1);
   assert.ok(!JSON.stringify(model).includes(iptv));
   assert.ok(await click('Media sources'));
   await until('authorized Live TV group',()=>click('Live TV · Fixture channels'));
   await until('channel playlist',()=>click('All channels · folder'));
   await until('fixture channel',()=>click('Orbit test channel · channel'));
   if(guide)assert.ok(await until('current and next XMLTV programs',()=>page(`(()=>{
    const text=document.querySelector('.orbit-plugin-guide')?.textContent??'';
    return text.includes('Current fixture program')&&text.includes('Next fixture program');
   })()`)));
   await until('channel Play button',()=>click('Play'));
   const playing=await until('IPTV playback to advance',async()=>{
    const state=await findPlayback();
    return state?.sourceInfo?.label==='IPTV'&&state.position>0.5&&state;
   });
   await bridge('native-player-command',{id:playing.id,action:'stop'});
   await until('IPTV shutdown',async()=>!(await findPlayback()));
   await bridge('plugins-remove-playlist',{connection:model.playlists[0].id});
   data.iptvPlayback=true;
   data.xmltv=Boolean(guide);
  }
 }
 if(process.env.ORBIT_TEST_KODI_ENDPOINT){
  const server=process.env.ORBIT_TEST_KODI_ENDPOINT;
  const username=process.env.ORBIT_TEST_KODI_USERNAME;
  const password=process.env.ORBIT_TEST_KODI_PASSWORD;
  await bridge('plugins-toggle',{id:'orbit.kodi',enabled:true,granted:['configured-server','plugin-credentials','remote-control']});
  const saved=await bridge('plugins-connect-kodi',{server,username,password,name:'Isolated Kodi',request:crypto.randomUUID()});
  const connection=saved.kodi[0].id;
  assert.ok(await click('Stream'));await screen('stream');
  assert.ok(await click('Media sources'));
  await until('Kodi source',()=>click('Isolated Kodi'));
  await until('Kodi movies tab',()=>click('Movies · folder'));
  await until('Kodi fixture card',()=>click('Orbit Kodi Fixture · 2025 · movie'));
  await until('explicit remote playback',()=>click('Play on Kodi'));
  await until('remote playback acknowledgment',()=>page(`document.querySelector('.orbit-plugin-dialog [role=status]')?.textContent.includes('Playback request sent')`));
  const auth='Basic '+Buffer.from(username+':'+password).toString('base64');
  await until('Kodi video, independent of Orbit player',async()=>{
   const players=await fetch(server+'/jsonrpc',{method:'POST',redirect:'error',
    headers:{'Content-Type':'application/json',Authorization:auth},
    body:JSON.stringify({jsonrpc:'2.0',id:5,method:'Player.GetActivePlayers'})}).then(response=>response.json());
   return players.result?.some(player=>player.type==='video');
  });
  assert.ok(!(await bridge('native-player-state')));
  await bridge('plugins-remove-kodi',{connection});
  data.kodiRemotePlayback=true;
 }
 assert.equal(exceptions,0);
 writeFileSync(out+'/results.json',JSON.stringify(data,null,2));
 console.log(JSON.stringify(data));
}finally{socket.close();}
