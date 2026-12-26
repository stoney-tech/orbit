'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const {EventEmitter}=require('node:events');
const {setImmediate:turn}=require('node:timers/promises');
const root=process.env.ORBIT_DESKTOP_TEST_SOURCE||path.resolve(__dirname,'..');
function load(name,stubs={}){
 const mod={exports:{}};
 const source=fs.readFileSync(path.join(root,name),'utf8');
 const allowed=['node:crypto','node:path','node:os','node:net','node:readline'];
 const bindings={module:mod,__dirname:root,process:{env:{DISPLAY:':fixture'}},setInterval,clearInterval,
  setImmediate,setTimeout,clearTimeout,AbortController,AbortSignal,URL,
  require:id=>{if(Object.hasOwn(stubs,id))return stubs[id];assert.ok(allowed.includes(id),id);return require(id);}};
 vm.runInNewContext(source,bindings,{filename:name});
 return mod.exports;
}
function player(t){
 const calls=[],events=[],opens=[],app=new EventEmitter();
 const win={isDestroyed:()=>false,webContents:{send:(channel,data)=>events.push([channel,data])}};
 const sources=['A','B','C'];
 const factory=load('torrent-player.cjs',{
  'node:fs':{},'node:child_process':{spawn:()=>assert.fail('unexpected worker')},
  './source-quality.cjs':{createQualitySession:()=>({
   next:async()=>{const id=sources.shift();if(!id)throw Error('exhausted');calls.push(id);
    return {id,label:id,url:'https://fixture.invalid/'+id,sources:[]};}
  })},
 });
 const p=factory({app,win,watchInterval:60000,quality:{maximum:()=>1080},mpv:{
  play:async options=>{opens.push(options);return {id:options.sourceInfo.id};},command:()=>true,
 }});
 t.after(()=>app.emit('before-quit'));
 const start=()=>p.play({title:'Generated series',season:2,episode:7,year:2026,position:31.125});
 return {start,calls,opens,events,p};
}
const failure={reason:'error',started:true,code:1};
test('an already authorized startup retry preserves native pause and position',async t=>{
 const {start,calls,opens}=player(t);await start();
 const a=opens[0];assert.notEqual(a.startPaused,true);
 a.onEvent({type:'pause',paused:true});a.onExit(failure);await turn();
 assert.deepEqual(calls,['A','B']);assert.equal(opens[1].position,31.125);assert.equal(opens[1].startPaused,true);
 opens[1].onEvent({type:'pause',paused:false});opens[1].onExit(failure);await turn();
 assert.deepEqual(calls,['A','B','C']);assert.notEqual(opens[2].startPaused,true);
});
test('retired events and duplicate exits cannot open or change a replacement',async t=>{
 const {start,calls,opens,events}=player(t);await start();
 const a=opens[0];a.onEvent({type:'pause',paused:true});a.onExit(failure);await turn();
 const before=events.length;
 a.onEvent({type:'pause',paused:false});a.onEvent({type:'progress',position:1,duration:95});
 a.onEvent({type:'first-frame'});a.onExit(failure);await turn();
 assert.equal(events.length,before);assert.deepEqual(calls,['A','B']);
 opens[1].onExit(failure);await turn();assert.deepEqual(calls,['A','B','C']);
 assert.equal(opens[2].startPaused,true);assert.equal(opens[2].position,31.125);
});
test('cancel during a queued retry does not reopen',async t=>{
 const {start,calls,opens,p}=player(t);await start();opens[0].onExit(failure);p.cancel();await turn();
 assert.deepEqual(calls,['A']);
});
test('ordinary buffering, normal end and explicit quit do not request alternate opens',async t=>{
 for(const reason of ['quit','eof']){
  const {start,opens,calls}=player(t);await start();const a=opens[0];
  a.onEvent({type:'buffering',buffering:true});a.onEvent({type:'pause',paused:true});
  await turn();assert.deepEqual(calls,['A']);a.onExit({started:true,reason,code:0});await turn();
  assert.deepEqual(calls,['A']);
 }
});
test('the quality gate still prevents new associations after first frame',async t=>{
 const {start,opens,calls}=player(t);await start();opens[0].onEvent({type:'first-frame'});
 opens[0].onExit(failure);await turn();assert.deepEqual(calls,['A']);
});
test('mpv receives explicit pause only on requested handoff, before any media can start',async()=>{
 for(const startPaused of [true,false]){
  const stop=Error('fixture captured arguments');let actual;
  const spawn=(name,args)=>{
   if(name==='mpv'){actual=[...args];throw stop;}
   assert.equal(name,'/usr/bin/python3');
   const helper=Object.assign(new EventEmitter(),{stdin:new EventEmitter(),stdout:{},kill(){}});
   return helper;
  };
  const playerFactory=load('mpv-player.cjs',{
   'node:child_process':{spawn},'node:fs/promises':{mkdtemp:async()=>'/fixture',writeFile:async()=>{},copyFile:async()=>{},rm:async()=>{}},
   'node:readline':{createInterface(){const e=Object.assign(new EventEmitter(),{close(){}});queueMicrotask(()=>e.emit('line','1'));return e;}},
   './mpv-settings.cjs':{},'./audio-policy.cjs':{},'./playback-extras.cjs':{},'./playback-markers.cjs':{},
  });
  const win=Object.assign(new EventEmitter(),{isDestroyed:()=>false,webContents:{isDestroyed:()=>false},getNativeWindowHandle:()=>Buffer.alloc(8)});
  const mpv=playerFactory({win,app:new EventEmitter(),settings:{get:()=>({audio:'auto',subtitleBackground:0})}});
  await assert.rejects(mpv.play({url:'https://fixture.invalid/video',position:31.125,startPaused}),e=>e===stop);
  assert.equal(actual.includes('--pause=yes'),startPaused);
  assert.ok(actual.includes('--start=31.125'));assert.equal(actual.at(-1),'--playlist=-');
  assert.ok(!actual.some(value=>value.includes('fixture.invalid')));
 }
});
