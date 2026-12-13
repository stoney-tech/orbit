/**
 * Run with Electron and ffmpeg installed:
 * xvfb-run -a electron --no-proxy-server --ozone-platform=x11 --disable-gpu scripts/stream-dash.test.cjs
 */
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const {app, BrowserWindow} = require('electron');
const {buildSync} = require('esbuild');

const project = path.join(__dirname,'..');
const wait = ms => new Promise(resolve => setTimeout(resolve,ms));
const files = {
 'index.html':'text/html',
 'fixture.js':'text/javascript',
 'fixture.css':'text/css',
 'clear.mpd':'application/dash+xml',
 'protected.mpd':'application/dash+xml',
 'recovered-stream':'application/vnd.apple.mpegurl',
};
const fixtureSource = `
 import {createRoot} from 'react-dom/client';
 import BrowserVideo from './app/stream/browser-video';
 import {useState} from 'react';
 window.writes = [];
 window.recoveries = [];
 const recovery = new URLSearchParams(location.search).get('recover');
 const episodeTitle = 'A very long series title for a narrow phone in portrait · S2 E2 · A longer episode description';
 if (location.search.includes('hls') || recovery) {
  const canPlayType = HTMLMediaElement.prototype.canPlayType;
  HTMLMediaElement.prototype.canPlayType = function(type) {
   return type === 'application/vnd.apple.mpegurl' ? '' : canPlayType.call(this,type);
  };
 }
 function Fixture() {
  const [open, setOpen] = useState(true);
  const series = location.search.includes('series');
  const pathname = recovery ? '/broken.mp4' :
   location.search.includes('protected') ? '/protected.mpd' : location.search.includes('hls') ? '/hls.m3u8' : '/clear.mpd';
  const url = location.origin + pathname;
  const episodes = series ? [
   {id:'previous',title:'Previous episode',season:2,episode:1,position:12,duration:12},
   {id:'dash',title:episodeTitle,season:2,episode:2,position:3,duration:12},
   {id:'next',title:'Next episode fixture',season:2,episode:3,position:0,duration:12},
  ] : undefined;
  return open ? <main className="web-stream"><BrowserVideo item={{id:'dash',title:series ? episodeTitle : 'DASH fixture',position:3,url}}
   episodes={episodes} nextEpisode={episodes?.[2]} onSelectEpisode={series ? id => {window.selectedEpisode = id;} : undefined}
   onRecoverSource={recovery ? async source => {
    window.recoveries.push(source);
    if (recovery === 'fail') throw Error('Fixture alternate stream unavailable.');
    return {url:location.origin + '/recovered-stream',format:'hls'};
   } : undefined}
   onProgress={(_,position,duration) => window.writes.push([position,duration])}
   onClose={() => setOpen(false)}/></main> : null;
 }
 createRoot(document.getElementById('root')).render(<Fixture/>);
`;

function prepareFixture(folder) {
 fs.writeFileSync(path.join(folder,'index.html'),
  '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/fixture.css"><style>body{font-family:system-ui,sans-serif}</style><div id="root"></div><script src="/fixture.js"></script>');
 buildSync({
  stdin:{contents:fixtureSource,loader:'tsx',resolveDir:project},
  jsx:'automatic',
  bundle:true,
  outfile:path.join(folder,'fixture.js'),
 });
 const encoders = ['-hide_banner','-loglevel','error','-f','lavfi','-i','testsrc2=size=320x180:rate=20',
  '-f','lavfi','-i','sine=frequency=440','-f','lavfi','-i','sine=frequency=660',
  '-map','0:v','-map','0:v','-map','1:a','-map','2:a','-metadata:s:a:0','language=eng','-metadata:s:a:1','language=spa',
  '-t','12','-c:v','libx264','-preset','ultrafast','-pix_fmt','yuv420p','-g','40','-filter:v:1','scale=160:90',
  '-b:v:0','300k','-b:v:1','120k','-threads:v','2','-c:a','aac'];
 execFileSync('ffmpeg',[...encoders,'-adaptation_sets','id=0,streams=v id=1,streams=2 id=2,streams=3','-seg_duration','2','-f','dash',
  path.join(folder,'clear.mpd')]);
 execFileSync('ffmpeg',[...encoders,'-f','hls','-hls_time','2','-hls_playlist_type','vod',
  '-var_stream_map','a:0,agroup:audio,language:eng,default:yes,name:English a:1,agroup:audio,language:spa,name:Spanish v:0,agroup:audio,name:Video v:1,agroup:audio,name:VideoLow',
  '-master_pl_name','hls.m3u8','-hls_segment_filename',path.join(folder,'hls_%v_%d.ts'),path.join(folder,'hls_%v.m3u8')]);
 const manifest = fs.readFileSync(path.join(folder,'clear.mpd'),'utf8');
 const protection = '<ContentProtection schemeIdUri="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed"><Laurl>license-attempt</Laurl></ContentProtection>';
 fs.writeFileSync(path.join(folder,'protected.mpd'),manifest.replace(/<AdaptationSet\b[^>]*>/,match => match+protection));
}

app.commandLine.appendSwitch('autoplay-policy','no-user-gesture-required');
app.whenReady().then(async () => {
 const folder = fs.mkdtempSync(path.join(os.tmpdir(),'orbit-dash.'));
 let server;
 try {
  prepareFixture(folder);
  const requests = [];
  server = http.createServer((request,response) => {
   const key = new URL(request.url,'http://127.0.0.1').pathname.slice(1) || 'index.html';
   requests.push(key);
   const type = Object.hasOwn(files,key) ? files[key] :
    /^hls(?:_(?:English|Spanish|Video|VideoLow))?\.m3u8$/.test(key) ? 'application/vnd.apple.mpegurl' :
    /^hls_(?:English|Spanish|Video|VideoLow)_\d+\.ts$/.test(key) ? 'video/mp2t' :
    /^(?:init|chunk)-stream\d+(?:-\d+)?\.m4s$/.test(key) ? 'video/mp4' : undefined;
   if (!type) {response.writeHead(404).end();return;}
   const filename = key === 'recovered-stream' ? 'hls.m3u8' : key;
   response.writeHead(200,{'Content-Type':type,'Cache-Control':'no-store'}).end(fs.readFileSync(path.join(folder,filename)));
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  const url = 'http://127.0.0.1:'+server.address().port;
  const win = new BrowserWindow({width:1280,height:720,show:false,webPreferences:{backgroundThrottling:false}});
  const execute = js => win.webContents.executeJavaScript(js);
  async function check(js) {
   for (let attempt=0;attempt<150;attempt++) {
    if (await execute(js)) return;
    await wait(50);
   }
   throw Error(js+'\n'+await execute("document.body.innerText+'\\n'+JSON.stringify([...document.querySelectorAll('select')].map(s=>s.value))+' '+localStorage.getItem('orbit-stream-playback')")+' '+JSON.stringify(requests));
  }
  await win.loadURL(url);
  await check("document.querySelector('video')?.currentTime >= 3.2 && !document.querySelector('video').paused");
  await execute(`document.querySelector('[aria-label="Pause"]').click()`);
  await check('writes.some(([position,duration]) => position >= 3 && duration >= 11)');
  await execute(`{
   const video = document.querySelector('video');
   video.addTextTrack('subtitles','English','en');
   const subtitles = video.addTextTrack('subtitles','Spanish','es');
   subtitles.addCue(new VTTCue(2,7,'Fixture caption'));
  }`);
  const settings = '.orbit-video-settings';
  const showSettings = () => execute(`document.querySelector('[aria-label="Playback settings"]').click()`);
  const showTracks = () => execute(`document.querySelector('[aria-label="Audio and subtitles"]').click()`);
  const closePanel = () => execute(`document.querySelector('[aria-label="Close playback settings"]').click()`);
  const choose = (group,label) => execute(`[...document.querySelectorAll('[aria-label="${group}"] button')].find(button => button.textContent.includes(${JSON.stringify(label)})).click()`);
  const shot = async name => {
   if (!process.env.ORBIT_PLAYER_VISUAL_DIR) return;
   await execute('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
   fs.mkdirSync(process.env.ORBIT_PLAYER_VISUAL_DIR,{recursive:true});
   fs.writeFileSync(path.join(process.env.ORBIT_PLAYER_VISUAL_DIR,name+'.png'),(await win.webContents.capturePage()).toPNG());
  };
  win.setContentSize(390,844);
  await showSettings();
  await check(`document.querySelectorAll('[aria-label="Video quality options"] button').length === 3`);
  await choose('Playback speed','1.5×');
  await choose('Video quality options','90p');
  await check(`document.querySelector('[aria-label="Video quality options"] button[aria-pressed=true]')?.textContent.includes('90p') && document.querySelector('video').playbackRate === 1.5`);
  await shot('quality-and-speed-390');
  await choose('Video quality options','Auto');
  await check(`document.querySelector('[aria-label="Video quality options"] button[aria-pressed=true]')?.textContent.includes('Auto')`);
  await closePanel();
  await check(`document.activeElement?.getAttribute('aria-label') === 'Playback settings'`);
  await showTracks();
  await check(`document.querySelectorAll('[aria-label="Audio tracks"] button').length === 2 && document.querySelectorAll('[aria-label="Subtitle tracks"] button').length === 3`);
  await choose('Subtitle tracks','Spanish');
  await choose('Audio tracks','Spanish');
  await check(`document.querySelector('video').textTracks[1].mode === 'showing' && document.querySelector('[aria-label="Subtitle tracks"] button[aria-pressed=true]')?.textContent.includes('Spanish')`);
  await shot('audio-and-subtitles-390');
  if (process.env.ORBIT_PLAYBACK_SCREENSHOT) {
   win.setContentSize(390,844);
   await wait(100);
   fs.writeFileSync(process.env.ORBIT_PLAYBACK_SCREENSHOT,(await win.webContents.capturePage()).toPNG());
  }
  await execute(`[...document.querySelectorAll('${settings} button')].find(button => button.textContent.includes('Customize appearance')).click()`);
  await check(`document.querySelector('[aria-label="Subtitle font size"]') !== null`);
  await execute(`{
   const slider = document.querySelector('[aria-label="Subtitle font size"]');
   Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(slider,'31');
   slider.dispatchEvent(new Event('input',{bubbles:true}));
  }`);
  await check(`getComputedStyle(document.querySelector('.orbit-browser-video')).getPropertyValue('--orbit-caption-size') === '31px'`);
  await execute(`document.querySelector('[aria-label="Show subtitles 0.5 seconds later"]').click()`);
  await check(`document.querySelector('video').textTracks[1].cues[0].startTime === 2.5`);
  await shot('subtitle-appearance-390');
  await execute(`document.querySelector('.orbit-caption-save').click()`);
  await check(`JSON.parse(localStorage.getItem('orbit-stream-caption-appearance')).size === 31 &&
   JSON.parse(localStorage.getItem('orbit-stream-caption-appearance')).delay === 0.5 && Boolean(document.querySelector('[data-panel="tracks"]'))`);
  await choose('Subtitle tracks','Off');
  await check("document.querySelector('video').textTracks[1].mode === 'disabled'");
  await choose('Subtitle tracks','Spanish');
  await check("document.querySelector('video').textTracks[1].mode === 'showing'");
  await closePanel();
  await check(`document.activeElement?.getAttribute('aria-label') === 'Audio and subtitles'`);
  const captionShortcut = () => execute(`document.querySelector('.orbit-browser-video').dispatchEvent(
   new KeyboardEvent('keydown',{key:'c',bubbles:true,cancelable:true}))`);
  await captionShortcut();
  await check("document.querySelector('video').textTracks[1].mode === 'disabled'");
  await captionShortcut();
  await check("document.querySelector('video').textTracks[1].mode === 'showing'");
  await win.reload();
  await check("document.querySelector('video')?.playbackRate === 1.5 && getComputedStyle(document.querySelector('.orbit-browser-video')).getPropertyValue('--orbit-caption-size') === '31px'");
  await execute(`document.querySelector('video').addTextTrack('subtitles','Spanish','es');document.querySelector('video').addTextTrack('subtitles','English','en');`);
  await showTracks();
  await check(`document.querySelector('video').textTracks[0].mode === 'showing' && document.querySelector('[aria-label="Subtitle tracks"] button[aria-pressed=true]')?.textContent.includes('Spanish')`);
  await closePanel();
  await execute(`document.querySelector('[aria-label="Close video"]').click()`);
  await check("!document.querySelector('video')");
  assert.ok(requests.some(filename => filename.endsWith('.m4s')));
  requests.length = 0;
  await win.loadURL(url+'?hls=1');
  await check("document.querySelector('video')?.currentTime >= 3.2 && !document.querySelector('video').paused");
  await showSettings();
  await check(`document.querySelectorAll('[aria-label="Video quality options"] button').length === 3`);
  await choose('Video quality options','90p');
  await check(`document.querySelector('[aria-label="Video quality options"] button[aria-pressed=true]')?.textContent.includes('90p')`);
  await closePanel();
  await showTracks();
  await check(`document.querySelector('[aria-label="Audio tracks"] button[aria-pressed=true]')?.textContent.includes('Spanish')`);
  await choose('Audio tracks','English');
  await check(`document.querySelector('[aria-label="Audio tracks"] button[aria-pressed=true]')?.textContent.includes('English')`);
  assert.ok(requests.includes('hls_Spanish.m3u8'));
  requests.length = 0;
  await win.loadURL(url+'?recover=1');
  await check("window.recoveries.length === 1 && document.querySelector('video')?.currentTime >= 3.2 && !document.querySelector('video').paused");
  assert.ok(requests.includes('broken.mp4'));
  assert.ok(requests.includes('recovered-stream'));
  assert.ok(requests.some(filename => /^hls_Video(?:Low)?_\d+\.ts$/.test(filename)));
  assert.deepEqual(await execute('window.recoveries.map(source => new URL(source.url).pathname)'),['/broken.mp4']);
  await win.loadURL(url+'?recover=fail');
  await check("window.recoveries.length === 1 && Boolean(document.querySelector('.orbit-video-message[role=alert]'))");
  await wait(200);
  assert.equal(await execute('window.recoveries.length'),1);
  console.log('Passed direct video failure recovery with extensionless HLS, including resume position and bounded failure.');
  requests.length = 0;
  await win.loadURL(url+'?protected=1');
  await check("document.body.innerText.includes('requires content protection')");
  assert.ok(requests.includes('protected.mpd'));
  assert.ok(!requests.some(filename => filename.includes('license-attempt') || filename.endsWith('.m4s')));
  console.log('Passed HLS and DASH playback, quality selection, resume, progress, audio/subtitle switching, appearance and speed persistence, close, and protected DASH rejection.');
  await win.loadURL(url+'?series=1');
  await check("document.querySelector('video')?.currentTime >= 3.2");
  await execute(`document.querySelector('video').pause();document.querySelector('video').addTextTrack('subtitles','English','en');`);
  await check("document.querySelector('.orbit-video-heading span')?.textContent === 'S2 E2 · A longer episode description' && Boolean(document.querySelector('[aria-label=\"Audio and subtitles\"]'))");
  for (const [width,height] of [[320,700],[390,844],[430,932],[844,390],[1366,768]]) {
   win.setContentSize(width,height);
   await check(`innerWidth === ${width} && innerHeight === ${height}`);
   await check(`(() => {
    const visibleControls = [...document.querySelectorAll('.orbit-video-top button,.orbit-video-bottom button')];
    const allReachable = visibleControls.every(control => {
     const rect = control.getBoundingClientRect();
     return rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight && rect.width >= 44 && rect.height >= 44;
    });
    const episodes = document.querySelector('.orbit-video-episode-toggle').getBoundingClientRect();
    const title = document.querySelector('.orbit-video-heading strong').getBoundingClientRect();
    const tools = document.querySelector('.orbit-video-top .orbit-video-actions').getBoundingClientRect();
    return allReachable && title.right <= tools.left && Math.abs(episodes.left + episodes.width/2 - innerWidth/2) < 1;
   })()`);
   await wait(75);
   await shot('player-'+width+'x'+height);
  }
  for (const [width,height] of [[320,700],[844,390]]) {
   win.setContentSize(width,height);
   await check(`innerWidth === ${width} && innerHeight === ${height}`);
   await showTracks();
   await execute(`[...document.querySelectorAll('${settings} button')].find(button => button.textContent.includes('Customize appearance')).click()`);
   await check(`(() => {
    const panel = document.querySelector('[data-panel="appearance"]');
    const rect = panel.getBoundingClientRect();
    return rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight &&
     panel.scrollWidth <= panel.clientWidth;
   })()`);
   await execute(`document.querySelector('.orbit-caption-save').scrollIntoView({block:'nearest'})`);
   await check(`document.querySelector('.orbit-caption-save').getBoundingClientRect().bottom <=
    document.querySelector('[data-panel="appearance"]').getBoundingClientRect().bottom`);
   await closePanel();
  }
  win.setContentSize(390,844);
  await check('innerWidth === 390');
  await execute(`document.querySelector('.orbit-video-episode-toggle').click()`);
  await check(`document.activeElement?.id === 'orbit-video-episodes-title' && document.querySelector('.orbit-video-episodes [aria-current=true] strong')?.textContent === 'A longer episode description' && document.querySelector('.orbit-video-episodes [aria-current=true] small')?.textContent === 'Episode 2 · Now playing' && document.querySelector('.orbit-video-episodes progress')?.value > 0`);
  await check(`(() => {
   const sheet = document.querySelector('.orbit-video-episodes').getBoundingClientRect();
   return sheet.left >= 0 && sheet.right <= innerWidth && sheet.top >= 0 && sheet.bottom <= innerHeight;
  })()`);
  await shot('player-episodes-390');
  await execute(`document.querySelector('[aria-label="Close episode browser"]').click()`);
  await check(`document.activeElement?.className === 'orbit-video-episode-toggle'`);
  console.log('Passed player control alignment and 44px targets at five portrait and landscape sizes, long episode titles, and episode drawer progress and focus.');
 } finally {
  server?.close();
  fs.rmSync(folder,{recursive:true,force:true});
 }
}).then(() => app.exit(0),error => {
 console.error(error);
 app.exit(1);
});
