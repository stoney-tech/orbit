/**
 * ORBIT_STREAM_PREVIEW=http://127.0.0.1:4208 xvfb-run -a electron \
 *   --ozone-platform=x11 --disable-gpu scripts/stream-graphql-browser.test.cjs
 */
const assert = require('node:assert/strict');
const {app,BrowserWindow} = require('electron');
const preview = new URL(process.env.ORBIT_STREAM_PREVIEW || 'http://127.0.0.1:4208');
assert.equal(preview.hostname,'127.0.0.1');
const origin = 'https://orbit-graphql-provider.example.net';
const mapping = {
 version:1,id:'graph-fixture',name:'GraphQL catalogue fixture',origin,path:'/catalogue',
 resultsPath:'data.titles',queryParameter:'search',pageParameter:'page',auth:'none',mediaType:'movie',
 fields:{id:'id',title:'title'},
 graphql:{query:'query Titles($search: String, $page: Int!, $limit: Int!) { titles(search: $search, page: $page, limit: $limit) { id title } }',
  variables:{limit:20}},
};
const searchText = 'Test "quoted" text';
const checkPaging = process.env.ORBIT_TEST_CUSTOM_PAGINATION === '1';

async function run() {
 const window = new BrowserWindow({webPreferences:{partition:'orbit-graphql-provider-test'}});
 const requests = [];
 await window.webContents.session.protocol.handle('https',async request => {
  const url = new URL(request.url);
  if (url.origin !== origin || url.pathname !== '/catalogue') return new Response(null,{status:404});
  const headers = {'Access-Control-Allow-Origin':preview.origin,'Access-Control-Allow-Methods':'POST, OPTIONS',
   'Access-Control-Allow-Headers':'Content-Type', 'Content-Type':'application/graphql-response+json'};
  if (request.method === 'OPTIONS') return new Response(null,{status:204,headers});
  assert.equal(request.method,'POST');
  assert.equal(request.headers.get('Accept'),'application/graphql-response+json, application/json');
  assert.equal(request.headers.get('Authorization'),null);
  assert.equal(url.search,'');
  const body = await request.json();
  requests.push(body);
  assert.equal(body.operationName,'Titles');
  assert.ok(body.variables.page === 1 || (checkPaging && body.variables.page === 2));
  assert.equal(body.variables.limit,20);
  assert.match(body.query,/query Titles/);
  assert.doesNotMatch(body.query,/Test "quoted" text/);
  if (body.variables.page === 2) return Response.json({data:{titles:[
   {id:'47',title:'Duplicate should stay hidden'}, {id:'48',title:'Orbit GraphQL Page Two Fixture'},
  ]}},{headers});
  if (body.variables.search === 'upstream error') return Response.json({errors:[{message:'private provider details'}]},{headers});
  return Response.json({data:{titles:[{id:'47',title:body.variables.search ?
   'Orbit GraphQL Search Fixture' : 'Orbit GraphQL Browse Fixture'}]}},{headers});
 });
 const js = source => window.webContents.executeJavaScript(source);
 const button = label => `[...document.querySelectorAll('button')].find(node => node.textContent.trim() === ${JSON.stringify(label)})`;
 async function eventually(label,expression) {
  for (let pass=0;pass<120;pass++) {
   if (await js(expression)) return;
   await new Promise(resolve => setTimeout(resolve,50));
  }
  assert.fail(label + '\n' + await js('document.body.innerText.slice(-1200)'));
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
  await eventually('GraphQL normalized preview','document.body.innerText.includes("Orbit GraphQL Browse Fixture")');
  await click('Enable provider');
  await eventually('enabled','document.body.innerText.includes("Provider enabled on this browser.")');
  await js('document.querySelector(\'.web-catalog-provider a[href="/stream"]\').click()');
  await eventually('browse uses GraphQL catalogue','location.pathname === "/stream" && document.body.innerText.includes("Orbit GraphQL Browse Fixture")');
  await js('document.querySelector(\'button[aria-label="Search titles"]\').click()');
  await eventually('search field','!!document.querySelector("#stream-title-search input")');
  await enter('#stream-title-search input','HTMLInputElement',searchText);
  await eventually('GraphQL search results','document.body.innerText.includes("Orbit GraphQL Search Fixture")');
  if (checkPaging) {
   await eventually('custom pager',`!!${button('Load more from custom catalogues')}`);
   await click('Load more from custom catalogues');
   await eventually('second provider page','document.body.innerText.includes("Orbit GraphQL Page Two Fixture")');
   assert.ok(requests.some(request => request.variables.search === searchText && request.variables.page === 2));
   assert.equal(await js('document.body.innerText.includes("Duplicate should stay hidden")'),false);
  }
  assert.ok(requests.some(request => request.variables.search === searchText));
  await enter('#stream-title-search input','HTMLInputElement','upstream error');
  await eventually('structured GraphQL errors refused','document.body.innerText.includes("GraphQL service could not complete")');
  assert.equal(await js('document.body.innerText.includes("private provider details")'),false);
  console.log('GraphQL provider browser flow passed reviewed connection, browse, safe search variables, and redacted service errors.');
 } finally {
  window.destroy();
 }
}

app.whenReady().then(run).then(() => app.exit(0),error => {console.error(error);app.exit(1);});
