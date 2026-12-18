const {test} = require('node:test');
const assert = require('node:assert/strict');
const {EventEmitter, once} = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const native = path.resolve(__dirname, '../linux-release/work/orbit-ui-native');

// Install an offline HTTP handler before the packaged worker imports any provider.
// urllib still processes the 302. Only record host names and header presence.
const offline = String.raw`
import io, json, socket, urllib.request
from email.message import Message
from pathlib import Path
from urllib.response import addinfourl

def deny(*args, **kwargs):
    raise AssertionError('No sockets allowed')

def respond(handler, req):
    with Path(__file__).with_name('requests').open('a') as log:
        print(req.host, req.has_header('Authorization'), file=log)
    headers = Message()
    data = {}
    if req.host == 'search-api.torbox.app' and REDIRECT_API:
        data = {'success': True, 'data': {'torrents': [{'name':'Film.2021', 'hash':'b'*40}]}}
    elif req.host == 'index.invalid':
        data = None
    elif req.host != 'second.invalid':
        headers['Location'] = 'https://second.invalid/target'
    raw = b'<rss><channel/></rss>' if data is None else json.dumps(data).encode()
    reply = addinfourl(io.BytesIO(raw), headers, req.full_url, 302 if headers else 200)
    reply.msg = 'fixture'
    return reply

socket.create_connection = deny
urllib.request.getproxies = lambda: {}
urllib.request.HTTPSHandler.https_open = respond
`;

for (const [build, dir] of Object.entries({
  overlay: path.resolve(__dirname, '../linux-overlay'),
  release: path.join(native, 'source'),
})) {
  const downloads = require(path.join(dir, 'torbox-downloads.cjs'));
  for (const api of [false, true]) test(build+' packaged queue blocks '+(api?'API':'search')+' redirects',
    {timeout:10000}, async t => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-redirect-'));
      const app = Object.assign(new EventEmitter(), {isPackaged:true, getPath:()=>root});
      const previous = process.resourcesPath;
      t.after(()=>{
        app.emit('before-quit');
        if (previous === undefined) delete process.resourcesPath;
        else process.resourcesPath = previous;
        fs.rmSync(root,{recursive:true,force:true});
      });
      process.resourcesPath = path.join(root,'resources');
      const worker = path.join(process.resourcesPath,'app.asar.unpacked/norbits');
      fs.cpSync(path.join(native,'checkpoint/app.asar.unpacked/norbits'),worker,{recursive:true});
      const script = path.join(worker,'orbit_torrent.py');
      fs.writeFileSync(script,'REDIRECT_API = '+(api?'True':'False')+'\n'+offline+fs.readFileSync(script,'utf8'));
      const win = {isDestroyed:()=>false,webContents:{send(_,event){
        if (['complete','error'].includes(event.stage)) app.emit('result',event);
      }}};
      const queue = downloads({app,win,torbox:{get:async()=>'synthetic'},
        customSource:{get:async()=>({url:'https://index.invalid/api'})},silenceMs:5000});
      const result = once(app,'result');
      await queue.start({id:1,title:'Film',year:2021,imdbId:'tt1234567'});
      const [event] = await result;
      assert.deepEqual(fs.readFileSync(path.join(worker,'requests'),'utf8').trim().split('\n'),
        ['search-api.torbox.app True', api ? 'api.torbox.app True' : 'index.invalid False']);
      assert.equal(event.stage,'error');
      assert.doesNotMatch(event.message,/synthetic|second\.invalid/);
    });
}
