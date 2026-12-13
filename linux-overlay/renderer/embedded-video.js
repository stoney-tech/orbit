const sourceQualityValues=[[0,'Auto — Highest available'],[2160,'2160p maximum'],[1080,'1080p maximum'],[720,'720p maximum'],[576,'576p maximum']];
const orbitAudioModeOptions=[['automatic','Automatic audio output'],['decoded','Compatible decoded output'],['passthrough','Passthrough when supported']];

function EmbeddedMpvPlayer(){
 const {useEffect,useLayoutEffect,useRef,useState}=v;
 const h=F.jsx, hs=F.jsxs;
 const [state,setState]=useState(null),[error,setError]=useState(''),[idle,setIdle]=useState(false);
 const [menu,setMenu]=useState(''),[season,setSeason]=useState(1),[seeking,setSeeking]=useState(null);
 const [volumeOpen,setVolumeOpen]=useState(false);
 const [subtitleDraft,setSubtitleDraft]=useState(null),[subtitleStatus,setSubtitleStatus]=useState('');
 const root=useRef(null), timer=useRef(null), dragging=useRef(false), current=useRef(null), trigger=useRef(null);
 const volumeButton=useRef(null),volumeSlider=useRef(null);
 current.current={state,error,menu,seeking,idle,volumeOpen};
 function send(action,value){
  const player=current.current.state;
  if(!player)return Promise.resolve(false);
  setError('');
  return B().entertainment('native-player-command',{id:player.id,action,value}).catch(failure=>{
   if(current.current.state?.id===player.id)setError(failure.message);
   return false;
  });
 }
 function openSubtitleSettings(){
  const player=current.current.state;
  const defaults=player.subtitleDefaults;
  setSubtitleDraft(Object.fromEntries(Object.keys(defaults).map(name=>[name,player.prefs[name]??defaults[name]])));
  setSubtitleStatus('');
  setMenu('appearance');
 }
 function changeSubtitle(name,value){
  setSubtitleDraft(draft=>({...draft,[name]:value}));
  setSubtitleStatus('');
 }
 function reveal(){
  clearTimeout(timer.current);
  setIdle(false);
  const live=current.current;
  const seconds=live.state?.controlsTimeout;
  if(seconds>0&&!live.state.paused&&!live.state.buffering&&!live.state.seeking&&!live.state.error&&!live.error&&!live.menu&&!live.volumeOpen&&live.seeking===null){
   timer.current=setTimeout(()=>{
    if(!root.current?.querySelector('button:focus-visible,input:focus-visible,select:focus-visible'))setIdle(true);
   },seconds*1000);
  }
 }
 function toggleControls(){
  const live=current.current;
  if(live.idle||live.menu||live.state.paused||live.state.buffering||live.state.seeking||live.state.error||live.error||live.seeking!==null){
   reveal();
   return;
  }
  root.current?.focus({preventScroll:true});
  setVolumeOpen(false);
  clearTimeout(timer.current);
  setIdle(true);
 }
 function open(name,element){
  reveal();
  if((current.current.menu==='appearance'?'audio':current.current.menu)===name){close();return;}
  setVolumeOpen(false);
  trigger.current=element||root.current?.querySelector('[data-cinema-menu="'+name+'"]');
  if(name==='episodes')setSeason(current.current.state.season??current.current.state.episodes[0]?.season??1);
  if(name==='audio')void send('subtitleList');
  setMenu(name);
 }
 function close(){
  const button=trigger.current;
  setMenu('');
  requestAnimationFrame(()=>{if(!current.current.menu)button?.focus({preventScroll:true});});
 }
 function back(){
  const live=current.current;
  if(live.menu)close();
  else if(live.volumeOpen){
   setVolumeOpen(false);
   volumeButton.current?.focus({preventScroll:true});
  }
  else if(live.state?.display==='fullscreen')send('exit-fullscreen');
  else send('stop');
 }
 function key(event){
  const live=current.current;
  if(!live.state)return;
  reveal();
  if(event.ctrlKey||event.metaKey||event.altKey)return;
  const key=event.key.toLowerCase();
  if(key==='escape'){
   event.preventDefault();event.stopPropagation();back();
   return;
  }
  if(key==='tab'&&live.menu){
   const controls=[...root.current.querySelectorAll('[data-cinema-menu], [data-cinema-panel] :is(button:not(:disabled),input:not(:disabled),select:not(:disabled),summary)')];
   const target=event.shiftKey?controls.at(-1):controls[0];
   const boundary=event.shiftKey?controls[0]:controls.at(-1);
   if(target&&(!controls.includes(document.activeElement)||document.activeElement===boundary)){
    event.preventDefault();
    target.focus();
   }
   return;
  }
  const control=event.target.closest?.('button,select,input,textarea,[contenteditable]');
  if(control?.matches('textarea,[contenteditable],input[type="text"],input[type="number"]'))return;
  if(control&&([' ','enter'].includes(key)||control.matches('select,input,textarea,[contenteditable]')&&key.startsWith('arrow')))return;
  const actions={' ':'toggle',arrowleft:'back',arrowright:'forward',arrowup:'volumeUp',arrowdown:'volumeDown',f:'fullscreen',m:'mute',n:'next'};
  if(live.menu&&key.startsWith('arrow'))return;
  if(key==='c'||key==='e'){
   if(key==='e'&&!live.state.episodes.length)return;
   event.preventDefault();event.stopPropagation();open(key==='c'?'audio':'episodes');return;
  }
  if(!actions[key]||key==='n'&&!live.state.nextEpisode)return;
  if(live.state.audioDetails?.encoded&&['volumeUp','volumeDown','mute'].includes(actions[key]))return;
  event.preventDefault();event.stopPropagation();
  if(!event.repeat||key.startsWith('arrow'))send(actions[key]);
 }
 useEffect(()=>{
  if(!Vn)return;
  let active=true,updated=false;
  const unsubscribe=B().onNativePlayback(value=>{updated=true;setState(value);});
  const activity=B().onNativePlaybackActivity(message=>{
   const [id,action]=message.split(':');
   const live=current.current.state;
   if(id!==live?.id)return;
   if(action==='toggle-controls'){toggleControls();return;}
   reveal();
   if(action==='audio'||action==='episodes'&&live.episodes.length)open(action);
   if(action==='next'&&live.nextEpisode)send('next');
   if(action==='exit-fullscreen')back();
  });
  B().entertainment('native-player-state').then(value=>{if(active&&!updated)setState(value);}).catch(()=>{});
  function controller(event){
   reveal();
   const actions={toggle:'toggle','seek-back':'back','seek-forward':'forward','volume-down':'volumeDown','volume-up':'volumeUp'};
   if(event.detail==='player-back')back();
   else if(actions[event.detail]&&!current.current.menu){
    const action=actions[event.detail];
    if(!current.current.state?.audioDetails?.encoded||!action.startsWith('volume'))send(action);
   }
  }
  window.addEventListener('keydown',key,true);
  window.addEventListener('orbit-video-command',controller);
  return()=>{
   active=false;unsubscribe();activity();clearTimeout(timer.current);
   window.removeEventListener('keydown',key,true);
   window.removeEventListener('orbit-video-command',controller);
  };
 },[]);
 useEffect(()=>{
  setMenu('');setVolumeOpen(false);setError('');setSeeking(null);dragging.current=false;
  if(state?.id) {
   window.dispatchEvent(new Event('orbit-video-playing'));
   root.current?.focus({preventScroll:true});
  }
 },[state?.id]);
 useEffect(()=>{
  reveal();
  return()=>clearTimeout(timer.current);
 },[state?.id,state?.display,state?.paused,state?.buffering,state?.seeking,state?.error,menu,volumeOpen,seeking!==null,error]);
 useEffect(()=>{
  if(volumeOpen)volumeSlider.current?.focus({preventScroll:true});
 },[volumeOpen]);
 useEffect(()=>{
  if(volumeOpen&&state?.audioDetails?.encoded){
   setVolumeOpen(false);
   volumeButton.current?.focus({preventScroll:true});
  }
 },[volumeOpen,state?.audioDetails?.encoded]);
 useEffect(()=>{
  if(!menu)return;
  const currentEpisode=menu==='episodes'&&root.current?.querySelector('.cinema-episode-card[aria-current=true]');
  if(currentEpisode){
   currentEpisode.focus({preventScroll:true});
   currentEpisode.scrollIntoView({block:'nearest'});
  }else root.current?.querySelector('[data-cinema-panel] [data-initial-focus]')?.focus();
 },[menu,season]);
 useLayoutEffect(()=>{
  if(!state?.id||!root.current)return;
  const element=root.current,id=state.id;
  const controls=[...element.querySelectorAll('[data-video-band],[data-video-overlay]')].filter(node=>
   node.hasAttribute('data-seek-preview')||!node.parentElement.closest('[data-video-band]'));
  let resizeFrame=0;
  function update(){
    const clip=value=>Math.round(Math.max(0,Math.min(1,value))*1e6)/1e6;
    const width=document.documentElement.clientWidth,height=document.documentElement.clientHeight;
    if(!width||!height)return;
    const bounds=element.getBoundingClientRect();
    const videoRect=[clip(bounds.left/width),clip(bounds.top/height),clip(bounds.right/width),clip(bounds.bottom/height)];
    const overlays=controls.filter(node=>!idle||node.hasAttribute('data-skip-marker')).map(node=>{
     const {left,top,right,bottom}=node.getBoundingClientRect();
     const style=getComputedStyle(node);
     return [clip(left/width),clip(top/height),clip(right/width),clip(bottom/height),
      clip((parseFloat(style.borderTopLeftRadius)||0)/width),clip((parseFloat(style.borderBottomLeftRadius)||0)/width)];
    }).filter(rect=>rect[2]>rect[0]&&rect[3]>rect[1]);
    void B().entertainment('native-player-surface',{id,rect:document.hidden?null:videoRect,overlays}).catch(failure=>console.error('Orbit video surface:',failure.message));
  }
  function scheduleResize(){
   if(!resizeFrame)resizeFrame=requestAnimationFrame(()=>{resizeFrame=0;update();});
  }
  function visibilityChanged(){
   cancelAnimationFrame(resizeFrame);
   resizeFrame=0;
   update();
  }
  const observer=new ResizeObserver(scheduleResize);
  observer.observe(element);
  controls.forEach(node=>observer.observe(node));
  window.addEventListener('resize',scheduleResize);
  document.addEventListener('visibilitychange',visibilityChanged);
  update();
  return()=>{
   cancelAnimationFrame(resizeFrame);
   observer.disconnect();
   window.removeEventListener('resize',scheduleResize);
   document.removeEventListener('visibilitychange',visibilityChanged);
  };
 },[state?.id,state?.display,state?.skipMarker?.kind,state?.seekable,menu,idle,season,error,state?.error,seeking!==null]);
 if(!state)return null;
 const tracks=state.tracks||[], episodes=state.episodes||[], prefs=state.prefs||{};
 const episode=episodes.find(entry=>entry.season===state.season&&entry.episode===state.episode);
 const clock=seconds=>{
  const value=Math.max(0,Math.floor(Number(seconds)||0)), minutes=Math.floor(value/60);
  return (minutes>=60?Math.floor(minutes/60)+':'+String(minutes%60).padStart(2,'0'):minutes)+':'+String(value%60).padStart(2,'0');
 };
 const icon=(name)=>h('span',{className:'cinema-icon cinema-'+name,'aria-hidden':true});
 const iconButton=(name,label,onClick,extra={})=>h('button',{type:'button',className:'cinema-button','aria-label':label,onClick,'data-video-overlay':true,children:icon(name),...extra});
 const skipIcon=backward=>hs('svg',{className:'cinema-skip-icon','aria-hidden':true,viewBox:'0 0 24 24',fill:'none',
  stroke:'currentColor',strokeWidth:1.7,strokeLinecap:'round',strokeLinejoin:'round',children:[
   h('path',{transform:backward?undefined:'translate(24 0) scale(-1 1)',d:'M4.1 8.3a8.5 8.5 0 1 1-.5 7.2M4 3.8v4.8h4.8'}),
   h('text',{x:12,y:15,textAnchor:'middle',fill:'currentColor',stroke:'none',fontSize:8,fontWeight:700,children:'10'})
  ]});
 const activeMenu=menu==='appearance'?'audio':menu;
 const menuButton=name=>({
  'data-cinema-menu':name,'aria-haspopup':'dialog','aria-expanded':activeMenu===name,
  'aria-controls':activeMenu===name?'cinema-player-panel':undefined
 });
 const volume=Math.min(100,Math.round(state.volume??100));
 const audioDetails=state.audioDetails;
 const encodedAudio=audioDetails?.encoded===true;
 const videoOutput={gpu:'OpenGL',xv:'XVideo',x11:'X11 software'}[state.videoOutput];
 const speaker=h('svg',{className:'cinema-speaker','aria-hidden':true,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.8,
  strokeLinecap:'round',strokeLinejoin:'round',children:h('path',{d:'M11 5 6 9H3v6h3l5 4z '+(state.muted||volume===0?'m5 4 5 6m0-6-5 6':'M15.5 8.5a5 5 0 0 1 0 7m3-10a9 9 0 0 1 0 13')})});
 const choice=(label,value,options,change)=>hs('label',{children:[label,h('select',{'aria-label':label,value,onChange:event=>change(event.target.value),children:options.map(([id,text])=>h('option',{value:id,children:text},id))})]});
 const trackOptions=kind=>tracks.filter(t=>t.type===kind).map(t=>[t.id,[t.title,t.lang?.toUpperCase(),
  kind==='sub'?(t.external?'External':'Embedded'):null].filter(Boolean).join(' · ')||'Track '+t.id]);
 const preference=(name,value)=>send('preference',{name,value});
 const dismiss=()=>h('button',{type:'button',className:'cinema-dismiss','data-initial-focus':true,onClick:close,children:'Close'});
 const selectedPeriod=state.duration?Math.min(100,(seeking??state.position)/state.duration*100):0;
 const buffered=state.duration?Math.max(selectedPeriod,Math.min(100,(state.bufferedUntil||0)/state.duration*100)):0;
 const failure=error||state.error;
 const episodeText=state.episode?'S'+(state.season??1)+' E'+state.episode+(episode?.title?' · '+episode.title:''):'';
 const canSeek=state.seekable&&state.duration>0;
 const timelineLabel=state.duration?clock(seeking??state.position)+' / '+clock(state.duration):'— / —';
 const panelProps={id:'cinema-player-panel',className:'cinema-panel'+(menu==='episodes'?' cinema-drawer':menu==='appearance'?' cinema-subtitle-settings':''),role:'dialog','data-cinema-panel':true,'data-video-overlay':true,'aria-label':menu==='episodes'?'Episodes':menu==='appearance'?'Subtitle appearance':menu==='audio'?'Audio and subtitles':'Source and quality'};
 const subtitleRange=(label,name,min,max,step,formatted)=>hs('label',{children:[
  h('span',{children:label}),
  h('input',{type:'range','aria-label':label,min,max,step,value:subtitleDraft[name],onChange:e=>changeSubtitle(name,Number(e.target.value))}),
  h('output',{children:formatted})
 ]});
 return hs('section',{ref:root,tabIndex:-1,className:'embedded-mpv-player cinema-player'+(state.tv?' cinema-tv':'')+(idle?' cinema-idle':''),'aria-label':'Video player',
  onPointerMove:reveal,onFocus:reveal,onClick:event=>{if(event.target===root.current)toggleControls();},children:[
  hs('header',{className:'cinema-top cinema-chrome','data-video-band':true,inert:idle,children:[
   iconButton('back','Back',()=>send('stop'),{inert:!!menu}),
   hs('div',{className:'cinema-title','data-video-overlay':true,children:[h('strong',{children:state.title}),episodeText&&h('small',{children:episodeText})]}),
   hs('div',{className:'cinema-top-actions',children:[
    iconButton('source','Source and quality',e=>open('source',e.currentTarget),menuButton('source')),
    iconButton('cc','Audio and subtitles',e=>open('audio',e.currentTarget),menuButton('audio')),
    !!state.nextEpisode&&iconButton('next','Next episode',()=>send('next'),{inert:!!menu})
   ]})
  ]}),
  state.skipMarker&&!menu&&canSeek&&seeking===null&&h('button',{type:'button',className:'cinema-skip-marker',
   'data-video-overlay':true,'data-skip-marker':true,onClick:()=>send('skipMarker',state.skipMarker.kind),
   children:state.skipMarker.kind==='intro'?'Skip intro':'Skip credits'}),
  hs('footer',{className:'cinema-bottom cinema-chrome','data-video-band':true,inert:idle,children:[
   hs('div',{className:'cinema-timeline',inert:!!menu,style:{'--played':selectedPeriod+'%','--buffered':buffered+'%'},children:[
    seeking!==null&&h('output',{'data-video-overlay':true,'data-seek-preview':true,children:clock(seeking)}),
    h('input',{type:'range','data-video-overlay':true,'aria-label':'Playback position','aria-valuetext':canSeek?timelineLabel:'Seeking unavailable',min:0,max:state.duration||0,step:0.1,disabled:!canSeek,value:seeking??state.position??0,
     onPointerDown:e=>{dragging.current=true;e.currentTarget.setPointerCapture?.(e.pointerId);setSeeking(Number(e.currentTarget.value));},
     onPointerUp:e=>{if(dragging.current)send('seek',Number(e.currentTarget.value));dragging.current=false;setSeeking(null);},
     onPointerCancel:()=>{dragging.current=false;setSeeking(null);},
     onLostPointerCapture:()=>{dragging.current=false;setSeeking(null);},
     onKeyDown:e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();send('seek',Math.min(state.duration,Math.max(0,state.position+(e.key==='ArrowLeft'?-10:10))));}},
     onChange:e=>{const value=Number(e.currentTarget.value);if(dragging.current)setSeeking(value);else send('seek',value);}
    })
   ]}),
   hs('div',{className:'cinema-bottom-row',children:[
    hs('div',{className:'cinema-bottom-left',children:[
     hs('div',{className:'cinema-transport-controls',role:'group','aria-label':'Playback controls',inert:!!menu,children:[
      iconButton('rewind','Rewind 10 seconds',()=>send('back'),{disabled:!canSeek,children:skipIcon(true)}),
      iconButton(state.paused?'play':'pause',state.buffering?'Buffering':state.paused?'Play':'Pause',()=>send('toggle'),{
       'data-player-play':true,children:state.buffering?h('span',{className:'cinema-spinner',role:'status','aria-label':'Buffering'}):icon(state.paused?'play':'pause')
      }),
      iconButton('forward','Forward 10 seconds',()=>send('forward'),{disabled:!canSeek,children:skipIcon(false)})
     ]}),
     h('span',{className:'cinema-clock',children:timelineLabel})
    ]}),
    !!episodes.length&&hs('button',{type:'button',className:'cinema-episodes',...menuButton('episodes'),
     onClick:e=>open('episodes',e.currentTarget),children:['Episodes',icon('up')]}),
    hs('div',{className:'cinema-bottom-actions',inert:!!menu,children:[
     volumeOpen&&!encodedAudio&&hs('div',{id:'cinema-volume-controls',className:'cinema-volume-inline',role:'group','aria-label':'Playback volume',children:[
      h('input',{ref:volumeSlider,type:'range',min:0,max:100,value:volume,
       'aria-label':'Volume level','aria-valuetext':volume+'%',
       onChange:event=>send('volume',Number(event.target.value))}),
      h('output',{'aria-hidden':true,children:volume+'%'}),
      h('button',{type:'button',className:'cinema-volume-mute',onClick:()=>send('mute'),children:state.muted?'Unmute':'Mute'})
     ]}),
     iconButton('volume',encodedAudio?'Volume on output device':'Volume',e=>{
      if(encodedAudio)open('audio',e.currentTarget);else setVolumeOpen(open=>!open);
     },{
      ref:volumeButton,'aria-expanded':encodedAudio?undefined:volumeOpen,'aria-controls':volumeOpen&&!encodedAudio?'cinema-volume-controls':undefined,children:speaker
     }),
     iconButton(state.display==='fullscreen'?'restore':'fullscreen',state.display==='fullscreen'?'Exit fullscreen':'Fullscreen',()=>send('fullscreen'))
    ]})
   ]})
  ]}),
  failure&&h('div',{className:'cinema-error',role:'alert','data-video-overlay':true,children:failure}),
  menu==='episodes'&&hs('section',{...panelProps,children:[
   hs('div',{className:'cinema-panel-heading',children:[hs('div',{children:[h('strong',{children:'Episodes'}),h('small',{children:state.title})]}),dismiss()]}),
   hs('label',{className:'cinema-auto',children:['Auto next',h('input',{type:'checkbox',role:'switch',checked:!!prefs.autoNext,onChange:e=>preference('autoNext',e.target.checked)})]}),
   h('div',{className:'cinema-seasons',children:[...new Set(episodes.map(entry=>entry.season))].sort((a,b)=>a-b).map(n=>h('button',{type:'button','aria-pressed':season===n,onClick:()=>setSeason(n),children:'Season '+n},n))}),
   h('div',{className:'cinema-episode-list',children:episodes.filter(entry=>entry.season===season).sort((a,b)=>a.episode-b.episode).map(entry=>{
    const active=entry===episode, history=active?state:entry.progress, key=entry.season+':'+entry.episode;
    return hs('div',{className:'cinema-episode-entry',children:[hs('button',{type:'button',className:'cinema-episode-card','aria-current':active?'true':void 0,onClick:()=>{close();if(!active)send('episode',key);},children:[
     entry.image&&h('img',{src:entry.image,alt:'',loading:'lazy'}),
     hs('span',{children:[
      h('strong',{children:entry.title||'Episode '+entry.episode}),
      h('small',{children:['S'+entry.season+' E'+entry.episode,entry.runtime>0?entry.runtime+' min':'',active?'Watching':entry.progress?.completed?'Watched':''].filter(Boolean).join(' · ')}),
      !!history?.duration&&h('progress',{max:history.duration,value:Math.min(history.position,history.duration),'aria-label':'Episode progress'})
     ]})
    ]}),
    entry.description&&hs('details',{className:'cinema-episode-description',children:[h('summary',{children:'Description'}),h('p',{children:entry.description})]})
    ]},key);
   })})
  ]}),
  menu==='source'&&hs('section',{...panelProps,children:[
   hs('div',{className:'cinema-panel-heading',children:[h('strong',{children:'Source and quality'}),dismiss()]}),
   hs('div',{className:'cinema-columns',children:[
    hs('div',{children:[h('h3',{children:'Quality'}),...(trackOptions('video').length>1?tracks.filter(track=>track.type==='video').map(track=>h('button',{type:'button','aria-pressed':track.id===state.videoTrack,onClick:()=>send('video',track.id),children:track['demux-h']?track['demux-h']+'p':track.title||'Video track '+track.id},track.id)):[h('p',{children:state.video?.h?state.video.h+'p':'Resolution unavailable'})])]}),
    hs('div',{children:[h('h3',{children:'Source'}),...(state.sources?.length?state.sources.map(source=>h('button',{type:'button','aria-pressed':source.id===state.sourceInfo?.id,onClick:()=>send('source',source.id),children:source.label},source.id)):[h('p',{children:state.sourceInfo?.label||'Current media'})]),state.sourceInfo?.cached===true&&h('p',{children:'Cached'})]})
   ]}),
   choice('Automatic source selection',String(prefs.sourceQualityMaximum??0),sourceQualityValues.map(([value,label])=>[String(value),label]),value=>preference('sourceQualityMaximum',Number(value))),
   state.sourceStatus&&h('p',{role:'status',children:state.sourceStatus}),
   hs('div',{className:'cinema-speed',children:[h('span',{children:'Speed'}),...[.5,.75,1,1.25,1.5,2].map(rate=>h('button',{type:'button','aria-pressed':state.speed===rate,onClick:()=>send('speed',rate),children:rate+'×'},rate))]}),
   state.videoOutput==='gpu'&&choice('Scaling filter',prefs.scaling,[['balanced','Balanced'],['sharp','Sharp']],value=>preference('scaling',value)),
   choice('Video scaling',prefs.aspect,[['original','Original aspect ratio'],['fill','Fill video area']],value=>preference('aspect',value)),
   choice('Hardware decoding',prefs.decode,[['auto','Automatic'],['software','Software only']],value=>preference('decode',value)),
   hs('details',{children:[h('summary',{children:'Playback diagnostics'}),
    h('p',{children:state.decoder&&state.decoder!=='no'?'Decoder: '+state.decoder:'Software decoding'}),
    videoOutput&&h('p',{children:'Video output: '+videoOutput})
   ]})
  ]}),
  menu==='audio'&&hs('section',{...panelProps,children:[
   hs('div',{className:'cinema-panel-heading',children:[h('strong',{children:'Audio and subtitles'}),dismiss()]}),
   h('div',{className:'cinema-columns',children:[['Audio','audio','audio',state.audioTrack],['Subtitles','sub','subtitle',state.subtitleTrack]].map(([label,kind,action,selected])=>hs('div',{children:[
    h('h3',{children:label}),
    ...(kind==='sub'||trackOptions(kind).length?[['no','Off'],...trackOptions(kind)].map(([id,text])=>h('button',{type:'button','aria-pressed':(selected||'no')===id,onClick:()=>send(action,id),children:text},id)):[h('p',{children:'No audio tracks available'})])
   ]},kind))}),
   h('h3',{children:'Audio output'}),
   choice('Output mode',prefs.audioOutput||'automatic',orbitAudioModeOptions,value=>preference('audioOutput',value)),
   hs('label',{children:['Prefer Atmos when available',h('input',{type:'checkbox',checked:!!prefs.preferAtmos,
    onChange:e=>preference('preferAtmos',e.target.checked)})]}),
   audioDetails&&hs('div',{className:'cinema-audio-details',children:[
    audioDetails.sourceAudio&&h('p',{children:'Source audio: '+audioDetails.sourceAudio}),
    h('p',{children:'Output: '+audioDetails.output}),
    audioDetails.route&&h('p',{children:'Route: '+audioDetails.route}),
    audioDetails.note&&h('p',{children:audioDetails.note}),
    encodedAudio&&h('p',{children:'Adjust volume on your output device.'})
   ]}),
   state.subtitles&&hs('div',{className:'cinema-subtitle-sources',children:[
    h('button',{type:'button',disabled:state.subtitles.pending,onClick:()=>send('subtitleFind'),children:'Find subtitles'}),
    h('button',{type:'button',disabled:state.subtitles.pending,onClick:()=>send('subtitleImport'),children:'Load subtitle file'}),
    desktopSubtitleMessage(state.subtitles.feedback)&&h('p',{role:'status',children:desktopSubtitleMessage(state.subtitles.feedback)}),
    ...state.subtitles.files.map((file,index)=>h('button',{type:'button',onClick:()=>send('subtitleCached',index),children:
     (file.provider==='local'?'Saved local subtitle':'Saved OpenSubtitles')+(file.language==='und'?'':' · '+file.language)},'cached-'+index)),
    ...state.subtitles.choices.map(candidate=>h('button',{type:'button',disabled:state.subtitles.pending,
     onClick:()=>send('subtitleDownload',candidate.id),
     children:[candidate.language,candidate.sdh?'SDH':null,candidate.forced?'Forced':null,
      {hash:'File fingerprint',release:'Release match',episode:'Episode match',title:'Title match'}[candidate.match],candidate.label]
      .filter(Boolean).join(' · ')},candidate.id))
   ]}),
   h('button',{type:'button',className:'cinema-appearance',onClick:openSubtitleSettings,children:'Timing and appearance'}),
   hs('label',{children:['Audio synchronization',h('input',{type:'number',min:-10,max:10,step:.1,value:state.audioDelay??0,onChange:e=>{if(e.target.value!=='')send('audioDelay',Number(e.target.value));}})]})
  ]}),
  menu==='appearance'&&subtitleDraft&&hs('section',{...panelProps,children:[
   hs('div',{className:'cinema-panel-heading',children:[h('strong',{children:'Subtitle appearance'}),dismiss()]}),
   h('button',{type:'button',className:'cinema-appearance',onClick:()=>setMenu('audio'),children:'Back to subtitles'}),
   h('div',{className:'cinema-caption-preview','aria-label':'Subtitle preview',children:h('span',{style:{
    '--caption-position':subtitleDraft.subtitlePosition+'%',
    '--caption-color':subtitleDraft.subtitleColor,
    '--caption-size':Math.round(subtitleDraft.subtitleSize*.52)+'px',
    '--caption-outline':(subtitleDraft.subtitleOutline*.52)+'px',
    '--caption-background':'rgba(0,0,0,'+(subtitleDraft.subtitleBackground/100)+')'
   },children:'This is how your subtitles will look.'})}),
   subtitleRange('Font size','subtitleSize',20,80,1,subtitleDraft.subtitleSize+' px'),
   hs('label',{children:[h('span',{children:'Text color'}),h('input',{type:'color','aria-label':'Text color',value:subtitleDraft.subtitleColor,onChange:e=>changeSubtitle('subtitleColor',e.target.value)})]}),
   subtitleRange('Background opacity','subtitleBackground',0,100,1,subtitleDraft.subtitleBackground+'%'),
   subtitleRange('Text outline','subtitleOutline',0,8,.05,Number(subtitleDraft.subtitleOutline.toFixed(2))+' px'),
   subtitleRange('Vertical position','subtitlePosition',20,100,1,subtitleDraft.subtitlePosition+'%'),
   state.subtitles&&hs('div',{className:'cinema-caption-actions',children:[
    h('button',{type:'button',disabled:!state.subtitleTrack||state.subtitleTrack==='no',onClick:()=>send('subtitleTiming',state.subtitles.delay-1),children:'Earlier'}),
    h('output',{'aria-label':'Subtitle delay',children:(state.subtitles.delay>=0?'+':'')+(state.subtitles.delay/10).toFixed(1)+' s'}),
    h('button',{type:'button',disabled:!state.subtitleTrack||state.subtitleTrack==='no',onClick:()=>send('subtitleTiming',state.subtitles.delay+1),children:'Later'}),
    h('button',{type:'button',onClick:()=>send('subtitleTiming',0),children:'Reset timing'})
   ]}),
   hs('div',{className:'cinema-caption-actions',children:[
    h('button',{type:'button',onClick:()=>{setSubtitleDraft(state.subtitleDefaults);setSubtitleStatus('');},children:'Reset'}),
    h('button',{type:'button',onClick:async()=>{if(await send('subtitleStyle',subtitleDraft))setSubtitleStatus('Saved');},children:'Save subtitles'})
   ]}),
   subtitleStatus&&h('p',{role:'status',children:subtitleStatus})
  ]})
 ]});
}
function EmbeddedMpvSettings(){
 const [prefs,setPrefs]=(0,v.useState)(null),[message,setMessage]=(0,v.useState)(``);
 (0,v.useEffect)(()=>{
  B().entertainment(`native-player-settings`).then(setPrefs).catch(error=>setMessage(error.message));
 },[]);
 async function update(name,value){
  try{
   const next=await B().entertainment(`native-player-settings`,{changes:{[name]:value}});
   setPrefs(next);
   document.body.dataset.orbitInterfaceMode=next.interfaceMode;
   setMessage(``);
  }
  catch(error){setMessage(error.message);}
 }
 const options=(label,name,values)=>(0,F.jsxs)(`label`,{children:[label,(0,F.jsx)(`select`,{value:prefs[name],onChange:event=>update(name,name==='sourceQualityMaximum'?Number(event.target.value):event.target.value),children:values.map(([value,text])=>(0,F.jsx)(`option`,{value,children:text},value))})]});
 return (0,F.jsxs)(`section`,{className:`launch-setting`,children:[
  (0,F.jsx)(`h2`,{children:`Video and display`}),
  prefs&&(0,F.jsxs)(F.Fragment,{children:[
   (0,F.jsx)(`h3`,{children:`Quality`}),
   options(`Automatic source selection`,`sourceQualityMaximum`,sourceQualityValues),
   (0,F.jsx)(`h3`,{children:`Audio output`}),
   options(`Output mode`,`audioOutput`,orbitAudioModeOptions),
   (0,F.jsxs)(`label`,{children:[`Prefer Atmos when available`,(0,F.jsx)(`input`,{type:`checkbox`,checked:!!prefs.preferAtmos,
    onChange:event=>update(`preferAtmos`,event.target.checked)})]}),
   (0,F.jsxs)(`label`,{children:[`Preferred audio language`,(0,F.jsx)(`input`,{key:prefs.audioLanguage||'auto',type:`text`,maxLength:35,
    defaultValue:prefs.audioLanguage||'',placeholder:'Auto (e.g. en or ja)',onBlur:event=>{
     const language=event.target.value.trim();
     if(!language||/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(language))update('audioLanguage',language);
     else setMessage('Enter a language code such as en, es or ja.');
    }})]}),
   (0,F.jsxs)(`label`,{children:[`Prefer audio description`,(0,F.jsx)(`input`,{type:`checkbox`,checked:!!prefs.preferAudioDescription,
    onChange:event=>update(`preferAudioDescription`,event.target.checked)})]}),
   (0,F.jsx)(`small`,{children:`Orbit uses decoded audio when your output cannot accept the selected encoded stream.`}),
   (0,F.jsx)(`h3`,{children:`Display and captions`}),
   options(`Interface mode`,`interfaceMode`,[[`desktop`,`Desktop`],[`tv`,`TV Mode`]]),
   options(`Start video in`,`display`,[[`windowed`,`Current window`],[`maximized`,`Maximized`],[`fullscreen`,`Fullscreen`],[`remember`,`Last video display mode`]]),
   prefs.interfaceMode==='tv'&&(0,F.jsxs)(`label`,{children:[`Start TV Mode videos in fullscreen`,(0,F.jsx)(`input`,{type:`checkbox`,checked:prefs.tvFullscreen,onChange:event=>update(`tvFullscreen`,event.target.checked)})]}),
   options(`Hardware decoding`,`decode`,[[`auto`,`Automatic`],[`software`,`Software only`]]),
   options(`Video scaling`,`scaling`,[[`balanced`,`Balanced`],[`sharp`,`Sharp`]]),
   options(`Aspect ratio`,`aspect`,[[`original`,`Original aspect ratio`],[`fill`,`Fill video area`]]),
   (0,F.jsxs)(`label`,{children:[`Automatically skip intros`,(0,F.jsx)(`input`,{type:`checkbox`,checked:prefs.autoSkipIntros,onChange:event=>update(`autoSkipIntros`,event.target.checked)})]}),
   (0,F.jsxs)(`label`,{children:[`Look up episode markers`,(0,F.jsx)(`input`,{type:`checkbox`,checked:prefs.episodeMarkers,onChange:event=>update(`episodeMarkers`,event.target.checked)})]}),
   (0,F.jsx)(`small`,{children:`Contains data from IntroDB (introdb.app), available under the ODbL.`}),
   (0,F.jsxs)(`label`,{children:[`Subtitle size`,(0,F.jsx)(`input`,{type:`range`,min:20,max:80,value:prefs.subtitleSize,onChange:event=>update(`subtitleSize`,Number(event.target.value))})]}),
   (0,F.jsxs)(`label`,{children:[`Subtitle color`,(0,F.jsx)(`input`,{type:`color`,value:prefs.subtitleColor,onChange:event=>update(`subtitleColor`,event.target.value)})]}),
   
   (0,F.jsx)(`p`,{children:`Output, selected track and route appear in Audio and subtitles during playback.`})
  ]}),
  (0,F.jsx)(`p`,{role:`status`,children:message})
 ]});
}
