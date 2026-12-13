import type {MediaPlayerClass} from 'dashjs';
import type Hls from 'hls.js';

export type QualityOption = {value:string;height:number;bitrate:number};
export type QualityState = {options:QualityOption[];selected:string;currentHeight?:number};
export type QualityControl = QualityState & {select:(value:string)=>void};

function variants<T>(entries:readonly T[],describe:(entry:T,index:number)=>QualityOption) {
 return entries.map(describe).filter(entry => Number.isFinite(entry.height) && entry.height > 0)
  .sort((first,second) => second.height-first.height || second.bitrate-first.bitrate);
}

export function hlsQualityControl(hls:Hls):QualityControl {
 return {
  options:variants(hls.levels,(level,index) => ({value:String(index),height:level.height,bitrate:level.bitrate})),
  selected:hls.manualLevel < 0 ? 'auto' : String(hls.manualLevel),
  currentHeight:hls.levels[hls.currentLevel]?.height,
  select:value => {hls.nextLevel = value === 'auto' ? -1 : Number(value);},
 };
}

export function dashQualityControl(dash:MediaPlayerClass,selection:string):QualityControl {
 const options = variants(dash.getRepresentationsByType('video'),representation => ({
  value:representation.id,height:representation.height,bitrate:representation.bandwidth,
 }));
 return {
  options,
  selected:options.some(option => option.value === selection) ? selection : 'auto',
  currentHeight:dash.getCurrentRepresentationForType('video')?.height,
  select:value => {
   dash.updateSettings({streaming:{abr:{autoSwitchBitrate:{video:value === 'auto'}}}});
   if (value !== 'auto') dash.setRepresentationForTypeById('video',value);
  },
 };
}
