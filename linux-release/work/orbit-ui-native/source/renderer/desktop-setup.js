function DesktopStartupSelect({value,onChange}) {
 return F.jsxs('label',{className:'orbit-startup-select',children:[
  F.jsx('span',{children:'Startup destination'}),
  F.jsx('select',{value,onChange:event=>onChange(event.target.value),children:
   Object.entries(desktopStartupDestinations).map(([value,label])=>F.jsx('option',{value,children:label},value))}),
 ]});
}

function DesktopSetupStorage() {
 const [busy,setBusy] = v.useState(false);
 const [message,setMessage] = v.useState('');
 async function addMedia(pick) {
  setBusy(true);
  setMessage('');
  try {
   if (await pick()) {
    window.dispatchEvent(new Event('orbit-library-change'));
    setMessage('Media added to your library.');
   }
  } catch {
   setMessage('Orbit could not add the selected media.');
  } finally {
   setBusy(false);
  }
 }
 return F.jsxs('div',{className:'orbit-welcome-storage',children:[
  F.jsx('button',{type:'button',className:'button secondary',disabled:busy,onClick:()=>addMedia(()=>addDesktopMediaFolder('mixed')),
   children:busy?'Adding storage folder…':'Choose storage folder'}),
  F.jsx('button',{type:'button',className:'button secondary',disabled:busy,onClick:()=>addMedia(async()=>{
   const result=await B().library('add-files');
   return result.added>0||result.existing>0;
  }),children:'Add music'}),
  message&&F.jsx('p',{role:'status',children:message}),
 ]});
}

function DesktopSetupSummary({destination}) {
 const [summary,setSummary] = v.useState(null);
 v.useEffect(() => {
  let current = true;
  const bridge = B();
  const entries = [
   ['TMDB',()=>bridge.entertainment('metadata-providers').then(value=>value.tmdb)],
   ['TorBox',()=>bridge.entertainment('torbox-status')],
   ['Orion',()=>bridge.entertainment('orion-status').then(value=>value.connected)],
   ['Custom source',()=>bridge.entertainment('source-status').then(value=>value.connected)],
  ];
  const checks = [bridge.library('sources'),bridge.entertainment('native-player-settings'),
   ...entries.map(async ([label,check])=>await check()?label:null)];
  void Promise.allSettled(checks).then(([sources,playback,...providers])=>{
   if (!current) return;
   const configured = providers.flatMap(result=>result.status==='fulfilled'&&result.value?[result.value]:[]);
   const display = playback.status==='fulfilled' ? playback.value.display : null;
   setSummary({
    sources:sources.status==='fulfilled'?String(sources.value.length):'Unavailable',
    display: {windowed:'Windowed',fullscreen:'Fullscreen',maximized:'Maximized',remember:'Last used mode'}[display]??'Unavailable',
    providers:configured.join(', ') || (providers.some(result=>result.status==='rejected')?'Unavailable':'None configured'),
   });
  });
  return () => {current=false;};
 },[]);
 const rows = [
  ['Startup destination',desktopStartupDestinations[destination]],
  ['Media locations',summary?.sources],
  ['Configured providers',summary?.providers],
  ['Video display',summary?.display],
 ];
 return F.jsx('dl',{className:'orbit-welcome-summary','aria-busy':!summary,children:
  rows.map(([name,value])=>F.jsxs(F.Fragment,{children:[
   F.jsx('dt',{children:name}),F.jsx('dd',{children:value??'Checking…'}),
  ]},name))});
}

function DesktopWelcome({destination,onClose,onFinish}) {
 const [draft,setDraft] = v.useState(()=>readDesktopSetupDraft(destination) ?? {step:0,destination});
 const dialog = v.useRef(null);
 const content = v.useRef(null);
 const heading = v.useRef(null);
 const step = desktopSetupSteps[draft.step];
 const last = draft.step === desktopSetupSteps.length-1;
 const select = F.jsx(DesktopStartupSelect,{value:draft.destination,onChange:destination=>setDraft(previous=>({...previous,destination}))});
 v.useEffect(() => {
  const node = dialog.current;
  node.showModal();
  return () => {if(node.open)node.close()};
 },[]);
 v.useEffect(() => {
  content.current.scrollTop = 0;
  heading.current.focus({preventScroll:true});
 },[draft.step]);
 v.useEffect(() => {
  try {localStorage.setItem(desktopSetupDraftKey,JSON.stringify(draft))} catch {}
 },[draft]);
 function move(offset) {setDraft(previous=>({...previous,step:previous.step+offset}));}
 return F.jsxs('dialog',{ref:dialog,className:'orbit-shell-welcome','aria-labelledby':'orbit-welcome-title',
  'aria-describedby':'orbit-welcome-description',onClose,children:[
   F.jsxs('header',{className:'orbit-welcome-heading',children:[
    F.jsxs('div',{className:'orbit-welcome-brand',children:[
     F.jsx(DesktopBlueprintOrb,{compact:true}),F.jsx('span',{children:'Orbit'}),
    ]}),
    F.jsx('p',{className:'orbit-welcome-progress',children:step.label+' · '+(draft.step+1)+' of '+desktopSetupSteps.length}),
    F.jsx('progress',{value:draft.step+1,max:desktopSetupSteps.length,'aria-label':'Setup progress'}),
    F.jsx('h1',{id:'orbit-welcome-title',tabIndex:-1,ref:heading,children:step.title}),
    F.jsx('p',{id:'orbit-welcome-description',children:step.description}),
   ]}),
   F.jsxs('div',{ref:content,className:'orbit-welcome-content',children:[
    step.tab==='storage'&&F.jsx(DesktopSetupStorage,{}),
    step.tab ? F.jsx(dn,{initialTab:step.tab,hideNavigation:true},step.tab) :
     draft.step===0 ? select : F.jsx(DesktopSetupSummary,{destination:draft.destination}),
   ]}),
   F.jsxs('footer',{className:'orbit-welcome-actions',children:[
    draft.step>0 && F.jsx('button',{type:'button',onClick:()=>move(-1),children:'Back'}),
    F.jsx('button',{className:'orbit-welcome-skip',type:'button',onClick:()=>draft.step===0 ? onFinish(draft.destination) : dialog.current.close(),
     children:draft.step===0?'Skip setup':'Continue later'}),
    F.jsx('button',{className:'orbit-welcome-next',type:'button',onClick:()=>last ? onFinish(draft.destination) : move(1),
     children:last?'Finish setup':'Continue'}),
   ]}),
  ]});
}
