'use client';

import {AudioLines,Check,Monitor,Moon,Play,Sun} from 'lucide-react';
import {useEffect,useState} from 'react';
import {accentTheme,builtins,readTheme,saveTheme} from './theme';
import {GlassPanel,GlassInput} from './components';
import BackgroundAnimationSettings from '../background-settings';
import {defaultAppearance} from '../appearance';
import OrbitLogo from '../orbit-logo';
import GlobalRGBSettings from './rgb-settings';
import './appearance-editor.css';

const colors = [
 {name:'Emerald',value:'#65e7c5'},
 {name:'Violet',value:'#9a7dff'},
 {name:'Indigo',value:'#92b0ff'},
 {name:'Amber',value:'#f4c673'},
 {name:'Rose',value:'#f2a2bf'},
];
const styles = [{value:'light',name:'Light',icon:Sun},{value:'dark',name:'Dark',icon:Moon},
 {value:'midnight',name:'Midnight',icon:Monitor}] as const;

export default function ThemeEditor() {
 const [draft,setDraft] = useState(builtins[0]);
 const [status,setStatus] = useState('');
 const [hostedBackdrop,setHostedBackdrop] = useState(false);
 useEffect(() => {
  setDraft(readTheme());
  setHostedBackdrop(document.body.classList.contains('orbit-hosted-shell'));
 },[]);
 function commit(next:typeof draft) {
  setDraft(next);
  try {saveTheme(next);setStatus('Saved on this device.');}
  catch {setStatus('Changes are visible. This browser could not save them.');}
 }
 const style = draft.scheme === 'light' || draft.scheme === 'midnight' ? draft.scheme : 'dark';
 function update(s:typeof style,color=draft.colors.primary) {
  commit({...accentTheme(s,color),motion:draft.motion,compact:draft.compact});
 }
 return <GlassPanel className="launch-setting theme-editor simple-appearance">
  <div className="appearance-editor-controls">
   <h2>Theme</h2>
   <div className="appearance-theme-options" role="group" aria-label="Liquid Glass theme preset">
    {styles.map(({value,name,icon:Icon})=><button type="button" key={value} aria-pressed={style===value}
     onClick={()=>update(value)}><Icon size={20} aria-hidden="true"/>{name}</button>)}
   </div>
   <fieldset className="appearance-accent-presets">
    <legend>Accent color</legend>
    {colors.map(color => <button key={color.name} type="button" aria-pressed={draft.colors.primary === color.value}
     onClick={()=>update(style,color.value)} style={{'--preset-color':color.value} as React.CSSProperties}>
     <span aria-hidden="true"/>{color.name}
    </button>)}
   </fieldset>
   <label className="single-accent">Custom color
    <GlassInput type="color" aria-label="Visual color picker" value={draft.colors.primary} onChange={event=>update(style,event.target.value)}/>
   </label>
   <GlobalRGBSettings/>
   <BackgroundAnimationSettings audioReactivity={hostedBackdrop}/>
   <label className="theme-toggle"><input type="checkbox" checked={draft.motion}
    onChange={event=>commit({...draft,motion:event.target.checked})}/>Animations</label>
   {status && status!=='Saved on this device.' && <p role="status">{status}</p>}
  </div>
  <aside className="appearance-editor-preview" aria-label="Live theme preview">
   <div><h2>Live preview</h2><p>Uses global theme &amp; RGB</p></div>
   <div className="appearance-editor-art"><OrbitLogo color={draft.colors.primary} motion={draft.motion}/></div>
   <div className="appearance-editor-preview-controls" aria-hidden="true">
    <div><Play size={19}/>Play</div><span/><AudioLines size={25}/>
   </div>
   <footer className="appearance-preview-footer">
    {status==='Saved on this device.' && <span role="status"><Check size={16} aria-hidden="true"/>Changes saved</span>}
    <button type="button" onClick={()=>commit(accentTheme('dark',defaultAppearance.color))}>Reset theme</button>
   </footer>
  </aside>
 </GlassPanel>;
}
