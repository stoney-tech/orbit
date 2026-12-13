/**
 * Run against a built Orbit preview on ORBIT_MUSIC_PREVIEW.
 * ORBIT_MUSIC_PREVIEW=http://127.0.0.1:4168 xvfb-run -a electron --no-proxy-server --ozone-platform=x11 --disable-gpu scripts/music-workspace-browser.test.cjs
 * Set ORBIT_MUSIC_SCREENSHOTS to keep visual verification captures.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const {app,BrowserWindow} = require('electron');

const base = process.env.ORBIT_MUSIC_PREVIEW || 'http://127.0.0.1:4168';
const output = process.env.ORBIT_MUSIC_SCREENSHOTS;
const profile = fs.mkdtempSync(path.join(os.tmpdir(),'orbit-music-browser-'));
app.setPath('userData',profile);
app.setPath('sessionData',profile);
app.commandLine.appendSwitch('autoplay-policy','no-user-gesture-required');
const pause = milliseconds => new Promise(resolve=>setTimeout(resolve,milliseconds));
const rows = [
 ['alpine','Alpine Tides','Field Notes','Waterlines','#294062','#83bdb4'],
 ['across','Across the Horizon With a Longer Title Than the Entire Screen','Field Notes','Waterlines','#262941','#7dbbda'],
 ['north','Northbound','Paper Cities','Quiet Roads','#30253d','#c87f6d'],
 ['ember','Ember Light','Field Notes','Warm Static','#352b26','#db9f70'],
 ['blue','Blue Hour','Paper Cities','Blue Hour','#182b4c','#8ca8c1'],
];
const audioDuration = 90;
const audioSampleRate = 8000;
const tracks = rows.map(([id,title,artist,album],index)=>({
 id,title,artist,album,duration:audioDuration,size:44+audioSampleRate*audioDuration*2,mime:'audio/wav',trackNumber:index+1,artwork:'/fixture-art/'+id,
}));

function sampleWave() {
 const rate = audioSampleRate;
 const frames = rate*audioDuration;
 const data = Buffer.alloc(44+frames*2);
 data.write('RIFF');data.writeUInt32LE(data.length-8,4);data.write('WAVEfmt ',8);
 data.writeUInt32LE(16,16);data.writeUInt16LE(1,20);data.writeUInt16LE(1,22);
 data.writeUInt32LE(rate,24);data.writeUInt32LE(rate*2,28);data.writeUInt16LE(2,32);data.writeUInt16LE(16,34);
 data.write('data',36);data.writeUInt32LE(frames*2,40);
 for(let frame=0;frame<frames;frame++) data.writeInt16LE(Math.round(450*Math.sin(frame*2*Math.PI*220/rate)),44+frame*2);
 return data;
}

function fixtureServer() {
 const audio = sampleWave();
 return http.createServer(async (request,response)=>{
  const url = new URL(request.url,'http://127.0.0.1');
  const reply = (body,type='application/json',status=200,headers={})=>{
   response.writeHead(status,{'Content-Type':type,...headers});
   response.end(body);
  };
  try {
   if(url.pathname==='/api/library')return reply(JSON.stringify(tracks));
   if(url.pathname==='/api/account')return reply('{"user":null}');
   if(url.pathname==='/api/listens')return reply('{}');
   if(url.pathname==='/api/search')return reply('{"results":[]}');
   if(url.pathname.startsWith('/api/audio/')) {
    const match=/^bytes=(\d+)-(\d+)?$/.exec(request.headers.range??'');
    const start=match?Number(match[1]):0,end=match?.[2]?Math.min(Number(match[2]),audio.length-1):audio.length-1;
    const headers={'Accept-Ranges':'bytes','Content-Length':end-start+1,...(match?{'Content-Range':`bytes ${start}-${end}/${audio.length}`}:{})};
    return reply(audio.subarray(start,end+1),'audio/wav',match?206:200,headers);
   }
   if(url.pathname.startsWith('/fixture-art/')) {
    const row = rows.find(item=>item[0]===url.pathname.split('/').at(-1));
    if(!row)return reply('', 'text/plain',404);
    return reply(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 300">
     <defs><linearGradient id="s" x2="1" y2="1" gradientUnits="objectBoundingBox">
      <stop stop-color="${row[4]}"/><stop offset="1" stop-color="${row[5]}"/>
     </linearGradient></defs><path fill="url(#s)" d="M0 0h300v300H0z"/>
     <circle fill="#fff" opacity=".38" cx="222" cy="96" r="33"/>
     <path fill="#101722" opacity=".68" d="M-10 225l92-131 65 82 53-64 124 119v85H-10z"/>
     <path fill="#101722" opacity=".45" d="M-10 207l97 27 55-31 59 27 123-36v122H-10z"/>
    </svg>`,'image/svg+xml');
   }
   const {host,connection,...requestHeaders}=request.headers;
   const upstream = await fetch(new URL(request.url,base),{headers:requestHeaders,redirect:'manual'});
   const body = Buffer.from(await upstream.arrayBuffer());
   const headers = Object.fromEntries(upstream.headers);
   delete headers['content-encoding'];
   delete headers['content-length'];
   delete headers['transfer-encoding'];
   response.writeHead(upstream.status,headers);
   response.end(body);
  } catch(error) {
   reply(String(error),'text/plain',502);
  }
 });
}

async function run() {
 const server=fixtureServer();
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const window=new BrowserWindow({width:1320,height:930,show:process.env.ORBIT_MUSIC_VISUALS==='1'});
 const debug=window.webContents.debugger;
 debug.attach('1.3');
 window.webContents.on('console-message',details=>{
  if(details.level==='error')console.error(details.message);
 });
 const origin='http://127.0.0.1:'+server.address().port;
 const js=code=>window.webContents.executeJavaScript(code,true);
 const find=(selector,label)=>`[...document.querySelectorAll(${JSON.stringify(selector)})].find(element=>element.textContent.trim()===${JSON.stringify(label)} && element.getClientRects().length)`;
 const shows=async expression=>{
  for(let attempt=0;attempt<100;attempt++){if(await js(`Boolean(${expression})`))return;await pause(55);}
  console.error(await js(`({
   filter:document.querySelector('.music-library-search input')?.value,
   heading:document.querySelector('.music-library-title h1')?.textContent,
   rowCount:document.querySelectorAll('.music-track-row').length,
   limitedRows:[...document.querySelectorAll('.music-track-title strong')].slice(0,6).map(row=>row.textContent),
   background:window.fixtureBackdrop&&{
    mediaReduced:matchMedia('(prefers-reduced-motion: reduce)').matches,
    moving:document.documentElement.dataset.orbitRgbMoving,
    animation:window.fixtureAnimation?.playState,
    css:getComputedStyle(window.fixtureBackdrop.querySelector('.orbit-background-scene')).animation,
   }
  })`));
  throw Error('Missing browser state: '+expression);
 };
 const click=async selector=>{
  await shows(`Boolean(document.querySelector(${JSON.stringify(selector)}))`);
  await js(`document.querySelector(${JSON.stringify(selector)}).click();true;`);
 };
 const clickText=async (selector,label)=>{
  await shows(`Boolean(${find(selector,label)})`);
  await js(`${find(selector,label)}.click();true;`);
 };
 const value=async(selector,text)=>{
  await js(`(() => {
   const input=document.querySelector(${JSON.stringify(selector)});
   input.focus();
   input.select();
   return true;
  })()`);
  if(text)await debug.sendCommand('Input.insertText',{text});
  else for(const type of ['keyDown','keyUp'])await debug.sendCommand('Input.dispatchKeyEvent',{type,key:'Backspace',code:'Backspace',windowsVirtualKeyCode:8});
 };
 const size=(width,height,mobile=false)=>debug.sendCommand('Emulation.setDeviceMetricsOverride',{width,height,mobile,deviceScaleFactor:1});
 const screenshot=async name=>{
  if(!output)return;
  fs.mkdirSync(output,{recursive:true});
  const shot=await debug.sendCommand('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
  fs.writeFileSync(path.join(output,name+'.png'),Buffer.from(shot.data,'base64'));
 };
 async function checkContinuousVisuals() {
  await size(1366,900);
  await shows('document.querySelector(".orbit-app-background")?.getAnimations({subtree:true}).some(animation=>animation.animationName==="orbit-background-drift")');
  await js(`window.fixtureAudio=document.querySelector("audio");
   window.fixtureSource=fixtureAudio.currentSrc;
   window.fixtureBackdrop=document.querySelector(".orbit-app-background");
   window.fixtureAnimation=fixtureBackdrop.getAnimations({subtree:true}).find(animation=>animation.animationName==="orbit-background-drift");
   window.fixtureTime=fixtureAnimation.currentTime;
   localStorage.setItem("orbit-visualizer","terrain");
   window.dispatchEvent(new Event("orbit-visualizer-change"));
   true;`);
  await clickText('.music-hero-actions button','Visualize');
  await shows('localStorage.getItem("orbit-visualizer")==="xbox" && document.querySelector(".now-playing canvas[data-visualizer=xbox]")?.width > 300');
  assert.deepEqual(await js('[...document.querySelectorAll(".now-playing select option")].slice(0,3).map(option=>option.textContent)'),
   ['Xbox','Oscilloscope','Falling Lines']);
  await screenshot('visualizer-xbox-desktop');
  async function mode(value) {
   await js(`(() => {
    const control=document.querySelector('.now-playing [aria-label="Visualizer style"]');
    control.value=${JSON.stringify(value)};
    control.dispatchEvent(new Event('change',{bubbles:true}));
    return true;
   })()`);
   await shows(`document.querySelector(".now-playing canvas[data-visualizer=${value}]")?.width > 200`);
   assert.equal(await js('document.querySelector("audio") === fixtureAudio && !fixtureAudio.paused && fixtureAudio.currentSrc===fixtureSource'),true);
  }
  await mode('oscilloscope');
  const waveform=await js('document.querySelector(".now-playing canvas").toDataURL()');
  await pause(180);
  assert.notEqual(await js('document.querySelector(".now-playing canvas").toDataURL()'),waveform,'Real audio waveform redraws');
  await screenshot('visualizer-oscilloscope-desktop');
  await mode('lines');
  await debug.sendCommand('Performance.enable');
  const elapsedTaskSeconds=async()=> (await debug.sendCommand('Performance.getMetrics')).metrics.find(metric=>metric.name==='TaskDuration')?.value;
  const before=await elapsedTaskSeconds();
  const performanceSample=await js(`new Promise(resolve=>{
   const start=performance.now();let frames=0;
   function next(now){frames++;if(now-start<450)requestAnimationFrame(next);
    else resolve({frames,elapsed:Math.round(now-start)});}
   requestAnimationFrame(next);
  })`);
  const after=await elapsedTaskSeconds();
  console.log('Falling Lines renderer sample (software Chromium):',performanceSample,
   'renderer task time ms:',Math.round((after-before)*1000));
  await size(390,844,true);
  await shows('document.querySelector(".now-playing canvas")?.clientWidth===390');
  assert.equal(await js('document.documentElement.scrollWidth<=innerWidth'),true);
  await screenshot('visualizer-falling-lines-mobile');
  await size(2560,1080);
  await js('document.querySelector(".now-playing").requestFullscreen().then(()=>true)');
  await shows(`Boolean(document.fullscreenElement) &&
   Math.abs(document.querySelector(".now-playing canvas").clientWidth-document.fullscreenElement.clientWidth)<3 &&
   Math.abs(document.querySelector(".now-playing canvas").clientHeight-document.fullscreenElement.clientHeight)<3`);
  await js('document.exitFullscreen().then(()=>true)');
  await click('[aria-label="Back to music"]');
  await size(390,844,true);
  await clickText('.music-topbar .music-mode-switch a','Stream');
  await shows('location.pathname==="/stream" && document.querySelector(".web-stream-header")');
  assert.equal(await js('fixtureBackdrop===document.querySelector(".orbit-app-background")&&fixtureAnimation.currentTime>fixtureTime&&!fixtureAudio.paused'),true);
  await clickText('.stream-mode-switch a','Music');
  await shows('location.pathname==="/music" && document.querySelector(".music-home")?.getClientRects().length');
  assert.equal(await js('fixtureAudio===document.querySelector("audio")&&fixtureAudio.currentSrc===fixtureSource&&!fixtureAudio.paused'),true);
  await js(`localStorage.setItem("orbit-global-rgb-v1",JSON.stringify({mode:"cycle",color:"#65e7c5",brightness:80,speed:1.5}));
   window.dispatchEvent(new Event("orbit-rgb-change"));true;`);
  await shows('document.documentElement.dataset.orbitRgb==="active"');
  const tint=await js('document.documentElement.style.getPropertyValue("--orbit-live-accent")');
  await pause(220);
  assert.notEqual(await js('document.documentElement.style.getPropertyValue("--orbit-live-accent")'),tint);
  await debug.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  await shows('fixtureAnimation.playState==="paused" && !document.documentElement.dataset.orbitRgbMoving');
  const reduced=await js('({time:fixtureAnimation.currentTime,tint:document.documentElement.style.getPropertyValue("--orbit-live-accent")})');
  await pause(220);
  assert.deepEqual(await js('({time:fixtureAnimation.currentTime,tint:document.documentElement.style.getPropertyValue("--orbit-live-accent")})'),reduced);
  await debug.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});
  await shows('fixtureAnimation.playState==="running"');
  window.hide();
  await shows('document.hidden && fixtureAnimation.playState==="paused"');
  window.show();
  await shows('!document.hidden && fixtureAnimation.playState==="running"');
  console.log('Passed the three visualizers, saved mode migration, continuous music and backdrop, fullscreen dimensions, and shared RGB/reduced motion.');
 }
 try {
  await window.loadURL(origin+'/music?view=library');
  await shows('[...document.querySelectorAll(".music-track-row")].some(row=>row.textContent.includes("Across the Horizon"))');
  await shows('document.querySelector(".music-library-title h1")?.textContent==="Your library"');
  assert.equal(await js('document.querySelector("audio").paused'),true);
  await value('[aria-label="Filter this collection"]','Alpine Tides');
  await shows('document.querySelectorAll(".music-track-row").length===1 && document.querySelector(".music-track-row")?.textContent.includes("Alpine Tides")');
  await clickText('.music-library-tabs button','Albums');
  await clickText('.music-library-tabs button','Songs');
  assert.equal(await js('document.querySelector(\'[aria-label="Filter this collection"]\').value'),'Alpine Tides');
  await value('[aria-label="Filter this collection"]','');
  await click('[aria-label="Favorite Alpine Tides"]');
  await shows('document.querySelector(\'[aria-label="Favorite Alpine Tides"]\')?.getAttribute("aria-pressed")==="true"');
  await js(`[...document.querySelectorAll('.music-track-title')].find(button=>button.textContent.includes('Across the Horizon')).click();true;`);
  await shows('!document.querySelector("audio").paused && document.querySelector("audio").currentTime>0');
  const record=await js('document.querySelector(".mini-title strong").textContent');
  assert.match(record,/Across the Horizon/);
  await click('[aria-label="Open queue"]');
  await shows('document.querySelector(".music-queue-current")?.textContent.includes("Across the Horizon")');
  await click('[aria-label="Move Alpine Tides down"]');
  await shows('!document.querySelector(".music-queue-list li strong")?.textContent.includes("Alpine Tides")');
  await click('[aria-label="Remove Ember Light from queue"]');
  assert.equal(await js('document.querySelector(".music-queue-list").textContent.includes("Ember Light")'),false);
  await click('[aria-label="Close queue"]');
  await clickText('.music-sidebar-sections button','Albums');
  await shows('document.querySelector(".music-collection-grid")?.textContent.includes("Waterlines")');
  await js(`[...document.querySelectorAll('.music-cover-card')].find(button=>button.textContent.includes('Waterlines')).click();true;`);
  await shows('document.querySelector(".music-library-title h1")?.textContent==="Waterlines"');
  await shows('document.querySelectorAll(".music-track-row").length===2');
  await screenshot('after-music-album-desktop');
  await click('.music-back-action');
  await shows('document.querySelector(".music-library-title h1")?.textContent==="Albums"');
  await clickText('.music-sidebar-sections button','Library');
  for(const title of ['Alpine Tides','Northbound','Ember Light']){
   await js(`[...document.querySelectorAll('.music-track-title')].find(button=>button.textContent.includes(${JSON.stringify(title)})).click();true;`);
   await shows(`document.querySelector(".mini-title strong")?.textContent===${JSON.stringify(title)} && !document.querySelector("audio").paused`);
  }
  await js(`[...document.querySelectorAll('.music-track-title')].find(button=>button.textContent.includes('Across the Horizon')).click();true;`);
  await shows('document.querySelector(".mini-title strong")?.textContent.includes("Across the Horizon") && !document.querySelector("audio").paused');
  await clickText('.music-sidebar-sections button','Home');
  await shows('document.querySelector(".music-cover-row")?.textContent.includes("Across the Horizon")');
  assert.equal(await js('document.querySelector("audio").paused'),false);
  await screenshot('after-music-desktop');
  await click('[aria-label="Expand player"]');
  await shows('Boolean(document.querySelector(".now-playing .now-artwork .art"))');
  const artwork = await js(`document.querySelector(".now-playing .now-artwork .art").getBoundingClientRect().toJSON()`);
  assert.ok(artwork.width > 150 && Math.abs(artwork.width-artwork.height) < 1, 'Now Playing uses a square artwork frame');
  await screenshot('after-music-now-playing');
  await click('.now-playing .play-main');
  await shows('document.querySelector("audio").paused');
  await js(`document.querySelector('.now-playing [aria-label="Song position"]').focus();true;`);
  await debug.sendCommand('Input.dispatchKeyEvent',{type:'keyDown',key:'Home',code:'Home',windowsVirtualKeyCode:36});
  await debug.sendCommand('Input.dispatchKeyEvent',{type:'keyDown',key:'PageUp',code:'PageUp',windowsVirtualKeyCode:33});
  await shows('document.querySelector("audio").currentTime>=8 && document.querySelector("audio").currentTime<=10');
  await shows('parseFloat(document.querySelector(".now-playing .scrubber input").style.getPropertyValue("--music-range-fill"))>9');
  await click('.now-playing .play-main');
  await shows('!document.querySelector("audio").paused');
  await click('[aria-label="Player options"]');
  await shows('document.querySelector(".anchored-action-menu button")?.textContent.includes("Fullscreen") || [...document.querySelectorAll(".anchored-action-menu button")].some(button=>button.textContent==="Add to playlist")');
  await debug.sendCommand('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  await shows('!document.querySelector(".anchored-action-menu")');
  await clickText('.music-player-actions button','Queue');
  await shows('document.querySelector(".music-queue-current")?.textContent.includes("Across the Horizon")');
  await click('[aria-label="Close queue"]');
  await click('[aria-label="Back to music"]');
  if(process.env.ORBIT_MUSIC_VISUALS==='1') await checkContinuousVisuals();
  await size(390,844,true);
  await shows('getComputedStyle(document.querySelector(".music-mobile-nav")).display==="grid"');
  await screenshot('after-music-mobile');
  for(const width of [390,320]){
   await size(width,844,true);
   assert.equal(await js('document.documentElement.scrollWidth<=innerWidth'),true,'Page does not overflow horizontally');
   assert.equal(await js(`(() => {
    const nav=document.querySelector('.music-mobile-nav').getBoundingClientRect();
    const player=document.querySelector('.player-bar').getBoundingClientRect();
    return Math.abs(nav.top-player.bottom)<2;
   })()`),true,'Mini player is immediately above the dock');
   assert.equal(await js(`(() => {
    const brand=document.querySelector('.music-topbar .music-identity').getBoundingClientRect();
    const mode=document.querySelector('.music-topbar .music-mode-switch').getBoundingClientRect();
    const account=document.querySelector('.music-topbar .account-button').getBoundingClientRect();
    const desktopSearch=document.querySelector('.music-global-search');
    return brand.right<=mode.left && mode.right<=account.left && desktopSearch.getClientRects().length===0;
   })()`),true, 'Brand, workspace switch and profile fit the mobile header');
  }
  await clickText('.music-mobile-nav button','Search');
  await value('[aria-label="Search songs or artists"]','Ember');
  await shows('Boolean(document.querySelector(\'[aria-label="Play Ember Light from your music"]\'))');
  await click('[aria-label="Close search"]');
  await clickText('.music-mobile-nav button','Search');
  assert.equal(await js('document.querySelector(\'[aria-label="Search songs or artists"]\').value'),'Ember');
  await click('[aria-label="Close search"]');
  await clickText('.music-mobile-nav button','Library');
  await shows('document.querySelector(\'.music-mobile-nav [aria-current="page"]\').textContent.trim()==="Library"');
  await clickText('.music-library-tabs button','Playlists');
  await clickText('.music-library-tools button','New playlist');
  await value('input[placeholder="Late-night drives"]','Verification mix');
  await clickText('[aria-label="Create playlist"] button','Create playlist');
  await shows('document.querySelector(".music-library-title h1")?.textContent==="Verification mix"');
  await clickText('.music-mobile-nav button','Home');
  await shows('document.querySelector(".music-playlist-summary button")?.textContent.includes("Verification mix")');
  assert.equal(await js('document.querySelector("audio").paused'),false);
  await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>{window.scrollTo(0,document.documentElement.scrollHeight);resolve(true);})))');
  await shows('document.querySelector(".music-playlist-summary button")?.getBoundingClientRect().bottom < document.querySelector(".music-playback-region").getBoundingClientRect().top');
  await screenshot('after-music-mobile-playlists');
  if(process.env.ORBIT_MUSIC_REFERENCE==='1'&&output){
   await js(`window.referenceSavedTheme=localStorage.getItem("orbit-liquid-theme-v1");
    window.referenceSavedRgb=localStorage.getItem("orbit-global-rgb-v1");
    localStorage.setItem("orbit-liquid-theme-v1",JSON.stringify({name:"Emerald",scheme:"dark",colors:{
     primary:"#66e8c3",secondary:"#63bdd1",background:"#091315",background2:"#101e20",panel:"#182527",
     controls:"#f4fbf9",text:"#f4f8f7",muted:"#b6c5c7",glow:"#66e8c3",progress:"#66e8c3",slider:"#66e8c3"
    }}));
    localStorage.setItem("orbit-global-rgb-v1",JSON.stringify({mode:"off"}));
    window.dispatchEvent(new Event("orbit-liquid-change"));
    window.dispatchEvent(new Event("orbit-rgb-change"));true;`);
   await size(1478,1029);
   await js('window.scrollTo(0,0);true;');
   await pause(240);
   await screenshot('approved-layout-desktop');
   await size(390,962,true);
   await js('window.scrollTo(0,0);true;');
   await pause(220);
   await screenshot('approved-layout-mobile');
   await click('[aria-label="Open now playing"]');
   await screenshot('approved-layout-mobile-now-playing');
   await click('[aria-label="Back to music"]');
   await js(`for (const [key,saved] of [['orbit-liquid-theme-v1',referenceSavedTheme],['orbit-global-rgb-v1',referenceSavedRgb]]) {
     if(saved===null)localStorage.removeItem(key);
     else localStorage.setItem(key,saved);
    }
    window.dispatchEvent(new Event("orbit-liquid-change"));
    window.dispatchEvent(new Event("orbit-rgb-change"));true;`);
  }
  await size(1280,720);
  await js('document.documentElement.dataset.orbitInterface="tv";window.scrollTo(0,0);true;');
  await screenshot('after-music-tv');
  await js('const audio=document.querySelector("audio");audio.pause();audio.currentTime=12.5;true;');
  await shows('!document.querySelector("audio").seeking && document.querySelector("audio").currentTime>=12.5');
  await shows('document.querySelector(".desktop-transport .scrubber span")?.textContent==="0:12"');
  await window.loadURL(origin+'/stream');
  await window.loadURL(origin+'/music');
  await shows('document.querySelector(".mini-title strong")?.textContent.includes("Across the Horizon")');
  assert.equal(await js('document.querySelector("audio").paused && !document.querySelector("audio").getAttribute("src")'),true);
  await shows('document.querySelector(".desktop-transport .scrubber span")?.textContent==="0:12"');
  await click('.desktop-transport .play-main');
  await shows('!document.querySelector("audio").paused && !document.querySelector("audio").seeking && document.querySelector("audio").currentTime>=12.5');
  console.log('Passed music layout, local search, album details, guest playlist creation, queue management and paused resume after visiting Stream.');
 } finally {
  window.destroy();
  server.close();
 }
}
app.whenReady().then(run).then(()=>app.exit(0),error=>{console.error(error);app.exit(1);});
process.on('exit',()=>{try{fs.rmSync(profile,{recursive:true,force:true});}catch{}});
