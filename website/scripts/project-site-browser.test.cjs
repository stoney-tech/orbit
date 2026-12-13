const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {app, BrowserWindow, session} = require('electron');
const releaseManifest = require('../lib/project/release-manifest.json');
const projectConfig = require('../lib/project/project-config.json');

const base = new URL(process.env.ORBIT_PROJECT_PREVIEW || 'http://127.0.0.1:5187');
assert.equal(base.hostname,'127.0.0.1');
const output = path.resolve(process.env.ORBIT_PROJECT_SCREENSHOTS || fs.mkdtempSync(path.join(os.tmpdir(),'orbit-project-captures-')));
fs.mkdirSync(output, {recursive:true});
const profile = fs.mkdtempSync(path.join(os.tmpdir(),'orbit-project-browser-'));
app.setPath('userData', profile);
app.setPath('sessionData', profile);
app.on('window-all-closed', ()=>{});

async function run() {
  const browserSession = session.fromPartition('orbit-project-qa', {cache:false});
  const requests = [];
  browserSession.webRequest.onBeforeRequest({urls:[`${base.origin}/*`]}, (details, callback) => {
    requests.push(new URL(details.url).pathname);
    callback({});
  });
  const window = new BrowserWindow({show:true, width:1440, height:1000, useContentSize:true,
    webPreferences:{session:browserSession, backgroundThrottling:false}});
  const unhandled = [];
  const debug = window.webContents.debugger;
  await window.loadURL('about:blank');
  debug.attach('1.3');
  await debug.sendCommand('Page.enable');
  await debug.sendCommand('Runtime.enable');
  debug.on('message', (_,name,params) => {
    if (name === 'Runtime.exceptionThrown') unhandled.push({url:window.webContents.getURL(), error:params.exceptionDetails.exception?.description ?? params.exceptionDetails.text});
  });
  const js = async expression => {
    const result=await debug.sendCommand('Runtime.evaluate',{expression, returnByValue:true, awaitPromise:true, userGesture:true});
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  };
  const go = async (route, redirects = false) => {
    try { await window.loadURL(new URL(route,base).href); }
    catch (error) { if (!redirects || error.code!=='ERR_ABORTED') throw error; }
  };
  const click = selector => js(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const eventually = async (expression, label) => {
    for (let attempt=0; attempt<140; attempt++) {
      try {if (await js(expression)) return;} catch { /* The route may still be changing. */ }
      await new Promise(resolve=>setTimeout(resolve,55));
    }
    assert.fail(`Timed out waiting for ${label} at ${window.webContents.getURL()}`);
  };
  const capture = async name => {
    await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    const pixels = await window.webContents.capturePage();
    fs.writeFileSync(path.join(output,name+'.png'),pixels.toPNG());
  };
  const layout = async (width,height) => {
    window.setContentSize(width,height);
    await eventually(`innerWidth===${width}`,`${width}px viewport`);
    assert.ok(await js('document.scrollingElement.scrollWidth<=innerWidth'), `No horizontal overflow at ${width}px`);
  };
  const openGallery = () => click('.project-shot button');
  try {
    const samples = [];
    for (let run=0; run<3; run++) {
      requests.length = 0;
      await go('/');
      await eventually(`document.body.className==='orbit-project' && Boolean(document.querySelector('.project-orb canvas[data-orb-painted]'))`, 'the project shell and rendered orb');
      await js(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
      assert.equal(await js('document.querySelector("h1").textContent'), 'Your media.Your universe.');
      assert.equal(await js('document.querySelectorAll("audio,video,[data-orbit-music-workspace]").length'),0);
      assert.equal(requests.filter(name=>name.startsWith('/api/')).length,0);
      samples.push(await js(`(async()=>{
        const timing=performance.getEntriesByType('navigation')[0];
        let lcp=null;
        const observer=new PerformanceObserver(list=>{lcp=list.getEntries().at(-1)?.startTime??null;});
        observer.observe({type:'largest-contentful-paint',buffered:true});
        await new Promise(resolve=>setTimeout(resolve,220));observer.disconnect();
        const resources=performance.getEntriesByType('resource'), scripts=resources.filter(item=>/\\.js(?:\\?|$)/.test(item.name));
        const fcp=performance.getEntriesByName('first-contentful-paint')[0]?.startTime;
        return {firstByteMs:Math.round(timing.responseStart),domContentLoadedMs:Math.round(timing.domContentLoadedEventEnd),
          firstContentfulPaintMs:fcp===undefined?null:Math.round(fcp),
          lcpMs:lcp===null?null:Math.round(lcp),totalTransferBytes:timing.transferSize+resources.reduce((total,item)=>total+item.transferSize,0),
          scriptTransferBytes:scripts.reduce((total,item)=>total+item.transferSize,0),resourceRequests:resources.length};
      })()`));
    }
    fs.writeFileSync(path.join(output,'homepage-metrics.json'),JSON.stringify({viewport:'1440×1000', samples, playerApiRequests:0},null,2)+'\n');
    await capture('homepage-desktop');
    console.log('PASS project homepage loads the Orbit orb and issues zero player API requests');

    const downloadButton = '.project-hero a[href="/downloads"]';
    await js(`document.querySelector(${JSON.stringify(downloadButton)}).focus()`);
    await debug.sendCommand('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
    await debug.sendCommand('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
    await eventually('location.pathname==="/downloads" && document.querySelector("h1").textContent==="Download Orbit"',
      'desktop Downloads from the home button with Enter');
    await go('/');
    const headerLink = '.project-desktop-nav a[href="/downloads"]';
    await eventually(`location.pathname==="/" && Boolean(document.querySelector(${JSON.stringify(headerLink)}))`,
      'desktop header after returning home');
    await js(`(async () => {
      const link = document.querySelector(${JSON.stringify(headerLink)});
      link.scrollIntoView({block:'center',behavior:'instant'});
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    })()`);
    const position = await js(`(() => {
      const link = document.querySelector(${JSON.stringify(headerLink)});
      const bounds = link.getBoundingClientRect();
      const x = bounds.x + bounds.width / 2;
      const y = bounds.y + bounds.height / 2;
      if (document.elementFromPoint(x,y)?.closest('a') !== link) throw new Error('Downloads is not the pointer target');
      return {x,y};
    })()`);
    await debug.sendCommand('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...position});
    await debug.sendCommand('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...position});
    await eventually('location.pathname==="/downloads" && document.querySelector("h1").textContent==="Download Orbit"',
      'desktop Downloads from the header with a pointer');
    console.log('PASS desktop home and header Downloads links with keyboard and pointer');
    await go('/');
    await eventually('Boolean(document.querySelector(".project-orb canvas[data-orb-painted]"))', 'homepage after download checks');

    await layout(820,1100);
    await capture('homepage-tablet');
    await layout(390,844);
    await capture('homepage-mobile');
    await click('.project-mobile-nav summary');
    assert.ok(await js('document.querySelector(".project-mobile-nav").open'));
    await click('.project-mobile-nav a[href="/downloads"]');
    await eventually('location.pathname==="/downloads" && document.querySelector("h1").textContent==="Download Orbit"','mobile navigation to Downloads');
    assert.deepEqual(await js('[...document.querySelectorAll("[data-download-platform]")].map(card=>card.dataset.downloadPlatform)'),
      ['android','fire-tv','linux']);
    const expectedDownloads = releaseManifest.releases.filter(row=>row.publication).map(row=>row.publication.downloadUrl).sort();
    assert.deepEqual(await js('[...document.querySelectorAll("[data-release-download]")].map(link=>link.href).sort()'), expectedDownloads);
    assert.equal(await js('document.querySelectorAll("[data-publication=held] [data-release-download]").length'),0);
    assert.ok(await js('document.querySelector("a[href=\'/docs#installation\']") && document.querySelector("a[href=\'/app\']") ? true : false'));
    await layout(820,1100);
    await capture('downloads-tablet');
    await layout(320,800);
    await js('document.querySelector(".project-download-nav a").focus()');
    await debug.sendCommand('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
    await debug.sendCommand('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
    assert.equal(await js('document.activeElement.hash'),'#fire-tv');
    await capture('downloads-mobile');
    console.log('PASS tablet and mobile layouts, keyboard navigation, and exact manifest download links');

    await layout(1440,1000);
    await go('/features');
    await eventually('document.querySelectorAll(".project-shot").length===15','actual screenshot inventory');
    assert.ok(await js('[...document.querySelectorAll(".project-feature-index a[href^=\'#\']")].every(link=>document.getElementById(link.hash.slice(1)))'));
    await openGallery();
    await eventually('document.querySelector(".project-lightbox").open && document.querySelector(".project-lightbox img").naturalWidth>600','expanded screenshot');
    assert.equal(await js('document.querySelector(".project-lightbox h2").textContent'),'Music dashboard');
    await click('[aria-label="Next screenshot"]');
    await eventually('document.querySelector(".project-lightbox h2").textContent==="Stream dashboard" && document.querySelector(".project-lightbox img").complete','next screenshot');
    await capture('gallery-expanded');
    await debug.sendCommand('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
    await debug.sendCommand('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
    await eventually('!document.querySelector(".project-lightbox").open && document.activeElement===document.querySelector(".project-shot button")','Escape closes gallery and returns focus');
    console.log('PASS real screenshot lightbox, keyboard dismissal and focus restoration');

    const publicRoutes = ['/about','/downloads','/plugins','/roadmap','/docs','/docs/plugin-sdk','/licenses','/attributions','/privacy','/terms','/services','/security'];
    for (const route of publicRoutes) {
      const response=await fetch(new URL(route,base));
      const html=await response.text();
      assert.equal(response.status,200,route);
      assert.match(html,/<h1[ >]/,route);
      assert.match(html,/rel="canonical"/,route);
      assert.doesNotMatch(html,/orbit-hosted-shell/,route);
    }
    const sdk=await fetch(new URL('/docs/plugin-sdk/download',base));
    assert.equal(sdk.status,200);
    assert.match(sdk.headers.get('content-disposition') || '', /orbit-plugin-sdk\.md/);
    assert.match(await sdk.text(), /^# Orbit plugin SDK/);
    assert.match(await (await fetch(new URL('/sitemap.xml',base))).text(), /orbitmedia\.app\/features/);
    assert.match(await (await fetch(new URL('/robots.txt',base))).text(), /Disallow:\s*\/app/);
    assert.equal((await (await fetch(new URL('/manifest.webmanifest',base))).json()).start_url,'/app');
    await go('/about');
    assert.ok(await js('document.querySelector("#client-and-server").textContent.includes("paired-computer relay")'));
    await capture('about-desktop');
    await js('document.querySelector("#client-and-server").scrollIntoView({behavior:"instant"})');
    await capture('about-client-and-server');
    await layout(390,844);
    await capture('about-mobile');
    await layout(1440,1000);
    await go('/attributions');
    assert.ok(await js('document.body.textContent.includes("TMDB API")'));
    await capture('attributions-desktop');
    await go('/downloads');
    await capture('downloads-desktop');
    const expectedSource = projectConfig.repository ? `https://github.com/${projectConfig.repository}` : '/about#source';
    const sourceLinks = await js('[...document.querySelectorAll(".project-download-intro-actions a")].map(link=>link.getAttribute("href"))');
    assert.ok(sourceLinks.includes(expectedSource), 'Downloads links to the configured official source');
    await debug.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    assert.equal(await js('getComputedStyle(document.documentElement).scrollBehavior'),'auto');
    await debug.sendCommand('Emulation.setEmulatedMedia',{features:[]});
    if (projectConfig.repository) {
      await go('/licenses');
      const licenseLinks = await js('[...document.querySelectorAll(".project-page-section a")].map(link=>link.href)');
      assert.ok(licenseLinks.includes(`${expectedSource}/blob/HEAD/${projectConfig.licenseFile}`), 'Public license link');
      assert.ok(licenseLinks.includes(`${expectedSource}/blob/HEAD/${projectConfig.noticeFile}`), 'Public notice link');
    }
    await go('/plugins');
    await capture('plugins-desktop');
    console.log('PASS public pages, canonical URLs, plugin SDK, sitemap, robots, and installable app entry');

    await go('/');
    await layout(1200,630);
    await debug.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    assert.equal(await js('getComputedStyle(document.querySelector(".project-orbit-aurora")).animationName'),'none');
    await capture('orbit-social');
    await js(`localStorage.setItem('orbit-global-rgb-v1', JSON.stringify({mode:'static',color:'#e7a4cb',brightness:100,speed:1}));
      window.dispatchEvent(new Event('orbit-rgb-change'));`);
    await eventually('document.documentElement.dataset.orbitRgb==="active"','shared theme accent');
    await js(`localStorage.setItem('orbit-startup-v1', JSON.stringify({mode:'stream',lastDestination:null}));`);
    await click('.project-hero a[href="/app"]');
    await eventually('location.pathname==="/stream" && document.body.classList.contains("orbit-hosted-shell")','launch web player follows saved startup preference');
    await go('/settings#about');
    await eventually('document.body.classList.contains("orbit-hosted-shell") && document.querySelector(".orbit-settings-brand")?.getAttribute("href")==="/app"','Settings deep link and player return');
    await eventually('document.querySelector("#orbit-settings-heading").textContent==="About" && document.querySelector(".orbit-rgb-settings select").value==="static"','saved RGB settings and the About deep link');
    await go('/#setup=1', true);
    await eventually('location.pathname==="/music" && location.hash.includes("setup=")','legacy setup link stays on the app');
    const standalone = await debug.sendCommand('Page.addScriptToEvaluateOnNewDocument',{
      source:'Object.defineProperty(Navigator.prototype,"standalone",{get:()=>true,configurable:true})',
    });
    await go('/about');
    assert.equal(await js('navigator.standalone'),true,'Standalone test environment');
    await go('/', true);
    await eventually('location.pathname!=="/" && document.body.classList.contains("orbit-hosted-shell")','legacy installed app entry');
    await debug.sendCommand('Page.removeScriptToEvaluateOnNewDocument',{identifier:standalone.identifier});
    console.log('PASS shared RGB and reduced motion, Launch Orbit, saved startup, Settings, and legacy setup and installed app links');

    assert.deepEqual(unhandled,[],'Browser runtime errors');
  } finally {window.destroy();}
}

app.whenReady().then(run).then(()=>app.exit(0),error=>{console.error(error);app.exit(1);});
