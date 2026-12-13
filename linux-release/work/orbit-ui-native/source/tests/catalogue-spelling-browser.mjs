import assert from 'node:assert/strict';
import {execFileSync, spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';

// Use a verified candidate and a compatible, sanitized preview runtime.
// This patches a temporary copy at the resolver boundary, where it can observe
// the real renderer/IPC route without credentials, downloads or playback.
const [archive, installed, output, asarModule] = process.argv.slice(2, 6).map(value => path.resolve(value));
const before = process.argv.includes('--before');
assert.ok(archive && installed && output && asarModule, 'Supply archive, runtime, new output directory, and asar module');
assert.ok(!existsSync(output), 'Use a new output directory');
const archiveHash=()=>createHash('sha256').update(readFileSync(archive)).digest('hex');
const sha256=archiveHash();
const asar = createRequire(import.meta.url)(asarModule);
const workspace = mkdtempSync(path.join(tmpdir(), 'orbit-catalogue-qa-'));
const runtime = path.join(workspace, 'runtime');
const profile = path.join(workspace, 'profile');
const patch = path.join(workspace, 'patch');
const callsPath = path.join(output, 'ipc-events.jsonl');
const rendererPath = 'desktop-ui/assets/index-BGeYcVL2.js';
const searchInput = '#catalog-search-panel input[type="search"]';
const silo = {
 id:'qa-silo-tv', imdbId:'tt9973101', tmdbId:998801, title:'Silo',
 year:2023, type:'tv', external:true, genres:['Drama'], description:'Fixture series synopsis.',
};
const catalogue = [
 silo,
 {id:'qa-well-old',imdbId:'tt9973102',title:'Well Spring',year:1998,type:'movie',external:true},
 {id:'qa-well-new',imdbId:'tt9973103',title:'Well Spring',year:2022,type:'movie',external:true},
 {id:'qa-station',imdbId:'tt9973104',title:'Station 21',year:2016,type:'tv',external:true},
 {id:'qa-alias',imdbId:'tt9973105',title:'Tsuki Tabi',year:2012,type:'tv',external:true},
];
const seriesGuide = {
 seasons:[{number:1,name:'Season 1'},{number:2,name:'Season 2'}],
 episodes:[
  {season:1,episode:1,title:'Pilot',runtime:44},
  {season:2,episode:3,title:'The preceding episode',runtime:46},
  {season:2,episode:4,title:'The selected episode',runtime:47},
  {season:2,episode:5,title:'The following episode',runtime:46},
 ],
};
let child;
let exited;
let socket;

function onceReplace(source, anchor, replacement) {
 assert.equal(source.split(anchor).length, 2, 'Unexpected test anchor: ' + anchor);
 return source.replace(anchor, () => replacement);
}

async function until(label, probe) {
 for (let attempt=0;attempt<180;attempt++) {
  const result = await probe();
  if (result) return result;
  if (child?.exitCode!==null && child?.exitCode!==undefined) throw Error('Fixture runtime exited before ' + label);
  await delay(70);
 }
 throw Error('Timed out waiting for ' + label);
}

try {
 mkdirSync(output, {recursive:true});
 mkdirSync(profile);
 mkdirSync(patch);
 cpSync(installed, runtime, {recursive:true, filter:source => {
  const name = path.basename(source);
  return !/^app\.asar(?:$|[.](?:backup|before|pending))/.test(name) &&
   !/^orbit_orion_secret\./.test(name);
 }});
 const patchedMain = onceReplace(asar.extractFile(archive, 'personal-main.cjs').toString(),
  `ipcMain.handle('orbit-entertainment',async(event,action,args={})=>{`,
  `ipcMain.handle('orbit-entertainment',async(event,action,args={})=>{
   const fixtureLog = ${JSON.stringify(callsPath)};
   fs.appendFileSync(fixtureLog,JSON.stringify({action,id:args.id,season:args.season,episode:args.episode})+'\\n');
   if(action==='tv-details')return args.id===${JSON.stringify(silo.imdbId)}||
    args.id===${JSON.stringify(silo.id)}?${JSON.stringify(seriesGuide)}:null;
   if(['tmdb-titles','resolve-poster','refresh-poster','tv-poster','refresh-discovery'].includes(action))return false;
   if(action!=='torrent-play'&&/^(torrent-(?!cancel$)|torbox-download$|norbits-search$|catalog-links$|search-stream-feeds$|mpv-(?:auto|local|source|provider)$)/.test(action))
    throw Error('Fixture blocked an unexpected source action.');
  `);
 const instrumented = onceReplace(patchedMain, `try{return await torrentPlayer.play({title:item.series||item.title,`,
  `try{
   fs.appendFileSync(fixtureLog,JSON.stringify({action:'resolver-handoff',id:item.id,imdb:item.imdbId,type:item.type,
    title:item.series||item.title,year:item.year,season,episode})+'\\n');
   throw Error('No matching cached TorBox release was found for this title or episode.');
   return await torrentPlayer.play({title:item.series||item.title,`);
 writeFileSync(path.join(patch, 'personal-main.cjs'), instrumented);
 const repack = fileURLToPath(new URL('../repack.cjs', import.meta.url));
 const fixtureArchive = path.join(runtime, 'resources', 'app.asar');
 execFileSync(process.execPath,[repack,asarModule,archive,fixtureArchive,'personal-main.cjs'],
  {env:{...process.env,ORBIT_PATCH_ROOT:patch},stdio:'pipe'});
 assert.deepEqual(asar.extractFile(fixtureArchive,rendererPath),asar.extractFile(archive,rendererPath),
  'Runtime fixture must use the built renderer unchanged');

 const db = new DatabaseSync(path.join(profile, 'recommendations.sqlite'));
 try {
  db.exec('CREATE TABLE discovery(id TEXT PRIMARY KEY,data TEXT NOT NULL); CREATE TABLE discovery_config(key TEXT PRIMARY KEY,value INTEGER NOT NULL)');
  const insert = db.prepare('INSERT INTO discovery VALUES(?,?)');
  for (const entry of catalogue) insert.run(entry.id,JSON.stringify(entry));
  db.prepare("INSERT INTO discovery_config VALUES('updated',?)").run(Date.now());
 } finally {db.close();}
 const translatedTitles=new DatabaseSync(path.join(profile,'tmdb-titles.sqlite'));
 try {
  translatedTitles.exec('CREATE TABLE titles(id TEXT PRIMARY KEY,title TEXT,fetched INTEGER NOT NULL,poster TEXT,metadata TEXT)');
  translatedTitles.prepare('INSERT INTO titles (id,title,fetched) VALUES(?,?,?)').run('tt9973105','Moon Voyage',Date.now());
 } finally {translatedTitles.close();}

 child=spawn('xvfb-run',['-a','-s','-screen 0 1440x1000x24 -nolisten tcp',path.join(runtime,'orbit-media-linux'),
  '--ozone-platform=x11','--remote-debugging-port=0','--profile-dir='+profile],
  {env:{...process.env,XDG_CONFIG_HOME:path.join(workspace,'config'),XDG_DATA_HOME:path.join(workspace,'data')},
   detached:true,stdio:'ignore'});
 exited=once(child,'exit');
 const portFile=path.join(profile,'DevToolsActivePort');
 const port=await until('DevTools',()=>existsSync(portFile)&&readFileSync(portFile,'utf8').split('\n')[0]);
 const target=await until('Orbit renderer',async()=>(await (await fetch('http://127.0.0.1:'+port+'/json/list')).json())
  .find(page=>page.url.endsWith('/desktop-ui/index.html')));
 socket=new WebSocket(target.webSocketDebuggerUrl);
 await once(socket,'open');
 const callbacks=new Map();
 const remoteRequests=[];
 let seq=0;
 socket.addEventListener('message',event=>{
  const {id,result,error,method,params}=JSON.parse(event.data);
  if(method==='Network.requestWillBeSent'&&/^https?:/.test(params.request.url))remoteRequests.push(params.type);
  const callback=callbacks.get(id);
  if(!callback)return;
  callbacks.delete(id);
  clearTimeout(callback.timer);
  if(error)callback.reject(Error(error.message));
  else callback.resolve(result);
 });
 const cdp=(method,params={})=>new Promise((resolve,reject)=>{
  const id=++seq;
  const timer=setTimeout(()=>{callbacks.delete(id);reject(Error('Timed out on '+method))},5000);
  callbacks.set(id,{resolve,reject,timer});
  socket.send(JSON.stringify({id,method,params}));
 });
 const page=async expression=>{
  const result=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
  if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description??result.exceptionDetails.text);
  return result.result.value;
 };
 const shot=async name=>{
  const result=await cdp('Page.captureScreenshot',{format:'png'});
  writeFileSync(path.join(output,name+'.png'),Buffer.from(result.data,'base64'));
 };
 const click=selector=>until(selector,()=>page(`(()=>{
  const element=document.querySelector(${JSON.stringify(selector)});
  if(!element?.getClientRects().length||element.disabled)return false;
  element.click();return true;
 })()`));
 const clickLabel=label=>until(label,()=>page(`(()=>{
  const button=[...document.querySelectorAll('button')].find(item=>item.getClientRects().length&&!item.disabled&&
   (item.textContent.trim()===${JSON.stringify(label)}||item.getAttribute('aria-label')===${JSON.stringify(label)}));
  if(!button)return false;button.click();return true;
 })()`));
 const visibleText=text=>page(`document.body.innerText.includes(${JSON.stringify(text)})`);
 const checkSuggestionPlacement=async()=>{
  const placement=await page(`(()=>{
   const anchor=document.querySelector('#catalogue-spelling-anchor');
   if(!anchor)return null;
   const input=document.querySelector(${JSON.stringify(searchInput)}).getBoundingClientRect();
   const button=anchor.querySelector('.catalogue-suggestion')?.getBoundingClientRect();
   return button?{gap:button.top-input.bottom,count:document.querySelectorAll('.catalogue-suggestion').length}:false;
  })()`);
  if(placement===null)return;
  assert.ok(placement && placement.gap>=0 && placement.gap<=32,'Place spelling assistance directly beneath the field');
  assert.equal(placement.count,1);
 };
 const enter=async text=>{
  await until('catalogue search field',()=>page(`(()=>{
   const element=document.querySelector(${JSON.stringify(searchInput)});
   if(!element?.getClientRects().length)return false;
   element.focus();element.select();return true;
  })()`));
  if(text)await cdp('Input.insertText',{text});
  else {
   await cdp('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Backspace',code:'Backspace',windowsVirtualKeyCode:8});
   await cdp('Input.dispatchKeyEvent',{type:'keyUp',key:'Backspace',code:'Backspace',windowsVirtualKeyCode:8});
  }
  await until('typed search value',()=>page(`document.querySelector(${JSON.stringify(searchInput)})?.value===${JSON.stringify(text)}`));
 };
 const calls=()=>readFileSync(callsPath,'utf8').trim().split('\n').filter(Boolean).map(line=>JSON.parse(line));
 const sourceCalls=()=>calls().filter(row=>/^(resolver-handoff$|torrent-(?!cancel$)|torbox-download$|norbits-search$|catalog-links$|search-stream-feeds$|mpv-(?:auto|local|source|provider)$)/.test(row.action));
 const catalogueQueries=()=>calls().filter(row=>/^(?:catalogue|catalog|tmdb)-search$/.test(row.action));
 await cdp('Network.enable');
 await cdp('Emulation.setDeviceMetricsOverride',{width:1360,height:880,deviceScaleFactor:1,mobile:false});
 await clickLabel('Skip setup');
 await page(`window.dispatchEvent(new CustomEvent('orbit-desktop-navigate',{detail:'Movies'}));true`);
 await clickLabel('Open catalog search');
 const exactStarted=performance.now();
 await enter('Silo');
 await until('exact Silo title',()=>page(`Boolean(document.querySelector('#catalog-search-panel [data-media-id="${silo.id}"]'))`));
 assert.equal(await visibleText('Did you mean'),false);
 const exactObservedMs=Math.round(performance.now()-exactStarted);
 await shot('exact');
 const typoStarted=performance.now();
 await enter('Sillo');
 let typoObservedMs;
 if(before) {
  await until('baseline empty result',()=>visibleText('No matching titles.'));
  typoObservedMs=Math.round(performance.now()-typoStarted);
  await shot('typo');
  assert.deepEqual(sourceCalls(),[]);
 } else {
  await until('Silo suggestion',()=>visibleText('Did you mean Silo?'));
  typoObservedMs=Math.round(performance.now()-typoStarted);
  await checkSuggestionPlacement();
  await shot('typo');
  await cdp('Emulation.setDeviceMetricsOverride',{width:760,height:880,deviceScaleFactor:1,mobile:false});
  await checkSuggestionPlacement();
  await shot('typo-narrow');
  await cdp('Emulation.setDeviceMetricsOverride',{width:1360,height:880,deviceScaleFactor:1,mobile:false});
  await clickLabel('Did you mean Silo?');
  await until('Silo canonical details',()=>page(`document.querySelector('.center-details h1')?.textContent==='Silo'`));
  assert.deepEqual(sourceCalls(),[]);
  await clickLabel('Back to catalog');
  await until('original query on Back',()=>page(`document.querySelector(${JSON.stringify(searchInput)})?.value==='Sillo'`));
  await until('search focus on Back',()=>page(`document.activeElement?.matches(${JSON.stringify(searchInput+', .catalogue-suggestion')})`));
  await click('.catalogue-search-kinds button:last-child');
  await until('unmatched movie filter',()=>visibleText('No matching titles.'));
  assert.equal(await visibleText('Did you mean Silo?'),false);
  await click('.catalogue-search-kinds button:nth-child(2)');
  await until('series filter',()=>visibleText('Did you mean Silo?'));
  assert.deepEqual(sourceCalls(),[]);
  await click('.catalogue-search-kinds button:first-child');

  await enter('Siol');
  await until('transposed letters',()=>visibleText('Did you mean Silo?'));
  await enter('Well Springg');
  await until('distinct editions',async()=>await visibleText('Suggested titles')&&
   await visibleText('1998')&&await visibleText('2022')&&await visibleText('Movie'));
  await shot('suggested-editions');
  await enter('Well Springg (2022)');
  await until('year-restricted correction',()=>visibleText('Did you mean Well Spring?'));
  assert.equal(await visibleText('Did you mean Well Spring?') && await visibleText('1998'),false);
  await enter('Sa');
  await delay(420);
  assert.equal(await visibleText('Did you mean'),false);
  await enter('Stationn 29');
  await delay(420);
  assert.equal(await visibleText('Did you mean'),false);
  await enter('Tsuki Tabi');
  await until('known canonical alias',()=>page(`Boolean(document.querySelector('#catalog-search-panel [data-media-id="qa-alias"]'))`));
  assert.equal(await visibleText('Did you mean'),false);

  await enter('Sillo');
  await enter('Well Springg');
  await enter('');
  await delay(460);
  assert.equal(await visibleText('Did you mean'),false);
  assert.equal(await visibleText('Suggested titles'),false);
  assert.deepEqual(sourceCalls(),[]);
  assert.equal(catalogueQueries().length,0,'Search must be local on Linux');

  await enter('Sillo S02E09');
  await clickLabel('Did you mean Silo?');
  await until('unlisted episode target',()=>visibleText('Season 2 · Episode 9'));
  await until('fixture episode guide',()=>visibleText('The selected episode'));
  assert.equal(await page(`document.querySelector('.catalog-primary-play')?.disabled`),true);
  assert.deepEqual(sourceCalls(),[]);
  await clickLabel('Back to catalog');

  await page(`localStorage.setItem('orbit-autostream-progress',JSON.stringify({
   "${silo.imdbId}:2:4":{id:"${silo.imdbId}",season:2,episode:4,position:2820,duration:2820,completed:true,updated:Date.now()}
  }));true`);
  await enter('Sillo S02E04');
  await clickLabel('Did you mean Silo?');
  await until('explicit playback target',async()=>await visibleText('Season 2 · Episode 4')&&
   await page(`document.querySelector('.catalog-primary-play')?.disabled===false`));
  assert.deepEqual(sourceCalls(),[]);
  await click('.catalog-primary-play');
  await until('explicit Play handoff',()=>sourceCalls().some(row=>row.action==='resolver-handoff'));
  assert.deepEqual(sourceCalls(),[
   {action:'torrent-play',id:silo.id,season:2,episode:4},
   {action:'resolver-handoff',id:silo.id,imdb:silo.imdbId,type:'tv',title:'Silo',year:2023,season:2,episode:4},
  ]);
 }
 assert.equal(archiveHash(),sha256,'Input archive must stay identical during the runtime test');
 assert.deepEqual(remoteRequests,[],'Fixture title search must not make remote renderer requests');
 console.log(JSON.stringify({sha256,mode:before?'before':'candidate',catalogueQueries:catalogueQueries().length,
  rendererNetworkRequests:remoteRequests.length,exactObservedMs,typoObservedMs,
  sourceCalls:sourceCalls(),catalogueSnapshots:calls().filter(row=>row.action==='catalogue-snapshot').length},null,2));
} finally {
 socket?.close();
 if(child?.pid) {
  try {process.kill(-child.pid,'SIGTERM')} catch (error) {if(error.code!=='ESRCH')throw error}
 }
 if(exited)await exited;
 rmSync(workspace,{recursive:true,force:true});
}
