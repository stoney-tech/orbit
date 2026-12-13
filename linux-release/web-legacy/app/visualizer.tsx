'use client';
import {useEffect,useRef,useState} from 'react';
import {artistVisual} from './glass/artist-themes';
import {readTheme} from './glass/theme';
import {createMusicVisual} from './music-visuals';
import {splitBands} from './audio-bands';
export const visualModes=['xbox','lines','oscilloscope','spectrum','waveform','circular','radial','particles','waterfall','bass','rings','terrain','artwork'] as const;
export type VisualMode=typeof visualModes[number];
export const validVisualMode=(value:unknown):VisualMode=>visualModes.includes(value as VisualMode)?value as VisualMode:'xbox';
type Render=(state:Record<string,unknown>)=>void;
let loader:Promise<void>|undefined;
function loadRenderer(){return loader??=new Promise<void>((resolve,reject)=>{const script=document.createElement('script');script.src=window.location.protocol==='file:'?'./visuals/xbox-scene.js':'/visuals/xbox-scene.js';script.onload=()=>resolve();script.onerror=()=>{loader=undefined;script.remove();reject(new Error('Visualizer could not load'));};document.head.appendChild(script);});}
export default function Visualizer(props:{analyser:AnalyserNode|null;playing:boolean;mode:VisualMode;artist?:string;color?:string}){
 return <VisualizerCanvas key={props.mode} {...props}/>;
}
function VisualizerCanvas({analyser,playing,mode,artist='',color='#92b0ff'}:{analyser:AnalyserNode|null;playing:boolean;mode:VisualMode;artist?:string;color?:string}){
 const paletteRef=useRef(readTheme().palette);
 const [artistBackground,setArtistBackground]=useState(()=>artistVisual(artist)?.background||'');const artistRule=useRef(artistVisual(artist));useEffect(()=>{const update=()=>{artistRule.current=artistVisual(artist);setArtistBackground(artistRule.current?.background||'');};update();window.addEventListener('orbit-artist-theme-change',update);return()=>window.removeEventListener('orbit-artist-theme-change',update);},[artist]);
 const [themeColor,setThemeColor]=useState(()=>readTheme().colors.visualizer);useEffect(()=>{const update=(event:Event)=>{const t=(event as CustomEvent).detail;if(t?.colors?.visualizer)setThemeColor(t.colors.visualizer);if(t?.palette)paletteRef.current=t.palette;};const artwork=(event:Event)=>{if(readTheme().dynamicVisualizer)setThemeColor((event as CustomEvent).detail);};window.addEventListener('orbit-artwork-palette',artwork);window.addEventListener('orbit-liquid-preview',update);return()=>{window.removeEventListener('orbit-artwork-palette',artwork);window.removeEventListener('orbit-liquid-preview',update);};},[]);
 const values=[1,3,5].map(i=>parseInt(themeColor.slice(i,i+2),16)/255),max=Math.max(...values),min=Math.min(...values),delta=max-min;
 const hue=delta===0?0:(((max===values[0]?(values[1]-values[2])/delta:max===values[1]?(values[2]-values[0])/delta+2:(values[0]-values[1])/delta+4)*60)+360)%360;
 const canvas=useRef<HTMLCanvasElement>(null),live=useRef({analyser,playing,hue});live.current={analyser,playing,hue};
 const [fallback,setFallback]=useState(false);
 useEffect(()=>{
  const element=canvas.current;if(!element)return;
  let stopped=false,frame=0,last=0,phase=0,dropClock=0;
  const paintMusic=createMusicVisual();
  const falling:{samples:Uint8Array;y:number}[]=[];
  const wave=new Uint8Array(512),spectrum=new Uint8Array(512);wave.fill(128);
  const history:Uint8Array[]=[];const frequencyHistory:Uint8Array[]=[];
  let sensitivity=Math.max(.25,Math.min(2,Number(localStorage.getItem('orbit-visualizer-sensitivity'))||1));const updateSensitivity=()=>{sensitivity=Math.max(.25,Math.min(2,Number(localStorage.getItem('orbit-visualizer-sensitivity'))||1));};window.addEventListener('orbit-visualizer-change',updateSensitivity);
  const reduced=document.body.dataset.platform!=='linux'&&matchMedia('(prefers-reduced-motion: reduce)').matches;
  async function start(){
   let render:Render|undefined;
   let gl:WebGLRenderingContext|null=null,ctx:CanvasRenderingContext2D|null=null;
   if(mode==='xbox'&&!fallback){
    try{await loadRenderer();if(stopped)return;gl=element!.getContext('webgl',{alpha:false,antialias:false,depth:false});if(!gl)throw Error('WebGL unavailable');render=(window as unknown as {createXboxScene:(gl:WebGLRenderingContext)=>Render}).createXboxScene(gl);}catch{if(!stopped)setFallback(true);return;}
   }
   if(!gl)ctx=element!.getContext('2d');
   function draw(now:number){
    if(stopped)return;frame=requestAnimationFrame(draw);if(document.hidden||now-last<33||(document.documentElement.dataset.motion==='false'&&last>0))return;
    const dt=Math.min(.05,(now-(last||now-16))/1000);last=now;
    const scale=Math.min(devicePixelRatio||1,1.25,960/Math.max(1,element!.clientWidth));
    const width=Math.round(element!.clientWidth*scale),height=Math.round(element!.clientHeight*scale);
    if(element!.width!==width||element!.height!==height){element!.width=width;element!.height=height;if(gl)gl.viewport(0,0,width,height);}
    if(live.current.analyser&&live.current.playing){live.current.analyser.getByteTimeDomainData(wave);live.current.analyser.getByteFrequencyData(spectrum);}else{wave.fill(128);spectrum.fill(0);}
    for(let i=0;i<512;i++){wave[i]=Math.max(0,Math.min(255,128+(wave[i]-128)*sensitivity));spectrum[i]=Math.min(255,spectrum[i]*sensitivity);}
    let level=0,bass=0,rms=0;for(let i=0;i<512;i++){level+=spectrum[i]/(512*255);rms+=((wave[i]-128)/128)**2;if(i<32)bass+=spectrum[i]/(32*255);}rms=Math.sqrt(rms/512);
    if(!reduced)phase+=dt*(.45+level*.6)*(artistRule.current?.speed||1);
    history.unshift(wave.slice());history.length=Math.min(12,history.length);
    const paletteColor=(i:number,alpha=1)=>{const colors=artistRule.current?.theme.palette||paletteRef.current;return colors[i%colors.length]+Math.round(Math.max(0,Math.min(1,alpha))*255).toString(16).padStart(2,'0');};
    const rule=artistRule.current;const custom=rule?.theme.palette[0];const tint=custom?(()=>{const [r,g,b]=[1,3,5].map(i=>parseInt(custom.slice(i,i+2),16)/255),mx=Math.max(r,g,b),mn=Math.min(r,g,b),d=mx-mn;return d?(((mx===r?(g-b)/d:mx===g?(b-r)/d+2:(r-g)/d+4)*60+360)%360):0;})():live.current.hue;
    if(render){render({time:phase,bass,level,beat:bass*.4,vocals:level,waveLevel:rms,hue:tint/360,dt,mode:mode==='lines'?2:0,seed:7,wave,waveHistory:history,spectrum});}
    else if(ctx&&!['xbox','oscilloscope','artwork'].includes(mode)){paintMusic(ctx,mode,width,height,spectrum,wave,dt,phase,artistRule.current?.theme.palette||paletteRef.current);}
    else if(ctx){
     ctx.fillStyle=`hsl(${tint},18%,4%)`;ctx.fillRect(0,0,width,height);ctx.lineWidth=2;ctx.shadowBlur=12;ctx.shadowColor=`hsl(${tint},80%,70%)`;
     if(mode==='artwork'){ctx.clearRect(0,0,width,height);}
     else if(mode==='spectrum'){const n=64;for(let i=0;i<n;i++){const v=spectrum[i*4]/255,h=v*height*.65;ctx.fillStyle=paletteColor(Math.floor(i/12));ctx.fillRect(i*width/n,height*.8-h,width/n-3,h);}}
     else if(mode==='waveform'){ctx.strokeStyle=`hsl(${tint},85%,75%)`;ctx.beginPath();for(let i=0;i<wave.length;i++){const x=i/(wave.length-1)*width,y=height/2+(wave[i]-128)/128*height*.35;i?ctx.lineTo(x,y):ctx.moveTo(x,y);}ctx.stroke();}
     else if(mode==='circular'||mode==='radial'||mode==='rings'){ctx.save();ctx.translate(width/2,height/2);const radius=Math.min(width,height)*.19;for(let i=0;i<128;i++){const a=i/128*Math.PI*2,v=spectrum[i*3]/255,r=radius+(mode==='rings'?v*radius*.3:0);ctx.strokeStyle=paletteColor(Math.floor(i/42));ctx.beginPath();ctx.moveTo(Math.cos(a)*r,Math.sin(a)*r);const outer=r+v*radius*(mode==='radial'?2:1);ctx.lineTo(Math.cos(a)*outer,Math.sin(a)*outer);ctx.stroke();}if(mode==='rings')for(let i=0;i<6;i++){ctx.beginPath();ctx.arc(0,0,radius*(1+i*.22)+bass*radius*.25,0,Math.PI*2);ctx.globalAlpha=(1-i/7)*(.2+level);ctx.stroke();}ctx.restore();}
     else if(mode==='bass'){ctx.save();ctx.translate(width/2,height/2);for(let i=8;i>0;i--){ctx.strokeStyle=`hsla(${tint+i*8},85%,70%,${.15+bass*.6})`;ctx.beginPath();ctx.arc(0,0,Math.min(width,height)*(.04+i*.035)*(1+bass*.45),0,Math.PI*2);ctx.stroke();}ctx.restore();}
     else if(mode==='particles'){for(let i=0;i<160;i++){const signal=spectrum[(i*7)%512]/255,x=(.5+Math.sin(i*2.399+phase*(artistRule.current?.particles==='swirl'?.4:artistRule.current?.particles==='drift'?.03:.12))*(.12+signal*.36))*width,y=(.5+Math.cos(i*1.618-phase*.1)*(.12+signal*.36))*height;ctx.fillStyle=`hsla(${tint+i*.6},85%,75%,${signal*.9})`;ctx.beginPath();ctx.arc(x,y,1+signal*5,0,Math.PI*2);ctx.fill();}}
     else if(mode==='waterfall'||mode==='terrain'){frequencyHistory.unshift(spectrum.slice());if(frequencyHistory.length>40)frequencyHistory.pop();for(let row=frequencyHistory.length-1;row>=0;row--){const samples=frequencyHistory[row],depth=1-row/50;ctx.strokeStyle=paletteColor(row,depth*.8);ctx.beginPath();for(let i=0;i<80;i++){const v=samples[i*4]/255,x=width/2+(i/79-.5)*width*depth,y=height*(.35+row*.012)-v*height*(mode==='terrain'?.22:.13)*depth;i?ctx.lineTo(x,y):ctx.moveTo(x,y);}ctx.stroke();}}
     else if(mode==='xbox'){
ctx.save();ctx.translate(width/2,height*.4);for(let ring=0;ring<12;ring++){const radius=((ring/12+phase*.08)%1)*Math.max(width,height)*.65;ctx.strokeStyle=`hsla(${tint+ring*2},80%,70%,.6)`;ctx.beginPath();for(let i=0;i<=120;i++){const a=i/120*Math.PI*2+phase*.35,r=radius*(1+.22*Math.sin(a*3+phase*.9)+.12*Math.cos(a*5-phase*.55)+bass*.25);i?ctx.lineTo(Math.cos(a)*r,Math.sin(a)*r):ctx.moveTo(Math.cos(a)*r,Math.sin(a)*r);}ctx.stroke();}ctx.restore();}
     else if(mode==='lines'){
      if(!falling.length)for(let row=0;row<12;row++)falling.push({samples:wave.slice(),y:.15+row*.035});
      if(!reduced){dropClock+=dt;if(dropClock>=1.4){dropClock=0;falling.unshift({samples:wave.slice(),y:.1});}for(const line of falling)line.y+=dt*.022;while(falling.length&&falling[falling.length-1].y>1.13)falling.pop();}
      for(let row=0;row<falling.length;row++){const line=falling[row],bottom=Math.max(0,Math.min(1,(line.y-.72)/.4)),depth=1+bottom*1.4;ctx.strokeStyle=`hsla(${(215+phase*13+row*4)%360},85%,73%,${.85*Math.pow(Math.max(0,1-line.y),1.2)})`;ctx.shadowColor=ctx.strokeStyle;ctx.lineWidth=2+bottom;ctx.beginPath();for(let i=0;i<line.samples.length;i++){const x=width/2+(i/(line.samples.length-1)-.5)*width*depth,y=height*(line.y+bottom*bottom*.09)+(line.samples[i]-128)/128*height*.12*(1+bottom*.8);i?ctx.lineTo(x,y):ctx.moveTo(x,y);}ctx.stroke();}
     }else{
      const bands=splitBands(wave,live.current.analyser?.context.sampleRate||44100);
      for(let row=0;row<3;row++){const samples=bands[row],baseline=height*(.45+Math.sin(phase*.6+row*2.1)*.045);ctx.strokeStyle=paletteColor(row);ctx.shadowColor=ctx.strokeStyle;ctx.beginPath();for(let i=0;i<samples.length;i++){const u=i/(samples.length-1),warp=Math.sin(u*Math.PI*3+phase+row*.7)*height*.04,x=u*width+Math.sin(u*Math.PI*2+phase*.5+row)*width*.015,y=baseline+warp+Math.max(-1,Math.min(1,samples[i]*(1.2+row*.4)))*height*.17;i?ctx.lineTo(x,y):ctx.moveTo(x,y);}ctx.stroke();}
     }
    }
   }
   frame=requestAnimationFrame(draw);
  }
  start();return()=>{window.removeEventListener('orbit-visualizer-change',updateSensitivity);stopped=true;cancelAnimationFrame(frame);if(mode==='xbox'&&!fallback){const gl=element.getContext('webgl');gl?.getExtension('WEBGL_lose_context')?.loseContext();}};
 },[mode,fallback]);
 return <><canvas key={fallback?'2d':'primary'} ref={canvas} className="orbit-visualizer" aria-hidden="true" data-visualizer={mode}/>{artistBackground&&<div className="artist-visual-background" aria-hidden="true" style={{backgroundImage:`url("${artistBackground}")`}}/>}</>;
}
