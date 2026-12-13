/**
 * ORBIT_STREAM_PREVIEW=http://127.0.0.1:4201 xvfb-run -a electron \
 *   --ozone-platform=x11 --disable-gpu scripts/provider-session-browser.test.cjs
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {app, BrowserWindow} = require('electron');
const profile = fs.mkdtempSync(path.join(os.tmpdir(),'orbit-provider-session-'));
app.setPath('userData',profile);
app.setPath('sessionData',profile);

const preview = new URL(process.env.ORBIT_STREAM_PREVIEW || 'http://127.0.0.1:4201');
assert.equal(preview.hostname,'127.0.0.1');
const origin = 'https://orbit-test-provider.example.net';
const token = 'fixture-token';
const mapping = {version:1,id:'session-catalog',name:'Session Catalog',origin,path:'/catalog',
 resultsPath:'items',auth:'bearer',mediaType:'movie',fields:{id:'id',title:'title'}};

async function run() {
 const window = new BrowserWindow({webPreferences:{partition:'orbit-provider-session-test'}});
 const requests = [];
 let rateLimited = false;
 if (process.env.ORBIT_TEST_DEBUG) {
  window.webContents.on('console-message', (_event, level, message) => console.error('console', level, message));
  window.webContents.on('did-navigate', (_event, url) => console.error('navigation',url));
  window.webContents.on('did-navigate-in-page', (_event, url) => console.error('in-page',url));
  window.webContents.session.webRequest.onCompleted(details => {
   if (details.url.includes('/stream') || details.statusCode >= 400) console.error(details.statusCode,details.url);
  });
 }

 await window.webContents.session.protocol.handle('https',request => {
  const headers = {'Access-Control-Allow-Origin':preview.origin,'Access-Control-Allow-Methods':'GET, OPTIONS',
   'Access-Control-Allow-Headers':'Authorization','Access-Control-Expose-Headers':'Retry-After'};
  if (request.url === origin + '/openapi.json') {
   assert.equal(request.headers.get('Authorization'),null);
   return Response.json({openapi:'3.1.0',servers:[{url:origin}],paths:{'/catalog':{get:{
    responses:{200:{content:{'application/json':{schema:{type:'array',items:{type:'object',properties:{
     id:{type:'string'},title:{type:'string'},type:{type:'string',enum:['movie','tv']},
    }}}}}}},
   }}}},{headers});
  }
  if (request.url !== origin + '/catalog') return new Response(null,{status:404});
  if (request.method === 'OPTIONS') return new Response(null,{status:204,headers});
  requests.push(request.headers.get('Authorization'));
  if (requests.at(-1) !== 'Bearer ' + token) return new Response(null,{status:401,headers});
  if (rateLimited) return new Response(null,{status:429,headers:{...headers,'Retry-After':'120'}});
  return Response.json({items:[{id:'fixture-title',title:'Session Fixture Movie'}]},{headers});
 });
 const js = source => window.webContents.executeJavaScript(source);
 async function eventually(label, expression) {
  for (let attempt = 0; attempt < 120; attempt++) {
   if (await js(expression)) return;
   await new Promise(resolve => setTimeout(resolve,50));
  }
  throw Error(label + '\n' + await js('document.body.innerText.slice(0,1500)'));
 }
 const button = label => `[...document.querySelectorAll('button')].find(button => button.textContent.trim() === ${JSON.stringify(label)})`;
 function enter(selector, type, value) {
  return js(`(() => {
   const field = document.querySelector(${JSON.stringify(selector)});
   const set = Object.getOwnPropertyDescriptor(${type}.prototype,'value').set;
   set.call(field,${JSON.stringify(value)});
   field.dispatchEvent(new Event('input',{bubbles:true}));
  })()`);
 }
 function settingsHydrated() {
  return eventually('Settings hydrated',`(() => {
   const review = ${button('Review mapping')};
   if (!review) return false;
   if (!review.disabled) return true;
   ${button('Load example')}?.click();
   return false;
  })()`);
 }
 try {
  await window.loadURL(new URL('/settings',preview).href);
  await eventually('Settings navigation is available', `Boolean(document.querySelector('a[href="#providers"]'))`);
  await js(`document.querySelector('a[href="#providers"]').click()`);
  await settingsHydrated();
  await enter('#orbit-media-provider-config','HTMLTextAreaElement',JSON.stringify(mapping));
  await eventually('Settings mapping form is ready',`!${button('Review mapping')}.disabled`);
  await js(`${button('Review mapping')}.click()`);
  await eventually('Review opens transport approval','!!document.querySelector(".web-catalog-provider form input[type=checkbox]")');
  await js('document.querySelector(".web-catalog-provider form input[type=checkbox]").click()');
  await enter('input[name=bearer]','HTMLInputElement',token);
  await js(`${button('Test connection')}.click()`);
  await eventually('Bearer test completed',`!${button('Enable for this tab')}.disabled`);
  await js(`${button('Enable for this tab')}.click()`);
  await eventually('Tab-only provider enabled','document.body.innerText.includes("enabled until this tab reloads or closes")');
  await eventually('Settings shows the verified connection and its configured capabilities',`(() => {
   const provider = document.querySelector('.orbit-provider-summary');
   return ['REST JSON','Movies','Catalogue'].every(label => provider?.innerText.includes(label)) && /Connected · [0-9]+ ms/.test(provider.innerText);
  })()`);
  await js('document.querySelector(".web-catalog-provider summary").click()');
  await enter('#orbit-media-spec-url','HTMLInputElement',origin + '/openapi.json');
  await js(`${button('Load specification')}.click()`);
  await eventually('Specification source is displayed',`document.body.innerText.includes(${JSON.stringify('Specification source ' + origin)})`);
  await js(`${button('Find documented endpoints')}.click()`);
  await eventually('Downloaded specification suggests a compatible route',`!!${button('Use /catalog')}`);
  await js(`window.orbitTestDocumentMarker = true; document.querySelector('.web-catalog-provider a[href="/stream"]').click()`);
  await eventually('Stream retained the authenticated provider','location.pathname === "/stream" && document.body.innerText.includes("Session Fixture Movie")');
  assert.equal(await js('window.orbitTestDocumentMarker'),true,'navigation retained the loaded document');
  assert.ok(requests.length >= 2,'the bearer was used for the test and Stream');
  assert.ok(requests.every(header => header === 'Bearer ' + token));
  assert.ok(await js(`![localStorage,sessionStorage].some(storage =>
   Object.keys(storage).some(key => storage.getItem(key).includes(${JSON.stringify(token)})))`));
  await js(`document.querySelector('a[aria-label="Settings"]').click()`);
  await eventually('Settings navigation is available','Boolean(document.querySelector(\"a[href=\\"#providers\\"]\"))');
  await js(`document.querySelector('a[href="#providers"]').click()`);
  await eventually('Returning to Settings retained the session', 'location.pathname === "/settings" && document.body.innerText.includes("Session Catalog")');
  assert.equal(await js('window.orbitTestDocumentMarker'),true);
  rateLimited = true;
  await js(`document.querySelector('.web-catalog-provider a[href="/stream"]').click()`);
  await eventually('Stream received the provider rate limit','location.pathname === "/stream" && document.body.innerText.includes("The provider rate limit was reached")');
  const requestCount = requests.length;
  await js(`document.querySelector('a[aria-label="Settings"]').click()`);
  await eventually('Settings navigation is available','Boolean(document.querySelector(\"a[href=\\"#providers\\"]\"))');
  await js(`document.querySelector('a[href="#providers"]').click()`);
  await eventually('Settings reports the observed rate limit',`(() => {
   const provider = document.querySelector('.orbit-provider-summary');
   return provider?.innerText.includes('HTTP 429') && provider.innerText.includes('Retry after') && provider.querySelectorAll('time[datetime]').length === 2;
  })()`);
  assert.equal(requests.length,requestCount,'viewing provider health does not issue a request');
  for (const [width,height] of [[320,844],[390,844],[1280,720]]) {
   window.setContentSize(width,height);
   await eventually('Viewport resized',`innerWidth === ${width}`);
   assert.ok(await js(`(() => {
    const rect = document.querySelector('.orbit-provider-summary').getBoundingClientRect();
    return rect.left >= 0 && rect.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth;
   })()`),'provider status fits at ' + width + ' pixels');
   if (process.env.ORBIT_STREAM_SCREENSHOTS) {
    await js(`document.querySelector('.web-catalog-provider').scrollIntoView({block:'start',behavior:'instant'})`);
    await eventually('Provider is in the screenshot viewport',`(() => {
     const rect = document.querySelector('.orbit-provider-summary').getBoundingClientRect();
     return rect.top >= 0 && rect.bottom <= innerHeight;
    })()`);
    await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))');
    const screenshotFolder = path.resolve(process.env.ORBIT_STREAM_SCREENSHOTS);
    fs.mkdirSync(screenshotFolder,{recursive:true});
    const screenshot = await window.webContents.capturePage();
    fs.writeFileSync(path.join(screenshotFolder,`orbit-provider-health-${width}.png`),screenshot.toPNG());
   }
  }
  await window.loadURL(new URL('/settings',preview).href);
  await eventually('Settings navigation is available', `Boolean(document.querySelector('a[href="#providers"]'))`);
  await js(`document.querySelector('a[href="#providers"]').click()`);
  await settingsHydrated();
  assert.equal(await js('document.body.innerText.includes("Session Catalog")'),false,'page reload ends the session');
  console.log('Passed Settings approval, tab-only bearer catalogue navigation, observed connection health and cooldown, and reload cleanup');
 } finally {
  window.destroy();
 }
}

app.whenReady().then(run).then(() => app.exit(0),error => {console.error(error);app.exit(1);});
