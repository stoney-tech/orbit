import assert from 'node:assert/strict';
import {createWriteStream,existsSync,mkdirSync,readFileSync,unlinkSync,writeFileSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {DatabaseSync} from 'node:sqlite';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';

const directory=process.argv[2]&&path.resolve(process.argv[2]);
if(!directory||!existsSync(path.join(directory,'app.asar')))throw Error('Usage: node tests/startup-browser.mjs <built-preview-directory> [--baseline]');
const baseline=process.argv.includes('--baseline');
const preview=fileURLToPath(new URL('../preview.sh',import.meta.url));
const profile=path.join(directory,'preview-profile');
if(existsSync(profile))throw Error('Use a fresh staging directory so the test cannot change an existing preview profile.');
const devtools=path.join(profile,'DevToolsActivePort');
const config=path.join(directory,'xdg-config');
mkdirSync(config,{recursive:true});
let current;

async function until(label,verify){
 for(let attempt=0;attempt<100;attempt++){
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
 });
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

const click=(page,scope,name)=>page.evaluate(`[...document.querySelectorAll(${JSON.stringify(scope)})].find(button=>button.textContent.trim()===${JSON.stringify(name)}).click()`);
const draft='orbit-native-setup-draft-v1';
const startup='orbit-native-startup-v1';
const last='orbit-native-last-section-v1';
const setup='.orbit-shell-welcome';
const welcomeOpen=`Boolean(document.querySelector('${setup}[open]'))`;
const step=(page,name)=>until(name,()=>page.evaluate(`document.querySelector('.orbit-welcome-progress')?.textContent.startsWith(${JSON.stringify(name+' ·')})`));
const choose=(page,scope,value)=>page.evaluate(`(()=>{
 const select=document.querySelector(${JSON.stringify(scope+' .orbit-startup-select select')});
 select.value=${JSON.stringify(value)};
 select.dispatchEvent(new Event('change',{bubbles:true}));
 return select.value;
})()`);
async function screenshot(page,name){
 const file=await page.command('Page.captureScreenshot',{format:'png'});
 writeFileSync(path.join(directory,name+'.png'),Buffer.from(file.data,'base64'));
}
async function general(page){
 await page.evaluate("window.dispatchEvent(new CustomEvent('orbit-desktop-navigate',{detail:'Settings'}))");
 await until('Settings',()=>page.evaluate('Boolean(document.querySelector(".orbit-shell-settings"))'));
 await click(page,'.settings-tabs button','General');
 await until('General settings',()=>page.evaluate("Boolean(document.querySelector('.orbit-shell-settings .launch-setting:not([hidden]) .orbit-startup-select'))"));
}
async function remember(page,destination){
 await general(page);
 assert.equal(await choose(page,'.orbit-shell-settings',destination),destination);
 await until('saved startup '+destination,()=>page.evaluate(`localStorage.getItem(${JSON.stringify(startup)})===${JSON.stringify(destination)}`));
}
async function restart() {await stop();return start();}
const screenIs=(page,screen)=>until(screen,()=>page.evaluate(`document.querySelector('.orbit-desktop-shell').dataset.orbitScreen===${JSON.stringify(screen)}`));
const activeTab=(page,tab)=>until(tab,()=>page.evaluate(`document.querySelector('.center-tabs [aria-current="page"]')?.getAttribute('aria-label')===${JSON.stringify(tab)}`));

function fixtureSound(){
 const rate=16000;
 const data=Buffer.alloc(44+rate*8*2);
 data.write('RIFF',0);data.writeUInt32LE(data.length-8,4);data.write('WAVEfmt ',8);
 data.writeUInt32LE(16,16);data.writeUInt16LE(1,20);data.writeUInt16LE(1,22);
 data.writeUInt32LE(rate,24);data.writeUInt32LE(rate*2,28);data.writeUInt16LE(2,32);data.writeUInt16LE(16,34);
 data.write('data',36);data.writeUInt32LE(data.length-44,40);
 for(let sample=0;sample<(data.length-44)/2;sample++){
  data.writeInt16LE(Math.round(Math.sin(sample*2*Math.PI*220/rate)*2000),44+sample*2);
 }
 const file=path.join(directory,'Orbit setup test sound.wav');
 writeFileSync(file,data);
 return file;
}

try {
 let page=await start();
 await until('startup welcome',()=>page.evaluate(welcomeOpen));
 await screenshot(page,'welcome');
 if(process.argv.includes('--glass')){
  await click(page,setup+' button','Skip setup');
  await screenIs(page,'music');
  await until('Chromium optics',()=>page.evaluate("document.documentElement.dataset.orbitGlass==='optical'"));
  const material=selector=>page.evaluate(`getComputedStyle(document.querySelector(${JSON.stringify(selector)})).backdropFilter`);
  assert.match(await material('.orbit-music-sidebar'),/url\("#orbit-lens-sidebar"\)/);
  assert.match(await material(baseline?'.orbit-blueprint-search button':'.orbit-library-search'),/url\("#orbit-lens-bar"\)/);
  await screenshot(page,'glass-music');
  await click(page,'.orbit-blueprint-links button','Stream');
  await screenIs(page,'stream');
  assert.match(await material('.catalog-header'),/url\("#orbit-lens-bar"\)/);
  await screenshot(page,'glass-stream');
  await page.command('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-transparency',value:'reduce'}]});
  await until('solid material',()=>page.evaluate("document.documentElement.dataset.orbitGlass==='solid'"));
  assert.equal(await material('.catalog-header'),'none');
  await screenshot(page,'glass-solid');
  assert.deepEqual(page.exceptions,[]);
  console.log('Packaged Linux loaded its optical sidebar, search and Stream header and switched to solid glass on the accessibility preference.');
 }else if(process.argv.includes('--settings-audit')){
  await click(page,setup+' button','Skip setup');
  await general(page);
  for(const [width,height] of [[1440,974],[900,650],[640,720]]){
   await page.command('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
   const sections=await page.evaluate("[...document.querySelectorAll('.orbit-shell-settings .settings-tabs button')].map(button=>button.textContent.trim())");
   assert.deepEqual(sections,['General','Appearance & RGB','Playback','Visualizers','Library','Synchronization',
    'Storage & backups','Providers','Plugins','Connections','Controller','Account','About']);
   for(const name of sections){
    await click(page,'.orbit-shell-settings .settings-tabs button',name);
    await until(name,()=>page.evaluate(`document.querySelector('.orbit-shell-settings .settings-tabs [aria-pressed=true]')?.textContent.trim()===${JSON.stringify(name)}`));
    await sleep(180);
    const audit=await page.evaluate(`(()=>{
     const main=document.querySelector('.orbit-shell-settings');
     const visible=selector=>[...main.querySelectorAll(selector)].filter(el=>el.getClientRects().length);
     return {controls:visible('input,select,button,a[href]').length, headings:visible('h1,h2,h3').map(el=>el.textContent),
      overflow:document.documentElement.scrollWidth>innerWidth,
      outside:visible('*').filter(el=>el.getBoundingClientRect().right>innerWidth+2&&
       !el.closest('.settings-tabs')).slice(0,8).map(el=>[el.tagName,el.className,Math.round(el.getBoundingClientRect().right)])};
    })()`);
    assert.ok(audit.controls>sections.length+1,name+' contains its own controls');
    if(name==='About'){
     const links=await page.evaluate("[...document.querySelectorAll('.orbit-settings-controls a')].map(link=>link.getAttribute('href'))");
     assert.deepEqual(links,['mailto:support@orbitmedia.app','https://buymeacoffee.com/stoney420']);
    }
    await screenshot(page,'settings-'+width+'-'+name.toLowerCase().replace(/[^a-z]+/g,'-'));
    console.log(JSON.stringify({width,name,...audit}));
    if(process.argv.includes('--check-layout'))assert.equal(audit.overflow,false,name+' fits '+width);
   }
  }
  await remember(page,'Library');
  if(process.argv.includes('--check-layout')){
   await click(page,'.orbit-shell-settings .settings-tabs button','Appearance & RGB');
   await until('accent controls',()=>page.evaluate('Boolean(document.querySelector(".orbit-theme-swatches button"))'));
   await click(page,'.orbit-theme-swatches button','Emerald');
   await until('emerald applies to theme',()=>page.evaluate(
    "document.documentElement.style.getPropertyValue('--liquid-primary').trim().toLowerCase()==='#57efd0'"));
   await click(page,'.orbit-theme-options button','Light');
   await until('light theme selected',()=>page.evaluate("document.documentElement.dataset.liquid==='light'"));
   await screenshot(page,'settings-light-theme');
   await click(page,'.orbit-shell-settings .settings-tabs button','General');
   await click(page,'.orbit-shell-settings .settings-tabs button','Appearance & RGB');
   await until('appearance persisted',()=>page.evaluate(
    "document.querySelector('.orbit-theme-options [aria-pressed=true]')?.textContent==='Light'&&document.querySelector('.orbit-theme-swatches [aria-pressed=true]')?.textContent==='Emerald'"));
  }
  assert.deepEqual(page.exceptions,[]);
  console.log('Settings audit passed.');
 }else if(process.argv.includes('--tv-mode')){
  await click(page,setup+' button','Skip setup');
  await general(page);
  await click(page,'.orbit-shell-settings .settings-tabs button','Playback');
  const selectTv=`(()=>{
   const label=[...document.querySelectorAll('.orbit-shell-settings label')]
    .find(label=>label.firstChild?.textContent.trim()==='Interface mode'&&label.querySelector('select'));
   const select=label?.querySelector('select');
   if(!select)return false;
   select.value='tv';
   select.dispatchEvent(new Event('change',{bubbles:true}));
   return true;
  })()`;
  await until('TV Mode selector',()=>page.evaluate(selectTv));
  await until('TV Mode layout',()=>page.evaluate("document.body.dataset.orbitInterfaceMode==='tv'"));
  assert.deepEqual(page.exceptions,[]);
  page=await restart();
  await screenIs(page,'music');
  await until('TV Mode restored after restart',()=>page.evaluate("document.body.dataset.orbitInterfaceMode==='tv'"));
  await until('Music navigation',()=>page.evaluate("document.querySelectorAll('.orbit-music-sidebar .nav').length>=5"));
  const heights=await page.evaluate(`
   [...document.querySelectorAll('.orbit-music-sidebar .nav')].map(button=>button.getBoundingClientRect().height)
  `);
  console.log('TV Mode navigation heights in CSS pixels',heights);
  assert.ok(heights.every(height=>height>=52),'Each Music destination uses its TV touch target');
  await screenshot(page,'tv-mode');
  await click(page,'.orbit-music-sidebar .orbit-blueprint-links button','Stream');
  await screenIs(page,'stream');
  assert.equal(await page.evaluate("document.body.dataset.orbitInterfaceMode"),'tv');
  assert.deepEqual(page.exceptions,[]);
  console.log('TV Mode persisted after restart and retained its larger navigation through Music and Stream.');
 }else if(baseline){
  await click(page,setup+' button','Skip setup');
  await general(page);
  const options=await page.evaluate("[...document.querySelector('.orbit-shell-settings .orbit-startup-select select').options].map(item=>item.value)");
  assert.deepEqual(options,['Music','Stream']);
  await screenshot(page,'general-settings');
  console.log('Baseline: first launch popup and only Music and Stream destinations.');
 }else {
  assert.equal(await page.evaluate("document.querySelector('.orbit-welcome-brand img').naturalWidth > 0"),true);
  assert.equal(await choose(page,setup,'Movies'),'Movies');
  await click(page,setup+' button','Continue');
  await step(page,'Appearance');
  await screenshot(page,'appearance');
  await click(page,setup+' button','Continue');
  await step(page,'Library');
  await screenshot(page,'music-library-setup');
  assert.equal(await page.evaluate("Array.from(document.querySelectorAll('.orbit-welcome-content button')).some(button=>button.textContent==='Add music folder')"),true);
  await page.command('Emulation.setDeviceMetricsOverride',{width:660,height:500,deviceScaleFactor:2,mobile:false});
  await until('narrow high-DPI viewport',()=>page.evaluate('innerWidth===660 && innerHeight===500 && devicePixelRatio===2'));
  const bounds=await page.evaluate(`(()=>{
   const dialog=document.querySelector('.orbit-shell-welcome').getBoundingClientRect();
   const action=document.querySelector('.orbit-welcome-next').getBoundingClientRect();
   return {width:innerWidth,height:innerHeight,right:dialog.right,top:dialog.top,bottom:dialog.bottom,actionBottom:action.bottom};
  })()`);
  assert.ok(bounds.right<=bounds.width&&bounds.top>=0&&bounds.actionBottom<=bounds.height,JSON.stringify(bounds));
  await screenshot(page,'music-library-setup-narrow-hidpi');
  page=await restart();
  await step(page,'Library');
  assert.equal(await page.evaluate(`JSON.parse(localStorage.getItem('${draft}')).destination`),'Movies');
  for(const [label,image] of [['Providers','providers'],['Storage','storage'],['Playback','playback'],['Controller','controller'],['Ready','summary']]){
   await click(page,setup+' button','Continue');
   await step(page,label);
   if(label==='Storage')await until('the local storage picker',()=>page.evaluate("Boolean(document.querySelector('.orbit-welcome-storage button'))"));
   if(label==='Ready')await until('the configuration summary',()=>page.evaluate("document.querySelector('.orbit-welcome-summary')?.getAttribute('aria-busy')==='false'"));
   await screenshot(page,image);
  }
  await click(page,setup+' button','Finish setup');
  await screenIs(page,'stream');
  await activeTab(page,'Movies');
  assert.equal(await page.evaluate(`localStorage.getItem('${startup}')`),'Movies');
  assert.equal(await page.evaluate(`localStorage.getItem('${draft}')`),null);

  await general(page);
  await screenshot(page,'general-settings');
  assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.orbit-shell-settings .orbit-startup-select option')].map(option=>option.value)"),
   ['Library','Stream','Movies','TV Shows','Watchlist','Last visited','Now Playing']);
  await click(page,'.orbit-shell-settings button','Run setup again');
  await step(page,'Welcome');
  assert.equal(await page.evaluate("document.querySelector('.orbit-shell-welcome select').value"),'Movies');
  await click(page,setup+' button','Skip setup');
  await screenIs(page,'settings');
  assert.equal(await page.evaluate(welcomeOpen),false);

  await stop();
  const discovery=new DatabaseSync(path.join(profile,'recommendations.sqlite'));
  const title={id:'tt9912341',type:'movie',title:'Orbit Watchlist test',external:true,year:2024,genres:['Drama']};
  try {discovery.prepare('INSERT INTO watch_later(id,added,data) VALUES(?,?,?)').run(title.id,Date.now(),JSON.stringify(title));}
  finally {discovery.close();}
  page=await start();

  for(const [destination,screen,tab] of [
   ['Library','music'],['Stream','stream','Catalogue'],['Movies','stream','Movies'],
   ['TV Shows','stream','TV Shows'],['Watchlist','stream','Watchlist'],
  ]){
   await remember(page,destination);
   page=await restart();
   await screenIs(page,screen);
   if(tab)await activeTab(page,tab);
   if(destination==='Library'){
    await until('Music library',()=>page.evaluate("Boolean(document.querySelector('.orbit-library-header'))"));
    assert.equal(await page.evaluate("Boolean(document.querySelector('.orbit-blueprint-home'))"),false);
   }
   if(screen==='stream')assert.equal(await page.evaluate("Boolean(document.querySelector('.catalog-header [aria-label=Home]'))"),false);
   if(destination==='Watchlist'){
    await until('a saved title outside the catalogue',()=>page.evaluate("document.querySelector('.orbit-desktop-watchlist .center-poster')?.textContent.includes('Orbit Watchlist test')"));
    await screenshot(page,'watchlist');
    await page.evaluate(`(()=>{
     const field=document.querySelector('.orbit-desktop-watchlist input');
     Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,'nonmatching');
     field.dispatchEvent(new Event('input',{bubbles:true}));
    })()`);
    await until('filtered Watchlist',()=>page.evaluate("document.querySelector('.orbit-desktop-watchlist [role=status]')?.textContent.includes('No saved titles')"));
   }
   assert.equal(await page.evaluate(welcomeOpen),false);
   assert.equal(await page.evaluate('Array.from(document.querySelectorAll("audio")).every(player=>player.paused)'),true);
   assert.deepEqual(page.exceptions,[]);
   console.log('Verified the '+destination+' destination through full process restart.');
  }

  await remember(page,'Last visited');
  await page.evaluate("document.querySelector('.orbit-shell-settings-header button').click()");
  await screenIs(page,'stream');
  await page.evaluate(`document.querySelector('.catalog-header [aria-label="TV Shows"]').click()`);
  await until('last visited TV destination',()=>page.evaluate(`localStorage.getItem('${last}')==="TV Shows"`));
  page=await restart();
  await activeTab(page,'TV Shows');
  console.log('Verified the actual last-visited Stream tab through a full process restart.');

  await remember(page,'Now Playing');
  page=await restart();
  await screenIs(page,'music');
  await until('Music library when there is no saved track',()=>page.evaluate("Boolean(document.querySelector('.orbit-library-header'))"));
  assert.equal(await page.evaluate("Boolean(document.querySelector('.now-playing:popover-open'))"),false);
  const sound=fixtureSound();
  await page.evaluate(`window.orbitDesktop.library('import-dropped',{paths:[${JSON.stringify(sound)}]})`);
  await page.evaluate("window.dispatchEvent(new Event('orbit-library-change'))");
  const track=await until('indexed local audio',()=>page.evaluate("fetch('/api/library').then(r=>r.json()).then(tracks=>tracks.find(item=>item.title.includes('Orbit setup test sound')))"));
  await page.evaluate(`localStorage.setItem('pocket-last',JSON.stringify({id:${JSON.stringify(track.id)}}))`);
  page=await restart();
  await until('paused Now Playing presentation',()=>page.evaluate("document.querySelector('.now-playing:popover-open .now-info h2')?.textContent.includes('Orbit setup test sound')"));
  assert.equal(await page.evaluate('document.querySelector("audio").paused && document.querySelector("audio").currentTime===0'),true);
  await screenshot(page,'now-playing-paused');
  await page.evaluate(`document.querySelector('.now-playing .large-transport [aria-label="Play"]')?.click()`);
  await until('real playback after explicit Play',()=>page.evaluate('document.querySelector("audio").currentTime>0.1'));
  assert.deepEqual(page.exceptions,[]);
  console.log('Verified missing-track fallback, actual local import, paused Now Playing on restart, and explicit playback.');
  await page.evaluate(`localStorage.setItem('${startup}','Music')`);
  page=await restart();
  await screenIs(page,'music');
  await until('legacy Music startup migrated to Library',()=>page.evaluate("Boolean(document.querySelector('.orbit-library-header'))"));
  assert.equal(await page.evaluate("Boolean(document.querySelector('.orbit-blueprint-home'))"),false);
  await page.evaluate(`localStorage.removeItem('${startup}');localStorage.setItem('orbit-center-enabled','true');localStorage.setItem('orbit-center-recent','Stream');`);
  page=await restart();
  await screenIs(page,'music');
  assert.equal(await page.evaluate(welcomeOpen),false);
  console.log('Verified the existing profile skips the first-launch wizard.');
  console.log('Verified native setup, setup draft persistence, General rerun and all startup destinations.');
 }
}finally {await stop();}
