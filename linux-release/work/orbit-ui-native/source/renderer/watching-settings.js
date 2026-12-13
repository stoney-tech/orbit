function DesktopWatchingSync() {
 const [state,setState]=v.useState(null),[devices,setDevices]=v.useState([]),[code,setCode]=v.useState('');
 const [link,setLink]=v.useState(null),[busy,setBusy]=v.useState(false),[error,setError]=v.useState('');
 const api=(action,args)=>window.orbitDesktop.entertainment('watching-device',{action,...args});
 async function refresh(){
  const next=await api('status');setState(next);
  if(next.connected){try{setDevices((await api('devices')).devices);}catch{setDevices([]);}}
  else setDevices([]);
 }
 async function act(action,args){
  setBusy(true);setError('');
  try{
   const result=await api(action,args);
   if(action==='link')setLink(result);else await refresh();
   if(action==='join'||action==='disconnect')setCode('');
   if(action==='disconnect')setLink(null);
  }catch(failure){setError(failure.message);}
  finally{setBusy(false);}
 }
 v.useEffect(()=>{
  void refresh().catch(()=>setError('Watching synchronization is unavailable.'));
  const unsub=window.orbitDesktop.onWatchingChange?.(()=>void api('status').then(setState).catch(()=>{}));
  return()=>unsub?.();
 },[]);
 v.useEffect(()=>{
  if(!link)return;
  const clock=setTimeout(()=>setLink(null),Math.max(0,link.expires-Date.now()));
  return()=>clearTimeout(clock);
 },[link]);
 const h=F.jsx,hs=F.jsxs;
 const button=(label,click)=>h('button',{type:'button',disabled:busy,onClick:click,children:label});
 return hs('section',{className:'launch-setting','aria-labelledby':'orbit-watching-heading',children:[
  h('h2',{id:'orbit-watching-heading',children:'Synchronization'}),
  h('p',{children:'Keep your Continue Watching, episode progress and Watch Later list in sync through Orbit.'}),
  h('p',{role:'status',children:error||state?.error||(state?.enabled
   ? state.last ? 'Last synchronized '+new Date(state.last).toLocaleString() : 'Connecting…'
   : state?.connected?'Paused':'This device is unlinked.')}),
  state&&!state.connected&&hs('div',{children:[
   button('Create sync profile',()=>act('create')),
   h('label',{htmlFor:'orbit-watch-code',children:'Link code'}),
   h('input',{id:'orbit-watch-code',value:code,maxLength:31,onChange:event=>setCode(event.currentTarget.value)}),
   button('Join profile',()=>act('join',{code})),
  ]}),
  state?.connected&&hs('div',{children:[
   button('Link another device',()=>act('link')),
   link&&h('p',{children:'Enter this code on the other device within 10 minutes. '+link.code.match(/.{1,4}/g).join('-')}),
   button(state.enabled?'Pause synchronization':'Enable synchronization',()=>act('enabled',{value:!state.enabled})),
   button('Disconnect this device',()=>act('disconnect')),
   button('Delete synced history',()=>{if(window.confirm('Delete watching history and Watch Later from this sync profile?'))void act('delete-history');}),
   ...devices.map(device=>hs('div',{className:'orbit-music-sync-device',children:[
    h('span',{children:device.label+(device.id===state.device?' · This device':'')}),
    device.id!==state.device&&button('Revoke access',()=>act('revoke',{device:device.id})),
   ]},device.id)),
  ]}),
 ]});
}
