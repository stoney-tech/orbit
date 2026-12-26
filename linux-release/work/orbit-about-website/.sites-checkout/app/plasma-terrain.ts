import {
 reactiveSpectrumSize,reactiveHistoryRows,reactiveRowSeconds,reactiveMaxAge,reactiveWorldHalfWidth,
 reactiveHorizon,reactiveNearHeight,reactiveDisplacement,reactiveFollow,
 reactiveLowColumns,reactiveLowRows,reactiveBalancedColumns,reactiveBalancedRows,reactiveHighColumns,reactiveHighRows,
} from './reactive-graphics-core';
import {isCurrentReactive,type ReactiveSnapshot} from './reactive-analysis';
import {toHsl} from './glass/theme';
import type {XboxFrame} from './xbox-visualizer';
import type {DimensionPalette} from './visualizer-preferences';

export type SceneQuality='auto'|'low'|'balanced'|'high';
export type TerrainQuality=Exclude<SceneQuality,'auto'>;
export const terrainTiers={
 low:{columns:reactiveLowColumns,rows:reactiveLowRows,scale:.50,pixels:750000},
 balanced:{columns:reactiveBalancedColumns,rows:reactiveBalancedRows,scale:.67,pixels:1450000},
 high:{columns:reactiveHighColumns,rows:reactiveHighRows,scale:.85,pixels:2400000},
} as const;
const qualities:TerrainQuality[]=['low','balanced','high'];
const clamp=(value:number,min=0,max=1)=>Math.max(min,Math.min(max,value));
const rowSize=6+reactiveSpectrumSize;

/** Bound quality changes to elapsed windows, independently of musical peaks. */
export class TerrainAutoQuality {
 tier:TerrainQuality='balanced';
 reason='initial balanced tier';
 private start=0;private samples=0;private overloaded=0;private slowWindows=0;private headroom=0;
 private changedAt=-Infinity;
 reset(){this.start=0;this.samples=0;this.overloaded=0;this.slowWindows=0;this.headroom=0;}
 sample(now:number,interval:number,submit:number){
  if(!Number.isFinite(interval)||interval<=0){this.reset();return this.tier;}
  if(!this.start)this.start=now;
  this.samples++;
  if(interval>24||submit>12)this.overloaded++;
  if(now-this.start<2000)return this.tier;
  const elapsed=now-this.start,ratio=this.overloaded/Math.max(1,this.samples);
  this.start=now;this.samples=this.overloaded=0;
  if(ratio>.18){this.slowWindows++;this.headroom=0;}
  else{this.slowWindows=0;this.headroom=ratio<.04?this.headroom+elapsed:0;}
  const index=qualities.indexOf(this.tier);
  if(this.slowWindows>=2&&index>0&&now-this.changedAt>=4000){
   this.tier=qualities[index-1];this.reason='sustained frame overload';this.changedAt=now;this.reset();
  }else if(this.headroom>=15000&&index<2&&now-this.changedAt>=12000){
   this.tier=qualities[index+1];this.reason='sustained frame headroom';this.changedAt=now;this.reset();
  }
  return this.tier;
 }
}

/** A fixed-size media-time history. Rendering quality changes only the sampling mesh. */
export class TerrainHistory {
 private readonly history=new Float32Array(reactiveHistoryRows*rowSize);
 private readonly previous=new Float32Array(rowSize);
 private readonly current=new Float32Array(rowSize);
 private head=0;private count=0;private epoch=-1;private lastPosition=0;
 private fraction=0;private wasPlaying=false;private lastUpdate=-Infinity;
 strength=0;
 phase=0;
 update(signal:ReactiveSnapshot,now:number,dt:number,speed:number,moving:boolean){
  if(now===this.lastUpdate)return;this.lastUpdate=now;
  if(!moving){this.clear();return;}
  const live=isCurrentReactive(signal,now)&&signal.rms>.001;
  this.strength=reactiveFollow(this.strength,live?1:0,dt,live ? .065 : .42);
  if(!live){
   this.wasPlaying=false;if(this.strength<.004)this.clear();return;
  }
  const position=signal.position;
  const discontinuity=!this.wasPlaying||signal.epoch!==this.epoch||position<this.lastPosition||position-this.lastPosition>reactiveMaxAge;
  this.current.set(signal.bands);this.current.set(signal.spectrum,6);
  if(discontinuity){
   this.clear();this.epoch=signal.epoch;this.lastPosition=position;this.previous.set(this.current);
   this.push(this.current,this.current,1);this.wasPlaying=true;
   return;
  }
  // Distance and stored samples share the media clock. Suspended or repeated
  // frames cannot advance the camera. Periodic scenery spans two mesh lengths.
  const delta=(position-this.lastPosition)*clamp(speed,0,2);
  this.phase=(this.phase+delta/(2*(reactiveHistoryRows-1)*reactiveRowSeconds))%2;
  const duration=this.fraction*reactiveRowSeconds+delta;
  for(let next=(1-this.fraction)*reactiveRowSeconds;next<=delta&&delta>0;next+=reactiveRowSeconds){
   this.push(this.previous,this.current,clamp(next/delta));
  }
  this.fraction=(duration%reactiveRowSeconds)/reactiveRowSeconds;
  if(speed===0)this.history.set(this.current,this.head*rowSize);
  this.previous.set(this.current);this.lastPosition=position;this.wasPlaying=true;
 }
 private push(from:Float32Array,to:Float32Array,blend:number){
  this.head=(this.head+1)%reactiveHistoryRows;
  const offset=this.head*rowSize;
  for(let i=0;i<rowSize;i++)this.history[offset+i]=from[i]+(to[i]-from[i])*blend;
  this.count=Math.min(reactiveHistoryRows,this.count+1);
 }
 private at(age:number,field:number){
  if(age>=this.count||age<0)return 0;
  return this.history[((this.head-age+reactiveHistoryRows)%reactiveHistoryRows)*rowSize+field];
 }
 row(depth:number,out:Float32Array){
  const age=clamp(depth)*(reactiveHistoryRows-1)-this.fraction;
  if(age<0){
   const blend=this.fraction>0?-age/this.fraction:0;
   for(let i=0;i<rowSize;i++)out[i]=(this.at(0,i)+(this.current[i]-this.at(0,i))*blend)*this.strength;
   return;
  }
  const low=Math.floor(age),mix=age-low;
  for(let i=0;i<rowSize;i++)out[i]=(this.at(low,i)+(this.at(low+1,i)-this.at(low,i))*mix)*this.strength;
 }
 clear(){
  this.history.fill(0);this.count=0;this.fraction=0;this.wasPlaying=false;this.strength=0;
 }
}

const playbackHistories=new WeakMap<AnalyserNode,TerrainHistory>();
export function playbackTerrainHistory(analyser:AnalyserNode){
 let history=playbackHistories.get(analyser);
 if(!history){history=new TerrainHistory();playbackHistories.set(analyser,history);}
 return history;
}

/** Indexed lattice in world space, with one reused projected buffer for GPU upload. */
export class TerrainMesh {
 readonly vertices:Float32Array;
 readonly indices:Uint16Array;
 private readonly sample=new Float32Array(rowSize);
 private readonly live=new Float32Array(rowSize);
 private readonly world:Float32Array;
 private readonly bins:Float32Array;
 private readonly shape:Float32Array;
 constructor(readonly columns:number,readonly rows:number){
  this.vertices=new Float32Array(columns*rows*6);
  this.indices=new Uint16Array((columns-1)*(rows-1)*6);
  this.world=new Float32Array(columns);
  this.bins=new Float32Array(columns);
  // Concentrate samples in the flight corridor. The outer columns still span
  // the far horizon, including at maximum lateral displacement.
  for(let col=0;col<columns;col++){
   const u=2*col/(columns-1)-1;
   const world=this.world[col]=u*(.92+(reactiveWorldHalfWidth-.92)*u*u);
   this.bins[col]=(.5+Math.atan(world*4)/Math.PI)*(reactiveSpectrumSize-1);
  }
  // Cache the two repeating lengths of world-space relief. Recycle whole
  // rows behind the camera while moving their projections continuously.
  const steps=rows-1;
  this.shape=new Float32Array(2*steps*columns*4);
  for(let row=0;row<steps*2;row++){
   const a=Math.PI*row/steps;
   for(let column=0;column<columns;column++){
    const wx=this.world[column],i=(row*columns+column)*4;
    const broad=.5+.5*Math.sin(wx*5.6+2*a);
    const shoulder=.5+.5*Math.sin(wx*8.4-3*a+.8);
    this.shape[i]=broad;this.shape[i+1]=shoulder;
    this.shape[i+2]=.5+.5*Math.cos(wx*13.8+5*a);
    this.shape[i+3]=.67+2.14*broad*shoulder;
   }
  }
  let index=0;
  for(let row=0;row<steps;row++)for(let col=0;col<columns-1;col++){
   const a=row*columns+col,b=a+columns;
   this.indices[index++]=a;this.indices[index++]=b;this.indices[index++]=a+1;
   this.indices[index++]=a+1;this.indices[index++]=b;this.indices[index++]=b+1;
  }
 }
 update(history:TerrainHistory,sensitivity:number){
  const steps=this.rows-1,travel=history.phase*steps,first=Math.floor(travel);
  const offset=travel-first,sway=.055*Math.sin(Math.PI*history.phase);
  history.row(0,this.live);
  for(let row=0;row<this.rows;row++){
   const depth=row===steps?1:Math.max(0,(row-offset)/steps);
   // A full near strip beyond the viewing frustum handles the maximum .54
   // crest. The reciprocal projection spaces the front wires more densely.
   const scale=1/(.44+depth*(1.8+5.76*depth));
   const floor=reactiveHorizon+reactiveNearHeight*scale;
   const far=clamp((1-depth)*4),falloff=far*far*(3-2*far);
   const amplitude=(.30+.70*Math.min(1,scale))*falloff;
   const worldRow=(first+row)%(2*steps),base=worldRow*this.columns*4;
   // The newest signal acts immediately. Its stored ridge enters at the
   // middle distance and follows the same world row towards the viewer.
   history.row(Math.max(0,1-2*depth),this.sample);
   for(let k=0;k<rowSize;k++)this.sample[k]=.52*this.live[k]+.48*this.sample[k];
   const subBass=this.sample[0],bass=this.sample[1],lowMid=this.sample[2],mid=this.sample[3],upperMid=this.sample[4],treble=this.sample[5];
   for(let column=0;column<this.columns;column++){
    const x=.5+(this.world[column]-sway)*scale,j=base+column*4;
    const bin=this.bins[column],left=Math.floor(bin),right=Math.min(reactiveSpectrumSize-1,left+1);
    const local=this.sample[6+left]+(this.sample[6+right]-this.sample[6+left])*(bin-left);
    const lift=Math.min(.54,reactiveDisplacement(subBass,bass,lowMid,mid,upperMid,treble,local,
     this.shape[j],this.shape[j+1],this.shape[j+2])*this.shape[j+3]*sensitivity);
    const i=(row*this.columns+column)*6;
    this.vertices[i]=x;this.vertices[i+1]=floor-lift*amplitude;
    this.vertices[i+2]=depth;this.vertices[i+3]=column;this.vertices[i+4]=row*(steps<56?2:1);
    this.vertices[i+5]=clamp((lift*2+upperMid*.18+treble*.14)*sensitivity)*falloff;
   }
  }
 }
}

type XboxPresenter=((frame:XboxFrame,offscreen?:{width:number;height:number})=>WebGLTexture|void)&{dispose?:()=>void};
const vertexShader=`attribute vec3 position;attribute vec3 material;varying vec2 lattice;varying float depth,energy;
 void main(){lattice=material.xy;energy=material.z;depth=position.z;
 float w=.44+depth*(1.8+5.76*depth);gl_Position=vec4((position.x*2.-1.)*w,(1.-2.*position.y)*w,(position.z*1.8-.9)*w,w);}`;
const terrainFragment=`#extension GL_OES_standard_derivatives : enable
 precision mediump float;
 varying vec2 lattice;varying float depth,energy;uniform vec3 accent,secondary,middle;uniform float strength;uniform vec2 size;
 void main(){
  vec2 gradient=max(fwidth(lattice),vec2(.0001));
  vec2 line=abs(fract(lattice-.5)-.5)/gradient;
  float distance=min(line.x,line.y);
  vec2 visibility=1.-smoothstep(vec2(.25),vec2(.87),gradient);
  float depthFade=1.-smoothstep(.26,.96,depth);
  float fade=mix(visibility.x,visibility.y,step(line.y,line.x))*depthFade;
  float hair=(1.-smoothstep(.19,.80,distance))*fade;
  float glow=(1.-smoothstep(.40,1.85,distance))*.19*fade;
  float intersection=(1.-smoothstep(.24,.93,line.x))*(1.-smoothstep(.24,.93,line.y))*visibility.x*visibility.y*depthFade;
  float x=clamp(gl_FragCoord.x/size.x+.05*sin(depth*6.28+energy*2.),0.,1.);
  vec3 color=mix(mix(accent,middle,smoothstep(.05,.56,x)),secondary,smoothstep(.48,.99,x));
  vec3 linear=pow(color,vec3(2.2));
  vec3 fill=vec3(.0008,.0011,.002)+linear*(.001+energy*.027)*(1.-depth*.72);
  vec3 light=linear*(hair*(.39+energy*.92)+glow*(.49+energy*.66)+intersection*(.14+energy*.46))*strength;
  vec3 core=vec3(.22,.27,.33)*intersection*energy*.24;
  vec3 result=fill+light+core;
  gl_FragColor=vec4(pow(result/(1.+result*.65),vec3(1./2.2)),1.);
 }`;
const layerVertex=`attribute vec2 position;varying vec2 uv;
 void main(){uv=position*.5+.5;gl_Position=vec4(position,0.,1.);}`;
const layerFragment=`precision mediump float;varying vec2 uv;uniform sampler2D plasma;uniform vec3 accent,secondary,middle;
 uniform float hasPlasma,brightness,glassOnly,neon,time,bass,mid,treble;
 void main(){
  vec2 top=vec2((uv.x-.5)/.70+.5,(uv.y-.72)/.51+.5);
  float mask=(1.-smoothstep(.34,.73,length((top-.5)*vec2(1.,1.09))))*smoothstep(.02,.22,top.y)*(1.-smoothstep(.83,1.,top.y));
  vec3 p=texture2D(plasma,clamp(top,0.,1.)).rgb;
  float luma=dot(p,vec3(.2126,.7152,.0722));
  vec3 vivid=max(vec3(0.),mix(vec3(luma),p,1.52));
  vec3 hue=mix(mix(accent,middle,smoothstep(.06,.59,uv.x)),secondary,smoothstep(.46,.97,uv.x));
  vec3 light=pow(max(vec3(0.),vivid-vec3(.015)),vec3(.8))*mask*hasPlasma;
  vec3 retained=mix(light,pow(max(0.,luma-.018),.77)*hue*mask*hasPlasma,neon*.72);
  float ribbonMask=smoothstep(.50,.61,uv.y)*(1.-smoothstep(.93,1.02,uv.y));
  vec3 ribbon=vec3(0.);float x=uv.x;
  for(int i=0;i<3;i++){
   float layer=float(i);float phase=time*(.23+layer*.037)+layer*2.1;
   float center=.72+.09*sin(x*7.2-phase)+.035*sin(x*13.+phase*.65+layer)+(.015+.045*bass)*cos(x*4.8+layer);
   float distance=uv.y-center;
   float width=.019+.019*mid+.008*sin(x*9.+phase);
   float body=exp(-distance*distance/(width*width));
   float filament=exp(-abs(distance+width*.26)*188.);
   float crease=exp(-abs(distance-width*.62)*232.);
   vec3 strand=mix(hue,layer<1.?accent:secondary,.32+.14*sin(x*6.+phase));
   ribbon+=strand*(body*(.11+.20*mid)+filament*(.58+.43*bass+.18*treble)+crease*(.08+.18*treble))*(.74+.26*cos(x*4.-phase));
  }
  float ambient=exp(-pow((uv.x-.48)*2.6,2.)-pow((uv.y-.57)*5.,2.));
  float side=exp(-pow((uv.x-.16)*3.5,2.)-pow((uv.y-.44)*5.,2.));
  vec3 base=vec3(.006,.007,.016)+(.040+glassOnly*.06)*ambient*accent+.02*side*secondary;
  vec3 c=base+(retained*(1.82+glassOnly*.10+.32*neon)+ribbon*neon*ribbonMask)*brightness;
  gl_FragColor=vec4(c/(1.+.58*c),1.);
 }`;

function program(gl:WebGLRenderingContext,vertex:string,fragment:string){
 const shaders:WebGLShader[]=[];
 const result=gl.createProgram();
 if(!result)throw Error('Terrain program allocation failed');
 try{
  for(const [type,source] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]] as const){
   const shader=gl.createShader(type);if(!shader)throw Error('Terrain shader allocation failed');shaders.push(shader);
   gl.shaderSource(shader,source);gl.compileShader(shader);
   if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader)||'Terrain shader could not compile');
   gl.attachShader(result,shader);
  }
  gl.linkProgram(result);
  if(!gl.getProgramParameter(result,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(result)||'Terrain shader could not link');
  return result;
 }catch(error){gl.deleteProgram(result);throw error;}
 finally{for(const shader of shaders)gl.deleteShader(shader);}
}

function vividHue(color:string,offset:number,out:Float32Array){
 const hue=((toHsl(color)[0]+offset)%360+360)%360/60;
 const x=1-Math.abs(hue%2-1),m=.09;
 out[0]=((hue<1||hue>=5)?1:hue<2||hue>=4?x:0)*.90+m;
 out[1]=(hue<1?x:hue<3?1:hue<4?x:0)*.90+m;
 out[2]=(hue<2?0:hue<3?x:hue<5?1:x)*.90+m;
}

/** One WebGL context composes retained plasma and a derivative-smoothed, depth-tested wireframe. */
export function createTerrainRenderer(gl:WebGLRenderingContext,plasma:XboxPresenter|null,kind:'neon-rift'|'terrain'|'liquid-glass'){
 if(!gl.getExtension('OES_standard_derivatives'))throw Error('Terrain line antialiasing is unavailable');
 const landscape=program(gl,vertexShader,terrainFragment);
 let layer:WebGLProgram;
 try{layer=program(gl,layerVertex,layerFragment);}catch(error){gl.deleteProgram(landscape);throw error;}
 const vertex=gl.createBuffer(),elements=gl.createBuffer(),quad=gl.createBuffer(),blank=gl.createTexture();
 if(!vertex||!elements||!quad||!blank){gl.deleteProgram(landscape);gl.deleteProgram(layer);throw Error('Terrain mesh allocation failed');}
 gl.bindBuffer(gl.ARRAY_BUFFER,quad);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,-1,1,1,-1,1,1]),gl.STATIC_DRAW);
 gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,blank);
 gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(4));
 gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
 const position=gl.getAttribLocation(landscape,'position'),material=gl.getAttribLocation(landscape,'material');
 const layerPosition=gl.getAttribLocation(layer,'position');
 const landscapeAccent=gl.getUniformLocation(landscape,'accent'),landscapeSecondary=gl.getUniformLocation(landscape,'secondary');
 const landscapeMiddle=gl.getUniformLocation(landscape,'middle'),landscapeSize=gl.getUniformLocation(landscape,'size');
 const landscapeStrength=gl.getUniformLocation(landscape,'strength');
 const layerAccent=gl.getUniformLocation(layer,'accent'),layerSecondary=gl.getUniformLocation(layer,'secondary');
 const layerMiddle=gl.getUniformLocation(layer,'middle'),layerNeon=gl.getUniformLocation(layer,'neon');
 const layerTime=gl.getUniformLocation(layer,'time'),layerBass=gl.getUniformLocation(layer,'bass'),layerMid=gl.getUniformLocation(layer,'mid'),layerTreble=gl.getUniformLocation(layer,'treble');
 const layerBrightness=gl.getUniformLocation(layer,'brightness'),layerHasPlasma=gl.getUniformLocation(layer,'hasPlasma');
 const layerGlass=gl.getUniformLocation(layer,'glassOnly'),layerTexture=gl.getUniformLocation(layer,'plasma');
 let mesh:TerrainMesh|undefined,tier:TerrainQuality|undefined,lastColor='',lastPalette:DimensionPalette|undefined;
 const accent=new Float32Array(3),secondary=new Float32Array(3),middle=new Float32Array(3);
 const plasmaSize={width:1,height:1};
 function render(history:TerrainHistory,xbox:XboxFrame|undefined,quality:TerrainQuality,color:string,sensitivity:number,brightness:number,palette:DimensionPalette='default'){
  if(color!==lastColor||palette!==lastPalette){
   vividHue(color,0,accent);
   if(palette==='default'||palette==='spectrum'){vividHue('#ff37d8',0,secondary);vividHue('#7950ff',0,middle);}
   else if(palette==='warm'){vividHue('#8161ff',0,middle);vividHue('#ff69bb',0,secondary);}
   else{vividHue(color,40,middle);vividHue(color,78,secondary);}
   lastColor=color;lastPalette=palette;
  }
  const width=gl.drawingBufferWidth,height=gl.drawingBufferHeight;
  let texture=blank;
  if(plasma&&xbox){
   plasmaSize.width=Math.max(2,Math.round(width*.63));plasmaSize.height=Math.max(2,Math.round(height*.60));
   texture=plasma(xbox,plasmaSize)||blank;
  }
  gl.viewport(0,0,width,height);gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.disable(gl.BLEND);gl.disable(gl.DEPTH_TEST);
  gl.clearColor(0,0,0,1);gl.depthMask(true);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
  gl.useProgram(layer);gl.bindBuffer(gl.ARRAY_BUFFER,quad);
  if(material!==layerPosition)gl.disableVertexAttribArray(material);
  gl.enableVertexAttribArray(layerPosition);gl.vertexAttribPointer(layerPosition,2,gl.FLOAT,false,0,0);
  gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,texture);gl.uniform1i(layerTexture,0);
  gl.uniform3fv(layerAccent,accent);gl.uniform3fv(layerSecondary,secondary);gl.uniform3fv(layerMiddle,middle);gl.uniform1f(layerBrightness,brightness);
  gl.uniform1f(layerNeon,kind==='neon-rift'?1:0);gl.uniform1f(layerTime,xbox?.time??0);gl.uniform1f(layerBass,xbox?.bass??0);gl.uniform1f(layerMid,xbox?.level??0);gl.uniform1f(layerTreble,xbox?.waveLevel??0);
  gl.uniform1f(layerHasPlasma,plasma&&xbox?1:0);gl.uniform1f(layerGlass,kind==='liquid-glass'?1:0);
  gl.drawArrays(gl.TRIANGLES,0,6);
  if(kind==='liquid-glass')return;
  if(quality!==tier||!mesh){
   const {columns,rows}=terrainTiers[quality];mesh=new TerrainMesh(columns,rows);tier=quality;
   gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,elements);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,mesh.indices,gl.STATIC_DRAW);
   gl.bindBuffer(gl.ARRAY_BUFFER,vertex);gl.bufferData(gl.ARRAY_BUFFER,mesh.vertices.byteLength,gl.DYNAMIC_DRAW);
  }
  mesh.update(history,sensitivity);gl.useProgram(landscape);gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);
  gl.bindBuffer(gl.ARRAY_BUFFER,vertex);gl.bufferSubData(gl.ARRAY_BUFFER,0,mesh.vertices);
  gl.enableVertexAttribArray(position);gl.vertexAttribPointer(position,3,gl.FLOAT,false,24,0);
  gl.enableVertexAttribArray(material);gl.vertexAttribPointer(material,3,gl.FLOAT,false,24,12);
  gl.uniform3fv(landscapeAccent,accent);gl.uniform3fv(landscapeSecondary,secondary);gl.uniform3fv(landscapeMiddle,middle);gl.uniform2f(landscapeSize,width,height);gl.uniform1f(landscapeStrength,brightness);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,elements);gl.drawElements(gl.TRIANGLES,mesh.indices.length,gl.UNSIGNED_SHORT,0);
  gl.disable(gl.DEPTH_TEST);gl.disableVertexAttribArray(material);
 }
 render.dispose=()=>{
  plasma?.dispose?.();gl.deleteProgram(landscape);gl.deleteProgram(layer);gl.deleteBuffer(vertex);gl.deleteBuffer(elements);gl.deleteBuffer(quad);gl.deleteTexture(blank);
 };
 return render;
}

/** Canvas quality keeps a smaller bounded mesh while manual quality still changes real density. */
const canvasTerrainMesh={low:{columns:64,rows:32},balanced:{columns:88,rows:44},high:{columns:112,rows:56}} as const;
function canvasColors(color:string,palette:DimensionPalette){
 if(palette==='warm')return ['#ffd58a','#9295ff','#ff71c9'];
 if(palette==='theme'){
  const value=new Float32Array(3);
  return [0,40,78].map(offset=>{vividHue(color,offset,value);return `rgb(${Math.round(value[0]*255)} ${Math.round(value[1]*255)} ${Math.round(value[2]*255)})`;});
 }
 return ['#4cecff','#9c68ff','#ff50d8'];
}

/** Draw back-to-front strips so the dark surface occludes farther wires. */
export function createTerrainCanvas(){
 let mesh=new TerrainMesh(canvasTerrainMesh.low.columns,canvasTerrainMesh.low.rows),meshTier:TerrainQuality='low';
 let lastColor='',lastWidth=0,lastHeight=0,lastPalette:DimensionPalette|undefined;
 let core:string|CanvasGradient='#4cecff',halo:string|CanvasGradient='#19b8ff',ground:string|CanvasGradient='#03060f';
 return (context:CanvasRenderingContext2D,width:number,height:number,history:TerrainHistory,color:string,sensitivity:number,brightness:number,
  palette:DimensionPalette='default',quality:TerrainQuality='low')=>{
  if(quality!==meshTier){const size=canvasTerrainMesh[quality];mesh=new TerrainMesh(size.columns,size.rows);meshTier=quality;}
  if(color!==lastColor||width!==lastWidth||height!==lastHeight||palette!==lastPalette){
   lastColor=color;lastWidth=width;lastHeight=height;lastPalette=palette;
   const colors=canvasColors(color,palette),gradient=context.createLinearGradient(0,0,width,0);
   gradient.addColorStop(0,colors[0]);gradient.addColorStop(.22,colors[0]);
   gradient.addColorStop(.50,colors[1]);gradient.addColorStop(.78,colors[2]);gradient.addColorStop(1,colors[2]);core=gradient;
   const aura=context.createLinearGradient(0,0,width,0);
   aura.addColorStop(0,palette==='theme'||palette==='warm'?colors[0]:'#03a9ff');aura.addColorStop(.54,colors[1]);aura.addColorStop(1,colors[2]);halo=aura;
   const surface=context.createLinearGradient(0,height*.40,0,height);
   surface.addColorStop(0,'#02040e');surface.addColorStop(.45,'#07091a');surface.addColorStop(1,'#02050c');ground=surface;
  }
  mesh.update(history,sensitivity);context.save();context.lineJoin='round';context.lineCap='round';
  const {vertices,columns,rows}=mesh;
  const point=(row:number,col:number,move:boolean)=>{
   const i=(row*columns+col)*6,x=vertices[i]*width,y=vertices[i+1]*height;
   if(move)context.moveTo(x,y);else context.lineTo(x,y);
  };
  for(let row=rows-1;row>0;row--){
   const near=row-1,depth=vertices[row*columns*6+2],fade=Math.pow(1-depth,.76);
   context.beginPath();for(let col=0;col<columns;col++)point(row,col,col===0);
   for(let col=columns-1;col>=0;col--)point(near,col,false);
   context.closePath();context.fillStyle=ground;context.globalAlpha=1;context.fill();
   context.beginPath();
   let energy=0,visible=0;
   for(let col=0;col<columns;col++){
    point(row,col,col===0);const i=(near*columns+col)*6;if(vertices[i]>=0&&vertices[i]<=1){energy+=vertices[i+5];visible++;}
   }
   for(let col=0;col<columns;col++)point(near,col,col===0);
   const stride=depth>.78?2:1;
   for(let col=0;col<columns;col+=stride){point(row,col,true);point(near,col,false);}
   energy/=Math.max(1,visible);
   if(depth<.72){context.strokeStyle=halo;context.globalAlpha=clamp(brightness*fade*(.15+.19*energy));context.lineWidth=2.6+1.9*(1-depth);context.stroke();}
   context.strokeStyle=core;context.globalAlpha=clamp(brightness*fade*(.94+.28*energy));
   context.lineWidth=1.04+.77*(1-depth)+.22*energy;context.stroke();
  }
  context.restore();
 };
}

/** A separate low-cost plasma ribbon over the terrain, with measured movement and fine rim light. */
export function createNeonRibbonCanvas(){
 // Reuse the same centre and half-width for the two edges, ridge and
 // crease. Low draws 81 positions per layer, even on a wide desktop.
 const midline=new Float32Array(113),span=new Float32Array(113);
 let lastWidth=-1,lastAccent='',lastPalette:DimensionPalette|undefined;
 let previous:CanvasRenderingContext2D|undefined;
 let gradient:string|CanvasGradient='#4cecff';
 return (ctx:CanvasRenderingContext2D,width:number,height:number,frame:XboxFrame,accent:string,brightness:number,palette:DimensionPalette,quality:TerrainQuality)=>{
  if(brightness<=0||width<=0||height<=0)return;
  if(previous!==ctx||width!==lastWidth||accent!==lastAccent||palette!==lastPalette){
   previous=ctx;lastWidth=width;lastAccent=accent;lastPalette=palette;
   const colors=canvasColors(accent,palette),next=ctx.createLinearGradient(0,0,width,0);
   next.addColorStop(0,colors[0]);next.addColorStop(.22,colors[0]);next.addColorStop(.50,colors[1]);
   next.addColorStop(.78,colors[2]);next.addColorStop(1,colors[2]);gradient=next;
  }
  const samples=quality==='low'?80:quality==='balanced'?96:112;
  const scale=clamp(height/930,.76,1.5),dx=width/samples;
  ctx.save();ctx.lineJoin='round';ctx.lineCap='round';
  // Local light is additive only over the strand. Do not let one dark
  // membrane erase the retained plasma inside another one.
  ctx.globalCompositeOperation='screen';
  const path=(edge:number,reverse=false,begin=true)=>{
   for(let i=0;i<=samples;i++){
    const j=reverse?samples-i:i,x=j*dx,y=midline[j]+edge*span[j];
    if(i||!begin)ctx.lineTo(x,y);else ctx.moveTo(x,y);
   }
  };
  for(let layer=0;layer<3;layer++){
   const phase=frame.time*(.26+layer*.035)+layer*2.1;
   for(let i=0;i<=samples;i++){
    const x=i/samples,aperture=Math.sin(Math.PI*x);
    midline[i]=height*(.20+layer*.048+.065*Math.sin(x*7.1-phase)+.024*Math.sin(x*13+phase*.65+layer)
     +.035*frame.bass*Math.cos(x*4.8+layer));
    span[i]=height*(.016+.022*frame.level)*(.56+.44*aperture*aperture)*(1+.17*Math.sin(x*9+phase));
   }
   ctx.beginPath();path(-1);path(1,true,false);ctx.closePath();ctx.fillStyle=gradient;
   ctx.globalAlpha=clamp(brightness*(.12+.16*frame.level));ctx.fill();
   ctx.beginPath();path(.30);ctx.strokeStyle=gradient;
   ctx.lineWidth=scale*(13+frame.level*6);
   ctx.globalAlpha=clamp(brightness*(.10+.10*frame.bass));ctx.stroke();
   ctx.lineWidth=scale*(5.8+frame.level*2.6);
   ctx.globalAlpha=clamp(brightness*(.19+.10*frame.bass));ctx.stroke();
   ctx.lineWidth=scale*(1.94+frame.level*.80);
   ctx.globalAlpha=clamp(brightness*(.82+.17*frame.bass));ctx.stroke();
   ctx.beginPath();path(-.80);ctx.lineWidth=scale*1.23;
   ctx.globalAlpha=clamp(brightness*(.31+.22*frame.waveLevel));ctx.stroke();
  }
  ctx.restore();
 };
}
