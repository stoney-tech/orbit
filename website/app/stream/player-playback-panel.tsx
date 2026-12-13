import {AudioLines, Captions, Check, Radio, SlidersHorizontal, X} from 'lucide-react';
import type {RefObject} from 'react';
import type {QualityState} from './browser-video-quality';
import {playbackSpeeds,trackLabel,type TrackControl,type TrackKind} from './browser-video-tracks';
import PlayerCaptionStyle,{type CaptionAppearance} from './player-caption-style';
import './player-playback-panel.css';

export type PlaybackPanel = 'playback'|'tracks'|'appearance';
export type TrackMenu = Partial<Record<TrackKind,Omit<TrackControl,'select'>>>;

type PanelProps = {
 panel:PlaybackPanel;
 heading:RefObject<HTMLHeadingElement|null>;
 trackMenu:TrackMenu;
 speed:number;
 changeSpeed:(value:number)=>void;
 quality:QualityState;
 changeQuality:(value:string)=>void;
 sourceLabel:string;
 changeTrack:(kind:TrackKind,value:number)=>void;
 appearance:CaptionAppearance;
 changeAppearance:(value:CaptionAppearance)=>void;
 saveAppearance:()=>void;
 delayAvailable:boolean;
 goTo:(panel:PlaybackPanel)=>void;
 close:()=>void;
};

export default function PlayerPlaybackPanel({
 panel,heading,trackMenu,speed,changeSpeed,quality,changeQuality,sourceLabel,changeTrack,
 appearance,changeAppearance,saveAppearance,delayAvailable,goTo,close,
}:PanelProps) {
 const adjustable = quality.options.length > 1;
 const heights = new Set(quality.options.map(option => option.height));
 return <section className="orbit-video-settings orbit-playback-panel" data-panel={panel}
  role="dialog" aria-modal="true" aria-labelledby="orbit-video-settings-title">
  <header className="orbit-playback-panel-header">
   <h3 id="orbit-video-settings-title" ref={heading} tabIndex={-1}>{panel === 'playback' ? 'Playback settings' :
    panel === 'tracks' ? 'Audio and subtitles' : 'Subtitle appearance'}</h3>
   <button type="button" aria-label="Close playback settings" onClick={close}><X size={21}/></button>
  </header>
  {panel === 'playback' && <>
   <div className="orbit-playback-panel-columns">
    <section aria-label="Video quality">
     <h4>Quality</h4>
     {adjustable ? <div role="group" aria-label="Video quality options" className="orbit-playback-options">
      <button type="button" aria-pressed={quality.selected === 'auto'} onClick={() => changeQuality('auto')}>
       <span>Auto{quality.currentHeight ? <small>{quality.currentHeight}p currently</small> : null}</span>
       {quality.selected === 'auto' && <Check size={17} aria-hidden="true"/>}
      </button>
      {quality.options.map(option => <button type="button" key={option.value}
       aria-pressed={quality.selected === option.value} onClick={() => changeQuality(option.value)}>
       <span>{option.height}p{heights.size < quality.options.length && option.bitrate > 0 ?
        <small>{(option.bitrate / 1_000_000).toFixed(1)} Mbps</small> : null}</span>
       {quality.selected === option.value && <Check size={17} aria-hidden="true"/>}
      </button>)}
     </div> : <p className="orbit-playback-readout">{quality.currentHeight ?
      <>{quality.currentHeight}p<small>Current resolution</small></> : 'Set by the source'}</p>}
    </section>
    <section aria-label="Active source">
     <h4>Source</h4>
     <p className="orbit-playback-readout"><Radio size={17} aria-hidden="true"/>{sourceLabel}</p>
    </section>
   </div>
   <div className="orbit-playback-speed" role="group" aria-label="Playback speed">
    <h4>Speed</h4>
    <div>{playbackSpeeds.map(value => <button type="button" key={value} aria-pressed={speed === value}
     onClick={() => changeSpeed(value)}>{value}×</button>)}</div>
   </div>
  </>}
  {panel === 'tracks' && <>
   <div className="orbit-playback-panel-columns">
    {(['audio','subtitles'] as const).map(kind => {
     const menu = trackMenu[kind];
     const label = kind === 'audio' ? 'Audio' : 'Subtitles';
     const Icon = kind === 'audio' ? AudioLines : Captions;
     return <section key={kind} aria-label={label}>
      <h4><Icon size={15} aria-hidden="true"/>{label}</h4>
      {menu?.options.length ? <div className="orbit-playback-options" role="group" aria-label={kind === 'audio' ? 'Audio tracks' : 'Subtitle tracks'}>
       {kind === 'subtitles' && <button type="button" aria-pressed={menu.current === -1} onClick={() => changeTrack(kind,-1)}>
        <span>Off</span>{menu.current === -1 && <Check size={17} aria-hidden="true"/>}
       </button>}
       {menu.options.map(option => <button type="button" key={option.value}
        aria-pressed={menu.current === option.value} onClick={() => changeTrack(kind,option.value)}>
        <span>{trackLabel(option)}</span>{menu.current === option.value && <Check size={17} aria-hidden="true"/>}
       </button>)}
      </div> : <p className="orbit-playback-empty">{kind === 'audio' ? 'The source supplies the audio.' : 'No subtitles available for this stream.'}</p>}
     </section>;
    })}
   </div>
   <div className="orbit-playback-panel-footer">
    <button type="button" onClick={() => goTo('appearance')}><SlidersHorizontal size={18} aria-hidden="true"/>Customize appearance</button>
   </div>
  </>}
  {panel === 'appearance' && <PlayerCaptionStyle appearance={appearance} onChange={changeAppearance} delayAvailable={delayAvailable}
   onSave={saveAppearance} onBack={() => goTo('tracks')}/>}
 </section>;
}
