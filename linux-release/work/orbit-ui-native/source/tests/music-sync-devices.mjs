import assert from 'node:assert/strict';
import {execFileSync, spawn} from 'node:child_process';
import {readFileSync, writeFileSync, mkdirSync, existsSync, createWriteStream} from 'node:fs';
import {once} from 'node:events';
import {setTimeout as sleep} from 'node:timers/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const stage=path.resolve(process.argv[2]||'');
const serial=process.argv[3];
const adb=path.resolve(process.argv[4]||'');
assert(existsSync(path.join(stage,'app.asar'))&&serial&&existsSync(adb),'Pass the desktop release, tablet serial, and adb path.');
const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const profile=path.join(stage,'preview-profile');
assert(!existsSync(profile),'Run this test with a fresh desktop staging directory.');
const fixture=path.join(stage,'music-fixtures');
mkdirSync(fixture,{recursive:true});
const first=path.join(fixture,'Orbit QA First.mp3');
const second=path.join(fixture,'Orbit QA Added.mp3');
for(const [frequency,file] of [[440,first],[550,second]]){
 execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','sine=frequency='+frequency+':duration=3','-y',file]);
}
const app='com.example.orbittv';
const remote=(args,options={})=>execFileSync(adb,['-s',serial,...args],{...options,encoding:'utf8',stdio:['pipe','pipe','pipe']});
async function wait(label,check,seconds=22){
 const end=Date.now()+seconds*1000;
 while(Date.now()<end){
  const result=await check().catch(()=>null);
  if(result)return result;
  await sleep(150);
 }
 throw Error('Timed out waiting for '+label);
}
const desktop=spawn('xvfb-run',['-a','-s','-screen 0 1440x1000x24 -nolisten tcp','bash',path.join(root,'preview.sh'),'--remote-debugging-port=0'],
 {env:{...process.env,ORBIT_NATIVE_RELEASE:stage,XDG_CONFIG_HOME:path.join(stage,'xdg-config')},detached:true,stdio:['ignore','pipe','pipe']});
const desktopLog=createWriteStream(path.join(stage,'desktop.log'));
desktop.stdout.pipe(desktopLog,{end:false});
desktop.stderr.pipe(desktopLog,{end:false});
let ws;
let android;
let evaluate;
try{
 const port=await wait('desktop debug port',async()=>readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split('\n')[0]);
 const target=await wait('desktop renderer',async()=> (await(await fetch('http://127.0.0.1:'+port+'/json/list')).json())
  .find(page=>page.url.endsWith('/desktop-ui/index.html')));
 ws=new WebSocket(target.webSocketDebuggerUrl);
 await once(ws,'open');
 let next=0;
 const work=new Map();
 ws.addEventListener('message',event=>{
  const message=JSON.parse(event.data);
  if(!work.has(message.id))return;
  const done=work.get(message.id);
  work.delete(message.id);
  done(message);
 });
 async function command(method,params={}){
  const id=++next;
  const result=await Promise.race([new Promise(resolve=>{work.set(id,resolve);ws.send(JSON.stringify({id,method,params}));}),
   sleep(15_000).then(()=>{throw Error('Desktop request timed out');})]);
  if(result.error)throw Error(result.error.message);
  return result.result;
 }
 evaluate=async expression=>{
  const result=await command('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
  if(result.exceptionDetails)throw Error('Desktop control failed.');
  return result.result.value;
 };
 await wait('desktop app',async()=>evaluate('Boolean(window.orbitDesktop && document.querySelector(".orbit-desktop-shell"))'));
 await evaluate("[...document.querySelectorAll('.orbit-shell-welcome button')].find(button=>button.textContent.trim()==='Skip setup')?.click()");
 await sleep(350);
 await evaluate("window.dispatchEvent(new CustomEvent('orbit-desktop-navigate',{detail:'Sources'}))");
 await wait('Music Sync settings',async()=>evaluate('Boolean(document.querySelector("#orbit-music-sync-heading"))'));
 const section='document.querySelector("#orbit-music-sync-heading").parentElement';
 const click=label=>evaluate('[...'+section+'.querySelectorAll("button")].find(view=>view.textContent.trim()==='+JSON.stringify(label)+').click()');
 await wait('Music Sync toggle',async()=>evaluate(section+'.textContent.includes("Turn on Music Sync")'));
 await click('Turn on Music Sync');
 await wait('HTTPS sync server',async()=>evaluate(section+'.textContent.includes("Turn off Music Sync")'));
 await click('Pair a tablet');
 const pairing=await wait('pairing details',async()=>evaluate('document.querySelector("#orbit-music-pairing-code")?.value'));
 assert(pairing.startsWith('orbit-music://pair?'));
 const importFile=filename=>evaluate('window.orbitDesktop.library("import-dropped",{paths:['+JSON.stringify(filename)+']})');
 assert.equal((await importFile(first)).added,1);
 remote(['shell','-T','run-as',app,'sh','-c',"'cat > cache/orbit-fixture-music-pair'"],{input:pairing});
 // Remove the short-lived code from the renderer before capturing it.
 await evaluate("window.dispatchEvent(new CustomEvent('orbit-desktop-navigate',{detail:'Music'}))");
 await evaluate("window.dispatchEvent(new CustomEvent('orbit-desktop-navigate',{detail:'Sources'}))");
 await wait('Music Sync panel frame',async()=>evaluate('Boolean(document.querySelector("#orbit-music-sync-heading"))'));
 await evaluate('document.querySelector("#orbit-music-sync-heading").scrollIntoView()');
 const frame=await command('Page.captureScreenshot',{format:'png'});
 writeFileSync(path.join(stage,'desktop-music-sync.png'),Buffer.from(frame.data,'base64'));

 android=spawn(adb,['-s',serial,'shell','am','instrument','-w','-e','allowFixture','yes','-e','phase','music-sync',
  app+'.test/'+app+'.DirectProviderDeviceTest'],{stdio:['ignore','pipe','pipe']});
 const exit=once(android,'exit');
 let log='';
 android.stdout.on('data',data=>{log+=data;process.stdout.write(data);});
 android.stderr.on('data',data=>{log+=data;});
 const marker=file=>{try{return remote(['shell','run-as',app,'cat','cache/'+file]);}catch{return '';}}
 await wait('initial tablet save and automatic watcher',async()=>{
  if(log.includes('FAIL'))throw Error('Tablet test failed before automatic check.');
  return marker('orbit-fixture-music-ready');
 },40);
 assert.equal((await importFile(second)).added,1);
 await wait('automatic copy on tablet',async()=>marker('orbit-fixture-music-offline'),40);
 const stopped=await evaluate('window.orbitDesktop.library("music-sync",{action:"disable"})');
 assert.equal(stopped.running,false);
 remote(['shell','-T','run-as',app,'sh','-c',"'cat > cache/orbit-fixture-music-shutdown'"],{input:'stopped'});
 await Promise.race([exit,sleep(40_000).then(()=>{throw Error('Tablet test did not finish.');})]);
 writeFileSync(path.join(stage,'tablet-music-sync.log'),log);
 assert.match(log,/\bPASS\b/);
 assert.doesNotMatch(log,/\bFAIL\b/);
 console.log('PASS: desktop settings, LAN pairing, import event, scheduled checks and offline playback.');
}finally{
 if(android?.exitCode==null)android?.kill();
 if(evaluate)await evaluate('window.orbitDesktop.library("music-sync",{action:"disable"})').catch(()=>{});
 ws?.close();
 try{process.kill(-desktop.pid,'SIGTERM');}catch{}
 desktopLog.end();
}
