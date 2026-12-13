/**
 * ORBIT_STREAM_PREVIEW=http://127.0.0.1:4208 xvfb-run -a electron \
 *   --ozone-platform=x11 --disable-gpu scripts/stream-cast-browser.test.cjs
 */
const assert = require('node:assert/strict');
const {createServer,request} = require('node:http');
const {writeFileSync} = require('node:fs');
const {app,BrowserWindow} = require('electron');
const preview = new URL(process.env.ORBIT_STREAM_PREVIEW || 'http://127.0.0.1:4208');
assert.equal(preview.hostname,'127.0.0.1');

const title = {id:18,type:'movie',title:'First Fixture Film',rating:8,genres:[9],year:2025,
 poster:'/orbit-fixture-portrait.jpg',backdrop:'/orbit-fixture-backdrop.jpg'};
const credit = {...title,id:19,title:'Second Fixture Film',year:2020,poster:null,backdrop:null};
const fixtureActor = {id:45,name:'Orbit Fixture Actor',character:'Guide',photo:null};

function artwork(portrait) {
 const width = portrait ? 540 : 1152;
 const moon = portrait ? 332 : 780;
 return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="680" viewBox="0 0 ${width} 680">
  <defs><linearGradient id="sky" x2="1" y2="1"><stop stop-color="#181631"/><stop offset=".55" stop-color="#4c4062"/><stop offset="1" stop-color="#93686a"/></linearGradient></defs>
  <rect width="100%" height="100%" fill="url(#sky)"/>
  <circle cx="${moon}" cy="195" r="105" fill="#edab87"/>
  <path d="M0 499L208 273l157 124L${width} 284V680H0" fill="#37314c"/>
  <path d="M0 550l151-86 147 34 141-92L${width} 522v158H0" fill="#252236"/>
 </svg>`;
}

async function run() {
 let personRequests = 0;
 const proxy = createServer((incoming,outgoing) => {
  const url = new URL(incoming.url,'http://127.0.0.1');
  const json = body => {
   outgoing.writeHead(200,{'content-type':'application/json','cache-control':'no-store'});
   outgoing.end(JSON.stringify(body));
  };
  if (url.pathname === '/api/account') return json({user:{id:'cast-profile',username:'Cast Fixture'}});
  if (url.pathname === '/api/stream/watchlist') return json({items:[]});
  if (url.pathname === '/api/stream/catalog') {
   if (url.searchParams.has('id')) return json({description:'An expedition crosses a remote mountain range as a sudden storm cuts off the only route home.',seasons:[],
    runtime:108,cast:url.searchParams.get('id') === '18' ? [fixtureActor] : []});
   if (url.searchParams.get('feed') === 'genres') return json({genres:[{id:9,name:'Adventure',type:'movie'}]});
   if (url.searchParams.has('feed')) return json({items:[]});
   return json({movies:[title],shows:[]});
  }
  if (url.pathname === '/api/stream/person') {
   assert.equal(url.searchParams.get('id'),'45');
   personRequests++;
   return json({person:{id:45,name:'Orbit Fixture Actor',biography:'Verified biography fixture.',photo:null,department:'Acting',credits:[title,credit]}});
  }
  const upstreamUrl = new URL(preview);
  upstreamUrl.pathname = url.pathname;
  upstreamUrl.search = url.search;
  const upstream = request(upstreamUrl,{method:incoming.method,headers:{...incoming.headers,host:preview.host}},response => {
   outgoing.writeHead(response.statusCode,response.headers);
   response.pipe(outgoing);
  });
  upstream.on('error',error => {
   outgoing.writeHead(502);
   outgoing.end(error.message);
  });
  incoming.pipe(upstream);
 });
 await new Promise(resolve => proxy.listen(0,'127.0.0.1',resolve));
 const window = new BrowserWindow({width:390,height:844,useContentSize:true,webPreferences:{partition:'orbit-cast-browser-test',backgroundThrottling:false}});
 await window.webContents.session.protocol.handle('https',request => {
  const url = new URL(request.url);
  if (url.hostname !== 'image.tmdb.org' || !/\/orbit-fixture-(portrait|backdrop)\.jpg$/.test(url.pathname)) return new Response(null,{status:404});
  return new Response(artwork(url.pathname.endsWith('-portrait.jpg')),{headers:{'Content-Type':'image/svg+xml'}});
 });
 const debug = window.webContents.debugger;
 debug.attach('1.3');
 const viewport = (width,height) => debug.sendCommand('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
 const js = expression => window.webContents.executeJavaScript(expression);
 const button = label => `[...document.querySelectorAll('button')].find(node => node.textContent.trim().includes(${JSON.stringify(label)}))`;
 async function capture(file) {
  if (!file) return;
  await new Promise(resolve => setTimeout(resolve,70));
  const {data} = await debug.sendCommand('Page.captureScreenshot',{format:'png'});
  writeFileSync(file,Buffer.from(data,'base64'));
 }
 async function eventually(label,expression) {
  for (let pass=0;pass<120;pass++) {
   if (await js(expression)) return;
   await new Promise(resolve => setTimeout(resolve,50));
  }
  assert.fail(label + '\n' + await js('document.body.innerText.slice(-1400)'));
 }
 try {
  await window.loadURL('http://127.0.0.1:'+proxy.address().port+'/stream');
  await eventually('catalogue hydrated',`!!${button(title.title)}`);
  await js(`${button(title.title)}.click()`);
  await eventually('cast card loaded',`!!${button('Orbit Fixture Actor')}`);
  await eventually('mobile title uses portrait',`(() => {
   const image = document.querySelector('.orbit-title-art img');
   return image?.naturalWidth > 0 && image.currentSrc.endsWith('/orbit-fixture-portrait.jpg');
  })()`);
  assert.equal(await js(`(() => {
   const dialog = document.querySelector('.stream-title-dialog[open]');
   return dialog.getBoundingClientRect().width === innerWidth && dialog.scrollWidth <= dialog.clientWidth;
  })()`),true,'phone details use the screen without side overflow');
  assert.equal(await js(`document.querySelector('.stream-detail-toolbar').getBoundingClientRect().height >= 44`),true,
   'the sticky Back control has a full-width protected area while scrolling');
  await eventually('watchlist appears alongside playback','document.querySelector(".orbit-title-secondary [aria-pressed=false]")?.textContent.includes("Add to watchlist")');
  await capture(process.env.ORBIT_TITLE_SCREENSHOT);
  await viewport(1240,900);
  await eventually('desktop title uses backdrop',`(() => {
   const image = document.querySelector('.orbit-title-art img');
   return image?.naturalWidth > 0 && image.currentSrc.endsWith('/orbit-fixture-backdrop.jpg');
  })()`);
  await capture(process.env.ORBIT_TITLE_DESKTOP_SCREENSHOT);
  await viewport(390,844);
  assert.equal(personRequests,0,'person requests are user initiated');
  await js(`${button('Orbit Fixture Actor')}.click()`);
  await eventually('known credits and biography are available','document.querySelector(".orbit-person")?.innerText.includes("Verified biography fixture.")');
  assert.equal(personRequests,1);
  assert.equal(await js('document.activeElement?.textContent === "Orbit Fixture Actor"'),true);
  assert.equal(await js('document.querySelector(".orbit-person")?.innerText.includes("First Fixture Film")'),false);
  assert.equal(await js('document.documentElement.scrollWidth <= innerWidth'),true);
  assert.equal(await js('getComputedStyle(document.querySelector(".orbit-person-credit")).display'), 'grid');
  if (process.env.ORBIT_CAST_SCREENSHOT) {
   await js('document.querySelector(".orbit-person").scrollIntoView({block:"center"})');
   await capture(process.env.ORBIT_CAST_SCREENSHOT);
  }
  await js(`${button('Back to cast')}.click()`);
  await eventually('return focus to cast','!document.querySelector(".orbit-person") && document.activeElement?.textContent.includes("Orbit Fixture Actor")');
  await js(`${button('Orbit Fixture Actor')}.click()`);
  await eventually('linked credit button',`!!${button(credit.title)}`);
  await js(`${button(credit.title)}.click()`);
  await eventually('credit opened in same catalogue dialog','document.querySelector(".stream-title-dialog[open] h2")?.textContent.includes("Second Fixture Film")');
  assert.equal(await js('!!document.querySelector(".orbit-person")'),false);
  assert.equal(await js('!!document.querySelector(".orbit-title-hero[data-artwork=false]")'),true);
  await eventually('credit navigation focuses the new title','document.activeElement?.textContent.includes("Second Fixture Film")');
  console.log('Title and cast browser flow passed responsive artwork, watchlist placement, lazy loading, biography, credits, focus restoration, and title navigation.');
 } finally {
  window.destroy();
  proxy.close();
 }
}

app.whenReady().then(run).then(() => app.exit(0),error => {console.error(error);app.exit(1);});
