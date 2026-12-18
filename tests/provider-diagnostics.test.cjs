const test=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {setTimeout:sleep}=require('node:timers/promises');

const secret='SyntheticSecret123456';
const unsafe=[
  secret, '%53%79%6e%74%68', 'Authorization: Bearer '+secret,
  ...['apikey','api_key','token','passkey'].map(key=>'GET /search?'+key+'='+secret),
  'https:/[broken/'+secret, 'magnet:?xt=abc&tr='+encodeURIComponent('https://tracker.invalid/'+secret),
  encodeURIComponent(encodeURIComponent('https://fixture.invalid/?apikey='+secret)),
].join(' ');
const auth='TorBox rejected the credentials.';
function harness(t,records){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'orbit-diag-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const scriptPath=path.join(dir,'worker.py');
  fs.writeFileSync(scriptPath,'import sys\nsys.stdin.readline()\n'+
    records.map(record=>'print('+JSON.stringify(JSON.stringify(record))+',flush=True)').join('\n'));
  const events=[];
  return {scriptPath,dir,events,app:Object.assign(new EventEmitter(),{getPath:()=>dir}),
    win:{isDestroyed:()=>false,webContents:{send:(_,event)=>events.push(event)}},
    vpnGuard:{status:async()=>({address:'fixture'}),watch:()=>()=>{}},torbox:{get:async()=>secret}};
}

for(const name of ['overlay','source','baseline']){
  const dir=path.resolve(__dirname,name==='overlay'?'../linux-overlay':'../linux-release/work/orbit-ui-native/'+name);
  for(const [category,message] of [
    ['choose-file','Choose a file.'],
    ['unavailable','Video unavailable. TorBox returned an invalid safety flag.'],
    ['flagged','TorBox flagged this download or file. It is unavailable.'],
    ['provider','The provider request failed.'],
  ]) test(name+' safe outcome '+category,async t=>{
    const ctx=harness(t,[{category:category==='provider'?'choose-file':category,
      error:category==='provider'?'Choose a file. '+unsafe:message}]);
    const downloads=require(path.join(dir,'torbox-downloads.cjs'))(ctx);
    await downloads.start({id:1,title:'Film',year:2021});
    for(let i=0;i<200&&!ctx.events.some(e=>e.stage==='error');i++)await sleep(10);
    const event=downloads.list()[0];
    assert.equal(event.stage,'error');
    assert.ok(event.message===message);
    assert.equal(event.category,category);
  });

  for(const control of [false,true]) test(name+' download diagnostics '+(control?'control':'private'),async t=>{
    const ctx=harness(t,[{stage:'torbox-download',percent:65,state:control?'downloading':unsafe},
      {error:control?auth:unsafe}]);
    const downloads=require(path.join(dir,'torbox-downloads.cjs'))(ctx);
    await downloads.start({id:1,title:'Film',year:2021});
    for(let i=0;i<200&&!ctx.events.some(e=>e.stage==='error');i++)await sleep(10);
    const progress=ctx.events.find(e=>e.stage==='downloading');
    assert.equal(progress?.percent,65);
    assert.ok(progress.state===(control?'downloading':'unknown'));
    assert.ok(downloads.list()[0].message===(control?auth:'The provider request failed.'));
  });

  test(name+' worker errors, status and timing file',async t=>{
    const ctx=harness(t,[{stage:'search-complete',count:3,source:'TorBox',extra:unsafe,elapsed:1.2},
      {error:unsafe}]);
    const player=require(path.join(dir,'torrent-player.cjs'))(ctx);
    const error=await player.play({title:'Film',year:2021}).catch(e=>e);
    assert.ok(error.message==='The provider request failed.');
    const log=path.join(ctx.dir,'autostream-timings.jsonl');
    for(let i=0;i<200;i++){
      if(fs.existsSync(log)&&fs.readFileSync(log,'utf8').includes('search-complete'))break;
      await sleep(10);
    }
    for(const events of [ctx.events,fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse)]){
      const event=events.find(e=>e.stage==='search-complete');
      assert.equal(event.count,3);
      assert.equal(event.source,'TorBox');
      assert.equal(event.stageSeconds,1.2);
      assert.ok(!('extra' in event));
    }
  });
}

test('connection diagnostics retain known states and omit exception targets',async()=>{
  const main=fs.readFileSync(path.resolve(__dirname,'../linux-release/work/orbit-ui-native/baseline/connector-main.cjs'),'utf8');
  // Exercise the actual persistence handler without starting Electron.
  const handler=main.slice(main.indexOf('let reports='),main.indexOf('\n',main.indexOf("ipcMain.handle('connector-report'")));
  let report,snapshot;
  require('node:vm').runInNewContext(handler,{
    path,folder:'fixture',protect:fn=>fn,ipcMain:{handle:(_,fn)=>{report=fn;}},
    fs:{writeFile:async(_,text)=>{snapshot=JSON.parse(text);},rename:async()=>{}},
  });
  report({phase:'connection',message:'connected'});
  report({phase:'error',message:unsafe});
  await sleep(0);
  assert.equal(snapshot.recent[0].message,'connected');
  assert.ok(snapshot.latest.message==='Connection failed.');
});
