const {WebContentsView,session,ipcMain}=require('electron');
const fs=require('node:fs/promises');
const path=require('node:path');
const vpnGuard=require('./vpn-guard.cjs');

const toolbarHeight=54;
function address(value){
 const url=new URL(value);
 if(!['https:','http:'].includes(url.protocol)||url.username||url.password)throw Error('Enter a web address beginning with https:// or http://');
 return url.href;
}

module.exports=function createBrowser(app,win){
 let active,blocker,lastMouse;
 const partition=session.fromPartition('persist:orbit-entertainment-browser');
 partition.setPermissionRequestHandler((_contents,_permission,callback)=>callback(false));
 partition.setPermissionCheckHandler(()=>false);

 function setupBlocking(){
  return blocker??=(async()=>{
   try{
    const {ElectronBlocker}=await import('@ghostery/adblocker-electron');
    const cache={path:path.join(app.getPath('userData'),'browser-filter-cache.bin'),read:fs.readFile,write:fs.writeFile};
    const engine=await ElectronBlocker.fromPrebuiltAdsAndTracking((url,options)=>fetch(url,{...options,signal:AbortSignal.timeout(12000)}),cache);
    return engine;
   }catch{blocker=undefined;return null;}
  })();
 }
 function resize(){
  if(!active||win.isDestroyed())return;
  const [width,height]=win.getContentSize();
  const top=active.htmlFullscreen||active.playback?0:toolbarHeight;
  active.toolbar.setVisible(!active.htmlFullscreen);
  active.toolbar.setBounds(active.playback?{x:10,y:10,width:44,height:44}:{x:0,y:0,width,height:toolbarHeight});
  active.page.setBounds({x:0,y:top,width,height:Math.max(0,height-top)});
 }
 function close(returnToCatalog=true){
  if(!active)return;
  const browser=active;
  active=undefined;
  browser.stopVPN?.();
  if(!win.isDestroyed()){
   win.contentView.removeChildView(browser.page);
   win.contentView.removeChildView(browser.toolbar);
  }
  for(const view of [browser.page,browser.toolbar])if(!view.webContents.isDestroyed())view.webContents.close();
  if(!win.isDestroyed()){
   if(browser.htmlFullscreen&&win.isFullScreen()!==browser.nativeFullscreen)win.setFullScreen(browser.nativeFullscreen);
   win.webContents.focus();
   if(browser.playback&&returnToCatalog)win.webContents.send('orbit-playback-return');
  }
 }
 function report(browser){
  if(active!==browser||browser.toolbar.webContents.isDestroyed()||browser.page.webContents.isDestroyed())return;
  browser.toolbar.webContents.send('orbit-browser-state',{url:browser.page.webContents.getURL(),filtered:browser.filtered});
 }
 async function open(url,{playback=false}={}){
  const target=address(url);
  const vpn=playback?await vpnGuard.status():null;
  if(playback&&!vpn)throw Error(vpnGuard.message);
  if(active&&active.playback!==playback)close(false);
  if(active){
   const browser=active;
   await browser.ready;
   if(active!==browser)return;
   await browser.page.webContents.loadURL(target);
   browser.page.webContents.focus();
   return;
  }
  const toolbar=new WebContentsView({webPreferences:{
   preload:path.join(__dirname,'entertainment-browser-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true
  }});
  const page=new WebContentsView({webPreferences:{session:partition,preload:path.join(__dirname,'entertainment-page-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true}});
  if(playback)toolbar.setBackgroundColor('#00000000');
  const contents=page.webContents;
  const browser={toolbar,page,playback,htmlFullscreen:false,nativeFullscreen:win.isFullScreen(),filtered:false};
  active=browser;
  if(vpn)browser.stopVPN=vpnGuard.watch(vpn,()=>{
   if(active!==browser)return;
   close();
   if(!win.isDestroyed())win.webContents.send('orbit-vpn-lost');
  });
  win.contentView.addChildView(page);
  win.contentView.addChildView(toolbar);
  resize();
  contents.setWindowOpenHandler(()=>({action:'deny'}));
  toolbar.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  toolbar.webContents.on('will-navigate',event=>event.preventDefault());
  for(const event of ['will-navigate','will-redirect'])contents.on(event,(e,nextUrl)=>{try{address(nextUrl);}catch{e.preventDefault();}});
  for(const event of ['did-navigate','did-navigate-in-page'])contents.on(event,()=>report(browser));
  contents.on('enter-html-full-screen',()=>{browser.htmlFullscreen=true;resize();});
  contents.on('leave-html-full-screen',()=>{browser.htmlFullscreen=false;resize();});
  for(const webContents of [contents,toolbar.webContents])webContents.on('before-input-event',(event,input)=>{
   if(input.type!=='keyDown'||active!==browser)return;
   if(!browser.playback&&input.control&&input.key.toLowerCase()==='l'){
    event.preventDefault();toolbar.webContents.focus();toolbar.webContents.send('orbit-browser-address');
   }
   if((input.key==='Escape'&&!browser.htmlFullscreen)||(input.alt&&input.key==='ArrowLeft')){
    event.preventDefault();navigate('back');
   }
   if(input.alt&&input.key==='ArrowRight'){event.preventDefault();navigate('forward');}
  });
  browser.ready=(async()=>{
   await toolbar.webContents.loadFile(path.join(__dirname,'entertainment-browser.html'),{query:playback?{player:'1'}:{}});
   if(active!==browser)return;
   toolbar.webContents.focus();
   const engine=await setupBlocking();
   engine?.enableBlockingInSession(partition);
   browser.filtered=!!engine;
   report(browser);
  })();
  try{
   await browser.ready;
   if(active!==browser)return;
   await contents.loadURL(target);
   contents.focus();
  }catch(error){
   if(active!==browser)return;
   close(false);
   throw error;
  }
 }
 function navigate(direction){
  if(!active)return;
  const history=active.page.webContents.navigationHistory;
  if(direction==='back'){
   if(active.playback||!history.canGoBack())close();
   else history.goBack();
  }
  if(direction==='forward'&&history.canGoForward())history.goForward();
 }
 function mouseNavigate(direction){
  const now=Date.now();
  if(lastMouse?.direction===direction&&now-lastMouse.time<180)return;
  lastMouse={direction,time:now};
  if(active)navigate(direction);
  else if(!win.isDestroyed())win.webContents.send('orbit-mouse-navigation',direction);
 }
 win.on('app-command',(event,command)=>{
  if(command!=='browser-backward'&&command!=='browser-forward')return;
  event.preventDefault();
  mouseNavigate(command==='browser-backward'?'back':'forward');
 });
 ipcMain.on('orbit-browser-mouse',(event,direction)=>{
  const fromBrowser=active&&event.sender===active.page.webContents;
  if((fromBrowser||event.sender===win.webContents)&&['back','forward'].includes(direction))mouseNavigate(direction);
 });
 ipcMain.on('orbit-browser-controller',(event,action,x,y)=>{
  if(!active||event.sender!==active.page.webContents)return;
  if(action==='back'){mouseNavigate('back');return;}
  if(!['move','click'].includes(action)||!Number.isInteger(x)||!Number.isInteger(y))return;
  const bounds=active.page.getBounds();
  if(x<0||y<0||x>=bounds.width||y>=bounds.height)return;
  const contents=active.page.webContents;
  if(action==='move'){contents.sendInputEvent({type:'mouseMove',x,y});return;}
  for(const type of ['mouseDown','mouseUp'])contents.sendInputEvent({type,button:'left',x,y,clickCount:1});
 });
 win.on('resize',resize);
 win.on('closed',close);
 ipcMain.handle('orbit-browser-command',async(event,action,url)=>{
  if(!active||event.sender!==active.toolbar.webContents||event.senderFrame!==active.toolbar.webContents.mainFrame)throw Error('Untrusted browser toolbar');
  const contents=active.page.webContents;
  if(action==='open')await contents.loadURL(address(url));
  if(action==='back'||action==='forward')navigate(action);
  if(action==='reload')contents.reload();
  if(action==='close')close();
 });
 return {open,setupBlocking};
};
module.exports.address=address;
