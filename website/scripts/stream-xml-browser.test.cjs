/**
 * ORBIT_STREAM_PREVIEW=http://127.0.0.1:4207 xvfb-run -a electron \
 *   --ozone-platform=x11 --disable-gpu scripts/stream-xml-browser.test.cjs
 */
const assert = require('node:assert/strict');
const {app,BrowserWindow} = require('electron');
const preview = new URL(process.env.ORBIT_STREAM_PREVIEW || 'http://127.0.0.1:4207');
assert.equal(preview.hostname,'127.0.0.1');
const origin = 'https://orbit-xml-provider.example.net';
const mapping = {
 version:1,id:'xml-fixture',name:'XML catalogue fixture',origin,path:'/titles',format:'xml',
 resultsPath:'items.video',queryParameter:'q',auth:'none',mediaType:'movie',
 fields:{id:'attributes.id',title:'details.title'},
};
const body = '<?xml version="1.0" encoding="UTF-8"?><catalogue><items><video id="47"><details>' +
 '<title>Orbit &amp; XML Fixture</title></details></video></items></catalogue>';

async function run() {
 const window = new BrowserWindow({webPreferences:{partition:'orbit-xml-provider-test'}});
 let calls = 0;
 await window.webContents.session.protocol.handle('https',request => {
  const url = new URL(request.url);
  if (url.origin !== origin || url.pathname !== '/titles') return new Response(null,{status:404});
  assert.equal(request.headers.get('Accept'),'application/xml, text/xml');
  assert.equal(request.headers.get('Authorization'),null);
  calls++;
  const prefix = url.searchParams.get('q') === 'doctype' ? '<!DOCTYPE catalogue>' : '';
  const content = prefix ? prefix + body.replace(/^<\?xml.*?\?>/,'') : body;
  return new Response(content,{headers:{'Content-Type':'application/xml; charset=utf-8',
   'Access-Control-Allow-Origin':preview.origin}});
 });
 const js = source => window.webContents.executeJavaScript(source);
 const button = label => `[...document.querySelectorAll('button')].find(node => node.textContent.trim() === ${JSON.stringify(label)})`;
 async function eventually(label,expression) {
  for (let pass=0;pass<120;pass++) {
   if (await js(expression)) return;
   await new Promise(resolve => setTimeout(resolve,50));
  }
  assert.fail(label + '\n' + await js('document.body.innerText.slice(-1100)'));
 }
 const click = label => js(`${button(label)}?.click()`);
 function enter(selector, prototype, value) {
  return js(`(() => {
   const field = document.querySelector(${JSON.stringify(selector)});
   Object.getOwnPropertyDescriptor(${prototype}.prototype,'value').set.call(field,${JSON.stringify(value)});
   field.dispatchEvent(new Event('input',{bubbles:true}));
  })()`);
 }
 try {
  await window.loadURL(new URL('/settings',preview).href);
  await eventually('provider settings hydrated',`(() => {
   ${button('Load example')}?.click();
   return !${button('Review mapping')}?.disabled;
  })()`);
  await enter('#orbit-media-provider-config','HTMLTextAreaElement',JSON.stringify(mapping));
  await click('Review mapping');
  await eventually('connection approval present','!!document.querySelector(".web-catalog-provider form input[type=checkbox]")');
  await js('document.querySelector(".web-catalog-provider form input[type=checkbox]").click()');
  await click('Test connection');
  await eventually('XML normalized preview','document.body.innerText.includes("Orbit & XML Fixture")');
  await click('Enable provider');
  await eventually('enabled','document.body.innerText.includes("Provider enabled on this browser.")');
  await js('document.querySelector(\'.web-catalog-provider a[href="/stream"]\').click()');
  await eventually('browse loaded with XML catalogue','location.pathname === "/stream" && document.body.innerText.includes("Orbit & XML Fixture")');
  assert.ok(calls >= 2);
  await js('document.querySelector(\'button[aria-label="Search titles"]\').click()');
  await eventually('search field','!!document.querySelector("#stream-title-search input")');
  await enter('#stream-title-search input','HTMLInputElement','doctype');
  await eventually('unsafe XML declaration refused','document.body.innerText.includes("cannot contain document types")');
  console.log('XML provider browser flow passed approved connection, normalized browse, and refusal of a document type.');
 } finally {
  window.destroy();
 }
}

app.whenReady().then(run).then(() => app.exit(0),error => {console.error(error);app.exit(1);});
