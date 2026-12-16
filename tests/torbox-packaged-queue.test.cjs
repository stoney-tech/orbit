const {test} = require('node:test');
const assert = require('node:assert/strict');
const {EventEmitter, once} = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const native = path.resolve(__dirname, '../linux-release/work/orbit-ui-native');
const unpacked = path.join(native, 'checkpoint/app.asar.unpacked');

// Run the unchanged worker and provider as siblings. Only the search fixture
// replaces external I/O, before any candidate or provider request is made.
const fixture = `
from pathlib import Path
import socket
import norbits_torbox as provider

assert Path(provider.__file__).resolve() == Path(__file__).resolve().with_name('norbits_torbox.py')

def offline(*args, **kwargs):
    raise AssertionError('Unexpected network call')

socket.create_connection = offline
digest = 'b' * 40

def search(*args):
    return [dict(title='Film.2021', rank=1, poor_source=False,
                 magnet='magnet:?xt=urn:btih:' + digest)]

def api(_, endpoint, **kwargs):
    if endpoint == 'checkcached':
        return [{'hash': digest}] if CACHED else []
    if endpoint == 'createtorrent':
        return {'torrent_id': 42}
    if endpoint == 'requestdl':
        return 'https://fixture.invalid/video'
    assert endpoint == 'myitem'
    return ITEM

provider.api = api
`;

for (const [build, dir] of Object.entries({
  overlay: path.resolve(__dirname, '../linux-overlay'),
  release: path.join(native, 'source'),
})) {
  const downloads = require(path.join(dir, 'torbox-downloads.cjs'));
  for (const [label, item, expected, cached=false, message=/flagged.*unavailable/] of [
    ...['error', 'failed', 'dead', 'missingfiles'].flatMap(state =>
      [false, true].map(cached => [
        (cached ? 'cached ' : 'polled ')+state,
        "download_state='"+state+"', files=[dict(id=0, name='Film.2021.mkv')]",
        'error', cached, /could not download/i,
      ])),
    ['cached unfinished', "download_finished=False, files=[dict(id=0, name='Film.2021.mkv')]",
      'error', true, /not available yet/i],
    ['flagged download', 'is_infected=True', 'error'],
    ['flagged file', 'files=[dict(id=0, infected=True)]', 'error'],
    ['malformed download flag', 'is_infected=1', 'error'],
    ['malformed file flag', "files=[dict(id=0, infected='false')]", 'error'],
    ['false download flag', 'is_infected=False', 'complete'],
    ['absent flags', 'files=[dict(id=0)]', 'complete'],
    ['unscanned file', 'files=[dict(id=0, infected=None)]', 'complete'],
  ]) test(build+' packaged Download to TorBox handles '+label, {timeout:10000}, async t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-queue-'));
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
    fs.cpSync(path.join(unpacked,'norbits'),worker,{recursive:true});
    fs.writeFileSync(path.join(worker,'norbits_torbox_search.py'),
      fixture+'\nCACHED = '+(cached?'True':'False')+
      '\nITEM = dict(id=42, download_finished=True, download_present=True)\nITEM.update('+item+')\n');
    const win = {isDestroyed:()=>false,webContents:{send(_,event){
      if (['complete','error'].includes(event.stage)) app.emit('result',event);
    }}};
    const queue = downloads({app,win,torbox:{get:async()=>'synthetic'},silenceMs:5000});
    const result = once(app,'result');
    await queue.start({id:1,title:'Film',year:2021});
    const [event] = await result;
    assert.equal(event.stage,expected);
    if (expected === 'error' && /^(malformed|flagged)/.test(label)) {
      const malformed = label.startsWith('malformed');
      assert.equal(event.message, malformed ? 'Video unavailable. TorBox returned an invalid safety flag.'
        : 'TorBox flagged this download or file. It is unavailable.');
      assert.equal(event.category, malformed ? 'unavailable' : 'flagged');
    } else if (expected === 'error') assert.match(event.message,message);
    assert.doesNotMatch(JSON.stringify(event),/clean|virus.free|malware.free/i);
  });
}
