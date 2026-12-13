/** Run with Electron against an isolated built Orbit preview. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {app,BrowserWindow,net,session} = require('electron');
const preview = new URL(process.env.ORBIT_STREAM_PREVIEW || 'http://127.0.0.1:4205');
assert.equal(preview.hostname,'127.0.0.1');
const profile = fs.mkdtempSync(path.join(os.tmpdir(),'orbit-startup-browser-'));
app.setPath('userData',profile);
app.setPath('sessionData',profile);
app.on('window-all-closed',()=>{});

const audio = {id:'startup-fixture',title:'Orbit Test Track',artist:'Orbit fixture',album:'Startup test',
 duration:80,size:5000,mime:'audio/wav'};

async function run() {
 let existingAccount = false;
 const partition = session.fromPartition('persist:orbit-startup-test');
 await partition.protocol.handle('http', request => {
  const url = new URL(request.url);
  if (url.origin === preview.origin && url.pathname === '/api/account') {
   return Response.json({user:existingAccount ? {id:'existing-orbit-fixture',username:'ExistingOrbit',avatar:null} : null});
  }
  if (url.origin === preview.origin && url.pathname === '/api/library') return Response.json([audio]);
  return net.fetch(request,{bypassCustomProtocolHandlers:true});
 });
 let window;
 async function restart(route='/app') {
  window?.destroy();
  window = new BrowserWindow({show:false,width:390,height:844,webPreferences:{session:partition,backgroundThrottling:false}});
  await window.loadURL(new URL(route,preview).href);
 }
 const js = expression => window.webContents.executeJavaScript(expression);
 async function eventually(expression) {
  for (let pass=0;pass<160;pass++) {
   if (await js(expression)) return;
   await new Promise(resolve => setTimeout(resolve,50));
  }
  assert.fail(expression + '\n' + await js('document.body.innerText.slice(0,1000)'));
 }
 const step = title => `document.querySelector('.orbit-setup-steps [aria-current=step]')?.getAttribute('aria-label') === ${JSON.stringify(title)}`;
 const setupButton = label => `[...document.querySelectorAll('.orbit-stream-setup button')]
  .find(node => node.textContent.trim() === ${JSON.stringify(label)})`;
 async function move(label,title) {
  await eventually(`(() => {
   if (${step(title)}) return true;
   ${setupButton(label)}?.click();
   return false;
  })()`);
 }
 async function chooseStartup(mode) {
  await eventually('Boolean([...document.querySelectorAll("label")].find(label => label.textContent.trim().startsWith("Startup screen"))?.querySelector("select"))');
  await eventually(`(() => {
   const select = [...document.querySelectorAll('label')].find(label => label.textContent.trim().startsWith('Startup screen')).querySelector('select');
   if (JSON.parse(localStorage.getItem('orbit-startup-v1'))?.mode === ${JSON.stringify(mode)}) return true;
   select.value = ${JSON.stringify(mode)};
   select.dispatchEvent(new Event('change',{bubbles:true}));
   return false;
  })()`);
 }
 async function capture(name) {
  if (!name) return;
  await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  fs.writeFileSync(name,(await window.webContents.capturePage()).toPNG());
 }
 const route = expected => `location.pathname + location.search === ${JSON.stringify(expected)}`;
 try {
  await restart();
  await eventually(step('Welcome'));
  assert.equal(await js(route('/stream/setup')),true);
  await eventually('document.querySelector(".orbit-setup-brand img")?.naturalWidth > 0');
  await capture(process.env.ORBIT_TEST_SETUP_WELCOME_CAPTURE);
  await move('Start setup','Appearance');
  await eventually('Boolean(document.querySelector(".appearance-editor-preview"))');
  await move('Continue','Library');
  await eventually('Boolean(document.querySelector(\'a[href="/music?view=library"]\'))');
  await move('Continue','Catalogue');
  await restart();
  await eventually(step('Catalogue'));
  await eventually('!!document.querySelector("#orbit-media-provider-config")');
  window.setContentSize(320,720);
  await eventually(`(() => {
   const progress = document.querySelector('.orbit-setup-progress').getBoundingClientRect();
   const active = document.querySelector('.orbit-setup-primary').getBoundingClientRect();
   const current = document.querySelector('.orbit-setup-steps [aria-current=step]');
   const text = document.createRange();
   text.selectNode(current.lastChild);
   const rows = [...text.getClientRects()];
   return innerWidth === 320 && document.documentElement.scrollWidth <= innerWidth &&
    progress.x >= 0 && progress.right <= innerWidth && active.height >= 44 &&
    rows.length === 1 && rows[0].width <= current.clientWidth;
  })()`);
  await capture(process.env.ORBIT_TEST_SETUP_CATALOGUE_CAPTURE);
  window.setContentSize(390,844);
  for (const title of ['Sources','Storage','Preferences']) {
   await move('Continue',title);
   await eventually('document.activeElement?.id === "orbit-setup-heading"');
  }
  await chooseStartup('watchlist');
  await move('Continue','Review');
  await eventually('document.querySelector(".orbit-setup-summary")?.textContent.includes("Watchlist")');
  await js(`${setupButton('Test TMDB')}.click()`);
  await eventually('document.body.innerText.includes("Sign in to test this connection.")');
  await js(`${setupButton('Test TorBox')}.click()`);
  await eventually('document.querySelectorAll(".orbit-setup-checks [role=status]").length === 2');
  await eventually('!document.body.innerText.includes("Testing connection…")');
  assert.equal(await js('document.documentElement.scrollWidth <= innerWidth'),true);
  await capture(process.env.ORBIT_TEST_SETUP_CAPTURE);
  await js(`${setupButton('Open Orbit')}.click()`);
  await eventually(`${route('/stream?view=watchlist')} && document.querySelector(".stream-watch-later") &&
   localStorage.getItem("orbit-stream-setup-v1") === "complete" && !localStorage.getItem('orbit-setup-draft-v1')`);
  console.log('Passed account-free welcome, persistent setup draft across a reopened browser window, focus, mobile sizing, provider checks, and opening the chosen screen.');

  const starts = [
   ['music','/music','document.querySelector(".music-hero-actions") && !document.querySelector(".music-library-title")'],
   ['library','/music?view=library','Boolean(document.querySelector(".music-library-title"))'],
   ['stream','/stream','document.querySelector(\'.stream-dock [aria-current=page]\')?.getAttribute("aria-label") === "Home"'],
   ['movie','/stream?view=movies','document.querySelector(\'.stream-desktop-nav[aria-current=page]\')?.textContent.trim() === "Movies"'],
   ['tv','/stream?view=shows','document.querySelector(\'.stream-desktop-nav[aria-current=page]\')?.textContent.trim() === "TV Shows"'],
   ['watchlist','/stream?view=watchlist','Boolean(document.querySelector(".stream-watch-later"))'],
   ['playing','/music?view=playing','document.querySelector(".now-playing")?.textContent.includes("Orbit Test Track") && document.querySelector("audio")?.paused === true'],
  ];
  for(const [mode,destination,condition] of starts) {
   await restart('/settings');
   await chooseStartup(mode);
   if (mode === 'playing') {
    await js(`localStorage.setItem('orbit-music-position-v1:guest',${JSON.stringify(JSON.stringify({id:audio.id,position:25}))})`);
   }
   await restart();
   await eventually(route(destination));
   await eventually(condition);
   assert.equal(await js('Boolean([...document.querySelectorAll("audio,video")].some(media => !media.paused))'),false);
  }
  await restart('/settings');
  await chooseStartup('last');
  await restart('/stream');
  await eventually(`Boolean(document.querySelector('[aria-label="Watchlist"]'))`);
  await eventually(`(() => {
   if (document.querySelector(".stream-watch-later") && location.search === "?view=watchlist") return true;
   document.querySelector('[aria-label="Watchlist"]')?.click();
   return false;
  })()`);
  await restart();
  await eventually(`${route('/stream?view=watchlist')} && Boolean(document.querySelector(".stream-watch-later"))`);

  await restart('/settings');
  await chooseStartup('playing');
  await js("localStorage.removeItem('orbit-music-position-v1:guest')");
  await restart();
  await eventually('document.querySelector(".music-hero-actions") && !document.querySelector(".now-playing")');
  console.log('Passed restarting into seven configured destinations, Last visited, unavailable Now Playing fallback, and no autoplay.');

  await restart('/settings');
  await eventually(`Boolean(document.querySelector('a[href="/stream/setup"]'))`);
  await eventually(`(() => {
   if (${step('Welcome')}) return true;
   document.querySelector('a[href="/stream/setup"]')?.click();
   return false;
  })()`);
  await move('Start setup','Appearance');
  await move('Back','Welcome');
  await js(`${setupButton('Skip setup')}.click()`);
  await eventually(`${route('/music?view=playing')} && localStorage.getItem("orbit-stream-setup-v1") === "complete"`);

  await js('localStorage.clear()');
  existingAccount = true;
  await restart();
  await eventually(`${route('/music')} && Boolean(document.querySelector(".music-hero-actions"))`);
  assert.equal(await js('Boolean(document.querySelector(".orbit-stream-setup"))'),false);
  console.log('Passed explicit setup reentry and skip. An existing account in a fresh browser profile opened Music directly.');

  existingAccount = false;
  await restart('/#reset=orbit-synthetic-password-reset');
  await eventually(`${route('/music')} && Boolean(document.querySelector('[aria-label="Reset password"]'))`);
  assert.equal(await js('location.hash'), '');
  await restart('/#setup=orbit-synthetic-owner-invite');
  await eventually(`${route('/music')} && document.querySelector('[aria-label="Orbit account"]')?.textContent.includes("Create your account")`);
  console.log('Passed routing existing account invitations and password-reset links into Music.');
 } finally {
  window?.destroy();
 }
}

app.whenReady().then(run).then(() => app.exit(0),error => {console.error(error);app.exit(1);});
