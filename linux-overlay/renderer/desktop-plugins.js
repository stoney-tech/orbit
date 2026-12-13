const desktopJellyfinId='orbit.jellyfin';
const desktopLocalPluginId='orbit.local';
const desktopIptvPluginId='orbit.iptv';
const desktopKodiPluginId='orbit.kodi';
const desktopPermissionLabels={
 'local-library':'Read the Orbit media library on this device',
 'configured-server':'Connect to the server you configure',
 'plugin-credentials':'Use credentials for this plugin on that server',
 'playback-progress':'Send viewing progress to your Jellyfin server',
 'stream-origins':'Play channel addresses listed in the playlist',
 'remote-control':'Start playback on the selected Kodi device',
};
const desktopPluginCall=(action,args)=>window.orbitDesktop.entertainment('plugins-'+action,args);
const desktopPluginError=error=>String(error?.message??'The plugin request failed.').replace(/^Error invoking remote method '[^']+': Error:\s*/,'');

function useDesktopPluginRequest() {
 const active=v.useRef(null);
 const cancel=v.useCallback(()=>{
  const request=active.current;
  active.current=null;
  if(request)desktopPluginCall('cancel',{request}).catch(()=>{});
 },[]);
 v.useEffect(()=>cancel,[cancel]);
 const begin=v.useCallback((action,args={})=>{
  cancel();
  const request=crypto.randomUUID();
  active.current=request;
  const promise=desktopPluginCall(action,{...args,request}).finally(()=>{
   if(active.current===request)active.current=null;
  });
  return {request,promise};
 },[cancel]);
 return {active,begin,cancel};
}

function DesktopPluginSettings(){
 const h=F.jsx,hs=F.jsxs;
 const [model,setModel]=v.useState(null),[status,setStatus]=v.useState('Loading plugins…'),[busy,setBusy]=v.useState(false);
 const {begin}=useDesktopPluginRequest();
 v.useEffect(()=>{
  let live=true;
  desktopPluginCall('list').then(value=>{if(live){setModel(value);setStatus('');}},
   error=>{if(live)setStatus(desktopPluginError(error));});
  return()=>{live=false;};
 },[]);
 const run=async(job,success='')=>{
  setBusy(true);setStatus('');
  try{setModel(await job());setStatus(success);}
  catch(error){setStatus(desktopPluginError(error));}
  finally{setBusy(false);}
 };
 const connect=event=>{
  event.preventDefault();
  const form=event.currentTarget;
  const fields=Object.fromEntries(new FormData(form));
  form.elements.password.value='';
  void run(()=>begin('connect',fields).promise,'Jellyfin connected.');
 };
 const button=(label,onClick,options={})=>h('button',{type:'button',className:'button secondary',disabled:busy,onClick,children:label,...options});
 return hs('div',{className:'orbit-plugins',children:[
  status&&h('p',{role:'status',children:status}),
  ...(model?.plugins??[]).map(({manifest,enabled,state,issue,fingerprint})=>hs('section',{className:'launch-setting orbit-plugin-card',children:[
   hs('div',{className:'orbit-plugin-heading',children:[
    h(ge,{'aria-hidden':true,size:23}),
    h('h2',{children:manifest.name}),
    h('span',{className:'orbit-plugin-state',children:issue&&state==='incompatible'?'Incompatible':enabled?'Enabled':'Disabled'}),
   ]}),
   h('p',{children:manifest.description}),
   h('p',{className:'orbit-plugin-meta',children:[manifest.author,manifest.version,manifest.license,manifest.platforms.join(' / ')].join(' · ')}),
   hs('details',{children:[
    h('summary',{children:'Permissions'}),
    h('ul',{children:manifest.permissions.map(value=>h('li',{children:desktopPermissionLabels[value]??value},value))}),
   ]}),
   issue&&h('p',{role:'status',children:issue}),
   fingerprint&&h('p',{className:'orbit-plugin-meta',children:'Signed package · '+fingerprint}),
   button(enabled?'Disable '+manifest.name:'Enable '+manifest.name,
    ()=>{
     const permissions=manifest.permissions.map(value=>desktopPermissionLabels[value]??value).join('\n');
     if(enabled||window.confirm('Enable '+manifest.name+' with these permissions?\n\n'+permissions))
      void run(()=>desktopPluginCall('toggle',{id:manifest.id,enabled:!enabled,granted:manifest.permissions}));
    },
    {disabled:busy||state==='incompatible'}),
   fingerprint&&button('Uninstall '+manifest.name,()=>{
    if(window.confirm('Uninstall '+manifest.name+'?'))void run(()=>desktopPluginCall('uninstall-package',{id:manifest.id}));
   }),
   manifest.id===desktopJellyfinId&&enabled&&hs(F.Fragment,{children:[
    ...model.connections.map(connection=>hs('div',{className:'orbit-plugin-connection',children:[
     h('strong',{children:connection.name}),h('span',{children:connection.server}),
     h('span',{children:connection.status??'Saved · test connection to verify'}),
     hs('div',{className:'orbit-plugin-actions',children:[
      button('Test connection',()=>run(()=>begin('test',{connection:connection.id}).promise,'Jellyfin is connected.')),
      button('Remove connection',()=>{
       if(window.confirm('Remove this Jellyfin connection from Orbit?'))void run(()=>desktopPluginCall('remove-connection',{connection:connection.id}));
      }),
     ]}),
    ]},connection.id)),
    hs('form',{className:'orbit-plugin-form',onSubmit:connect,children:[
     h('h3',{children:'Add a Jellyfin server'}),
     ...manifest.configuration.map(field=>hs('label',{children:[field.label,
      h('input',{name:field.key,required:field.required,type:field.kind==='secret'?'password':field.kind==='url'?'url':'text',
       autoComplete:field.kind==='secret'?'current-password':field.key==='username'?'username':'off',
       placeholder:field.kind==='url'?'https://jellyfin.example.com':undefined,maxLength:field.kind==='secret'?500:400})]},field.key)),
     h('button',{className:'button',type:'submit',disabled:busy,children:'Connect Jellyfin'}),
    ]}),
   ]}),
   manifest.id===desktopIptvPluginId&&enabled&&hs(F.Fragment,{children:[
    ...model.playlists.map(playlist=>hs('div',{className:'orbit-plugin-connection',children:[
     h('strong',{children:playlist.name}),
     button('Remove playlist',()=>{
      if(window.confirm('Remove this IPTV playlist from Orbit?'))void run(()=>desktopPluginCall('remove-playlist',{connection:playlist.id}));
     }),
    ]},playlist.id)),
    hs('form',{className:'orbit-plugin-form',onSubmit:event=>{
     event.preventDefault();
     const form=event.currentTarget, fields=Object.fromEntries(new FormData(form));
     form.elements.source.value='';
     form.elements.guide.value='';
     void run(()=>desktopPluginCall('add-playlist',fields),'IPTV playlist added.');
    },children:[
     h('h3',{children:'Add an IPTV playlist'}),
     hs('label',{children:['Playlist name',h('input',{name:'name',required:true,maxLength:80})]}),
     hs('label',{children:['Playlist address',h('input',{name:'source',type:'url',required:true,autoComplete:'off',maxLength:2000})]}),
     hs('label',{children:['XMLTV guide address',h('input',{name:'guide',type:'url',autoComplete:'off',maxLength:2000})]}),
     h('button',{type:'submit',className:'button',disabled:busy,children:'Add playlist'}),
    ]}),
   ]}),
   manifest.id===desktopKodiPluginId&&enabled&&hs(F.Fragment,{children:[
    ...model.kodi.map(connection=>hs('div',{className:'orbit-plugin-connection',children:[
     h('strong',{children:connection.name}),h('span',{children:connection.server}),
     h('span',{children:connection.status??'Saved · test connection to verify'}),
     hs('div',{className:'orbit-plugin-actions',children:[
      button('Test Kodi connection',()=>run(()=>begin('test',{id:manifest.id,connection:connection.id}).promise,'Kodi is connected.')),
      button('Remove Kodi connection',()=>{
       if(window.confirm('Remove this Kodi connection from Orbit?'))void run(()=>desktopPluginCall('remove-kodi',{connection:connection.id}));
      }),
     ]}),
    ]},connection.id)),
    hs('form',{className:'orbit-plugin-form',onSubmit:event=>{
     event.preventDefault();
     const form=event.currentTarget,fields=Object.fromEntries(new FormData(form));
     form.elements.password.value='';
     void run(()=>begin('connect-kodi',fields).promise,'Kodi connected.');
    },children:[
     h('h3',{children:'Add a Kodi device'}),
     ...manifest.configuration.map(field=>hs('label',{children:[field.label,
      h('input',{name:field.key,required:field.required,type:field.kind==='secret'?'password':field.kind==='url'?'url':'text',
       autoComplete:field.kind==='secret'?'current-password':'off',maxLength:field.kind==='secret'?500:400})]},field.key)),
     h('button',{className:'button',type:'submit',disabled:busy,children:'Connect Kodi'}),
    ]}),
   ]}),
  ]},manifest.id)),
  model&&hs('section',{className:'launch-setting orbit-plugin-card',children:[
   h('h2',{children:'Signed plugin packages'}),
   model.rejectedPackages>0&&h('p',{role:'status',children:'Orbit could not verify '+model.rejectedPackages+' saved packages.'}),
   h('p',{children:'Use the developer’s trusted key and fingerprint to install or update a compatible package.'}),
   hs('form',{className:'orbit-plugin-form',onSubmit:event=>{
    event.preventDefault();
    const fields=Object.fromEntries(new FormData(event.currentTarget));
    void run(()=>desktopPluginCall('install-package',fields));
   },children:[
    hs('label',{children:['Ed25519 public key',h('textarea',{name:'publicKey',required:true,maxLength:16000,rows:4})]}),
    hs('label',{children:['SHA-256 fingerprint',h('input',{name:'fingerprint',required:true,pattern:'[a-f0-9]{64}',maxLength:64})]}),
    h('button',{type:'submit',className:'button secondary',disabled:busy,children:'Choose signed package'}),
   ]}),
  ]}),
 ]});
}

function DesktopPluginSourcesButton(){
 const [open,setOpen]=v.useState(false);
 return F.jsxs(F.Fragment,{children:[
  F.jsx('button',{className:'catalog-search-button orbit-plugin-source-button',type:'button',onClick:()=>setOpen(true),children:'Media sources'}),
  open&&F.jsx(DesktopPluginSources,{close:()=>setOpen(false)}),
 ]});
}

function DesktopPluginAttributions(){
 const [rows,setRows]=v.useState(null),[error,setError]=v.useState('');
 return F.jsxs('details',{className:'launch-setting orbit-plugin-credits',onToggle:event=>{
  if(event.currentTarget.open&&!rows&&!error)
   desktopPluginCall('attributions').then(setRows,failure=>setError(desktopPluginError(failure)));
 },children:[
  F.jsx('summary',{children:'Attributions & Licenses'}),
  F.jsx('p',{children:'Orbit manages media you own or are authorized to access. Connections use the services you enable. Jellyfin receives sign-in and playback activity. Credentials are stored using your desktop keyring.'}),
  error&&F.jsx('p',{role:'status',children:error}),
  ...(rows??[]).map(row=>F.jsxs('p',{children:[
   F.jsx('a',{href:row.url,target:'_blank',rel:'noopener noreferrer',children:row.name}),
   ' · '+row.license+'. '+row.note,
  ]},row.name)),
 ]});
}

function DesktopPluginSources({close}){
 const h=F.jsx,hs=F.jsxs;
 const dialog=v.useRef(null),generation=v.useRef(0);
 const {active,begin,cancel}=useDesktopPluginRequest();
 const [model,setModel]=v.useState(null),[message,setMessage]=v.useState('Loading sources…');
 const [text,setText]=v.useState(''),[searchResults,setSearchResults]=v.useState([]),[searching,setSearching]=v.useState(false);
 const [browse,setBrowse]=v.useState(null),[detail,setDetail]=v.useState(null),[busy,setBusy]=v.useState(false);
 v.useLayoutEffect(()=>{dialog.current?.showModal();},[]);
 v.useEffect(()=>{
  let live=true;
  desktopPluginCall('list').then(value=>{if(live){setModel(value);setMessage('');}},
   error=>{if(live)setMessage(desktopPluginError(error));});
  const off=window.orbitDesktop.onPluginSearch(({request,items,issue})=>{
   if(request!==active.current)return;
   if(issue)setMessage(issue);
   if(items.length)setSearchResults(itemsBefore=>{
    const key=entry=>JSON.stringify(entry.sources[0]);
    const merged=new Map(itemsBefore.map(entry=>[key(entry),entry]));
    for(const entry of items)merged.set(key(entry),entry);
    return [...merged.values()];
   });
  });
  return()=>{live=false;off();};
 },[active]);
 const run=async(action,args,done)=>{
  const token=++generation.current;
  setBusy(true);setMessage('');
  try {
   const value=await begin(action,args).promise;
   if(generation.current===token)done(value);
  }catch(error){if(generation.current===token)setMessage(desktopPluginError(error));}
  finally{if(generation.current===token)setBusy(false);}
 };
 const sources=model?.plugins.filter(plugin=>plugin.enabled).flatMap(({manifest})=>{
  if(manifest.category==='library')return [{id:manifest.id,label:manifest.name}];
  const entries=manifest.id===desktopJellyfinId?model.connections:manifest.id===desktopIptvPluginId?model.playlists:
   manifest.id===desktopKodiPluginId?model.kodi:[];
  return entries.map(server=>({id:manifest.id,connection:server.id,
   label:manifest.id===desktopIptvPluginId?'Live TV · '+server.name:server.name}));
 })??[];
 const reset=()=>{generation.current++;cancel();setMessage('');setBusy(false);setDetail(null);setSearching(false);};
 const openPage=(target,library,parent,offset=0)=>{
  setDetail(null);setSearching(false);
  void run('browse',{id:target.id,connection:target.connection,library,offset},page=>
   setBrowse({...page,target,library,parent}));
 };
 const play=(source,record,method)=>{
  if(source.id===desktopKodiPluginId){
   void run('remote-play',{connection:source.connection,key:record.key},()=>setMessage('Playback request sent to '+source.label+'.'));
   return;
  }
  void run('play',{id:source.id,connection:source.connection,key:record.key,method},()=>{dialog.current?.close();close();});
 };
 const inspect=(source,record)=>{
  if(!record.playable){
   openPage(source,record.key,browse);return;
  }
  setDetail({source,record});
  if(source.id===desktopJellyfinId||source.id===desktopIptvPluginId)void run('detail',{id:source.id,connection:source.connection,key:record.key},
   fresh=>setDetail({source,record:fresh}));
 };
 const itemButton=(record,source)=>h('button',{type:'button',className:'orbit-plugin-result',
  onClick:()=>inspect(source,record),children:record.title+(record.year?' · '+record.year:'')+' · '+record.kind},record.key);
 const search=event=>{
  event.preventDefault();setSearchResults([]);setBrowse(null);setDetail(null);setSearching(true);
  void run('search',{text},items=>{
   setSearchResults(items);
   if(!items.length)setMessage(old=>old||'No matching media.');
  });
 };
 return hs('dialog',{ref:dialog,className:'orbit-plugin-dialog',onClose:close,'aria-labelledby':'orbit-plugin-source-title',children:[
  hs('header',{className:'orbit-plugin-heading',children:[
   h('h2',{id:'orbit-plugin-source-title',children:'Media sources'}),
   h('button',{type:'button',className:'button secondary',onClick:()=>dialog.current.close(),children:'Close'}),
  ]}),
  hs('form',{className:'orbit-plugin-search',onSubmit:search,children:[
   h('input',{type:'search','aria-label':'Search media sources',placeholder:'Search media sources',value:text,maxLength:160,
    onChange:event=>setText(event.target.value)}),
   h('button',{type:'submit',className:'button',disabled:text.trim().length<2,children:'Search'}),
  ]}),
  busy&&h('p',{role:'status',children:'Loading…'}),
  message&&h('p',{role:'status',children:message}),
  detail?hs('section',{className:'orbit-plugin-title',children:[
   h('button',{type:'button',className:'button secondary',onClick:()=>{cancel();generation.current++;setBusy(false);setDetail(null);},children:'Back'}),
   hs('div',{className:'orbit-plugin-title-columns',children:[
    hs('div',{children:[
     h('h2',{children:detail.record.title}),h('p',{children:[detail.record.year,detail.source.label].filter(Boolean).join(' · ')}),
     h('button',{type:'button',className:'catalog-primary-play',disabled:busy,
      onClick:()=>play(detail.source,detail.record),children:detail.source.id===desktopKodiPluginId?
       'Play on Kodi':detail.record.positionMs?'Resume':'Play'}),
     detail.source.id===desktopJellyfinId&&h('details',{children:hs(F.Fragment,{children:[
      h('summary',{children:'Playback options'}),
      h('button',{className:'button secondary',type:'button',disabled:busy,onClick:()=>play(detail.source,detail.record,'Transcode'),
       children:'Request server transcoding'}),
     ]})}),
    ]}),
    detail.record.description&&h('p',{children:detail.record.description}),
   ]}),
   detail.record.programs?.length>0&&hs('section',{className:'orbit-plugin-guide',children:[
    h('h3',{children:'Program guide'}),
    ...detail.record.programs.map(slot=>hs('p',{children:[
     h('strong',{children:slot.start<=Date.now()?'Now · ':'Next · '}),slot.title,
     ' · '+new Date(slot.start).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'}),
    ]},slot.start)),
   ]}),
  ]}):browse?hs('section',{children:[
   h('button',{type:'button',className:'button secondary',onClick:()=>{reset();setBrowse(browse.parent??null);},children:'Back'}),
   h('h3',{children:browse.target.label}),
   !browse.items.length&&!busy&&h('p',{children:'There is no media here yet.'}),
   h('div',{className:'orbit-plugin-results',children:browse.items.map(record=>itemButton(record,browse.target))}),
   browse.next!==undefined&&h('button',{type:'button',className:'button secondary',disabled:busy,
    onClick:()=>openPage(browse.target,browse.library,browse.parent,browse.next),children:'Next page'}),
  ]}):searching?h('div',{className:'orbit-plugin-results',children:searchResults.map(({record,sources:choices})=>
   hs('div',{className:'orbit-plugin-result-group',children:[
    h('strong',{children:record.title}),
    ...choices.map(choice=>{
     const source=sources.find(row=>row.id===choice.plugin&&row.connection===choice.connection);
     return source&&h('button',{type:'button',className:'button secondary',
      onClick:()=>inspect(source,{...record,key:choice.key}),children:source.label},JSON.stringify(choice));
    }),
   ]},JSON.stringify(choices[0])))}):h('div',{className:'orbit-plugin-results',children:sources.map(source=>
    h('button',{type:'button',className:'orbit-plugin-result',onClick:()=>openPage(source),children:source.label},source.connection??source.id))}),
 ]});
}
