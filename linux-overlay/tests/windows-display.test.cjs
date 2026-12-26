'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {EventEmitter}=require('node:events');
const root=process.env.ORBIT_DESKTOP_TEST_SOURCE||path.resolve(__dirname,'..');
const source=fs.readFileSync(path.join(root,'personal-main.cjs'),'utf8');

// Load the actual Electron bootstrap through window creation, stopping before
// tray, library, account, network and profile initialization. No GUI is opened.
async function fixture({platform='win32',launchFullscreen=false}={}){
 const stop=new Error('end of isolated display initialization');
 let start;
 const app=Object.assign(new EventEmitter(),{
  getPath:()=>'/fixture',setName(){},setAppUserModelId(){},
  requestSingleInstanceLock:()=>true,whenReady:()=>({then:fn=>{start=fn;}}),
 });
 const state={fullscreen:false,destroyed:false,changes:[],ipc:new Map()};
 const contents=Object.assign(new EventEmitter(),{mainFrame:{},send(){}});
 const win=Object.assign(new EventEmitter(),{
  webContents:contents,isDestroyed:()=>state.destroyed,isFullScreen:()=>state.fullscreen,
  setFullScreen:value=>{state.fullscreen=value;state.changes.push(value);},setBackgroundMaterial(){},
 });
 const electron={
  app,screen:new EventEmitter(),Menu:{setApplicationMenu(){}},protocol:{registerSchemesAsPrivileged(){}},
  ipcMain:{handle:(name,fn)=>{assert.ok(!state.ipc.has(name));state.ipc.set(name,fn);}},
  BrowserWindow:class{constructor(options){assert.equal(options.webPreferences.nodeIntegration,false);
   assert.equal(options.webPreferences.contextIsolation,true);assert.equal(options.webPreferences.sandbox,true);return win;}},
  Tray:class{constructor(){throw stop;}},
 };
 const readConfig=file=>{assert.equal(path.basename(file),'personal-config.json');return JSON.stringify({launchFullscreen});};
 const bindings={electron,'node:os':{release:()=>'10.0.22631'},'node:fs':{readFileSync:readConfig},'node:path':path};
 vm.runInNewContext(source,{__dirname:'/fixture',process:{argv:[],env:{},platform},
  require:id=>{assert.ok(Object.hasOwn(bindings,id),id);return bindings[id];},clearTimeout,setTimeout});
 await assert.rejects(start(),error=>error===stop);
 state.event={sender:contents,senderFrame:contents.mainFrame};
 state.invoke=(action,args,event=state.event)=>state.ipc.get('orbit-entertainment')(event,action,args);
 state.key=data=>{let used=false;contents.emit('before-input-event',{preventDefault(){used=true;}},{type:'keyDown',...data});return used;};
 return state;
}

test('Windows honors the persisted launch state and window shortcuts once',async()=>{
 const m=await fixture({launchFullscreen:true});
 assert.equal(m.fullscreen,true);
 for(const data of [{key:'F11',control:true},{key:'F11',isAutoRepeat:true},{key:'F11',type:'keyUp'},{key:'Escape'}])
  assert.equal(m.key(data),false);
 assert.equal(m.key({key:'Escape',control:true}),true);
 assert.equal(m.key({key:'F11'}),true);
 assert.deepEqual(m.changes,[true,false,true]);
});
test('Windows visualizer uses the owning Electron window and supports exit',async()=>{
 const m=await fixture();
 assert.equal(await m.invoke('fullscreen-state'),false);
 await m.invoke('visualizer-fullscreen',{enabled:true});
 await m.invoke('visualizer-fullscreen',{enabled:true});
 assert.equal(await m.invoke('fullscreen-state'),true);
 await m.invoke('visualizer-fullscreen',{enabled:false});
 await m.invoke('fullscreen',{toggle:true});
 await m.invoke('fullscreen',{enabled:false});
 assert.deepEqual(m.changes,[true,false,true,false]);
});
test('Windows display bridge rejects foreign senders, subframes, closed windows and unavailable actions',async()=>{
 const m=await fixture();
 for(const event of [{...m.event,sender:{}},{...m.event,senderFrame:{}},{}])
  await assert.rejects(m.invoke('fullscreen',{enabled:true},event),/Untrusted sender/);
 for(const action of ['mpv-auto','native-player-command','browser','plugins-open','unknown'])
  await assert.rejects(m.invoke(action,{}),/unavailable/i);
 await assert.rejects(m.invoke('visualizer-fullscreen',{enabled:'true'}),/Invalid/);
 m.destroyed=true;
 await assert.rejects(m.invoke('fullscreen',{enabled:true}),/Untrusted sender/);
 assert.deepEqual(m.changes,[]);
});
test('Linux keeps its own IPC registration and its existing shortcuts',async()=>{
 const m=await fixture({platform:'linux'});
 assert.equal(m.ipc.has('orbit-entertainment'),false);
 assert.equal(m.key({key:'F11'}),true);
 assert.equal(m.key({key:'Escape',control:true}),true);
 assert.deepEqual(m.changes,[true,false]);
});
