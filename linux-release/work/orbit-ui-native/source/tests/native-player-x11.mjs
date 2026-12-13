import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync, readFileSync} from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import {createInterface} from 'node:readline';
import {setTimeout as delay} from 'node:timers/promises';

// Run against an isolated Orbit preview on its own X11 or XWayland display.
const [profile, output, mode = 'playback'] = process.argv.slice(2);
if (!profile || !output || !process.env.DISPLAY) throw Error('Supply an isolated preview profile, screenshot directory and X11 display.');
mkdirSync(output, {recursive: true});

async function until(check, description) {
 for (let i = 0; i < 80; i++) {
  const result = await check();
  if (result) return result;
  await delay(100);
 }
 throw Error('Timed out waiting for ' + description);
}

const port = readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0];
const target = await until(async () => {
 const list = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
 return list.find(page => page.url.includes('/desktop-ui/'));
}, 'Orbit renderer');
const cdp = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
 cdp.addEventListener('open', resolve, {once: true});
 cdp.addEventListener('error', reject, {once: true});
});
const pending = new Map();
const rendererErrors = [];
let sequence = 0;
cdp.addEventListener('message', event => {
 const message = JSON.parse(event.data);
 if (message.method === 'Runtime.exceptionThrown') {
  rendererErrors.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);
 }
 pending.get(message.id)?.(message);
});
function call(method, params = {}) {
 return new Promise((resolve, reject) => {
  const id = ++sequence;
  const timer = setTimeout(() => {
   pending.delete(id);
   reject(Error(method + ' timed out' + (params.expression ? ': ' + params.expression.slice(0,90) : '')));
  }, 8000);
  pending.set(id, message => {
   pending.delete(id);
   clearTimeout(timer);
   if (message.error) reject(Error(message.error.message));
   else resolve(message.result);
  });
  cdp.send(JSON.stringify({id, method, params}));
 });
}
async function evaluate(expression) {
 const result = await call('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true});
 if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description);
 return result.result.value;
}
const state = () => evaluate('orbitDesktop.entertainment("native-player-state")');
const command = (session, action, value) => evaluate(
 'orbitDesktop.entertainment("native-player-command",' + JSON.stringify({id: session.id, action, value}) + ')'
);
const click = selector => evaluate('document.querySelector(' + JSON.stringify(selector) + ').click()');
async function pointerClick(selector) {
 const {x,y,hit} = await evaluate(`(()=>{
  const button=document.querySelector(${JSON.stringify(selector)});
  const {left,top,width,height}=button.getBoundingClientRect();
  const x=left+width/2,y=top+height/2;
  return {x,y,hit:button.contains(document.elementFromPoint(x,y))&&!button.closest('[inert]')};
 })()`);
 assert.ok(hit, selector + ' is available to pointer input');
 await call('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1});
 await call('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',clickCount:1});
}
const textButton = label => evaluate(`[...document.querySelectorAll('.cinema-panel button')].find(button => button.textContent === ${JSON.stringify(label)}).click()`);
const waitDOM = (selector, description) => until(() => evaluate('Boolean(document.querySelector(' + JSON.stringify(selector) + '))'), description);
const pendingSettings = () => evaluate('orbitDesktop.entertainment("native-player-settings")');

async function checkTransportLayout() {
 const layout = await evaluate(`(()=>{
  const row=document.querySelector('.cinema-bottom-row').getBoundingClientRect();
  const episodes=document.querySelector('.cinema-episodes').getBoundingClientRect();
  const buttons=[...document.querySelectorAll('.cinema-bottom-left .cinema-transport-controls button')];
  const clock=document.querySelector('.cinema-clock').getBoundingClientRect();
  return {
   centerOffset:Math.abs(episodes.left+episodes.width/2-row.left-row.width/2),
   episodesWidth:episodes.width,labels:buttons.map(button=>button.getAttribute('aria-label')),
   sameRow:buttons.every(button=>Math.abs(button.getBoundingClientRect().top-episodes.top)<1),
   withinLeftSide:buttons.every(button=>button.getBoundingClientRect().right<=clock.left)&&clock.right<=episodes.left
  };
 })()`);
 assert.ok(layout.centerOffset<1 && layout.episodesWidth>=126,'A wide Episodes button is centered in the bar');
 assert.ok(layout.sameRow && layout.withinLeftSide,'Transport and clock fit on the left of the same row');
 assert.equal(layout.labels[0],'Rewind 10 seconds');
 assert.match(layout.labels[1],/^(Play|Pause)$/);
 assert.equal(layout.labels[2],'Forward 10 seconds');
}

async function checkMenuToggle(name, label) {
 const selector = `[data-cinema-menu="${name}"]`;
 await pointerClick(selector);
 await waitDOM(`.cinema-panel[aria-label="${label}"]`,label + ' opens');
 assert.equal(await evaluate(`document.querySelector('${selector}').getAttribute('aria-expanded')`),'true');
 if (name === 'episodes') {
  const {width, offset, fits} = await evaluate(`(()=>{
   const player=document.querySelector('.cinema-player');
   const rect=selector=>player.querySelector(selector).getBoundingClientRect();
   const panel=rect('.cinema-drawer'), button=rect('.cinema-episodes');
   return {
    width:player.clientWidth,
    offset:Math.abs((panel.left+panel.right-button.left-button.right)/2),
    fits:panel.top>=rect('.cinema-top').bottom && panel.bottom<=rect('.cinema-bottom').top
   };
  })()`);
  capture('episodes-' + width,{verifyPattern:false});
  assert.ok(offset<1,`Episodes panel stays centered above its button (offset ${offset}px at ${width}px)`);
  assert.ok(fits,'Episodes panel fits between the player bars');
  console.log(`PASS centered Episodes panel at ${width}px (offset ${offset}px)`);
 }
 await pointerClick(selector);
 await until(() => evaluate(`!document.querySelector('.cinema-panel')&&
  document.activeElement===document.querySelector('${selector}')&&
  document.activeElement.getAttribute('aria-expanded')==='false'`),label + ' closes and restores focus on the second click');
}

function orbitWindow() {
 const tree = execFileSync('xwininfo', ['-root', '-tree'], {encoding: 'utf8'});
 const windows = [...tree.matchAll(/^\s*(0x[0-9a-f]+) "Orbit Media": \("orbit-media" "orbit-media"\)\s+(\d+)x(\d+)/gm)];
 const targetPid=process.env.ORBIT_QA_WINDOW_PID;
 const selected=targetPid ? windows.find(([,id])=>execFileSync('xprop',['-id',id,'_NET_WM_PID'],{encoding:'utf8'}).trim().endsWith('= '+targetPid)) :
  windows.length===1 ? windows[0] : null;
 assert.ok(selected, 'Select one Orbit test window on the display');
 const [, id, width, height] = selected;
 const player = execFileSync('xwininfo',['-id',id,'-tree'],{encoding:'utf8'})
  .match(/^\s*(0x[0-9a-f]+).*\("[^"]+" "mpv"\)\s+(\d+)x(\d+)/m);
 return {id, width: Number(width), height: Number(height), player: player && {id: player[1], width: Number(player[2]), height: Number(player[3])}};
}
function capture(name, {verifyWidth = false, verifyPattern = true} = {}) {
 const {id, width, height, player} = orbitWindow();
 assert.match(execFileSync('xwininfo',['-id',player.id],{encoding:'utf8'}), /Map State: IsViewable/, name + ' video mapping');
 const filename = path.join(output, name + '.png');
 execFileSync('ffmpeg', ['-v', 'error', '-f', 'x11grab', '-draw_mouse', '0', '-window_id', String(Number(id)), '-i', process.env.DISPLAY,
  '-frames:v', '1', '-threads', '1', '-y', filename]);
 if (!verifyPattern) return;
 const thumbnail = execFileSync('ffmpeg',['-v','error','-i',filename,'-vf','scale=12:12','-frames:v','1','-threads','1','-pix_fmt','rgb24','-f','rawvideo','pipe:1']);
 const leftFrame = thumbnail.subarray((12 * 4 + 1) * 3, (12 * 4 + 4) * 3);
 assert.ok(Math.max(...leftFrame)-Math.min(...leftFrame)>80, name + ' has a visible color test pattern');
 if (verifyWidth) {
  const halfPicture = Math.min(.5, height * (16 / 9) / (2 * width));
  for (const side of [-1, 1]) {
   const column = Math.floor((.5 + side * .75 * halfPicture) * 12);
   const coloredSamples = [3, 4, 5, 6, 7, 8].filter(row => {
    const index = (row * 12 + column) * 3;
    const pixel = thumbnail.subarray(index,index+3);
    return Math.max(...pixel) - Math.min(...pixel) > 80;
   });
   assert.ok(coloredSamples.length >= 3, name + ' renders the test pattern on its ' + (side < 0 ? 'left' : 'right') + ' side');
  }
 }
 return thumbnail.subarray(12 * 3 * 3, 12 * 9 * 3);
}
function sampleBelowAudioPanel(name) {
 const filename = path.join(output, name + '.png');
 return execFileSync('ffmpeg',['-v','error','-i',filename,'-vf','crop=4:4:iw*.79:ih*.52',
  '-frames:v','1','-threads','1','-pix_fmt','rgb24','-f','rawvideo','pipe:1']);
}
function resizeWindow(width, height) {
 execFileSync('python3', ['-c', `
import ctypes as C
import sys
x = C.CDLL('libX11.so.6')
x.XOpenDisplay.argtypes = [C.c_char_p]
x.XOpenDisplay.restype = C.c_void_p
x.XResizeWindow.argtypes = [C.c_void_p,C.c_ulong,C.c_uint,C.c_uint]
x.XSync.argtypes = [C.c_void_p,C.c_int]
x.XCloseDisplay.argtypes = [C.c_void_p]
display = x.XOpenDisplay(None)
if not display:
    raise RuntimeError('Could not connect to the isolated X11 display')
x.XResizeWindow(display, int(sys.argv[1],16), int(sys.argv[2]), int(sys.argv[3]))
x.XSync(display,0)
x.XCloseDisplay(display)
 `, orbitWindow().id, String(width), String(height)]);
}

async function mpvOptions(names) {
 const pidLine = execFileSync('xprop', ['-id', orbitWindow().id, '_NET_WM_PID'], {encoding: 'utf8'});
 const orbitPid = pidLine.match(/= (\d+)/)?.[1];
 assert.ok(orbitPid, 'Orbit X11 PID');
 const mpv = execFileSync('pgrep', ['-P', orbitPid, '-x', 'mpv'], {encoding: 'utf8'}).trim();
 const args = readFileSync('/proc/' + mpv + '/cmdline', 'utf8').split('\0');
 const address = args.find(argument => argument.startsWith('--input-ipc-server='))?.slice('--input-ipc-server='.length);
 assert.ok(address, 'Embedded mpv IPC socket');
 const conn = net.createConnection(address);
 const responses = {};
 try {
  return await new Promise((resolve, reject) => {
   const timeout = setTimeout(() => reject(Error('MPV property requests timed out')), 3000);
   conn.on('error', error => {clearTimeout(timeout); reject(error);});
   conn.on('connect', () => {
    names.forEach((name, index) => conn.write(JSON.stringify({command: ['get_property', name], request_id: index + 1}) + '\n'));
   });
   createInterface({input: conn}).on('line', line => {
    const response = JSON.parse(line);
    if (!response.request_id) return;
    if (response.error !== 'success') {
     if (response.error === 'property unavailable' && names[response.request_id - 1] === 'sub-text') {
      responses['sub-text']='';
      if (Object.keys(responses).length === names.length) {clearTimeout(timeout); resolve(responses);}
      return;
     }
     clearTimeout(timeout);
     reject(Error(names[response.request_id - 1] + ': ' + response.error));
     return;
    }
    responses[names[response.request_id - 1]] = response.data;
    if (Object.keys(responses).length === names.length) {clearTimeout(timeout); resolve(responses);}
   });
  });
 } finally {conn.destroy();}
}

const checks = {};
async function visibleNativeFrame(session, description, expected) {
 let lastSize = '', stableReads = 0;
 return until(async () => {
  const latest = await state();
  let window;
  try {window = orbitWindow();}
  catch (error) {
   if (/Bad (?:Drawable|Window)/.test(error.stderr??'')) {
    lastSize = '';
    stableReads = 0;
    return false;
   }
   throw error;
  }
  const matched = latest?.id === session.id && window.player?.width === window.width &&
   window.player.height === window.height && (!expected || window.width === expected.width && window.height === expected.height);
  if (!matched) {lastSize = ''; stableReads = 0; return false;}
  const size = window.width + '×' + window.height;
  stableReads = size === lastSize ? stableReads + 1 : 1;
  lastSize = size;
  return stableReads >= 3 && window;
 }, description);
}

try {
 await call('Runtime.enable');
 await until(() => evaluate('Boolean(window.orbitDesktop?.entertainment)'), 'desktop bridge');
 if(['markers','profile-local'].includes(mode))await waitDOM('.orbit-shell-welcome[open] .orbit-welcome-skip','the isolated first-run setup');
 await evaluate(`[...document.querySelectorAll('.orbit-shell-welcome[open] button')].find(button=>button.textContent==='Skip setup')?.click();true`);
 await until(()=>evaluate('!document.querySelector(".orbit-shell-welcome[open]")'),'close the setup overlay');
 let initialFullscreen;
 if (mode === 'inherited-fullscreen') {
  assert.equal((await pendingSettings()).display,'windowed');
  await evaluate('orbitDesktop.entertainment("fullscreen",{enabled:true})');
  await until(() => evaluate('(async()=>await orbitDesktop.entertainment("fullscreen-state") && Math.abs(innerWidth-screen.width)<=2 && Math.abs(innerHeight-screen.height)<=2)()'), 'fullscreen before starting video');
  initialFullscreen=orbitWindow();
 }
 const playerRequested=performance.now();
 const start = await evaluate(`(async()=>{
  const {items}=await orbitDesktop.library('list',{kind:'video'});
  const fixture=items.find(item=>item.title==='Orbit Test Pattern');
  if(!fixture)throw Error('Index the generated Orbit Test Pattern fixture before launching the preview.');
  return orbitDesktop.entertainment('mpv-local',{
   id:fixture.id,season:1,episode:2,nextEpisode:'S1 E3',
   episodes:[{season:1,episode:1,title:'Part One',runtime:1,progress:{position:60,duration:60,completed:true}},
    {season:1,episode:2,title:'Test Pattern',runtime:1,description:'An authorized test pattern for the embedded Linux player.'},
    {season:1,episode:3,title:'Part Three',runtime:1}]
  });
 })()`);
 const playerAccepted=performance.now();
 let live = await until(async () => {
  const next = await state();
  if(next?.id!==start.id||!next.seekable||next.position<=.9)return false;
  return (['markers','profile-local'].includes(mode)?next.duration>11:next.duration>55&&next.tracks.some(track=>track.type==='sub'))&&next;
 }, 'seekable MPV fixture and subtitle tracks');
 if(mode==='profile-local'){
  const advancing=performance.now();
  await visibleNativeFrame(live,'visible native local fixture');
  const initial=await mpvOptions(['time-pos','frame-drop-count','decoder-frame-drop-count','current-ao','audio-out-params']);
  await delay(1800);
  const final=await mpvOptions(['time-pos','frame-drop-count','decoder-frame-drop-count','current-ao','audio-out-params']);
  assert.ok(final['time-pos']>initial['time-pos']+.7,'separate local player samples advance');
  assert.ok(final['audio-out-params']?.samplerate>0,'native audio output negotiated');
  capture('local-player');
  console.log(JSON.stringify({playerAcceptMs:Math.round(playerAccepted-playerRequested),advancingMs:Math.round(advancing-playerRequested),
   elapsedVideoSeconds:Math.round((final['time-pos']-initial['time-pos'])*100)/100,
   renderDrops:(final['frame-drop-count']??0)-(initial['frame-drop-count']??0),
   decoderDrops:(final['decoder-frame-drop-count']??0)-(initial['decoder-frame-drop-count']??0),
   audioBackend:final['current-ao'],audioChannels:final['audio-out-params'].channels}));
  await command(live,'stop');
  assert.deepEqual(rendererErrors,[]);
 } else if(mode==='markers'){
  await command(live,'toggle');
  await until(async()=> (await state()).paused,'pause the chapter fixture');
  if(process.env.ORBIT_QA_AUDIO==='1'){
   await until(async()=>{const details=(await state())?.audioDetails;
    return details&&details.output!=='Pending'&&details.output!=='Unknown format';},'reported native audio output');
   await pointerClick('[data-cinema-menu="audio"]');
   await waitDOM('.cinema-panel[aria-label="Audio and subtitles"]','audio menu');
   capture('audio-output',{verifyPattern:false});
   const before=await state();
   await evaluate(`(()=>{
    const output=document.querySelector('.cinema-panel select[aria-label="Output mode"]');
    if(!output)throw Error('Missing audio output mode');
    output.value='passthrough';output.dispatchEvent(new Event('change',{bubbles:true}));return true;
   })()`);
   await until(async()=> (await pendingSettings()).audioOutput==='passthrough','persisted output mode');
   const after=await state();
   assert.equal(after.id,before.id);
   assert.equal(after.audioDetails.encoded,false,'ordinary fixture remained decoded');
   assert.equal(after.paused,true);
   assert.ok(Math.abs(after.position-before.position)<.15);
   capture('audio-passthrough-fallback',{verifyPattern:false});
   await pointerClick('[data-cinema-menu="audio"]');
   console.log(JSON.stringify({operation:'audio-preference',beforeOutput:before.audioDetails.output,
    afterOutput:after.audioDetails.output,backend:after.audioDetails.backend,samePausedPlayer:true}));
  }
  if(process.env.ORBIT_QA_QUALITY==='1'){
   await pointerClick('[data-cinema-menu="source"]');
   await waitDOM('.cinema-panel[aria-label="Source and quality"]','quality menu');
   capture('quality',{verifyPattern:false});
   await evaluate(`(()=>{
    const input=[...document.querySelectorAll('.cinema-panel select')].find(item=>item.options[0]?.textContent==='Auto — Highest available');
    if(!input)throw Error('Missing automatic quality preference');
    input.value='1080';input.dispatchEvent(new Event('change',{bubbles:true}));return true;
   })()`);
   await until(async()=> (await pendingSettings()).sourceQualityMaximum===1080,'persisted quality maximum');
   const saved=JSON.parse(readFileSync(path.join(profile,'embedded-player.json'),'utf8'));
   assert.equal(saved.sourceQualityMaximum,1080);
   await pointerClick('[data-cinema-menu="source"]');
   assert.equal((await state()).id,live.id);
   console.log('PASS quality settings retained the same player and persisted the explicit maximum');
  }
  await command(live,'seek',2);
  console.log(JSON.stringify(await mpvOptions(['chapter-list','duration','seekable','seeking','time-pos'])));
  await until(async()=> (await state()).skipMarker?.kind==='intro','eligible intro inside its range');
  await waitDOM('.cinema-skip-marker','visible Skip intro button');
  capture('skip-intro',{verifyPattern:false});
  await pointerClick('.cinema-skip-marker');
  await until(async()=>{const current=await state();return current.paused&&current.id===live.id&&Math.abs(current.position-3.4)<.15&&!current.skipMarker;},'intro target in the same paused player');
  await command(live,'seek',8.7);
  await until(async()=> (await state()).skipMarker?.kind==='credits','bounded credits inside their own range');
  await waitDOM('.cinema-skip-marker','visible Skip credits button');
  capture('skip-credits',{verifyPattern:false});
  await pointerClick('.cinema-skip-marker');
  await until(async()=>{const current=await state();return current.paused&&current.id===live.id&&Math.abs(current.position-10.5)<.15&&!current.skipMarker;},'credits target at the start of the post-credit scene');
  await command(live,'toggle');
  await until(async()=>{const current=await state();return current?.id===live.id&&!current.paused&&current.position>10.8;},'post-credit playback advances in the same mpv session');
  const {['audio-params']:audio}=await mpvOptions(['audio-params']);
  assert.ok(audio.samplerate>0);
  await command(live,'stop');
  assert.deepEqual(rendererErrors,[]);
  console.log('PASS native Skip intro (3.4 s), Skip credits (10.5 s), decoding after the skip, and a distinct Next episode action');
 } else if (mode === 'glass-smoke') {
  await command(live,'toggle');
  await until(async () => (await state())?.paused, 'paused fixture');
  await command(live,'seek',20);
  await until(async () => Math.abs((await state()).position-20)<.25, 'seek to a fixture frame');
  await visibleNativeFrame(live,'visible paused frame behind player chrome');
  await evaluate("window.dispatchEvent(new CustomEvent('orbit-video-command',{detail:'activity'}))");
  capture('glass-player-paused');
  await checkTransportLayout();
  await checkMenuToggle('episodes','Episodes');
  assert.equal((await state()).id,live.id);
  await command(live,'toggle');
  await until(async () => (await state())?.position>20.25,'continued playback');
  await command(live,'stop');
  await until(async () => !(await state()),'clean video shutdown');
  assert.deepEqual(rendererErrors,[]);
  console.log('Verified rendered MPV video, pause, seek, centered Episodes, resume and single-session continuity.');
 } else if (mode === 'inherited-fullscreen') {
  await command(live,'mute');
  assert.equal(live.display,'fullscreen','Starting video should preserve the app’s fullscreen');
  const fullscreen=await visibleNativeFrame(live,'video starts fullscreen',initialFullscreen);
  const bindings=(await mpvOptions(['input-bindings']))['input-bindings'];
  assert.ok(bindings.some(binding=>binding.key==='F11'&&binding.cmd==='script-message orbit-player fullscreen'),
   'The native video surface handles the same fullscreen key as Orbit');
  await evaluate("window.dispatchEvent(new CustomEvent('orbit-video-command',{detail:'activity'}))");
  capture('video-starts-fullscreen',{verifyWidth:true});
  await evaluate("window.dispatchEvent(new CustomEvent('orbit-video-command',{detail:'activity'}))");
  await pointerClick('.cinema-player [aria-label="Exit fullscreen"]');
  await until(async () => (await state())?.display==='windowed','explicitly leaving fullscreen');
  const restored=await visibleNativeFrame(live,'video continues in the restored window');
  assert.equal(restored.player.id,fullscreen.player.id);
  assert.ok(restored.width<fullscreen.width);
  assert.equal((await state()).paused,false);
  await command(live,'stop');
  await until(async () => !(await state()),'video session shutdown');
  assert.deepEqual(rendererErrors,[]);
  console.log(JSON.stringify({fullscreen,restored,playbackContinued:true},null,2));
 } else if (mode === 'playing' || mode === 'playing-baseline') {
  await command(live,'mute');
  await until(async () => (await state())?.muted, 'muted fixture audio');
  const windowed = await visibleNativeFrame(live, 'playing windowed frame');
  await evaluate("window.dispatchEvent(new CustomEvent('orbit-video-command',{detail:'activity'}))");
  const positionBeforeFullscreen = (await state()).position;
  await click('.cinema-player [aria-label="Fullscreen"]');
  await until(async () => (await state())?.display === 'fullscreen', 'fullscreen while playing');
  const fullscreen = await visibleNativeFrame(live, 'playing fullscreen frame');
  assert.equal(fullscreen.player.id,windowed.player.id);
  assert.ok(fullscreen.width > windowed.width);
  const firstFrame = capture('first-fullscreen-frame',{verifyWidth:true});
  const metrics = ['time-pos','frame-drop-count','decoder-frame-drop-count','current-vo'];
  const before = await mpvOptions(metrics);
  await delay(2200);
  const after = await mpvOptions(metrics);
  const displayedTime = after['time-pos']-before['time-pos'];
  const droppedFrames = after['frame-drop-count']-before['frame-drop-count'];
  console.log(JSON.stringify({fullscreenSample:{output:after['current-vo'],sampleSeconds:displayedTime,droppedFrames}}));
  assert.ok(after['time-pos']-positionBeforeFullscreen>1.5 && displayedTime>1.5,'Playback advances while fullscreen');
  assert.equal((await state()).paused,false);
  await evaluate("window.dispatchEvent(new CustomEvent('orbit-video-command',{detail:'activity'}))");
  assert.notDeepEqual(capture('fullscreen-playing',{verifyWidth:true}),firstFrame,'Fullscreen continues drawing new video frames');
  if (mode === 'playing') {
   await checkTransportLayout();
   const controls = `(()=>{
    const volume=document.querySelector('.cinema-bottom-actions [aria-label="Volume"]');
    const fullscreen=volume.nextElementSibling;
    const slider=document.querySelector('[aria-label="Volume level"]');
    const rect=element=>element.getBoundingClientRect();
    return {volumeLeft:rect(volume).left,fullscreenLeft:rect(fullscreen).left,
     fullscreenEnabled:!fullscreen.closest('[inert]'),sliderFocused:document.activeElement===slider,
     insideBar:!!slider&&volume.parentElement.contains(slider)&&
      rect(slider).right<=rect(volume).left&&rect(slider).top>=rect(volume).top&&rect(slider).bottom<=rect(volume).bottom,
     expanded:volume.getAttribute('aria-expanded')==='true'};
   })()`;
   const collapsed=await evaluate(controls);
   assert.equal(collapsed.expanded,false);
   await click('.cinema-player [aria-label="Volume"]');
   await until(() => evaluate(controls).then(layout=>layout.sliderFocused), 'inline volume focuses the slider');
   const expanded=await evaluate(controls);
   assert.ok(expanded.expanded&&expanded.insideBar&&expanded.fullscreenEnabled);
   assert.equal(expanded.volumeLeft,collapsed.volumeLeft);
   assert.equal(expanded.fullscreenLeft,collapsed.fullscreenLeft);
   const key = async (name,code) => {
    const event={key:name,code:name,windowsVirtualKeyCode:code};
    await call('Input.dispatchKeyEvent',{...event,type:'keyDown'});
    await call('Input.dispatchKeyEvent',{...event,type:'keyUp'});
   };
   await key('ArrowLeft',37);
   await until(async () => (await mpvOptions(['volume'])).volume===99,'volume control reaches mpv');
   await click('.cinema-volume-mute');
   await until(async () => (await state())?.muted===false,'mute toggle reaches mpv');
   await until(() => evaluate(`Array.from(document.querySelectorAll('.cinema-volume-inline button')).some(button=>button.textContent==='Mute')`),'updated mute label');
   await click('.cinema-volume-mute');
   await until(async () => (await state())?.muted===true,'fixture muted again');
   capture('volume-inline-fullscreen');
   await key('Escape',27);
   await until(() => evaluate(`!document.querySelector('.cinema-volume-inline') &&
    document.activeElement?.getAttribute("aria-label")==="Volume"`),'inline volume collapses and restores focus');
   assert.equal((await state()).display,'fullscreen');
  }
  await command(live,'exit-fullscreen');
  await until(async () => (await state())?.display === 'windowed', 'return to active windowed playback');
  assert.deepEqual(await visibleNativeFrame(live,'playing restored frame',windowed),windowed);
  assert.equal((await state()).paused,false);
  if (mode === 'playing') {
   const positionBeforeMaximize=(await state()).position;
   await command(live,'display','maximized');
   await until(async () => (await state())?.display==='maximized' && orbitWindow().width>windowed.width,
    'maximized window reaches its native size');
   const maximized=await visibleNativeFrame(live,'playing maximized frame');
   assert.equal(maximized.player.id,windowed.player.id);
   const firstMaximizedFrame=capture('first-maximized-frame',{verifyWidth:true});
   await delay(1300);
   assert.notDeepEqual(capture('maximized-playing',{verifyWidth:true}),firstMaximizedFrame,
    'Maximizing continues drawing new video frames');
   assert.ok((await state()).position-positionBeforeMaximize>1,'Playback advances when maximizing');
   await command(live,'display','fullscreen');
   await until(async () => (await state())?.display==='fullscreen' &&
    execFileSync('xprop',['-id',maximized.id,'_NET_WM_STATE'],{encoding:'utf8'}).includes('_NET_WM_STATE_FULLSCREEN'),
    'fullscreen from maximized playback');
   await command(live,'display','windowed');
   await until(async () => (await state())?.display==='windowed','explicitly restore normal size after fullscreen');
   assert.deepEqual(await visibleNativeFrame(live,'playing normal-size frame after fullscreen',windowed),windowed);
   assert.equal((await state()).paused,false);
   await resizeWindow(980,720);
   await until(() => evaluate('innerWidth<=980'),'narrow player window');
   await evaluate("window.dispatchEvent(new CustomEvent('orbit-video-command',{detail:'activity'}))");
   await checkTransportLayout();
   await click('.cinema-player [aria-label="Volume"]');
   await waitDOM('.cinema-bottom-actions .cinema-volume-inline','volume opens in the narrow playback bar');
   await visibleNativeFrame(live,'playing narrow window');
   capture('volume-inline-windowed');
   await click('.cinema-player [aria-label="Volume"]');
   await until(() => evaluate('!document.querySelector(".cinema-volume-inline")'),'speaker click collapses the inline controls');
  }
  await command(live,'stop');
  await until(async () => !(await state()), 'released MPV session');
  assert.deepEqual(rendererErrors,[]);
  console.log(JSON.stringify({mode,windowed,fullscreen,output:after['current-vo'],sampleSeconds:displayedTime,droppedFrames,
   decodeDrops:after['decoder-frame-drop-count']-before['decoder-frame-drop-count'],volumeControl:mode==='playing'},null,2));
 } else {
 await command(live, 'toggle');
 await until(async () => (await state())?.paused, 'paused MPV fixture');
 assert.equal(live.display, 'windowed');
 const styleNames = ['sub-back-color', 'sub-border-style', 'sub-delay', 'sub-pos', 'sub-outline-size', 'sub-font-size'];
 if (mode === 'restart') {
  const persisted = await pendingSettings();
  assert.equal(persisted.subtitleBackground, 65);
  assert.equal(persisted.subtitlePosition, 75);
  assert.equal(persisted.subtitleOutline, 2.5);
  assert.equal(persisted.subtitleSize, 52);
  const options = await mpvOptions(styleNames);
  assert.equal(options['sub-back-color'].toUpperCase(), '#A6000000');
  assert.equal(options['sub-border-style'], 'background-box');
  const embedded = (await state()).tracks.find(track=>track.type==='sub'&&!track.external);
  await command(live,'subtitle',embedded.id);
  await until(async()=> (await mpvOptions(['sub-delay']))['sub-delay']===.1,'saved timing for the same file and track');
  assert.equal(options['sub-pos'], 75);
  assert.equal(options['sub-outline-size'], 2.5);
  assert.equal(options['sub-font-size'], 52);
  assert.equal(persisted.interfaceMode, 'tv');
  assert.equal(persisted.tvFullscreen, false);
  checks.restart = {windowedTV: true, subtitlePreferences: options};
 } else {
  await command(live, 'seek', 20);
  await until(async () => Math.abs((await state()).position - 20) < .25, 'absolute seek');
  await click('.cinema-player [aria-label="Forward 10 seconds"]');
  await until(async () => Math.abs((await state()).position - 30) < .25, 'forward seek');
  await click('.cinema-player [aria-label="Rewind 10 seconds"]');
  await until(async () => Math.abs((await state()).position - 20) < .25, 'backward seek');
  await assert.rejects(command(live, 'seek', live.duration + 1), /Unsupported playback command or value/);
  await visibleNativeFrame(live, 'initial windowed video surface');
  capture('after-initial-windowed');
  checks.devicePixelRatio = await evaluate('devicePixelRatio');
  resizeWindow(Math.round(980 * checks.devicePixelRatio), Math.round(720 * checks.devicePixelRatio));
  await until(() => evaluate('Math.abs(innerWidth-980)<=1'), 'narrow Orbit window');
  checks.narrow = await visibleNativeFrame(live, 'resized native surface');
  capture('after-windowed-narrow');
  await checkTransportLayout();
  await checkMenuToggle('episodes','Episodes');
  await command(live,'display','maximized');
  await until(async () => (await state())?.display === 'maximized', 'maximized Orbit window');
  checks.maximized = await visibleNativeFrame(live, 'maximized native surface');
  assert.ok(checks.maximized.width > checks.narrow.width);
  capture('after-maximized');
  await command(live,'display','windowed');
  await until(async () => (await state())?.display === 'windowed', 'restored normal Orbit window');
  resizeWindow(Math.round(1360 * checks.devicePixelRatio), Math.round(820 * checks.devicePixelRatio));
  await until(() => evaluate('Math.abs(innerWidth-1360)<=1'), 'restored Orbit window width');
  await command(live, 'seek', 47.88);
  await until(async () => Math.abs((await state()).position - 47.88) < .25, 'matching comparison seek');
  checks.windowed = await visibleNativeFrame(live, 'windowed video');
  capture('after-windowed');
  const spanish = live.tracks.find(track => track.type === 'audio' && track.lang === 'spa');
  const subtitles = live.tracks.find(track => track.type === 'sub');
  assert.ok(spanish && subtitles, 'fixture has alternate audio and subtitle text');
  await command(live, 'audio', spanish.id);
  await command(live, 'subtitle', subtitles.id);
  await until(async () => {
   const value = await state();
   return value.audioTrack === spanish.id && value.subtitleTrack === subtitles.id;
  }, 'actual track selection');
  await command(live,'seek',1.4);
  await until(async()=> (await mpvOptions(['sub-text']))['sub-text']?.includes('Orbit embedded subtitle test'),'mpv renders the embedded cue');
  await command(live,'seek',47.88);
  await until(async() => Math.abs((await state()).position - 47.88) < .25,'restore the comparison frame');
  await click('.cinema-player [aria-label="Fullscreen"]');
  await until(async () => (await state())?.display === 'fullscreen', 'real fullscreen transition');
  checks.fullscreen = await visibleNativeFrame(live, 'fullscreen MPV surface');
  assert.ok(checks.fullscreen.width > checks.windowed.width);
  assert.equal(checks.fullscreen.player.id, checks.windowed.player.id);
  capture('after-fullscreen');
  await checkTransportLayout();
  await checkMenuToggle('source','Source and quality');
  await checkMenuToggle('audio','Audio and subtitles');
  await checkMenuToggle('episodes','Episodes');
  await pointerClick('[data-cinema-menu="audio"]');
  await waitDOM('.cinema-panel[aria-label="Audio and subtitles"]', 'open audio before selecting appearance');
  await textButton('Timing and appearance');
  await waitDOM('.cinema-subtitle-settings', 'open appearance for CC toggle');
  await pointerClick('[data-cinema-menu="audio"]');
  await until(() => evaluate('!document.querySelector(".cinema-panel")'), 'CC closes subtitle appearance too');
  checks.menuToggles = ['Source and quality','Audio and subtitles','Subtitle appearance','Episodes'];
  await pointerClick('[data-cinema-menu="audio"]');
  await waitDOM('.cinema-panel[aria-label="Audio and subtitles"]', 'audio menu');
  await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
  capture('after-audio-menu');
  assert.deepEqual(sampleBelowAudioPanel('after-audio-menu'),sampleBelowAudioPanel('after-fullscreen'),
   'Closing subtitle appearance restores the paused video underneath the smaller audio panel');
  await textButton('Timing and appearance');
  await waitDOM('.cinema-subtitle-settings', 'subtitle appearance');
  const subtitleDraft = {'Font size':52,'Background opacity':65,'Text outline':2.5,'Vertical position':75};
  for (const [label, value] of Object.entries(subtitleDraft)) {
   const selector = '.cinema-subtitle-settings input[aria-label="' + label + '"]';
   await evaluate(`(()=>{
    const field = document.querySelector(${JSON.stringify(selector)});
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,${JSON.stringify(String(value))});
    field.dispatchEvent(new Event('input',{bubbles:true}));
   })()`);
   await until(() => evaluate('Number(document.querySelector(' + JSON.stringify(selector) + ').value)===' + value), label);
  }
  assert.equal(await evaluate('document.querySelector(".cinema-caption-preview span").style.getPropertyValue("--caption-background")'),'rgba(0,0,0,0.65)');
  assert.notEqual((await mpvOptions(styleNames))['sub-pos'],75,'preview changes apply only on Save');
  await textButton('Save subtitles');
  await waitDOM('.cinema-subtitle-settings [role=status]', 'save acknowledgement');
  await textButton('Later');
  await until(async()=> (await mpvOptions(['sub-delay']))['sub-delay']===.1,'positive delay reaches native mpv');
  checks.subtitleStyle = await mpvOptions(styleNames);
  assert.equal(checks.subtitleStyle['sub-back-color'].toUpperCase(), '#A6000000');
  assert.equal(checks.subtitleStyle['sub-border-style'], 'background-box');
  assert.equal(checks.subtitleStyle['sub-pos'],75);
  assert.equal(checks.subtitleStyle['sub-delay'],.1);
  assert.equal(checks.subtitleStyle['sub-outline-size'],2.5);
  assert.equal(checks.subtitleStyle['sub-font-size'],52);
  capture('after-subtitles');
  await textButton('Reset');
  await until(() => evaluate(`document.querySelector('.cinema-subtitle-settings [aria-label="Vertical position"]').value==='100'`), 'reset preview');
  assert.equal((await mpvOptions(styleNames))['sub-pos'],75);
  const escape = async () => {
   const event={key:'Escape',code:'Escape',windowsVirtualKeyCode:27};
   await call('Input.dispatchKeyEvent',{...event,type:'keyDown'});
   await call('Input.dispatchKeyEvent',{...event,type:'keyUp'});
  };
  await escape();
  await until(() => evaluate('!document.querySelector(".cinema-panel")'), 'Escape closes only the subtitle menu');
  assert.equal((await state()).display,'fullscreen');
  await click('.cinema-player .cinema-episodes');
  await waitDOM('.cinema-episode-card[aria-current="true"]', 'active episode');
  await click('.cinema-episode-description summary');
  await until(() => evaluate('document.querySelector(".cinema-episode-description[open] p")?.textContent.includes("authorized test pattern")'), 'expanded episode description');
  capture('after-episodes',{verifyPattern:false});
  assert.equal((await state()).id,live.id);
  await escape();
  await until(() => evaluate('!document.querySelector(".cinema-panel")'), 'Escape closes the episode drawer');
  await escape();
  await until(async () => (await state())?.display === 'windowed', 'Escape restores windowed mode');
  checks.restored = await visibleNativeFrame(live, 'restored native geometry', checks.windowed);
  assert.deepEqual(checks.restored, checks.windowed);
  for (let run = 0; run < 3; run++) {
   await command(live,'fullscreen');
   await until(async () => (await state())?.display === 'fullscreen', 'repeated fullscreen');
   assert.deepEqual(await visibleNativeFrame(live,'repeated fullscreen geometry',checks.fullscreen),checks.fullscreen);
   await command(live,'exit-fullscreen');
   await until(async () => (await state())?.display === 'windowed', 'repeated return to windowed');
   assert.deepEqual(await visibleNativeFrame(live,'repeated windowed geometry',checks.windowed),checks.windowed);
  }
  checks.repeatedFullscreenRoundTrips = 3;
  capture('after-restored-window');
  live = await state();
  assert.equal(live.paused,true);
  assert.equal(live.audioTrack,spanish.id);
  assert.equal(live.subtitleTrack,subtitles.id);
  assert.ok(Math.abs(live.position-47.88)<.25);
  await evaluate('orbitDesktop.entertainment("native-player-settings",{changes:{interfaceMode:"tv"}})');
 }
 await command(live,'stop');
 await until(async () => !(await state()), 'released MPV session');
 assert.deepEqual(rendererErrors,[]);
 console.log(JSON.stringify(checks,null,2));
 }
} finally {cdp.close();}
