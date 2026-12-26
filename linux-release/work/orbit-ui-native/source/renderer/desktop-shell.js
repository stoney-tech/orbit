function DesktopShellBackdrop({motion}) {
 const layer = v.useRef(null);
 const drift = v.useRef(null);
 const [settings,setSettings]=v.useState(()=>OrbitVisual.readDisplayedAppearance());
 const [sceneMotion,setSceneMotion]=v.useState(false);
 const [covered,setCovered]=v.useState(false);
 v.useEffect(() => {
  const backdrop = layer.current;
  const orbit = drift.current;
  const root = document.documentElement;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const pointer = matchMedia('(pointer: fine)');
  let moving = false;
  let frame = 0;
  let x = 0;
  let y = 0;
  function update() {
   frame = 0;
   backdrop.style.setProperty('--orbit-drift-x',x+'px');
   backdrop.style.setProperty('--orbit-drift-y',y+'px');
  }
  function settle() {
   cancelAnimationFrame(frame);
   x = 0;
   y = 0;
   update();
  }
  function refresh() {
   const settings=OrbitVisual.readDisplayedAppearance();setSettings(settings);
   const preset = settings.background ?? 'orbit';
   const quality=settings.backgroundQuality==='efficient'||settings.backgroundQuality==='low'?'efficient':'enhanced';
   moving = motion && settings.motion!==false && settings.effectsEnabled && preset!=='none' &&
    !reduced.matches && !document.hidden;
   backdrop.dataset.preset = preset;
   backdrop.dataset.quality = quality;
   backdrop.dataset.motion = moving ? 'on' : 'off';
   setSceneMotion(moving);
   backdrop.dataset.effects=settings.effectsEnabled?'on':'off';
   backdrop.style.setProperty('--orbit-ambient-glow',String((settings.glow ?? 65)/100));
   if (moving && settings.audioReactive) root.dataset.orbitBackgroundReactive = 'true';
   else delete root.dataset.orbitBackgroundReactive;
   const animation = orbit.getAnimations().find(value=>value.animationName==='orbit-native-ambient');
   animation?.updatePlaybackRate(settings.backgroundSpeed ?? 1);
   if (!moving || !pointer.matches) settle();
  }
  function track(event) {
   if (!moving || !pointer.matches ||
       event.pointerType === 'touch' || event.target.closest?.('.embedded-mpv-player,.center-video')) return;
   x = (event.clientX / Math.max(1,window.innerWidth)-.5)*24;
   y = (event.clientY / Math.max(1,window.innerHeight)-.5)*18;
   if (!frame) frame = requestAnimationFrame(update);
  }
  const sceneCovered=()=>setCovered(Boolean(document.querySelector('.embedded-mpv-player,.orbit-stream-shell:not([hidden]) .center-video,.music-desktop:not([hidden]) .now-playing.visualizing:popover-open,.orbit-shell-settings[data-section="visualizers"]')));
  const observer=new MutationObserver(sceneCovered);
  observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['class','hidden','open','popover','data-section']});
  refresh();sceneCovered();
  window.addEventListener('pointermove',track,{passive:true});
  window.addEventListener('blur',settle);
  window.addEventListener('orbit-appearance-change',refresh);
  window.addEventListener('orbit-appearance-preview',refresh);
  document.addEventListener('visibilitychange',refresh);
  reduced.addEventListener('change',refresh);
  pointer.addEventListener('change',refresh);
  return () => {
   window.removeEventListener('pointermove',track);
   window.removeEventListener('blur',settle);
   window.removeEventListener('orbit-appearance-change',refresh);
   window.removeEventListener('orbit-appearance-preview',refresh);observer.disconnect();
   document.removeEventListener('visibilitychange',refresh);
   reduced.removeEventListener('change',refresh);
   pointer.removeEventListener('change',refresh);
   delete root.dataset.orbitBackgroundReactive;
   settle();
  };
 },[motion]);
 const scenes={plasma:'xbox',terrain:'terrain','falling-lines':'lines','liquid-glass':'liquid-glass','neon-rift':'neon-rift',obsidian:'obsidian','dimension-prism':'prism',phosphor:'phosphor'};
 const scene=scenes[settings.background];
 const sceneQuality=settings.backgroundQuality==='efficient'?'low':settings.backgroundQuality==='enhanced'?'high':settings.backgroundQuality;
 const renderScene=scene&&settings.effectsEnabled&&!covered;
 v.useEffect(()=>{
  const root=document.documentElement;
  if(renderScene&&settings.audioReactive&&sceneMotion)root.dataset.orbitSceneReactive='true';else delete root.dataset.orbitSceneReactive;
  return ()=>{delete root.dataset.orbitSceneReactive;};
 },[renderScene,settings.audioReactive,sceneMotion]);
 return F.jsxs('div',{ref:layer,className:'orbit-shell-backdrop','aria-hidden':true,'data-rendered':renderScene?'true':undefined,
  children:[F.jsx('span',{className:'orbit-shell-backdrop-orbit',
   children:F.jsx('span',{ref:drift,className:'orbit-shell-backdrop-motion'})}),renderScene&&F.jsx(OrbitVisual.Visualizer,{
   mode:scene,background:true,reducedMotion:!sceneMotion,audioReactive:settings.audioReactive,
   intensity:settings.glow/100*.72,sensitivity:settings.audioSensitivity,speed:settings.backgroundSpeed,quality:sceneQuality,palette:settings.backgroundPalette,world:settings.backgroundWorld,trace:settings.backgroundTrace})]});
}

function DesktopStreamModeSwitch({onNavigate,onHome}) {
 return F.jsxs(F.Fragment,{children:[
  F.jsxs('button',{type:'button',className:'orbit-stream-brand','aria-label':'Open Stream catalogue',onClick:onHome,children:[
   F.jsx(DesktopBlueprintOrb,{compact:true}),
   F.jsx('span',{children:'ORBIT'}),
  ]}),
  F.jsxs('div',{className:'orbit-stream-switch','aria-label':'Orbit sections',children:[
   F.jsx('button',{type:'button',onClick:event=>onNavigate('Music',undefined,event.currentTarget),children:'Music'}),
   F.jsx('button',{type:'button','aria-current':true,onClick:onHome,children:'Stream'}),
  ]}),
 ]});
}

function DesktopStreamSettingsLink({onNavigate}) {
 return F.jsxs('button',{type:'button',className:'orbit-stream-mode-link',
  onClick:event=>onNavigate('Settings',undefined,event.currentTarget),
  children:[F.jsx(ge,{'aria-hidden':true,size:20}),'Settings'],
 });
}

const desktopSettingsSections = {
 general:'General',appearance:'Appearance & RGB',playback:'Playback',visualizers:'Visualizers',library:'Library',
 synchronization:'Synchronization',
 storage:'Storage & backups',providers:'Providers',plugins:'Plugins',connections:'Connections',controller:'Controller',account:'Account',about:'About',
};

const desktopNoTracks = [];
const desktopNoAction = () => {};

function useDesktopVisibleContent(active) {
 const [retained,setRetained] = v.useState(active);
 v.useEffect(()=>{
  if (active) {setRetained(true);return;}
  if (!retained) return;
  const dismiss = setTimeout(()=>setRetained(false),1200);
  return ()=>clearTimeout(dismiss);
 },[active,retained]);
 return active || retained;
}

function desktopFocusSelector(element) {
 if (!(element instanceof HTMLElement)) return undefined;
 for (const attribute of ['id','data-media-id','aria-label']) {
  const value = element.getAttribute(attribute);
  if (value) return '['+attribute+'="'+CSS.escape(value)+'"]';
 }
}

function DesktopCatalogueRail({title,immediate,savedOffset,children}) {
 const anchor = v.useRef(null);
 const mountNow = immediate || savedOffset>0;
 const [visible,setVisible] = v.useState(mountNow);
 const [count,setCount] = v.useState(()=>Math.min(36,Math.max(12,Math.ceil((window.innerWidth+(savedOffset||0))/132)+4)));
 v.useLayoutEffect(()=>{
  if(!visible||!savedOffset)return;
  const strip=anchor.current?.querySelector('.center-strip');
  if(strip&&strip.scrollLeft!==savedOffset)strip.scrollLeft=savedOffset;
 },[visible,savedOffset]);
 v.useEffect(()=>{
  if (visible || mountNow) return;
  if (!window.IntersectionObserver) {setVisible(true);return;}
  const observer = new IntersectionObserver(entries=>{
   if (entries.some(entry=>entry.isIntersecting)) {observer.disconnect();setVisible(true);}
  },{rootMargin:'320px 0px'});
  observer.observe(anchor.current);
  return ()=>observer.disconnect();
 },[visible,mountNow]);
 function expand(event){
  const strip=event.target;
  if(strip.classList?.contains('center-strip')&&strip.scrollWidth-strip.clientWidth-strip.scrollLeft<280){
   setCount(count=>Math.min(36,count+12));
  }
 }
 return F.jsx('div',{ref:anchor,
  onScrollCapture:expand,className:visible||mountNow?'orbit-catalogue-rail-wrap':'orbit-catalogue-rail-placeholder',
  'aria-hidden':visible||mountNow?undefined:true,
  children:visible||mountNow?F.jsx(pn,{title,children:children(count)}):undefined});
}

function Wn() {
 const [initial] = v.useState(readDesktopStartup);
 const [startup,setStartup] = v.useState(initial.destination);
 const [welcome,setWelcome] = v.useState(Vn && initial.welcome);
 const [screen,setScreen] = v.useState(Vn ? initial.route.screen : 'Music');
 const [mode,setMode] = v.useState(screen);
 const [streamRequest,setStreamRequest] = v.useState(()=>initial.route.tab ? {tab:initial.route.tab} : null);
 const [musicLoaded,setMusicLoaded] = v.useState(screen==='Music');
 const [musicStartup,setMusicStartup] = v.useState(initial.route.view ?? 'Library');
 const setupFromSettings = v.useRef(false);
 const [settingsTab,setSettingsTab] = v.useState('appearance');
 const [metadata,setMetadata] = v.useState('');
 const [playing,setPlaying] = v.useState(false);
 const [fullscreen,setFullscreen] = v.useState(false);
 const [appearance,setAppearance] = v.useState(M);
 const keepMusic = useDesktopVisibleContent(screen==='Music');
 const keepStream = useDesktopVisibleContent(screen==='Stream');
 const locations = v.useRef(new Map());
 const previousScreen = v.useRef(screen);
 const welcomeWasOpen = v.useRef(welcome);

 v.useEffect(() => {
  function preview(event) {setAppearance(event.detail)}
  function saved() {setAppearance(M())}
  function edit(event) {setMetadata(event.detail)}
  window.addEventListener('orbit-appearance-change',saved);
  window.addEventListener('orbit-liquid-preview',preview);
  window.addEventListener('orbit-edit-metadata',edit);
  return () => {
   window.removeEventListener('orbit-appearance-change',saved);
   window.removeEventListener('orbit-liquid-preview',preview);
   window.removeEventListener('orbit-edit-metadata',edit);
  };
 },[]);
 v.useEffect(() => {
  if (!Vn) return;
  let active = true;
  B().entertainment('fullscreen-state').then(value=>{if(active)setFullscreen(value===true)}).catch(()=>{});
  const unsubscribe = B().onWindowFullscreen(setFullscreen);
  return () => {active=false;unsubscribe()};
 },[]);
 v.useLayoutEffect(() => {
  const closedWelcome = welcomeWasOpen.current && !welcome;
  welcomeWasOpen.current = welcome;
  if (previousScreen.current === screen && !closedWelcome) return;
  previousScreen.current = screen;
  const {selector,scroll=0,musicScroll=0,rails} = locations.current.get(screen) || {};
  const frame = requestAnimationFrame(() => {
   const scope = document.querySelector(screen==='Music' ? '.music-desktop' :
    screen==='Stream' ? '.orbit-stream-shell' : '.orbit-shell-settings');
   if(window.scrollY!==scroll)window.scrollTo(0,scroll);
   if(screen==='Music'){
    const content=desktopMusicScrollParent(scope);
    if(content && content.scrollTop!==musicScroll)content.scrollTop=musicScroll;
   }
   if (rails) {
    scope?.querySelectorAll('.center-row').forEach(row=>{
     const strip = row.querySelector('.center-strip');
     const offset = rails.get(row.querySelector('h2')?.textContent);
     if (strip && offset !== undefined) strip.scrollLeft=offset;
    });
   }
   const element = selector && scope?.querySelector(selector);
   if (element?.getClientRects().length) {
    element.focus({preventScroll:true});
   } else {
    const selector = screen==='Music' ? '.orbit-blueprint-links [aria-current=true]' :
     screen==='Stream' ? '.catalog-search-button' : '.orbit-shell-settings-header button';
    document.querySelector(selector)?.focus({preventScroll:true});
   }
  });
  return () => cancelAnimationFrame(frame);
 },[screen,welcome]);

 function rememberStartup(destination) {
  setStartup(destination);
  try {localStorage.setItem(desktopStartupKey,destination)} catch {}
 }
 const current = v.useRef(null);
 current.current = {screen,playing,welcome};
 const navigate = v.useCallback((destination,tab,trigger=document.activeElement) => {
  const {screen,playing,welcome} = current.current;
  if (playing || welcome) return;
  const rails = new Map();
  if (screen==='Stream') {
   document.querySelectorAll('.orbit-stream-shell .center-row').forEach(row=>{
    const offset = row.querySelector('.center-strip')?.scrollLeft;
    if (offset) rails.set(row.querySelector('h2')?.textContent,offset);
   });
  }
  const musicScroll=screen==='Music'?desktopMusicScrollParent(document.querySelector('.music-desktop'))?.scrollTop:undefined;
  locations.current.set(screen,{selector:desktopFocusSelector(trigger),scroll:window.scrollY,musicScroll,rails});
  if (destination === 'Settings') {
   setSettingsTab(tab || 'appearance');
   setScreen('Settings');
   return;
  }
  const next = Hn(destination) || destination==='Watchlist' ? 'Stream' : 'Music';
  if (next === 'Stream') {
   if (desktopStreamTabs.includes(destination)) setStreamRequest({tab:destination});
   else setStreamRequest(previous=>previous||{tab:'Home'});
  } else setMusicLoaded(true);
  setMode(next);
  setScreen(next);
 },[]);
 const openMusicSettings = v.useCallback(()=>navigate('Settings'),[navigate]);
 const openLibrarySettings = v.useCallback(()=>navigate('Settings','library'),[navigate]);
 const recordSection = v.useCallback(destination=>{
  try {if (localStorage.getItem(desktopLastSectionKey)!==destination) localStorage.setItem(desktopLastSectionKey,destination)} catch {}
 },[]);
 function runSetup() {
  setupFromSettings.current = true;
  setWelcome(true);
 }
 function finishSetup(destination) {
  rememberStartup(destination);
  try {localStorage.removeItem(desktopSetupDraftKey)} catch {}
  setWelcome(false);
  if (setupFromSettings.current) return;
  let last;
  try {last = localStorage.getItem(desktopLastSectionKey)} catch {}
  const route = desktopStartupRoute(destination,last);
  setMode(route.screen);
  if (route.tab) setStreamRequest({tab:route.tab});
  if (route.screen==='Music') setMusicLoaded(true);
  if (route.view) setMusicStartup(route.view);
  setScreen(route.screen);
 }
 v.useEffect(() => {
  function changeScreen(event) {
   const destination = event.detail;
   if (['Music','Stream','Movies','TV Shows','Watchlist','Videos','Settings'].includes(destination)) navigate(destination);
   if (destination==='Sources'||destination==='Media Server') navigate('Settings',destination==='Sources'?'library':'connections');
  }
  function back() {
   if (!document.querySelector('dialog[open]') && screen==='Settings') navigate(mode);
  }
  function home() {
   if (welcome || playing || document.querySelector('dialog[open]')) return;
   if (screen === 'Settings') navigate(mode);
   else if (screen === 'Music') document.querySelector('.music-desktop [aria-label="Open Music library"]')?.click();
   else if (screen === 'Stream') {
    const catalogHome = () => document.querySelector('.catalog-header [aria-label="Catalogue"]')?.click();
    const detailBack = document.querySelector('.center-details .catalog-detail-back');
    if (detailBack) {
     detailBack.click();
     requestAnimationFrame(catalogHome);
    } else catalogHome();
   }
  }
  window.addEventListener('orbit-desktop-navigate',changeScreen);
  window.addEventListener('orbit-back',back);
  window.addEventListener('orbit-home',home);
  return () => {
   window.removeEventListener('orbit-desktop-navigate',changeScreen);
   window.removeEventListener('orbit-back',back);
   window.removeEventListener('orbit-home',home);
  };
 },[screen,mode,playing,welcome]);

 const h = F.jsx;
 const hs = F.jsxs;
 return hs('div',{className:'orbit-theme native-root orbit-desktop-shell','data-orbit-screen':screen.toLowerCase(),
  'data-fullscreen':fullscreen?'true':undefined,style:{'--accent':appearance.colors.primary},children:[
   h(DesktopShellBackdrop,{motion:appearance.motion}),
   Vn&&h(EmbeddedMpvPlayer,{}),
   metadata&&h(Gt,{id:metadata,onClose:()=>setMetadata('')}),
   (musicLoaded||welcome)&&h('div',{className:'music-desktop',hidden:screen!=='Music',inert:screen!=='Music',
    children:h(Ut,{tracks:desktopNoTracks,canUpload:false,onNativeSettings:openMusicSettings,musicStartup:welcome ? 'Library' : musicStartup,
     musicActive:screen==='Music',musicVisible:keepMusic,
     onMusicLocationChange:!welcome&&screen==='Music' ? recordSection : undefined})}),
   streamRequest&&h('div',{className:'orbit-stream-shell',hidden:screen!=='Stream',inert:screen!=='Stream',children:Vn ?
    h(Bn,{initialTab:streamRequest.tab,tabRequest:streamRequest,active:screen==='Stream',visible:keepStream,onHome:desktopNoAction,setPlaying,
     onModeNavigate:navigate,onLibrary:openLibrarySettings,railOffsets:locations.current.get('Stream')?.rails,
     onStreamLocationChange:!welcome&&screen==='Stream' ? recordSection : undefined}):h(fn,{})}),
   screen==='Settings'&&hs('main',{className:'orbit-shell-settings','data-section':settingsTab,children:[
    hs('aside',{className:'orbit-settings-sidebar',children:[
     hs('div',{className:'orbit-settings-brand',children:[h(DesktopBlueprintOrb,{compact:true}),'Orbit']}),
     hs('div',{className:'orbit-shell-settings-header',children:[
      h(En,{inline:true,label:'Back to '+mode,onHome:()=>navigate(mode)}),
     ]}),
     h('nav',{className:'settings-tabs','aria-label':'Settings sections',
      children:Object.entries(desktopSettingsSections).map(([id,label])=>h('button',{type:'button',
       'aria-pressed':id===settingsTab,onClick:()=>{setSettingsTab(id);window.scrollTo(0,0);},children:label},id))}),
    ]}),
    hs('div',{className:'orbit-settings-content',children:[
     h('h1',{children:desktopSettingsSections[settingsTab]}),
     hs('div',{className:'orbit-settings-layout',children:[
      hs('div',{className:'orbit-settings-controls',children:[settingsTab==='about'
       ? hs('section',{className:'launch-setting',children:[
        h('h2',{children:'Contact for support'}),
        h('p',{children:h('a',{href:'mailto:support@orbitmedia.app',target:'_blank',rel:'noopener noreferrer',
         children:'support@orbitmedia.app'})}),
        h('p',{children:h('a',{href:'https://buymeacoffee.com/stoney420',target:'_blank',rel:'noopener noreferrer',
         children:'Buy Me a Coffee'})}),
        h(DesktopPluginAttributions,{}),
       ]})
       : settingsTab==='plugins'?h(DesktopPluginSettings,{})
       : settingsTab==='synchronization'?h(DesktopWatchingSync,{})
       : h(dn,{initialTab:settingsTab,hideNavigation:true,
       startupControl:hs(F.Fragment,{children:[
        h(DesktopStartupSelect,{value:startup,onChange:rememberStartup}),
        h('button',{type:'button',className:'button secondary',onClick:runSetup,children:'Run setup again'}),
       ]})}),settingsTab==='connections'&&h(OpenSubtitlesSettings,{})]}),
      settingsTab==='appearance'&&hs('aside',{className:'orbit-settings-preview',children:[
       h('h2',{children:'Live preview'}),
       h(DesktopBlueprintOrb,{color:appearance.colors.primary,motion:appearance.motion}),
      ]}),
     ]}),
    ]}),
   ]}),
   welcome&&h(DesktopWelcome,{destination:startup,onClose:()=>setWelcome(false),onFinish:finishSetup}),
  ]});
}
