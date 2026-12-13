// Run with Electron and xvfb-run.
const {app,BrowserWindow} = require('electron');
const {buildSync} = require('esbuild');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const project = path.resolve(__dirname,'..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(),'orbit-stream-input-'));
fs.mkdirSync(path.join(temp,'profile'));
app.setPath('userData',path.join(temp,'profile'));

const source = `
 import {useRef,useState} from 'react';
 import {createRoot} from 'react-dom/client';
 import {useStreamInput} from './app/stream/use-stream-input';
 const buttons = Array.from({length:17},()=>({pressed:false,value:0,touched:false}));
 window.padButton = (index,value) => {buttons[index].pressed=value;};
 Object.defineProperty(navigator,'getGamepads',{value:()=>[{mapping:'standard',index:0,buttons,axes:[0,0]}]});
 window.playerKey = '';
 document.addEventListener('keydown',event => {
  if (event.target.closest('.orbit-browser-video')) window.playerKey = event.key;
 });
 function Fixture(){
  const shell=useRef(null);useStreamInput(shell);
  const [speed,setSpeed] = useState('normal');
  const [time,setTime] = useState(30);
  const [next,setNext] = useState(false);
  const [account,setAccount] = useState(false);
  return <><main ref={shell}>
   <section className="orbit-browser-video" tabIndex={0}>
    <label>Speed <select id="speed" value={speed} onChange={e=>setSpeed(e.target.value)}>
     <option value="slow">Slow</option><option value="normal">Normal</option>
     <optgroup label="Disabled" disabled><option value="fast">Fast</option></optgroup>
     <option value="fastest">Fastest</option>
    </select></label><output id="speed-out">{speed}</output>
    <div className="orbit-video-seek"><input type="range" id="slider" min={0} max={100} step=".1" value={time} onChange={e=>setTime(Number(e.target.value))}/></div>
    <output id="slider-out">{time}</output><input type="checkbox" id="autoplay" checked={next} onChange={e=>setNext(e.target.checked)}/>
    <output id="autoplay-out">{String(next)}</output><input type="search" id="search"/>
    <button id="account-trigger" onClick={()=>setAccount(true)}>Account</button>
   </section>
   <dialog id="lower"><button>First dialog</button></dialog>
   <dialog id="upper"><button>Current dialog</button></dialog>
  </main>{account && <section role="dialog" aria-modal="true"><button aria-label="Close account" onClick={()=>setAccount(false)}>Close</button><input id="account-entry"/></section>}</>;
 }
 createRoot(document.getElementById('root')).render(<Fixture/>);
`;

async function run() {
 buildSync({stdin:{contents:source,loader:'tsx',resolveDir:project},bundle:true,jsx:'automatic',outfile:path.join(temp,'fixture.js')});
 fs.writeFileSync(path.join(temp,'index.html'),'<html><body><div id="root"></div><script src="fixture.js"></script></body></html>');
 const window = new BrowserWindow({width:800,height:600});
 await window.loadFile(path.join(temp,'index.html'));
 const js = code => window.webContents.executeJavaScript(code);
 const wait = ms => new Promise(resolve=>setTimeout(resolve,ms));
 async function eventually(label,code) {
  for (let index=0;index<50;index++) {
   if (await js(code)) return;
   await wait(50);
  }
  throw Error(label + '\n' + await js('document.body.innerText'));
 }
 async function press(index) {
  await js('window.padButton(' + index + ',true)');
  await wait(125);
  await js('window.padButton(' + index + ',false)');
  await wait(125);
 }
 await eventually('Fixture mounted','Boolean(document.getElementById("speed"))');
 await wait(160);
 await js('document.getElementById("speed").focus()');
 await press(15);
 await eventually('Select skips disabled optgroup','document.getElementById("speed-out").value === "fastest"');
 await js('document.getElementById("slider").focus()');
 await press(15);
 await eventually('Controlled range jumps 10 seconds','document.getElementById("slider-out").value === "40"');
 await press(14);
 await eventually('Controlled range reverses by 10 seconds','document.getElementById("slider-out").value === "30"');
 await js('document.getElementById("autoplay").focus()');
 await press(0);
 await eventually('Primary activates a checkbox','document.getElementById("autoplay-out").value === "true"');
 await js('document.querySelector(".orbit-browser-video").focus()');
 await press(0);
 await eventually('Primary toggles playback from the stage','window.playerKey === " "');
 await js(`Object.defineProperty(document,'fullscreenElement',{value:document.querySelector('.orbit-browser-video'),configurable:true});
  document.exitFullscreen=async()=>{window.exitCount=(window.exitCount ?? 0)+1;delete document.fullscreenElement;};true;`);
 await press(1);
 await eventually('Back exits fullscreen without closing playback','window.exitCount === 1 && window.playerKey === " "');
 await js(`const stage = document.querySelector('.orbit-browser-video');
  const settings = document.createElement('section');settings.className='orbit-video-settings';stage.append(settings);
  Object.defineProperty(document,'fullscreenElement',{value:stage,configurable:true});true;`);
 await press(1);
 await eventually('Back routes to an open settings panel before exiting fullscreen','window.playerKey === "Escape" && window.exitCount === 1');
 await js(`{
  const settings = document.querySelector('.orbit-video-settings');
  settings.setAttribute('role','dialog');
  settings.setAttribute('aria-modal','true');
  const close = document.createElement('button');
  close.setAttribute('aria-label','Close playback settings');
  close.addEventListener('click',() => settings.remove());
  settings.append(close);
 }`);
 await press(1);
 await eventually('Back dismisses the player dialog without exiting fullscreen','!document.querySelector(".orbit-video-settings") && !!document.fullscreenElement');
 await js(`delete document.fullscreenElement;`);
 await js(`const field=document.getElementById('search');
  field.focus(); window.nativeArrow = field.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true,cancelable:true}));`);
 assert.equal(await js('window.nativeArrow'),true);
 await js('document.getElementById("lower").showModal();document.getElementById("upper").showModal()');
 await press(1);
 await eventually('Back closes current dialog first','!document.getElementById("upper").open && document.getElementById("lower").open');
 await press(1);
 await eventually('Back closes underlying dialog','!document.getElementById("lower").open');
 await js('document.getElementById("account-trigger").click()');
 await eventually('Account portal open','Boolean(document.getElementById("account-entry"))');
 await js('document.getElementById("account-entry").focus()');
 await press(1);
 await eventually('Back dismisses account portal','!document.getElementById("account-entry")');
 console.log('Passed synthetic gamepad selects, range, checkbox, player stage, active dialogs and keyboard input.');
 window.close();
}
app.on('window-all-closed',()=>{});
app.whenReady().then(run).then(()=>{fs.rmSync(temp,{recursive:true,force:true});app.exit(0);},
 error=>{console.error(error);fs.rmSync(temp,{recursive:true,force:true});app.exit(1);});
