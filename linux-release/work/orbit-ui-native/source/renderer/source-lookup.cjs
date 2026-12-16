const presentation = `
function DesktopSourceLookup({cancel}) {
 return F.jsxs('div',{className:'orbit-source-lookup',children:[
  F.jsxs('div',{role:'status',children:[
   F.jsx('span',{className:'orbit-source-lookup-indicator','aria-hidden':true}),
   'Finding source…'
  ]}),
  F.jsx('button',{type:'button',onClick:cancel,children:'Cancel search'})
 ]});
}

function desktopSourceLookupNote(event) {
 const source = ['TorBox library','TorBox','Orion','Torznab','Indexer','Custom source'].includes(event.source)
  ? event.source : 'Source';
 const count = Number.isSafeInteger(event.count) && event.count >= 0 ? event.count : null;
 switch(event.stage) {
  case 'search': return source+' search started.';
  case 'search-complete': {
   const elapsed=Number.isFinite(event.stageSeconds)&&event.stageSeconds>=0?event.stageSeconds.toFixed(2)+' s lookup':null;
   return [source+' search completed',count===null?null:count+' results',event.cached===true?'saved search result':null,elapsed].filter(Boolean).join(' · ');
  }
  case 'search-incomplete': return source+' search is incomplete. Some results may be unchecked.';
  case 'search-unconfigured': return source+' is not configured.';
  case 'orion-query-window': return 'Orion checks up to 20 results with the provider’s default sorting. Remaining allowance, peer counts and listing age are unavailable here.';
  case 'search-unavailable': return source+' search unavailable.';
  case 'search-review': return source+' found a possible match that needs review.';
  case 'torbox-check': return 'TorBox cache verification started.';
  case 'torbox-unavailable': return 'No matching TorBox cache entry.';
  case 'candidate-unavailable': return 'A release could not be opened.';
  case 'verification-limit': return 'Orbit reached the file verification limit. Some matching references were left unchecked.';
  case 'selected': return event.ready===true?source+' exact file and link verified. '+
   (event.resolutionEvidence==='file-name'?'Resolution from the file name. ':'Resolution unknown. ')+
   'The lookup has no delivery speed or audio measurement.':'A release was selected.';
  case 'stream-ready': return 'A stream reached player handoff.';
 }
}

function desktopSourceLookupFailure(error, notes) {
 const stages = new Set(notes);
 const externalUnconfigured = error==='No matching releases were found. Search unavailable: Torznab.' &&
  !['Orion','Torznab','Indexer','Custom source'].some(source=>stages.has(source+' search started.'));
 let kind='incomplete', message='Couldn’t complete the search.', detail='The source or player could not complete the request.';
 if (error==='Connect TorBox in Settings → Connections before playing.') {
  kind='connections'; message='Connect a source in Connections.'; detail='Connect TorBox to look for playable files.';
 } else if (externalUnconfigured || error==='No external source is configured.') {
  kind='connections'; message='Connect a discovery source in Connections.'; detail='The account search reached no external discovery query.';
 } else if (error==='Possible matches need review. Choose a source to confirm the title.') {
  kind='review'; message='Possible match needs review.';
  detail='Orbit could not confirm the year or show for the matching files. Choose a source to play it.';
 } else if (error==='No matching releases were found.') {
  kind='empty'; message='No matching source found.'; detail='The search finished without a matching reference.';
 } else if (error==='No matching file has a verified resolution within your selected maximum.') {
  kind='empty'; message='No source within your quality limit.'; detail='Playback → Quality can change the automatic limit.';
 } else if (error==='No matching cached TorBox release was found for this title or episode.' ||
            error==='No more playable releases were found.') {
  kind='file'; message='Couldn’t confirm a playable file for this source.';
  detail='The resolver found no playable cached file for the matching releases.';
 }
 return {kind,message,notes:[...new Set([...stages,detail])]};
}

function DesktopSourceLookupResult({failure,retry,connections}) {
 return F.jsxs('div',{className:'orbit-source-lookup-result',children:[
  F.jsx('p',{role:'status',children:failure.message}),
  failure.kind==='incomplete'&&F.jsx('button',{type:'button',onClick:retry,children:'Retry'}),
  failure.kind==='connections'&&F.jsx('button',{type:'button',onClick:connections,children:'Open Connections'}),
  F.jsxs('details',{className:'orbit-source-lookup-details',children:[
   F.jsx('summary',{children:'Details'}),
   F.jsx('ul',{children:failure.notes.map(note=>F.jsx('li',{children:note},note))})
  ]})
 ]});
}
`;

const css = `
.orbit-source-lookup { display: inline-flex; align-items: center; flex-wrap: wrap; gap: .5rem .75rem; min-width: 0; max-width: 100%; }
.orbit-source-lookup [role=status] { display: inline-flex; align-items: center; gap: .375rem; color: var(--liquid-text, inherit); font-size: .875rem; }
.orbit-source-lookup-indicator { box-sizing: border-box; display: inline-block; flex: 0 0 .75rem; width: .75rem; height: .75rem; border: 2px solid currentColor; border-right-color: transparent; border-radius: 50%; animation: orbit-source-lookup-spin .9s linear infinite; }
@keyframes orbit-source-lookup-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .orbit-source-lookup-indicator { animation: none; } }
html:not([data-orbit-linux-motion=full]) .orbit-source-lookup-indicator { animation: none; }
.orbit-source-lookup-result { display: grid; justify-items: start; gap: .5rem; overflow-wrap: anywhere; }
.orbit-source-lookup-result p, .orbit-source-lookup-details ul { margin: 0; }
.orbit-source-lookup-details { font-size: .875rem; }
.orbit-source-lookup-details summary { cursor: pointer; padding: .4rem 0; }
.orbit-source-lookup-details ul { padding-inline-start: 1.35rem; }
`;

// The installed renderer and the regular overlay originate from this title view.
// Patch its presentation boundary while keeping the existing IPC and resolver.
function patchSourceLookup(input) {
 let bundle = input;
 function replace(needle, replacement) {
  const start = bundle.indexOf(needle);
  if(start < 0 || bundle.indexOf(needle,start+needle.length) >= 0) throw Error('Desktop lookup view changed at '+needle);
  bundle = bundle.slice(0,start)+replacement+bundle.slice(start+needle.length);
 }
 const subscription = '(0,v.useEffect)(()=>B().onTorrentStatus(';
 const cleanup = '(0,v.useEffect)(()=>()=>{st.current++},[]);';
 const start = bundle.indexOf(subscription);
 const end = bundle.indexOf(cleanup,start);
 if(start < 0 || end < 0) throw Error('Desktop lookup status subscription changed');
 replace(bundle.slice(start,end),`
 const lookupNotes=v.useRef(null),[lookupFailure,setLookupFailure]=v.useState(null);
 (0,v.useEffect)(()=>B().onTorrentStatus(event=>{
  const notes=lookupNotes.current;
  if(!notes||notes.id!==st.current||notes.values.size>=30)return;
  const note=desktopSourceLookupNote(event);
  if(note)notes.values.add(note);
 }),[]),
 `);
 replace('lt(!0),A(`Finding matching releases…`);try{', 'lt(!0),A(""),setLookupFailure(null),lookupNotes.current={id:r,values:new Set()};try{');
 replace('A(n),n===`No matching cached TorBox release was found for this title or episode.`&&dt(',
  'setLookupFailure({...desktopSourceLookupFailure(n,lookupNotes.current?.values??[]),id:e.id,season:i,episode:a,retry:()=>void z(e,{season:i,episode:a})}),n===`No matching cached TorBox release was found for this title or episode.`&&dt(');
 replace('finally{r===st.current&&lt(!1)}}async function ht', 'finally{if(r===st.current){lookupNotes.current=null;lt(!1)}}}async function ht');
 replace('function gt(){st.current++,lt(!1),A(``),', 'function gt(){st.current++,lt(!1),lookupNotes.current=null,setLookupFailure(null),A(``),');
 replace('function Tt(e,t,n){let r=t.closest', 'function Tt(e,t,n){if(ct&&e.id!==j?.id)gt();let r=t.closest');
 replace('children:Pe||ct?`Finding a source…`:', 'children:Pe?`Finding source…`:');
 replace('ct&&(0,F.jsx)(`button`,{onClick:gt,children:`Cancel search`})', 'ct&&F.jsx(DesktopSourceLookup,{cancel:gt})');
 replace('(0,F.jsx)(`p`,{role:`status`,children:k}),ft.filter',
  '!ct&&(lookupFailure?.id===j.id&&lookupFailure.season===(j.type===`tv`?It:0)&&lookupFailure.episode===(j.type===`tv`?Lt:0)'+
  '?F.jsx(DesktopSourceLookupResult,{failure:lookupFailure,retry:lookupFailure.retry,connections:()=>onModeNavigate?.("Settings","connections")})'+
  ':(0,F.jsx)(`p`,{role:`status`,children:k})),ft.filter');
 const titleView = 'function Bn({initialTab:';
 if(!bundle.includes(titleView)) throw Error('Desktop title entry changed');
 return bundle.replace(titleView,presentation+'\n'+titleView);
}

module.exports = {patchSourceLookup, css};
