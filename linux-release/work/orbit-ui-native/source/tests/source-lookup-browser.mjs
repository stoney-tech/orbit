import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {cpSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as delay} from 'node:timers/promises';

const [archive, installed, video, output] = process.argv.slice(2, 6).map(value => path.resolve(value));
const before = process.argv.includes('--before');
const startupOnly = process.argv.includes('--profile-startup');
assert.ok(!existsSync(output), 'Use a fresh fixture directory');
const runtime = path.join(output, 'runtime');
const profile = path.join(output, 'profile');
mkdirSync(profile, {recursive:true});
cpSync(installed, runtime, {recursive:true, verbatimSymlinks:true});
const resources = path.join(runtime, 'resources');
cpSync(archive, path.join(resources, 'app.asar'));
const calls = path.join(output, 'resolver-calls.txt');
const title = 'An Observatory Beyond the Last Island and the Long Night at Sea';
const movies = ['success', 'empty', 'incomplete', 'file', 'unconfigured'].map((mode, index) => ({
 id:'qa-source-'+mode, imdbId:'tt998888'+index, title:title+' ('+mode+')', year:2026, type:'movie', external:true,
 genres:['Adventure'], description:'An authorized audiovisual test fixture.',
}));
const db = new DatabaseSync(path.join(profile, 'recommendations.sqlite'));
try {
 db.exec('CREATE TABLE discovery(id TEXT PRIMARY KEY,data TEXT NOT NULL); CREATE TABLE discovery_config(key TEXT PRIMARY KEY,value INTEGER NOT NULL)');
 const insert = db.prepare('INSERT INTO discovery VALUES(?,?)');
 for(const movie of movies) insert.run(movie.id, JSON.stringify(movie));
 db.prepare("INSERT INTO discovery_config VALUES('updated',?)").run(Date.now());
} finally {db.close()}

// Replace the resolver only inside the throwaway runtime. The real Electron IPC, title
// renderer, cancellation and mpv handoff handle these controlled messages.
const resolver = path.join(resources, 'app.asar.unpacked/norbits/orbit_torrent.py');
assert.equal(realpathSync(resolver), resolver);
writeFileSync(resolver, `
import http.server, json, os, sys, time
r = json.loads(sys.stdin.readline())
mode = r['title'].rsplit('(', 1)[-1].rstrip(')')
with open(${JSON.stringify(calls)}, 'a') as log:
    log.write(json.dumps([mode, r.get('imdbId'), r['year'], r['season'], r['episode'], r['excluded']]) + '\\n')
def emit(**values):
    print(json.dumps(values), flush=True)
emit(stage='search', source='TorBox')
time.sleep(1.5)
emit(stage='search-complete', source='TorBox', count=0)
if mode == 'unconfigured':
    emit(stage='search-unavailable', source='Torznab')
    emit(error='No matching releases were found. Search unavailable: Torznab.')
    sys.exit(0)
emit(stage='search', source='Orion')
time.sleep(1.5)
emit(stage='search-complete', source='Orion', count=int(mode in ('file', 'success')))
if mode == 'incomplete':
    emit(stage='search-unavailable', source='Custom source')
    emit(error='No matching releases were found. Search unavailable: Torznab.')
elif mode == 'empty':
    emit(error='No matching releases were found.')
else:
    emit(stage='torbox-check', source='Orion')
    time.sleep(1)
    if mode == 'file':
        emit(error='No matching cached TorBox release was found for this title or episode.')
    else:
        class Video(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                data = open(${JSON.stringify(video)}, 'rb').read()
                self.send_response(200)
                self.send_header('Content-Type', 'video/mp4')
                self.send_header('Content-Length', str(len(data)))
                self.end_headers()
                self.wfile.write(data)
            def log_message(self, *args):
                pass
        server = http.server.HTTPServer(('127.0.0.1', 0), Video)
        emit(release='urn:btih:' + 'ab' * 20, resolution='SD', source='TorBox')
        emit(url='http://127.0.0.1:%s/video' % server.server_port, provider='torbox')
        server.serve_forever()
`);

const trace = startupOnly && process.env.ORBIT_QA_EXEC_TRACE === '1' ?
 ['strace','-qq','-f','-ttt','-e','trace=execve','-o',path.join(output,'exec.log')] : [];
const child = spawn('xvfb-run', ['-a','-s','-screen 0 1440x1000x24 -nolisten tcp',...trace,path.join(runtime,'orbit-media-linux'),
 '--ozone-platform=x11','--remote-debugging-port=0','--profile-dir='+profile],
 {env:{...process.env,XDG_CONFIG_HOME:path.join(output,'config'),XDG_DATA_HOME:path.join(output,'data')},detached:true,stdio:'ignore'});
let socket;
async function until(label, probe) {
 for(let i=0;i<180;i++) {
  const value = await probe();
  if(value) return value;
  await delay(80);
 }
 throw Error('Timed out waiting for '+label);
}
try {
 const port = await until('DevTools',()=>existsSync(path.join(profile,'DevToolsActivePort'))&&
  readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split('\n')[0]);
 const target = await until('Orbit renderer',async()=>(await (await fetch('http://127.0.0.1:'+port+'/json/list')).json())
  .find(page=>page.url.endsWith('/desktop-ui/index.html')));
 socket = new WebSocket(target.webSocketDebuggerUrl);
 await once(socket,'open');
 const callbacks = new Map();
 let seq = 0;
 socket.addEventListener('message',event=>{
  const {id,result,error} = JSON.parse(event.data);
  if(callbacks.has(id)) {callbacks.get(id)(error,result); callbacks.delete(id)}
 });
 const cdp = (method,params={}) => new Promise((resolve,reject)=>{
  const id=++seq;
  const timer=setTimeout(()=>{callbacks.delete(id);reject(Error('CDP timed out on '+method))},5000);
  callbacks.set(id,(error,result)=>{clearTimeout(timer);if(error)reject(Error(error.message));else resolve(result)});
  socket.send(JSON.stringify({id,method,params}));
 });
 const page = async expression => {
  const result = await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
  if(result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description);
  return result.result.value;
 };
 const shot = async name => {
  const result = await cdp('Page.captureScreenshot',{format:'png'});
  writeFileSync(path.join(output,name+'.png'),Buffer.from(result.data,'base64'));
 };
 const click = label => until(label,()=>page(`(()=>{
  const button=[...document.querySelectorAll('button')].find(item=>item.getClientRects().length&&!item.disabled&&
   (item.textContent.trim()===${JSON.stringify(label)}||item.getAttribute('aria-label')===${JSON.stringify(label)}));
  if(!button)return false;button.click();return true;
 })()`));
 const statusText = () => page(`[...document.querySelectorAll('.center-content [role="status"]')].map(e=>e.textContent).join(' ')`);
 const expectStatus = message => until(message,async()=> (await statusText()).includes(message));
 async function open(mode) {
  await page(`window.dispatchEvent(new CustomEvent('orbit-desktop-navigate',{detail:'Movies'}))`);
  const selector = JSON.stringify('[data-media-id="qa-source-'+mode+'"]');
  await until('poster '+mode,()=>page(`(()=>{const poster=document.querySelector(${selector});if(!poster?.getClientRects().length)return false;poster.click();return true})()`));
  if(startupOnly)writeFileSync(path.join(output,'started.json'),JSON.stringify({clicked:Date.now()}));
  await click('Play');
 }
 await click('Skip setup');
 await open('success');
 await expectStatus(before?'Searching TorBox…':'Finding source…');
 await shot(before?'linux-before':'linux-after');
 if(!before) {
  if(!startupOnly)await cdp('Emulation.setDeviceMetricsOverride',{width:740,height:720,deviceScaleFactor:1,mobile:false});
  await cdp('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  await delay(1800);
  assert.equal(await page(`document.querySelector('.orbit-source-lookup [role="status"]').textContent.trim()`),'Finding source…');
  assert.equal(await page(`getComputedStyle(document.querySelector('.orbit-source-lookup-indicator')).animationName`),'none');
  assert.equal(await page(`document.querySelector('.orbit-source-lookup').getBoundingClientRect().right<=innerWidth`),true);
  await shot('linux-after-narrow');
  await cdp('Emulation.clearDeviceMetricsOverride');
 }
 const native = () => page('orbitDesktop.entertainment("native-player-state")');
 const frame = await until('advancing mpv video',async()=>{const state=await native();return state?.position>(startupOnly ? .10 : 1)&&state});
 if(startupOnly)writeFileSync(path.join(output,'advancing.json'),JSON.stringify({observed:Date.now(),position:frame.position}));
 await delay(320);
 const advanced = await native();
 assert.equal(advanced.id,frame.id);
 assert.ok(advanced.position>frame.position);
 await shot('linux-player');
 console.log('Native mpv kept one player and advanced to '+advanced.position.toFixed(2)+' s using the SD fixture.');
 await page(`orbitDesktop.entertainment('native-player-command',${JSON.stringify({id:advanced.id,action:'stop'})})`);
 await until('native player closed',async()=>!await native());
 if(!startupOnly&&!before) {
  await open('empty');
  await expectStatus('No matching source found.');
  const data = readFileSync(calls, 'utf8');
  await until('Details',()=>page(`(()=>{const detail=document.querySelector('.orbit-source-lookup-details summary');if(!detail)return false;detail.click();return true})()`));
  await shot('linux-details');
  await page(`document.querySelector('.orbit-source-lookup-details summary').click()`);
  assert.equal(readFileSync(calls, 'utf8'),data);
  await open('incomplete');
  await expectStatus('Couldn’t complete the search.');
  await click('Retry');
  await expectStatus('Finding source…');
  await until('Retry reached the resolver',()=>readFileSync(calls,'utf8').trim().split('\n').length===4);
  await click('Cancel search');
  await delay(1800);
  assert.ok(!(await statusText()).includes('Finding source…'));
  assert.ok(!(await statusText()).includes('Couldn’t complete'));
  await open('unconfigured');
  await expectStatus('Connect a discovery source in Connections.');
  await click('Open Connections');
  await until('Connections settings',()=>page(`Boolean([...document.querySelectorAll('.settings-tabs button')].find(button=>button.textContent.trim()==='Connections'&&button.getAttribute('aria-pressed')==='true'))`));
  await open('file');
  await expectStatus('Couldn’t confirm a playable file for this source.');
  await until('unchanged download offer',()=>page(`[...document.querySelectorAll('button')].some(button=>button.textContent==='Download to TorBox'&&button.getClientRects().length)`));
  const rows = readFileSync(calls,'utf8').trim().split('\n').map(JSON.parse);
  assert.deepEqual(rows.map(row=>row[0]),['success','empty','incomplete','incomplete','unconfigured','file']);
  console.log('One resolver invocation per Play or Retry, stable during resize, with clean cancellation and passive Details.');
 }
} finally {
 socket?.close();
 try {process.kill(-child.pid,'SIGTERM')} catch {}
}
