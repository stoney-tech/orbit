const desktopVisualizerKey = 'orbit-desktop-fullscreen-visualizer-v1';
const desktopVisualizerEvent = 'orbit-desktop-fullscreen-visualizer-change';
const desktopVisualizerCommand = 'orbit-visualizer-command';
const overlayModes = {
 always: 'Always visible',
 controls: 'Auto-hide controls',
 immersive: 'Completely immersive',
 track: 'Track information only',
};
const desktopVisualizerDefaults = Object.freeze({
 visibility: 'controls', delay: 3, artwork: true, title: true, artist: true, progress: true,
 transport: true, volume: true, trackChange: true, artworkSize: 120, opacity: 58,
 reducedMotion: false, idle: false, idleMinutes: 5,
});

function readDesktopVisualizerSettings() {
 let saved;
 try { saved = JSON.parse(localStorage.getItem(desktopVisualizerKey)); } catch {}
 const value = {...desktopVisualizerDefaults};
 for (const key of ['artwork','title','artist','progress','transport','volume','trackChange','reducedMotion','idle']) {
  if (typeof saved?.[key] === 'boolean') value[key] = saved[key];
 }
 for (const [key,min,max] of [['delay',1,15],['artworkSize',80,160],['opacity',0,100],['idleMinutes',1,30]]) {
  if (Number.isFinite(saved?.[key])) value[key] = Math.min(max, Math.max(min, saved[key]));
 }
 if (Object.hasOwn(overlayModes, saved?.visibility)) value.visibility = saved.visibility;
 return value;
}

function useDesktopVisualizerSettings() {
 const [settings,setSettings] = v.useState(readDesktopVisualizerSettings);
 v.useEffect(() => {
  const sync = () => setSettings(readDesktopVisualizerSettings());
  window.addEventListener(desktopVisualizerEvent, sync);
  return () => window.removeEventListener(desktopVisualizerEvent, sync);
 }, []);
 const save = value => {
  localStorage.setItem(desktopVisualizerKey, JSON.stringify(value));
  window.dispatchEvent(new Event(desktopVisualizerEvent));
 };
 return [settings,save];
}

function DesktopVisualizerSettings() {
 const h = F.jsx, hs = F.jsxs;
 const [settings,save] = useDesktopVisualizerSettings();
 const update = (key,value) => save({...settings,[key]:value});
 const toggle = (key,title) => hs('label',{className:'orbit-visualizer-check',children:[
  h('input',{type:'checkbox',checked:settings[key],onChange:event=>update(key,event.target.checked)}),title,
 ]},key);
 const range = (key,title,min,max,suffix) => hs('label',{className:'orbit-visualizer-setting-dial',children:[
  hs('span',{children:[title,h('output',{children:settings[key]+suffix})]}),
  h('input',{type:'range','aria-label':title,min,max,value:settings[key],onChange:event=>update(key,Number(event.target.value))}),
 ]},key);
 return hs('section',{className:'launch-setting orbit-fullscreen-visualizer-settings',children:[
  h('h2',{children:'Visualizer overlay'}),
  hs('label',{children:['Overlay visibility',h('select',{'aria-label':'Overlay visibility',value:settings.visibility,
   onChange:event=>update('visibility',event.target.value),children:Object.entries(overlayModes).map(([value,label])=>h('option',{value,children:label},value))})]}),
  settings.visibility!=='always'&&range('delay','Overlay auto-hide delay',1,15,' s'),
  h('div',{className:'orbit-visualizer-check-grid',children:[
   ['artwork','Show album artwork'],['title','Show song title'],['artist','Show artist'],
   ['progress','Show playback progress'],['transport','Show playback controls'],['volume','Show volume controls'],
   ['trackChange','Show track information on song change'],['reducedMotion','Reduce visualizer motion'],
  ].map(([key,title])=>toggle(key,title))}),
  settings.artwork&&range('artworkSize','Album artwork size',80,160,' px'),
  range('opacity','Overlay opacity',0,100,'%'),
  toggle('idle','Open fullscreen visualizer after inactivity'),
  settings.idle&&range('idleMinutes','Inactivity before fullscreen',1,30,' min'),
  h('button',{type:'button',className:'button secondary',onClick:()=>save(desktopVisualizerDefaults),children:'Restore overlay defaults'}),
 ]});
}

function useDesktopVisualizerPresentation({available,open,playing,start,onError}) {
 const [settings] = useDesktopVisualizerSettings();
 const [fullscreen,setFullscreen] = v.useState(false);
 const active = open && fullscreen;
 const current = v.useRef({fullscreen:false,pending:false,ownsWindow:false,origin:null});
 const inputs = v.useRef(null);
 inputs.current = {open,playing,start,onError};

 const onFullscreen = value => {
  const state = current.current;
  const leaving = state.fullscreen && !value;
  state.fullscreen = value;
  setFullscreen(value);
  if (!leaving) return;
  state.ownsWindow = false;
  const origin = state.origin;
  state.origin = null;
  if (!inputs.current.open) return;
  requestAnimationFrame(()=> {
   const focus = origin?.isConnected ? origin :
    document.querySelector('.orbit-visualizer-overlay [aria-label="Fullscreen visualizer"]');
   focus?.focus({preventScroll:true});
  });
 };
 const leave = async () => {
  const state = current.current;
  if (!state.fullscreen || state.pending) return;
  state.pending = true;
  try {
   await window.orbitDesktop.entertainment('visualizer-fullscreen',{enabled:false});
  } catch {
   inputs.current.onError('Orbit could not leave fullscreen.');
  } finally { state.pending = false; }
 };
 const enter = async () => {
  const state = current.current;
  if (!available || state.pending) return;
  state.pending = true;
  state.origin = document.activeElement;
  try {
   const wasFullscreen = await window.orbitDesktop.entertainment('fullscreen-state');
   onFullscreen(wasFullscreen);
   if (!inputs.current.open) inputs.current.start();
   if (!wasFullscreen){
    state.ownsWindow = true;
    await window.orbitDesktop.entertainment('visualizer-fullscreen',{enabled:true});
   }
  } catch {
   state.ownsWindow = false;
   inputs.current.onError('Fullscreen is unavailable on this display.');
  } finally { state.pending = false; }
 };
 const actions = v.useRef(null);
 actions.current = {enter,leave};
 v.useEffect(() => {
  if (!available) return;
  const bridge = window.orbitDesktop;
  let live = true, received = false;
  const unsubscribe = bridge.onWindowFullscreen(value=>{
   received = true;
   onFullscreen(value);
  });
  bridge.entertainment('fullscreen-state').then(value=>{
   if(live && !received) onFullscreen(value);
  }).catch(()=>{});
  return ()=>{live=false;unsubscribe();};
 },[available]);
 v.useEffect(()=>{
  if (!open && fullscreen && current.current.ownsWindow) void actions.current.leave();
 },[open,fullscreen]);
 v.useEffect(()=>{
  if (!available || !settings.idle || !playing || active) return;
  let timer;
  const idleAllowed = () => !document.hidden && document.hasFocus() &&
   document.querySelector('.orbit-desktop-shell')?.dataset.orbitScreen === 'music' &&
   !document.querySelector('dialog[open],.queue-overlay,.embedded-mpv-player,.center-video,.orbit-shell-settings');
  const reset = () => {
   clearTimeout(timer);
   if (idleAllowed()) timer = setTimeout(() => {
    if (inputs.current.playing && idleAllowed()) void actions.current.enter();
   }, settings.idleMinutes * 60000);
  };
  for (const event of ['pointermove','pointerdown','keydown','focus','blur','orbit-desktop-navigate',desktopVisualizerCommand]) {
   window.addEventListener(event,reset,{passive:true});
  }
  document.addEventListener('visibilitychange',reset);
  reset();
  return ()=>{
   clearTimeout(timer);
   for (const event of ['pointermove','pointerdown','keydown','focus','blur','orbit-desktop-navigate',desktopVisualizerCommand]) {
    window.removeEventListener(event,reset);
   }
   document.removeEventListener('visibilitychange',reset);
  };
 },[available,settings.idle,settings.idleMinutes,playing,active]);
 return {active,settings,enter,leave};
}

const desktopVisualizerModes = ['xbox','oscilloscope','lines','neon-rift','obsidian','prism','phosphor'];
function cycleDesktopVisualizer(mode) {
 return desktopVisualizerModes[(desktopVisualizerModes.indexOf(mode)+1)%desktopVisualizerModes.length];
}
const desktopVisualizerPaths = {
 expand: 'M9 4H4v5m11-5h5v5m-5 11h5v-5M9 20H4v-5',
 collapse: 'M4 9h5V4m11 5h-5V4m5 11h-5v5M4 15h5v5',
 styles: 'M2 12h4l3-6 4 12 3-8 2 2h4',
 back: 'M10 5l-7 7 7 7M3 12h18',
 muted: 'M11 5 6 9H3v6h3l5 4z M16 9l5 6m0-6-5 6',
};
function DesktopVisualizerIcon({name}) {
 return F.jsx('svg',{width:20,height:20,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',
  strokeWidth:1.7,strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true,
  children:F.jsx('path',{d:desktopVisualizerPaths[name]})});
}
function DesktopVisualizerButton({label,onClick,children,className='',...props}) {
 return F.jsx('button',{type:'button',className:`orbit-visualizer-button ${className}`,title:label,'aria-label':label,
  onClick,...props,children});
}

function DesktopMusicVisualizeButton({onClick,label='Visualize',title=label}) {
 return F.jsx(DesktopVisualizerButton,{label,title,onClick,className:'orbit-music-visualize',
  children:F.jsx(DesktopVisualizerIcon,{name:'styles'})});
}

function DesktopVisualizerProgress({element,duration}) {
 const position = useDesktopMusicPosition(element);
 return F.jsx('progress',{max:1,value:Math.min(1,Math.max(0,position/duration)),'aria-label':'Playback progress'});
}

function DesktopVisualizerOverlay({presentation,mode,setMode,close,backLabel,player,element,duration,icons,artwork}) {
 const h = F.jsx, hs = F.jsxs;
 const {settings,active,enter,leave} = presentation;
 const data = player.current;
 const track = data.track;
 const scene = v.useRef(null), timer = v.useRef(null);
 const lastVolume = v.useRef(data.volume || 1);
 const [awake,setAwake] = v.useState(settings.visibility!=='track');
 const [manual,setManual] = v.useState(null);
 const [flash,setFlash] = v.useState(false);
 const [adjusting,setAdjusting] = v.useState(false);
 const live = v.useRef(null);
 const changedTrack = v.useRef(track?.id);
 if (data.volume>0) lastVolume.current=data.volume;

 const sleep = () => {
  clearTimeout(timer.current);
  timer.current = setTimeout(() => {
   const focus = document.activeElement;
   if (focus !== scene.current && scene.current?.contains(focus) &&
    (focus.matches(':focus-visible') || document.body.dataset.controller === 'true')) {
    sleep();
    return;
   }
   setAwake(false);
   setAdjusting(false);
  }, live.current.settings.delay*1000);
 };
 const wake = () => {
  setAwake(true);
  sleep();
 };
 const setVolume = value => {
  const volume=Math.min(1,Math.max(0,value));
  if (volume>0) lastVolume.current=volume;
  player.current.volumeChange(volume);
  setAdjusting(true);
  wake();
 };
 const mute = () => setVolume(player.current.volume>0?0:lastVolume.current);
 const cycle = () => {
  const next=cycleDesktopVisualizer(live.current.mode);
  live.current.mode=next;
  setMode(next);
  wake();
 };
 live.current = {settings,mode,back:active?leave:close,fullscreen:active?leave:enter};

 v.useEffect(()=>{
  scene.current?.focus({preventScroll:true});
  sleep();
  const key = event => {
   const target = event.target;
   if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey ||
    (target instanceof HTMLElement && (target.isContentEditable || target.matches('textarea,select,input:not([type=range])')))) return;
   const value = event.key.toLowerCase();
   if (![' ','arrowleft','arrowright','arrowup','arrowdown','m','f','escape','v','h','n','p','tab','enter'].includes(value)) return;
   if (value==='h') {
    event.preventDefault();
    setManual(old=>old==='hidden'?'visible':'hidden');
    scene.current?.focus({preventScroll:true});
    return;
   }
   wake();
   if (value==='tab' || value==='enter' || (value===' '&&target instanceof HTMLButtonElement) ||
    (value.startsWith('arrow')&&target instanceof HTMLInputElement&&target.type==='range')) return;
   if (event.repeat&&!value.startsWith('arrow')) return;
   const audio = element.current;
   const active = player.current;
   const seek = offset => {
    if (audio && Number.isFinite(audio.duration)) active.seek(Math.min(audio.duration,Math.max(0,audio.currentTime+offset)));
   };
   const commands = {
    ' ':active.play,arrowleft:()=>seek(-10),arrowright:()=>seek(10),
    arrowup:()=>setVolume(active.volume+.05),arrowdown:()=>setVolume(active.volume-.05),
    m:mute,f:live.current.fullscreen,v:cycle,n:active.next,p:active.previous,escape:live.current.back,
   };
   const run=commands[value];
   if (run) { event.preventDefault();event.stopImmediatePropagation();run(); }
  };
  const controller = event => {
   wake();
   const active = player.current;
   const commands = {
    back:live.current.back,
    previous:active.previous,next:active.next,cycle,play:active.play,
    'volume-up':()=>setVolume(active.volume+.05),'volume-down':()=>setVolume(active.volume-.05),
    overlay:()=>setManual(old=>old==='hidden'?'visible':'hidden'),
   };
   commands[event.detail]?.();
  };
  window.addEventListener('keydown',key,true);
  window.addEventListener('pointermove',wake,{passive:true});
  window.addEventListener(desktopVisualizerCommand,controller);
  return ()=>{
   clearTimeout(timer.current);
   window.removeEventListener('keydown',key,true);
   window.removeEventListener('pointermove',wake);
   window.removeEventListener(desktopVisualizerCommand,controller);
  };
 },[]);
 v.useEffect(()=>setManual(null),[settings.visibility]);
 v.useEffect(()=>{
  const id=track?.id;
  if (changedTrack.current===id) return;
  changedTrack.current=id;
  if (!id || !settings.trackChange) return;
  setFlash(true);
 },[track?.id,settings.trackChange]);
 v.useEffect(()=>{
  if(!flash)return;
  const timeout=setTimeout(()=>setFlash(false),5000);
  return ()=>clearTimeout(timeout);
 },[flash,track?.id]);
 const controls = manual==='visible' || (manual!=='hidden'&&(settings.visibility==='always'||awake));
 const info = manual==='visible' || (manual!=='hidden'&&(settings.visibility!=='immersive'||controls||flash));
 const anyInformation=settings.artwork||settings.title||settings.artist||settings.progress;
 const percent=Math.round(data.volume*100);
 const modeLabel=OrbitVisual.visualModeLabels[mode];
 const nextLabel=OrbitVisual.visualModeLabels[cycleDesktopVisualizer(mode)];
 return hs('div',{className:'orbit-visualizer-overlay',tabIndex:-1,ref:scene,role:'group','aria-label':'Music visualizer',
  'data-motion':settings.reducedMotion?'off':'on','data-controls':controls,'data-info':info,
  style:{'--orbit-viz-art':settings.artworkSize,'--orbit-viz-opacity':settings.opacity/100},
  children:[
   h('div',{className:'orbit-viz-switch orbit-viz-region',inert:!controls,'aria-hidden':!controls,
    children:h(DesktopMusicVisualizeButton,{label:'Cycle visualizer',title:`${modeLabel} · Next: ${nextLabel}`,onClick:cycle})}),
   !active&&h('div',{className:'orbit-viz-back orbit-viz-region',inert:!controls,'aria-hidden':!controls,
    children:h(DesktopVisualizerButton,{label:backLabel,onClick:close,
     children:h(DesktopVisualizerIcon,{name:'back'})})}),
   anyInformation&&hs('div',{className:'orbit-viz-info orbit-viz-region','aria-hidden':!info,inert:!info,
    children:[track&&hs('div',{className:'orbit-viz-track',children:[
     settings.artwork&&h('div',{className:'orbit-viz-cover',children:artwork(track)}),
     hs('div',{className:'orbit-viz-copy',children:[
      settings.title&&h('strong',{title:track.title,children:track.title}),
      settings.artist&&track.artist&&h('span',{title:track.artist,children:track.artist}),
      settings.progress&&duration>0&&h(DesktopVisualizerProgress,{element,duration}),
     ]}),
    ]},track.id)]}),
   settings.transport&&hs('div',{className:'orbit-viz-transport orbit-viz-region',inert:!controls,'aria-hidden':!controls,
    'aria-label':'Playback controls',role:'group',children:[
     h(DesktopVisualizerButton,{label:'Previous song',disabled:!track,onClick:data.previous,children:icons.previous}),
     h(DesktopVisualizerButton,{label:data.playing?'Pause':'Play',onClick:data.play,'data-viz-play':true,children:data.playing?icons.pause:icons.play}),
     h(DesktopVisualizerButton,{label:'Next song',disabled:!track,onClick:data.next,children:icons.next}),
    ]}),
   hs('div',{className:'orbit-viz-side orbit-viz-region',inert:!controls,'aria-hidden':!controls,children:[
    settings.volume&&hs('div',{className:'orbit-viz-volume',children:[
     h(DesktopVisualizerButton,{label:percent?'Mute':'Unmute','aria-pressed':!percent,onClick:mute,
      children:percent?icons.volume:h(DesktopVisualizerIcon,{name:'muted'})}),
     h('input',{type:'range',min:0,max:1,step:.01,value:data.volume,'aria-label':'Visualizer volume',
      'aria-valuetext':percent+'%',onChange:event=>setVolume(Number(event.target.value)),
      onPointerUp:()=>{clearTimeout(timer.current);sleep();},onBlur:()=>setAdjusting(false)}),
     adjusting&&h('output',{className:'orbit-viz-volume-value','aria-hidden':true,children:percent+'%'}),
    ]}),
    h(DesktopVisualizerButton,{label:active?'Exit fullscreen visualizer':'Fullscreen visualizer',onClick:active?leave:enter,
     children:h(DesktopVisualizerIcon,{name:active?'collapse':'expand'})}),
   ]}),
  ],
 });
}
