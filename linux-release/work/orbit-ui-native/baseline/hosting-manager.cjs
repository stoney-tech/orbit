const path = require('node:path');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const {access,constants} = require('node:fs/promises');

module.exports = ({app,ipcMain,win,config,getTorBoxToken}) => {
  let child=null,pending=null;
  const inactive={running:false,approved:false,error:'',warning:'',approvalURL:'',code:'',videoEnabled:false};
  let state={...inactive};
  const status=()=>({...state,websiteURL:config.websiteURL});

  async function start(videoEnabled=false) {
    if (child) return pending || status();
    const website=config.websiteURL;
    if (!website) throw Error('Set your Orbit website HTTPS address first');
    state={...inactive,videoEnabled};
    const args=[
      ...(app.isPackaged?[]:[path.join(__dirname,'personal-main.cjs')]),
      '--managed-host','--share-library','--orbit-site='+website,
      ...(videoEnabled?['--allow-torbox-video','--torbox-profile='+app.getPath('userData')]:[]),
    ];
    const started=spawn(process.execPath,args,{windowsHide:true,stdio:[videoEnabled?'pipe':'ignore','pipe','ignore']});
    child=started;
    if(videoEnabled){
      started.stdin.on('error',()=>{});
      Promise.resolve().then(()=>getTorBoxToken?.()).catch(()=>'').then(token=>{
        started.stdin.end(typeof token==='string' && /^[A-Za-z0-9._~-]{16,4096}$/.test(token)?token:'');
      });
    }
    let resolveReady;
    const ready=new Promise(resolve=>{resolveReady=resolve;});
    pending=ready;
    const finishStartup=()=>{
      if(pending===ready)pending=null;
      resolveReady(status());
    };
    let buffer='';
    const timer=setTimeout(()=>{
      if(child===started) state.error='The PC connector did not become ready. Check website access and PC approval.';
      finishStartup();
    },30_000);
    started.stdout.setEncoding('utf8');
    started.stdout.on('data',chunk=>{
      if(child!==started) return;
      buffer=(buffer+chunk).slice(-65_536);
      let end;
      while((end=buffer.indexOf('\n'))>=0){
        const line=buffer.slice(0,end);
        buffer=buffer.slice(end+1);
        try{
          const message=JSON.parse(line);
          if(message.hosting){
            state={...state,...message.hosting,videoEnabled,running:true,error:'',
              warning:typeof message.hosting.error==='string'?message.hosting.error:''};
            clearTimeout(timer);
            finishStartup();
          }
        }catch{}
      }
    });
    started.once('error',()=>{
      if(child===started) state.error='The PC connector could not start.';
      clearTimeout(timer);
      finishStartup();
    });
    started.once('close',()=>{
      clearTimeout(timer);
      if(child===started){
        const error=state.error || (state.running?
          'The PC connector closed. Start the PC video relay again.' :
          'A PC connector may already be running. Stop it and try again.');
        child=null;
        pending=null;
        state={...inactive,error};
      }
      finishStartup();
    });
    return ready;
  }

  function stop() {
    const active=child;
    child=null;
    pending=null;
    state={...inactive};
    active?.kill();
    return status();
  }

  async function stopAndWait() {
    const active=child;
    const closed=active && once(active,'close').catch(()=>{});
    stop();
    await closed;
  }

  async function startVideo() {
    if (process.platform!=='linux') throw Error('PC video relay is available on Linux.');
    if (!config.websiteURL) throw Error('Set your Orbit website HTTPS address in Settings first.');
    const toolsFound=await Promise.all(['/usr/bin/ffmpeg','/usr/bin/ffprobe'].map(file=>access(file,constants.X_OK)))
      .then(()=>true,()=>false);
    if(!toolsFound) throw Error('Install FFmpeg from your Linux package manager before starting the PC video relay.');
    if (state.videoEnabled && child) return pending || status();
    await stopAndWait();
    return start(true);
  }

  async function stopVideo() {
    if (state.videoEnabled) await stopAndWait();
    return status();
  }

  ipcMain.handle('website-hosting',async(event,action)=>{
    if(win.isDestroyed()||event.sender!==win.webContents||event.senderFrame!==win.webContents.mainFrame)throw Error('Untrusted sender');
    if(action==='status')return status();
    if(action==='start')return start();
    if(action==='stop')return stop();
    throw Error('Invalid hosting action');
  });
  app.once('before-quit',stop);
  return {start,stop,status,startVideo,stopVideo};
};
