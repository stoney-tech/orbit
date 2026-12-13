const desktopStartupKey = 'orbit-native-startup-v1';
const desktopLastSectionKey = 'orbit-native-last-section-v1';
const desktopSetupDraftKey = 'orbit-native-setup-draft-v1';
const desktopStartupDestinations = {
 Library:'Music library', Stream:'Stream catalogue',
 Movies:'Movies', 'TV Shows':'TV shows', Watchlist:'Watchlist',
 'Last visited':'Last visited section', 'Now Playing':'Now Playing',
};
const desktopSetupSteps = [
 {title:'Make Orbit yours',label:'Welcome',description:'Choose where Orbit opens. You can listen to and watch local media without an account.'},
 {title:'Choose your appearance',label:'Appearance',tab:'appearance',description:'Set your theme, RGB colors, and motion preferences.'},
 {title:'Start with your own media',label:'Library',tab:'library',description:'Add music and video files or folders from this computer.'},
 {title:'Connect your providers',label:'Providers',tab:'providers',description:'Configure your catalogue, metadata, and playback sources.'},
 {title:'Choose your storage',label:'Storage',tab:'storage',description:'Choose a local or mounted folder for your media library.'},
 {title:'Set playback preferences',label:'Playback',tab:'playback',description:'Choose how Orbit handles playback and display.'},
 {title:'Check your controller',label:'Controller',tab:'controller',description:'Set up your controller for browsing and playback.'},
 {title:'Orbit is ready',label:'Ready',description:'Review your startup choice. You can change any setting later.'},
];
function normalizeDesktopStartup(value) {
 if (value === 'Music') return 'Library';
 return typeof value === 'string' && Object.hasOwn(desktopStartupDestinations,value) ? value : null;
}
const desktopStreamTabs = ['Home','Movies','TV Shows','Categories','Watchlist'];

function desktopStartupRoute(choice,last='Library') {
 const destination = choice === 'Last visited' ? last : choice;
 if (destination === 'Stream' || desktopStreamTabs.includes(destination)) {
  return {screen:'Stream',tab:destination === 'Stream' ? 'Home' : destination};
 }
 return {screen:'Music',view:destination === 'Now Playing' ? destination : 'Library'};
}

function readDesktopStartup() {
 try {
  const saved = localStorage.getItem(desktopStartupKey);
  const selected = normalizeDesktopStartup(saved);
  const destination = selected ?? 'Library';
  const legacyLast = localStorage.getItem('orbit-center-recent');
  const last = localStorage.getItem(desktopLastSectionKey) ?? legacyLast;
  const draft = readDesktopSetupDraft(destination);
  const returning = selected !== null || [
   'orbit-center-recent','orbit-center-enabled','orbit-liquid-theme-v1','pocket-last',
  ].some(key=>localStorage.getItem(key)!==null);
  return {destination,route:desktopStartupRoute(destination,last),welcome:Boolean(draft) || !returning};
 } catch {
  return {destination:'Library',route:desktopStartupRoute('Library'),welcome:false};
 }
}

function readDesktopSetupDraft(destination) {
 try {
  const draft = JSON.parse(localStorage.getItem(desktopSetupDraftKey) || 'null');
  if (!draft || typeof draft!=='object') return null;
  return {
   step:Number.isInteger(draft.step) && draft.step>=0 && draft.step<desktopSetupSteps.length ? draft.step : 0,
   destination:normalizeDesktopStartup(draft.destination) ?? destination,
  };
 } catch {
  return null;
 }
}

function DesktopWatchlist({titles,onSelect,onBrowse,renderPoster,renderInfo,normalizeTitle}) {
 const [query,setQuery] = v.useState('');
 const trimmed = normalizeTitle(query);
 const matches = titles.filter(item=>!trimmed || normalizeTitle(item.series ?? item.title).includes(trimmed));
 return F.jsxs('section',{className:'orbit-desktop-watchlist','aria-labelledby':'orbit-watchlist-title',children:[
  F.jsx('h1',{id:'orbit-watchlist-title',children:'Watchlist'}),
  titles.length>0 && F.jsx('input',{type:'search',value:query,placeholder:'Find saved titles','aria-label':'Find saved titles',
   onChange:event=>setQuery(event.target.value)}),
  !titles.length ? F.jsxs('div',{className:'catalog-empty',children:[
   F.jsx('p',{children:'Your saved movies and series will appear here.'}),
   F.jsx('button',{type:'button',onClick:onBrowse,children:'Browse titles'}),
  ]}) : matches.length ? F.jsx('div',{className:'catalog-search-grid',children:matches.map(item=>
   F.jsxs('button',{type:'button','data-media-id':item.id,className:'center-poster',
    onClick:event=>onSelect(item,event.currentTarget),children:[
     F.jsx('span',{className:'catalog-poster-image',children:renderPoster(item)}),renderInfo(item),
    ]},item.id))}) : F.jsx('p',{role:'status',children:'No saved titles match this search.'}),
 ]});
}
