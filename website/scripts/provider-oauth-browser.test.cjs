/**
 * ORBIT_STREAM_PREVIEW=http://127.0.0.1:4208 xvfb-run -a electron \
 *   --ozone-platform=x11 --disable-gpu scripts/provider-oauth-browser.test.cjs
 */
const assert = require('node:assert/strict');
const {app,BrowserWindow} = require('electron');

const preview = new URL(process.env.ORBIT_STREAM_PREVIEW || 'http://127.0.0.1:4208');
assert.equal(preview.hostname,'127.0.0.1');
const catalogue = 'https://catalogue.orbit-oauth-fixture.example.org';
const issuer = 'https://issuer.orbit-oauth-fixture.example.org';
const verification = 'https://verify.orbit-oauth-fixture.example.org';
const bearer = 'fixture-device-bearer';
const deviceCode = 'private-fixture-device-code';
const refreshToken = 'private-fixture-unused-refresh-token';
const title = 'Orbit Device Grant Fixture';
const mapping = {version:1,id:'device-catalogue',name:'Device Catalogue',origin:catalogue,path:'/catalogue',
 resultsPath:'items',auth:'bearer',mediaType:'movie',fields:{id:'id',title:'title'}};

async function run() {
 const window = new BrowserWindow({show:false,width:390,height:844,useContentSize:true,webPreferences:{partition:'orbit-oauth-test'}});
 const requests = [];
 let issued = false;
 try {
  await window.webContents.session.protocol.handle('https',async request => {
   const headers = {'Access-Control-Allow-Origin':preview.origin,'Access-Control-Allow-Methods':'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers':'Authorization, Content-Type'};
   const url = new URL(request.url);
   if (request.method === 'OPTIONS') return new Response(null,{status:204,headers});
   if (url.origin === issuer && (url.pathname === '/device' || url.pathname === '/token')) {
    const body = new URLSearchParams(await request.text());
    requests.push({url:request.url,authorization:request.headers.get('Authorization'),method:request.method});
    assert.equal(request.method,'POST');
    assert.equal(request.headers.get('Authorization'),null);
    assert.equal(request.headers.get('Cookie'),null);
    assert.equal(body.get('client_id'),'orbit-fixture-client');
    if (url.pathname === '/device') {
     assert.equal(body.get('scope'),'catalog.read');
     return Response.json({device_code:deviceCode,user_code:'TEST-9876',expires_in:30,interval:1,
      verification_uri:verification+'/activate'}, {headers});
    }
    assert.equal(body.get('grant_type'),'urn:ietf:params:oauth:grant-type:device_code');
    assert.equal(body.get('device_code'),deviceCode);
    if (!issued) {
     issued = true;
     return Response.json({error:'authorization_pending'}, {status:400,headers});
    }
    return Response.json({access_token:bearer,token_type:'Bearer',expires_in:60,refresh_token:refreshToken},{headers});
   }
   if (url.origin === catalogue && url.pathname === '/catalogue') {
    requests.push({url:request.url,authorization:request.headers.get('Authorization'),method:request.method});
    if (request.headers.get('Authorization') !== 'Bearer ' + bearer) return new Response(null,{status:401,headers});
    return Response.json({items:[{id:'fixture-title',title}]},{headers});
   }
   return new Response(null,{status:404});
  });
  const js = source => window.webContents.executeJavaScript(source);
  async function eventually(label,expr) {
   for (let attempt=0;attempt<150;attempt++) {
    if (await js(expr)) return;
    await new Promise(resolve => setTimeout(resolve,50));
   }
   throw Error(label + '\n' + await js('document.body.innerText.slice(-2100)'));
  }
  const button = label => `[...document.querySelectorAll('button')].find(item=>item.textContent.trim()===${JSON.stringify(label)})`;
  const click = label => js(button(label)+'.click()');
  const input = (selector,value,field='HTMLInputElement') => js(`(() => {
   const target=document.querySelector(${JSON.stringify(selector)});
   Object.getOwnPropertyDescriptor(${field}.prototype,'value').set.call(target,${JSON.stringify(value)});
   target.dispatchEvent(new Event('input',{bubbles:true}));
  })()`);
  await window.loadURL(new URL('/settings',preview).href);
  await eventually('Settings hydration',`(() => {
   if (!${button('Review mapping')}) return false;
   if (!${button('Review mapping')}.disabled) return true;
   ${button('Load example')}?.click();return false;
  })()`);
  await input('#orbit-media-provider-config',JSON.stringify(mapping),'HTMLTextAreaElement');
  await click('Review mapping');
  await eventually('Mapping review',`Boolean(document.querySelector('.web-catalog-provider form input[type="checkbox"]'))`);
  await js(`document.querySelector('.web-catalog-provider form input[type="checkbox"]').click()`);
  await eventually('OAuth available',`[...document.querySelectorAll('summary')].some(item=>item.textContent==='Use OAuth device authorization')`);
  await js(`[...document.querySelectorAll('summary')].find(item=>item.textContent==='Use OAuth device authorization').click()`);
  for (const [name,value] of Object.entries({issuer,device:'/device',token:'/token',verification,client:'orbit-fixture-client',scope:'catalog.read'})) {
   await input(`input[name="${name}"]`,value);
  }
  await js(`document.querySelector('input[name="issuer"]').closest('form').querySelector('input[type="checkbox"]').click()`);
  await click('Get verification code');
  await eventually('Provider code and verified destination',`document.body.innerText.includes("TEST-9876") &&
   document.querySelector('a[href="${verification}/activate"][rel="noopener noreferrer"]') !== null`);
  assert.ok(await js('document.documentElement.scrollWidth <= innerWidth'),'OAuth controls fit a narrow browser');
  assert.equal(await js(`document.body.innerText.includes(${JSON.stringify(deviceCode)})`),false);
  await eventually('Authorized catalogue preview is ready',`!${button('Enable for this tab')}?.disabled && Boolean(${button('Enable for this tab')})`);
  await click('Enable for this tab');
  await eventually('Provider enabled',`document.body.innerText.includes("enabled until this tab reloads or closes")`);
  await js(`document.querySelector('.web-catalog-provider a[href="/stream"]').click()`);
  await eventually('Stream sees authorized catalogue',`location.pathname==='/stream' && document.body.innerText.includes(${JSON.stringify(title)})`);
  assert.ok(requests.filter(item=>item.url===catalogue+'/catalogue').length>=2);
  assert.ok(requests.filter(item=>item.url===catalogue+'/catalogue').every(item=>item.authorization==='Bearer '+bearer));
  assert.equal(await js(`[localStorage,sessionStorage].some(storage=>Object.values(storage).some(value=>
   [${[bearer,deviceCode,refreshToken].map(JSON.stringify).join(',')}].some(secret=>String(value).includes(secret))))`),false);
  await window.loadURL(new URL('/stream',preview).href);
  await eventually('Reloaded guest Stream',`Boolean(document.querySelector('[aria-label="Watch Later"]'))`);
  assert.equal(await js(`document.body.innerText.includes(${JSON.stringify(title)})`),false);
  console.log('Passed approved device OAuth in Settings, polling, in-memory catalogue access, and reload cleanup.');
 } finally {window.destroy();}
}

app.whenReady().then(run).then(() => app.exit(0),error => {console.error(error);app.exit(1);});
