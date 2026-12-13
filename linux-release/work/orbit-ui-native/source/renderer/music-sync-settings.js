function DesktopMusicSync(){
 const [state,setState]=v.useState(null);
 const [busy,setBusy]=v.useState(false);
 const [pairing,setPairing]=v.useState(null);
 const [message,setMessage]=v.useState('');
 const bridge=window.orbitDesktop;
 async function change(action,args){
  setBusy(true);
  setMessage('');
  try{
   const next=await bridge.library('music-sync', {action,...args});
   setState(next);
   if(action==='pair')setPairing(next.pairing||null);
   if(action==='disable')setPairing(null);
  }catch{setMessage('Orbit could not change Music Sync.');}
  finally{setBusy(false);}
 }
 v.useEffect(()=>{
  let alive=true;
  bridge.library('music-sync',{action:'status'}).then(value=>{if(alive)setState(value);})
   .catch(()=>{if(alive)setMessage('Music Sync is unavailable.');});
  return()=>{alive=false;};
 },[bridge]);
 v.useEffect(()=>{
  if(!pairing)return;
  const timer=setTimeout(()=>setPairing(null),Math.max(0,pairing.expires-Date.now()));
  return()=>clearTimeout(timer);
 },[pairing]);
 const h=F.jsx,hs=F.jsxs;
 return hs('section',{className:'launch-setting','aria-labelledby':'orbit-music-sync-heading',children:[
  h('h2',{id:'orbit-music-sync-heading',children:'Music Sync'}),
  h('p',{children:'Let a paired tablet save songs from this computer over your local network.'}),
  h('p',{role:'status',children:message||state?.error||(state?.running?'On · '+state.address:state?'Off':'Checking Music Sync…')}),
  state&&h('button',{type:'button',disabled:busy,onClick:()=>change(state.running?'disable':'enable'),
   children:state.running?'Turn off Music Sync':'Turn on Music Sync'}),
  state?.running&&h('button',{type:'button',disabled:busy,onClick:()=>change('pair'),children:'Pair a tablet'}),
  state?.running&&h('button',{type:'button',disabled:busy,onClick:()=>change('status'),children:'Refresh paired devices'}),
  pairing&&hs('div',{className:'orbit-music-pairing',children:[
   h('label',{htmlFor:'orbit-music-pairing-code',children:'Paste these pairing details into Music Sync on the tablet. They expire after three minutes.'}),
   h('textarea',{id:'orbit-music-pairing-code',readOnly:true,rows:3,value:pairing.code,onFocus:event=>event.currentTarget.select()}),
   h('button',{type:'button',onClick:async()=>{try{await navigator.clipboard.writeText(pairing.code);setMessage('Pairing details copied.');}
    catch{setMessage('Select and copy the pairing details.');}},children:'Copy pairing details'}),
  ]}),
  !!state?.devices?.length&&hs('div',{children:[
   h('h3',{children:'Paired devices'}),
   h('p',{children:'Allow YouTube downloads for a device to save its requests in Orbit Downloads on this computer.'}),
   ...state.devices.map(device=>hs('div',{className:'orbit-music-sync-device',children:[
    h('span',{children:device.name}),
    h('button',{type:'button',disabled:busy||!state.running,'aria-pressed':!!device.youtubeDownloads,
     'aria-label':(device.youtubeDownloads?'Turn off':'Allow')+' YouTube downloads for '+device.name,
     onClick:()=>change('youtube-grant',{deviceId:device.id,enabled:!device.youtubeDownloads}),
     children:device.youtubeDownloads?'YouTube downloads on':'Allow YouTube downloads'}),
    h('button',{type:'button',disabled:busy,onClick:()=>change('revoke',{deviceId:device.id}),children:'Revoke access'}),
   ]},device.id)),
  ]}),
 ]});
}
