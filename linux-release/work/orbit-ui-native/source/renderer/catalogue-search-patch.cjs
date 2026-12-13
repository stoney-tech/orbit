const fs = require('node:fs');
const path = require('node:path');

function patchCatalogueSearch(bundle) {
 const quote = String.fromCharCode(96);
 const anchor = text => text.replaceAll('@q@', quote);
 function replace(before, after) {
  const needle = anchor(before);
  const start = bundle.indexOf(needle);
  if (start < 0 || bundle.indexOf(needle, start + needle.length) >= 0) {
   throw Error('Missing unique catalogue search anchor: ' + needle.slice(0, 105));
  }
  bundle = bundle.slice(0, start) + anchor(after) + bundle.slice(start + needle.length);
 }

 const matcher = fs.readFileSync(path.join(__dirname, 'catalogue-spelling.cjs'), 'utf8');
 const view = fs.readFileSync(path.join(__dirname, 'catalogue-search-view.js'), 'utf8');
 const insert = 'function DesktopStreamModeSwitch(';
 replace(insert, '\nconst DesktopCatalogueSpelling=(()=>{const module={exports:{}};\n' +
  matcher + '\nreturn module.exports;})();\n' + view + '\n' + insert);

 replace('[ue,de]=(0,v.useState)(@q@@q@),[showSearchKeyboard',
  '[ue,de]=(0,v.useState)(@q@@q@),[catalogueKind,setCatalogueKind]=v.useState("all"),' +
  '[catalogueComposing,setCatalogueComposing]=v.useState(false),' +
  '[catalogueRequestedEpisode,setCatalogueRequestedEpisode]=v.useState(null),[showSearchKeyboard');
 replace('function Tt(e,t,n){if(ct&&e.id!==j?.id)',
  'function Tt(e,t,n,requested){setCatalogueRequestedEpisode(requested??null);if(ct&&e.id!==j?.id)');
 replace('a=n?.episode?n:gn(Object.values(In()).filter(e=>e.id===i));Le',
  'a=requested??(n?.episode?n:gn(Object.values(In()).filter(e=>e.id===i)));Le');
 const requested = '(catalogueRequestedEpisode?.season===It&&catalogueRequestedEpisode?.episode===Lt)';
 replace('&&Lt<=5e3,zt=j?.type', '&&Lt<=5e3&&(!' + requested + '||Boolean(jt)),zt=j?.type');
 replace('Bt=zt?H([...kt.values()]', 'Bt=zt&&!'+requested+'?H([...kt.values()]');
 replace('function Ht(e){if(j){if(E.current=0,te(null),e)',
  'function Ht(e){if(j){if(!e&&' + requested + '&&!jt)return;if(E.current=0,te(null),e)');
 replace('if(continueFinished(n)){let t=H([...kt.values()],e);if(t){Vt(t);return}}',
  'if(!' + requested + '&&continueFinished(n)){let t=H([...kt.values()],e);if(t){Vt(t);return}}');

 replace('value:ue,onChange:e=>de(e.target.value),placeholder:@q@Titles, people, genres@q@,onKeyDown:e=>{',
  'value:ue,onChange:e=>de(e.target.value),onCompositionStart:()=>setCatalogueComposing(true),' +
  'onCompositionEnd:e=>{setCatalogueComposing(false);de(e.currentTarget.value);},' +
  'placeholder:@q@Titles, people, genres@q@,onKeyDown:e=>{ if(e.nativeEvent.isComposing)return;');
 replace('}}),(0,F.jsx)(@q@button@q@,{type:@q@button@q@,className:@q@catalog-keyboard-toggle@q@',
  '}}),F.jsx("div",{id:"catalogue-spelling-anchor"}),(0,F.jsx)(@q@button@q@,{type:@q@button@q@,className:@q@catalog-keyboard-toggle@q@');
 replace('function _t(){gt(),P.current=null,Fe(!1),A(@q@@q@),le(!1),de(@q@@q@)',
  'function _t(){setCatalogueComposing(false);gt(),P.current=null,Fe(!1),A(@q@@q@),le(!1),de(@q@@q@)');
 replace('let t=[...document.querySelectorAll(@q@.center-poster[data-media-id]@q@)],n=t.find',
  'let t=[...document.querySelectorAll(@q@.center-poster[data-media-id],.catalogue-suggestion[data-media-id]@q@)],n=t.find');
 replace('n.focus({preventScroll:!0}),Ee.current=n}})}',
  'n.focus({preventScroll:!0}),Ee.current=n}else if(ce)document.querySelector("#catalog-search-panel input[type=search]")?.focus({preventScroll:true})})}');

 const oldMatches = bundle.indexOf('let Zt=jn(ue),Qt=');
 const categories = bundle.indexOf(',$t=[...new Set(Ut.flatMap', oldMatches + 1);
 if (oldMatches < 0 || categories < 0) throw Error('Missing catalogue result declarations');
 bundle = bundle.slice(0, oldMatches) + 'let ' + bundle.slice(categories + 1);
 const results = bundle.indexOf(anchor('(0,F.jsxs)(@q@section@q@,{"aria-label":@q@Search results@q@'));
 const next = bundle.indexOf(']})]}):D==="Watchlist"', results + 1);
 if (results < 0 || next < 0) throw Error('Missing catalogue result view');
 const component = 'F.jsx(DesktopCatalogueSearchResults,{term:ue,catalogue:L,kind:catalogueKind,' +
  'onKind:setCatalogueKind,composing:catalogueComposing,refreshing:refreshingCatalog,retryCatalogue:retryCatalog,' +
  'onLibrary,normalize:jn,deduplicate:St,renderPoster:item=>F.jsx(On,{item}),renderInfo:item=>F.jsx(An,{item}),' +
  'select:(item,target,query)=>Tt(item,target,null,query.episode==null?null:{season:query.season,episode:query.episode})})';
 return bundle.slice(0, results) + component + bundle.slice(next + 3);
}

module.exports = {patchCatalogueSearch};
