import assert from 'node:assert/strict';
import {createWriteStream,existsSync,mkdirSync,readFileSync,unlinkSync,writeFileSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {DatabaseSync} from 'node:sqlite';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';

const directory=process.argv[2]&&path.resolve(process.argv[2]);
if(!directory||!existsSync(path.join(directory,'app.asar')))throw Error('Usage: node tests/continue-watching-browser.mjs <built-preview-directory> [--expect-near-end-regression]');
const baseline=process.argv.includes('--expect-near-end-regression');
const inlineSeries=process.argv.includes('--inline-series');
const preview=fileURLToPath(new URL('../preview.sh',import.meta.url));
const profile=path.join(directory,'preview-profile');
if(existsSync(profile))throw Error('Use a fresh staging directory so the test cannot change an existing preview profile.');
const devtools=path.join(profile,'DevToolsActivePort');
const config=path.join(directory,'xdg-config');
mkdirSync(config,{recursive:true});
mkdirSync(profile,{recursive:true});
let current;

async function until(label,verify,attempts=100){
 for(let attempt=0;attempt<attempts;attempt++){
  try {const result=await verify();if(result)return result;}
  catch(error){if(error instanceof assert.AssertionError)throw error;}
  await sleep(75);
 }
 throw Error('Timed out waiting for '+label);
}

async function connect(address){
 const socket=new WebSocket(address);
 await once(socket,'open');
 let sequence=0;
 const requests=new Map();
 const exceptions=[];
 socket.addEventListener('message',event=>{
  const message=JSON.parse(event.data);
  if(message.method==='Runtime.exceptionThrown')exceptions.push(message.params.exceptionDetails.exception?.description??message.params.exceptionDetails.text);
  const request=requests.get(message.id);
  if(!request)return;
  requests.delete(message.id);
  clearTimeout(request.timer);
  if(message.error)request.reject(Error(message.error.message));
  else request.resolve(message.result);
 });
 function command(method,params={}){
  return new Promise((resolve,reject)=>{
   const id=++sequence;
   const timer=setTimeout(()=>{requests.delete(id);reject(Error('Timed out on '+method));},5000);
   requests.set(id,{resolve,reject,timer});
   socket.send(JSON.stringify({id,method,params}));
  });
 }
 async function evaluate(expression){
  const result=await command('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
  if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description??result.exceptionDetails.text);
  return result.result.value;
 }
 return {command,evaluate,exceptions,close:()=>socket.close()};
}

async function start(){
 if(existsSync(devtools))unlinkSync(devtools);
 const log=createWriteStream(path.join(directory,'restart.log'),{flags:'a'});
 const child=spawn('xvfb-run',['-a','-s','-screen 0 1440x1024x24 -nolisten tcp','bash',preview,'--remote-debugging-port=0'],
  {env:{...process.env,ORBIT_NATIVE_RELEASE:directory,XDG_CONFIG_HOME:config},detached:true,stdio:['ignore','pipe','pipe']});
 let exited=false;
 const exit=once(child,'exit').then(([code])=>{exited=true;log.end();return code;});
 child.stdout.pipe(log,{end:false});
 child.stderr.pipe(log,{end:false});
 current={child,exit};
 const port=await until('a fresh debug port',()=>{
  if(exited)throw new assert.AssertionError({message:'Orbit exited during launch. Check restart.log.'});
  return existsSync(devtools)&&readFileSync(devtools,'utf8').split('\n')[0];
 },220);
 const endpoint='http://127.0.0.1:'+port;
 const target=await until('the Orbit renderer',async()=>{
  const pages=await(await fetch(endpoint+'/json/list')).json();
  return pages.find(page=>page.url.endsWith('/desktop-ui/index.html'));
 });
 const browser=await(await fetch(endpoint+'/json/version')).json();
 const page=await connect(target.webSocketDebuggerUrl);
 current={child,exit,page,browser};
 await page.command('Runtime.enable');
 await until('the application shell',()=>page.evaluate('Boolean(document.querySelector(".orbit-desktop-shell"))'));
 return page;
}

async function stop(){
 if(!current)return;
 const run=current;
 current=null;
 if(run.browser){
  const browser=await connect(run.browser.webSocketDebuggerUrl);
  // Browser.close may close the socket before sending a reply.
  void browser.command('Browser.close').catch(()=>{});
  if(await Promise.race([run.exit.then(()=>true),sleep(2200).then(()=>false)])){
   browser.close();run.page.close();return;
  }
  browser.close();
 }
 try {process.kill(-run.child.pid,'SIGTERM')} catch {}
 run.page?.close();
 await run.exit;
}

const series='tt9900001',movie='tt9900002',alias='fixture-provider:series';
const key='orbit-autostream-progress';
const now=Date.now()-180000;
const synopsis='An isolated coastal station loses contact with its supply ship. The crew follows the last radio signal while a storm closes in.';
const titles=[
 {id:series,imdbId:series,title:'The Orbit Test Series',year:2024,type:'tv',description:synopsis},
 {id:alias,imdbId:series,title:'The Orbit Test Series (Alternate Catalogue)',year:2024,type:'tv',description:synopsis},
 {id:movie,imdbId:movie,title:'The Orbit Test Movie',year:2024,type:'movie'},
];
const episodes=[
 {season:1,episode:1,title:'First episode'},
 {season:1,episode:2,title:'Second episode'},
 {season:2,episode:1,title:'Season two'},
];
const guide={episodeImages:true,episodes,...(inlineSeries?{seasons:[
 {number:0,name:'Specials'},{number:1,name:'Season 1'},{number:2,name:'Season 2: The return'},
]}:{})};
const initial={
 [series+':1:1']:{id:series,season:1,episode:1,position:22,duration:100,updated:now+100,completed:false},
 [series+':1:2']:{id:series,season:1,episode:2,position:41,duration:100,updated:now+400,completed:false},
 [movie+':0:0']:{id:movie,season:0,episode:0,position:100,duration:100,updated:now+300,completed:true},
};
const sourceId=alias+':2:1';
const database=new DatabaseSync(path.join(profile,'recommendations.sqlite'));
try{
 database.exec(`CREATE TABLE discovery(id TEXT PRIMARY KEY,data TEXT NOT NULL);
 CREATE TABLE discovery_config(key TEXT PRIMARY KEY,value INTEGER NOT NULL);
 CREATE TABLE stream_sources(id TEXT PRIMARY KEY,title_id TEXT NOT NULL,title TEXT NOT NULL,kind TEXT NOT NULL,url TEXT NOT NULL,
 season INTEGER NOT NULL,episode INTEGER NOT NULL,position REAL DEFAULT 0,duration REAL DEFAULT 0,updated INTEGER DEFAULT 0)`);
 for(const title of titles)database.prepare('INSERT INTO discovery VALUES(?,?)').run(title.id,JSON.stringify(title));
 database.prepare("INSERT INTO discovery_config VALUES('updated',?)").run(Date.now());
 database.prepare('INSERT INTO stream_sources VALUES(?,?,?,?,?,?,?,?,?,?)')
  .run(sourceId,alias,titles[1].title,'video','https://orbit-fixture.invalid/test.mp4',2,1,18,100,now+200);
}finally{database.close();}
const artwork=new DatabaseSync(path.join(profile,'catalog-artwork.sqlite'));
try{
 artwork.exec(`CREATE TABLE tv_details(id TEXT PRIMARY KEY,data TEXT NOT NULL,fetched INTEGER NOT NULL);
 CREATE TABLE tv_catalog_poster(id TEXT PRIMARY KEY,poster TEXT,fetched INTEGER NOT NULL);
 CREATE TABLE online_posters(id TEXT PRIMARY KEY,poster TEXT,source TEXT,fetched INTEGER NOT NULL)`);
 artwork.prepare('INSERT INTO tv_details VALUES(?,?,?)').run(series,JSON.stringify(guide),Date.now());
 artwork.prepare('INSERT INTO tv_catalog_poster VALUES(?,?,?)').run(series,null,Date.now());
 artwork.prepare('INSERT INTO online_posters VALUES(?,?,?,?)').run(movie,null,'fixture',Date.now());
}finally{artwork.close();}

const row="Array.from(document.querySelectorAll('.center-row')).find(section=>section.querySelector('h2')?.textContent==='Continue Watching')";
const copy=`Array.from((${row})?.querySelectorAll('.center-poster')??[]).map(button=>({
 title:button.querySelector('strong')?.textContent, episode:button.querySelector('small')?.textContent,
 progress:button.querySelector('progress')?.value
}))`;
const rows=page=>page.evaluate(copy);
const one=(page,value,progress)=>until('one expected Continue Watching card',async()=>{
 const cards=await rows(page);
 return cards.length===1&&cards[0].episode.includes(value)&&(progress===undefined||cards[0].progress===progress)&&cards[0];
});
const record=(page,id,values)=>page.evaluate(`(()=>{
 const history=JSON.parse(localStorage.getItem(${JSON.stringify(key)}));Object.assign(history[${JSON.stringify(id)}],${JSON.stringify(values)});
 localStorage.setItem(${JSON.stringify(key)},JSON.stringify(history));window.dispatchEvent(new Event('orbit-library-change'));
})()`);
const dismiss=async page=>{
 await page.evaluate(`(${row}).querySelector('.center-poster').click()`);
 await until('Continue Watching details',()=>page.evaluate("Boolean(document.querySelector('.catalog-detail-back'))"));
 if(process.argv.includes('--check-title-layout')){
  await screenshot(page,'desktop-title-details');
  const layout=await page.evaluate(`(()=>{
   const copy=document.querySelector('.catalog-detail-copy'),actions=document.querySelector('.catalog-detail-actions'),
    art=document.querySelector('.center-detail-poster');
   return Boolean(copy?.querySelector('h1') && copy.innerText.includes(${JSON.stringify(synopsis)})
    && actions.getBoundingClientRect().right <= copy.getBoundingClientRect().left
    && copy.getBoundingClientRect().right <= art.getBoundingClientRect().left);
  })()`);
  assert.equal(layout,true,'title and synopsis are centered between the original actions and artwork columns');
 }
 if(process.argv.includes('--stress-seasons')){
  await page.evaluate("document.querySelector('[aria-controls=catalog-seasons][aria-expanded=false]')?.click()");
  await until('provider season labels',()=>page.evaluate(`document.querySelector('select[aria-label=Season]')?.options.length===${inlineSeries?3:2}`));
  const previous=await page.evaluate("document.querySelector('.catalog-episode-target').textContent");
  if(inlineSeries){
   await screenshot(page,'linux-series-inline-wide');
   assert.equal(await page.evaluate(`(()=>{
    const panel=document.querySelector('#catalog-seasons'),hero=document.querySelector('.center-detail-hero');
    return getComputedStyle(panel).position!=='fixed'&&panel.getBoundingClientRect().top>=hero.getBoundingClientRect().bottom;
   })()`),true);
   assert.equal(await page.evaluate(`Array.from(document.querySelector('select[aria-label=Season]').options).map(option=>option.text).join('|')`),
    'Specials|Season 1|Season 2: The return');
  }
  await page.evaluate("window.__orbitSeriesTitle=document.querySelector('.catalog-detail-copy h1');true");
  const started=performance.now();
  for(let index=0;index<50;index++){
   const target=index%2+1;
   await page.evaluate(`(()=>{
    const control=document.querySelector('select[aria-label=Season]');
    control.value='${target}';
    control.dispatchEvent(new Event('change',{bubbles:true}));
   })()`);
   await until('season episodes switch in place',()=>page.evaluate(`(()=>{
    const panel=document.querySelector('#catalog-seasons');
    return window.__orbitSeriesTitle===document.querySelector('.catalog-detail-copy h1')&&
     panel.querySelector('select').value==='${target}'&&
     panel.textContent.includes(${JSON.stringify(target===1?'First episode':'Season two')})&&
     !panel.textContent.includes(${JSON.stringify(target===2?'First episode':'Season two')});
   })()`));
  }
  assert.equal(await page.evaluate("document.querySelector('.catalog-episode-target').textContent"),previous);
  if(inlineSeries){
   await page.command('Emulation.setDeviceMetricsOverride',{width:740,height:800,deviceScaleFactor:1,mobile:false});
   await page.evaluate("document.documentElement.style.fontSize='125%';true");
   await until('season picker scrolls into the narrow viewport',()=>page.evaluate(`(()=>{
    const panel=document.querySelector('#catalog-seasons'),select=panel.querySelector('select');
    panel.scrollIntoView({block:'start',behavior:'instant'});
    const bounds=select.getBoundingClientRect();
    return bounds.top>=0&&bounds.bottom<=innerHeight;
   })()`));
   assert.equal(await page.evaluate(`(()=>{
    const panel=document.querySelector('#catalog-seasons').getBoundingClientRect();
    const dropdown=document.querySelector('select[aria-label=Season]').getBoundingClientRect();
    return dropdown.width>0&&panel.left>=0&&panel.right<=innerWidth&&dropdown.right<=innerWidth;
   })()`),true);
   await screenshot(page,'linux-series-inline-narrow');
   await page.evaluate("document.documentElement.style.removeProperty('font-size');true");
   await page.command('Emulation.clearDeviceMetricsOverride');
  }
  console.log('PASS 50 cached season selections changed the episodes without rebuilding the title',Math.round(performance.now()-started),'ms');
 }

 await page.evaluate("Array.from(document.querySelectorAll('.catalog-title-actions button')).find(button=>button.textContent==='Remove from Continue Watching').click()");
 await page.evaluate("document.querySelector('.catalog-detail-back').click()");
 await until('Continue Watching removed',async()=>!(await rows(page)).length);
};
async function screenshot(page,name){
 const file=await page.command('Page.captureScreenshot',{format:'png'});
 writeFileSync(path.join(directory,name+'.png'),Buffer.from(file.data,'base64'));
}
try{
 let page=await start();
 await until('setup chooser',()=>page.evaluate("Boolean(document.querySelector('.orbit-shell-welcome[open] select'))"));
 await page.evaluate(`(()=>{
  localStorage.setItem(${JSON.stringify(key)},${JSON.stringify(JSON.stringify(initial))});
  const setup=document.querySelector('.orbit-shell-welcome[open]');
  const destination=setup.querySelector('select');
  destination.value='Stream';
  destination.dispatchEvent(new Event('change',{bubbles:true}));
 })()`);
 await page.evaluate("Array.from(document.querySelectorAll('.orbit-shell-welcome button')).find(button=>button.textContent.trim()==='Skip setup').click()");
 await until('setup closed after Stream selection',()=>page.evaluate("!document.querySelector('.orbit-shell-welcome[open]') && Boolean(document.querySelector('.center-catalog'))"));
 await stop();page=await start();
 assert.equal(await page.evaluate("Boolean(document.querySelector('.orbit-shell-welcome[open]'))"),false);
 const base=await one(page,'S1 · E2');
 assert.equal(base.progress,41);
 console.log('Grouped two local history episodes and an alternate catalogue source by verified IMDb ID. Completed movie hidden.');
 await page.evaluate(`window.orbitDesktop.entertainment('stream-progress',{id:${JSON.stringify(sourceId)},position:25,duration:100})`);
 await page.evaluate("window.dispatchEvent(new Event('orbit-library-change'))");
 const active=await one(page,'S2 · E1');
 assert.equal(active.progress,25);
 console.log('New activity on an alternate provider became the single card without deleting either individual episode.');
 await dismiss(page);
 await stop();page=await start();
 await until('saved dismissal',()=>page.evaluate("Boolean(document.querySelector('.center-catalog'))"));
 assert.equal((await rows(page)).length,0);
 const restore=Date.now()+1000;
 await record(page,series+':1:2',{position:40,updated:restore});
 assert.equal((await one(page,'S1 · E2')).progress,40);
 console.log('Dismissal persisted across process restart, and a newer backward position restored the correct episode.');
 await record(page,series+':1:2',{position:99.5,updated:restore+500});
 if(baseline){
  const missed=await one(page,'Up next');
  assert.match(missed.episode,/S2 · E1/);
  await screenshot(page,'near-end-baseline');
  console.log('Reproduced native bug: explicit incomplete episode at 99.5 seconds of 100 advanced to Season 2 Episode 1.');
 }else{
  const paused=await one(page,'S1 · E2',99.5);
  assert.equal(paused.progress,99.5);
  assert.doesNotMatch(paused.episode,/Up next/);
  const readsGlobalAccent=await page.evaluate(`(()=>{
   localStorage.setItem('orbit-global-rgb-v1',JSON.stringify({mode:'static',color:'#c77ef0',brightness:100,speed:1}));
   window.dispatchEvent(new Event('orbit-rgb-change'));
   const progress=(${row}).querySelector('progress');
   const root=document.documentElement;
   const color=root.style.getPropertyValue('--orbit-live-accent');
   const probe=document.createElement('span');
   probe.style.color=color;
   root.appendChild(probe);
   const actual=getComputedStyle(progress).accentColor;
   const expected=getComputedStyle(probe).color;
   probe.remove();
   return Boolean(color)&&actual===expected;
  })()`);
  assert.equal(readsGlobalAccent,true);
  await screenshot(page,'near-end-resumable');
  console.log('Explicit incomplete position at 99.5/100 seconds keeps Season 1 Episode 2 resumable.');
 }
 await record(page,series+':1:2',{position:100,completed:true,updated:restore+900});
 const next=await one(page,'Up next');
 assert.match(next.episode,/S2 · E1/);
 await screenshot(page,'verified-next-season');
 const history=await page.evaluate(`JSON.parse(localStorage.getItem(${JSON.stringify(key)}))`);
 assert.deepEqual(Object.keys(history).sort(),Object.keys(initial).sort());
 assert.deepEqual(history[series+':1:1'],initial[series+':1:1']);
 assert.equal(history[series+':1:2'].completed,true);
 assert.deepEqual(page.exceptions,[]);
 console.log('Recorded completion advances across a verified season boundary. Both episode histories and completed movie history remain.');
}finally{await stop();}
