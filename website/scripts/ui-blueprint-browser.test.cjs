/** Run with Electron against an isolated built preview. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {app,BrowserWindow} = require('electron');
const profile = fs.mkdtempSync(path.join(os.tmpdir(),'orbit-ui-blueprint-'));
app.setPath('userData',profile);
app.setPath('sessionData',profile);

const preview = process.env.ORBIT_UI_PREVIEW || 'http://127.0.0.1:4198';
const screenshots = process.env.ORBIT_UI_SCREENSHOTS;
const wait = ms => new Promise(resolve => setTimeout(resolve,ms));

app.whenReady().then(async () => {
 const window = new BrowserWindow({width:1366,height:900,useContentSize:true,
  webPreferences:{backgroundThrottling:false,partition:'orbit-ui-blueprint-test'}});
 const debug=window.webContents.debugger;
 debug.attach('1.3');
 const js = code => window.webContents.executeJavaScript(code).catch(error => {throw Error(`Browser script failed: ${code}`,{cause:error});});
 async function eventually(expression,description) {
  for (let attempt=0;attempt<60;attempt++) {
   if (await js(expression)) return;
   await wait(60);
  }
  throw Error(description);
 }
 async function capture(name) {
  if (!screenshots) return;
  fs.mkdirSync(screenshots,{recursive:true});
  const image = await debug.sendCommand('Page.captureScreenshot',{format:'png'});
  fs.writeFileSync(path.join(screenshots,name+'.png'),Buffer.from(image.data,'base64'));
 }
 async function viewport(width,height,dpr) {
  await debug.sendCommand('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:dpr,mobile:width<600});
  await wait(120);
 }
 function orb() {return js('document.querySelector("canvas.desktop-orb-logo").toDataURL()');}
 await window.loadURL(preview+'/');
 await js('localStorage.clear();true;');
 await window.loadURL(preview+'/?ui-check=1');
 await debug.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
 for (const [width,height,dpr,label] of [[320,720,1,'small-mobile'],[390,844,2,'mobile'],[768,780,1,'narrow'],[1366,900,1,'desktop']]) {
  await viewport(width,height,dpr);
  await eventually('document.querySelector(".orbit-setup-brand img")?.naturalWidth > 0','Welcome loads the supplied logo');
  assert.equal(await js('document.documentElement.scrollWidth <= innerWidth'),true,'Welcome fits '+width+'px');
  assert.equal(await js('document.querySelector(".orbit-setup-shell h1").textContent'),'Welcome to Orbit');
  assert.equal(await js('Boolean(document.querySelector(".orbit-launch-entry"))'),false);
  console.log('Verified first-run setup layout at '+width+'px.');
  await capture('setup-welcome-'+label);
 }
 await window.loadURL(preview+'/settings');
 await eventually(`Boolean(document.querySelector('a[href="#appearance"]'))`,'Appearance navigation is available');
 await js(`document.querySelector('a[href="#appearance"]').click()`);
 await eventually('document.getElementById("appearance").hidden === false','Appearance is visible');
 await viewport(390,844,2);
 await eventually('Boolean(document.querySelector("button[aria-pressed]"))','Appearance controls hydrate');
 assert.equal(await js('document.documentElement.scrollWidth <= innerWidth'),true,'Settings fit mobile');
 await eventually('Math.abs(document.querySelector("canvas.desktop-orb-logo").width/2-document.querySelector("canvas.desktop-orb-logo").clientWidth)<2',
  'DPR is applied once at 2× to the theme orb');
 const still = await orb();
 await wait(250);
 assert.equal(await orb(),still,'Reduced-motion orb freezes');
 await capture('settings-mobile');
 await viewport(1366,900,1);
 assert.equal(await js('getComputedStyle(document.documentElement).getPropertyValue("--liquid-primary").trim()'),'#65e7c5','Default accent is Emerald');
 const prior = await orb();
 await js('[...document.querySelectorAll(".appearance-accent-presets button")].find(b=>b.textContent.trim()==="Indigo").click();true;');
 await eventually('document.documentElement.style.getPropertyValue("--liquid-primary") === "#92b0ff"','Existing theme token receives the preset color');
 for (let retry=0;await orb()===prior&&retry<20;retry++) await wait(50);
 assert.notEqual(await orb(),prior,'Static preview redraws after a theme color change');
 await js('document.getElementById("appearance").scrollIntoView();true;');
 await capture('settings-appearance-desktop');
 await js(`document.querySelector('a[href="#general"]').click();`);
 await eventually('document.getElementById("general").hidden === false','General settings are visible');
 await js(`const selector=document.querySelector('#general select');
  selector.value='tv';selector.dispatchEvent(new Event('change',{bubbles:true}));true;`);
 await eventually('document.documentElement.dataset.orbitInterface === "tv"','TV mode applies locally');
 assert.equal(await js('document.fullscreenElement === null'),true,'TV mode does not enter fullscreen');
 await window.loadURL(preview+'/');
 await eventually('document.documentElement.dataset.orbitInterface === "tv"','TV mode survives navigation');
 assert.equal(await js('document.fullscreenElement === null'),true);
 await viewport(1920,1080,1);
 await eventually('Boolean(document.querySelector(".orbit-stream-setup"))','TV opens the welcome wizard');
 await capture('setup-welcome-tv');
 await window.loadURL(preview+'/settings');
 await eventually(`Boolean(document.querySelector('a[href="#appearance"]'))`,'Appearance navigation is available');
 await js(`document.querySelector('a[href="#appearance"]').click()`);
 await eventually('document.getElementById("appearance").hidden === false','Appearance is visible');
 await eventually('document.querySelector("canvas.desktop-orb-logo")?.clientWidth > 100','The animated preview is available');
 const fixed = await orb();
 await debug.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});
 for (let retry=0;await orb()===fixed&&retry<20;retry++) await wait(50);
 assert.notEqual(await orb(),fixed,'Motion resumes when the system preference changes');
  console.log('Passed welcome navigation, viewport sizes, 2× canvas backing buffer, theme preview redraw, motion preference and windowed TV preference persistence.');
 app.exit(0);
}).catch(error => {console.error(error);app.exit(1);});
