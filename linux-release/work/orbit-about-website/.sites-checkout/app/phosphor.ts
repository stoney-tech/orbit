import type {PlaybackStereo} from './music-analysis';
import type {PhosphorTrace} from './visualizer-preferences';
import type {TerrainQuality} from './plasma-terrain';

const capacity=512,layers=6,historyStepMs=44,decaySeconds=.075;
const counts={low:224,balanced:352,high:512} as const;
const clamp=(value:number,limit=1)=>Number.isFinite(value)?Math.min(limit,Math.max(-limit,value)):0;
export class PhosphorTrail {
 private readonly positions=new Float32Array(layers*capacity*2);
 private readonly sizes=new Uint16Array(layers);
 private readonly times=new Float64Array(layers);
 private readonly levels=new Float32Array(layers);
 private head=0;
 private used=0;
 private epoch=-1;
 private lastPosition=-1;
 private lastCapture=-Infinity;
 private historySlot=-1;
 private trace:PhosphorTrace='xy';
 private gain=1;
 update(sample:PlaybackStereo|undefined,mode:PhosphorTrace,quality:TerrainQuality,now:number,sensitivity:number,moving:boolean){
  if(!moving){this.clear();return;}
  if(mode!==this.trace){this.clear();this.trace=mode;}
  if(!sample||!Number.isFinite(sample.captured)||!Number.isFinite(sample.position)||
    now<sample.captured||now-sample.captured>350||sample.left.length<8)return;
  const gap=sample.position-this.lastPosition;
  if(sample.epoch!==this.epoch||gap<-.01||gap>.35){this.clear();this.epoch=sample.epoch;}
  if(sample.captured<=this.lastCapture||sample.position===this.lastPosition)return;
  if(mode==='xy'&&(!sample.stereo||sample.right?.length!==sample.left.length))return;
  this.lastPosition=sample.position;
  if(!(sample.rms>=.001)||!Number.isFinite(sample.peak))return;
  const target=Math.max(.38,Math.min(8,Math.max(.2,sensitivity)*.74/Math.max(.015,sample.peak)));
  const elapsed=Number.isFinite(this.lastCapture)?Math.min(.2,(sample.captured-this.lastCapture)/1000):.06;
  this.gain+=(target-this.gain)*(1-Math.exp(-elapsed/(target<this.gain ? .05 : .26)));
  this.lastCapture=sample.captured;
  const length=sample.left.length;
  let meanLeft=0,meanRight=0;
  for(let index=0;index<length;index++){meanLeft+=clamp(sample.left[index]);meanRight+=clamp(sample.right?.[index]??0);}
  meanLeft/=length;meanRight/=length;
  const gain=Math.min(this.gain,.84/Math.max(.015,sample.peak+Math.max(Math.abs(meanLeft),Math.abs(meanRight))));
  const delay=Math.min(Math.floor(length/4),Math.max(1,Math.round(sample.sampleRate*.00125)));
  // Refresh the live beam for every new PCM sample, independently of the
  // persistence rate. Six wall-clock buckets bound both storage and overdraw.
  const slot=Math.floor(sample.captured/historyStepMs);
  if(slot!==this.historySlot){
   this.head=(this.head+1)%layers;this.used=Math.min(layers,this.used+1);this.historySlot=slot;
  }
  const start=this.head*capacity*2,first=mode==='derived'?delay:0;
  const points=Math.min(counts[quality],length-first);
  for(let point=0;point<points;point++){
   // Preserve narrow impulses at Low. Choose one actual frame per bucket,
   // never the extrema of each channel independently.
   let index=first+Math.floor(point*(length-first)/points);
   const end=first+Math.floor((point+1)*(length-first)/points);
   let strongest=-1;
   for(let i=index;i<end;i++){
    const magnitude=Math.max(Math.abs(sample.left[i]),mode==='xy'?Math.abs(sample.right![i]):0);
    if(magnitude>strongest){strongest=magnitude;index=i;}
   }
   const left=(clamp(sample.left[index])-meanLeft)*gain;
   const right=(clamp(sample.right?.[index]??0)-meanRight)*gain;
   const offset=start+point*2;
   if(mode==='waveform'){
    this.positions[offset]=-.94+1.88*point/(points-1);
    this.positions[offset+1]=clamp(left,.88);
   }else if(mode==='derived'){
    this.positions[offset]=clamp(left,.86);
    this.positions[offset+1]=clamp((clamp(sample.left[index-delay])-meanLeft)*gain,.86);
   }else{
    this.positions[offset]=clamp(left,.86);this.positions[offset+1]=clamp(right,.86);
   }
  }
  this.sizes[this.head]=points;this.times[this.head]=sample.captured;this.levels[this.head]=Math.min(1,sample.rms*2.5);
 }
 /** Oldest first, freshest core last. All coordinates derive from measured PCM. */
 each(now:number,callback:(positions:Float32Array,start:number,count:number,opacity:number,level:number,freshest:boolean)=>void){
  for(let offset=this.used-1;offset>=0;offset--){
   const layer=(this.head-offset+layers)%layers,age=Math.max(0,(now-this.times[layer])/1000);
   const freshest=offset===0;
   const alpha=freshest?Math.exp(-Math.max(0,age-.012)/decaySeconds):.59*Math.exp(-age/decaySeconds);
   if(alpha<.015||age>.34)continue;
   callback(this.positions,layer*capacity*2,this.sizes[layer],alpha,this.levels[layer],freshest);
  }
 }
 clear(){this.used=0;this.historySlot=-1;this.lastCapture=-Infinity;this.lastPosition=-1;this.gain=1;}
}

const vertex=`attribute vec2 position;attribute vec4 detail;varying vec4 field;
 void main(){field=detail;gl_Position=vec4(position,0.,1.);}`;
const fragment=`precision mediump float;varying vec4 field;uniform vec3 tint,secondary;uniform float glow,brightness;
 void main(){float distance=abs(field.x),core=1.-smoothstep(.18,.40,distance);
 float halo=(1.-smoothstep(.26,1.,distance))*.16*glow;
 vec3 color=mix(tint,secondary,clamp(field.z*.72+field.w*.2,0.,1.));
 float alpha=clamp(field.y*(core*.94+halo)*brightness,0.,1.);
 gl_FragColor=vec4(color*alpha,alpha);}`;
export function createPhosphorRenderer(gl:WebGLRenderingContext){
 const program=gl.createProgram();if(!program)throw Error('Phosphor program unavailable');
 const shaders:WebGLShader[]=[];let buffer:WebGLBuffer|null=null;
 try{
  for(const [type,source] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]] as const){
   const shader=gl.createShader(type);if(!shader)throw Error('Phosphor shader unavailable');shaders.push(shader);
   gl.shaderSource(shader,source);gl.compileShader(shader);if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader)||'Phosphor shader failed');gl.attachShader(program,shader);
  }
  gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program)||'Phosphor link failed');
  buffer=gl.createBuffer();if(!buffer)throw Error('Phosphor trail buffer unavailable');
 }catch(error){gl.deleteProgram(program);if(buffer)gl.deleteBuffer(buffer);throw error;}
 finally{for(const shader of shaders)gl.deleteShader(shader);}
 const data=new Float32Array(layers*(capacity-1)*6*6);
 const normals=new Float32Array(capacity*2);
 gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,data.byteLength,gl.DYNAMIC_DRAW);
 const position=gl.getAttribLocation(program,'position'),detail=gl.getAttribLocation(program,'detail');
 const tint=gl.getUniformLocation(program,'tint'),secondary=gl.getUniformLocation(program,'secondary');
 const glowLocation=gl.getUniformLocation(program,'glow'),brightnessLocation=gl.getUniformLocation(program,'brightness');
 let offset=0,width=1,height=1,aspectX=1,aspectY=1,haloPixels=2.4;
 const mainColor=new Float32Array(3),secondColor=new Float32Array(3);
 let oldColor='',oldSecondary='';
 function vertexAt(x:number,y:number,dx:number,dy:number,side:number,alpha:number,phase:number,level:number){
  data[offset++]=x+dx*side;data[offset++]=y+dy*side;data[offset++]=side;data[offset++]=alpha;data[offset++]=phase;data[offset++]=level;
 }
 function paintLayer(points:Float32Array,start:number,count:number,opacity:number,level:number,freshest:boolean){
  if(count<2)return;
  for(let i=0;i<count;i++){
   const left=start+2*Math.max(0,i-1),right=start+2*Math.min(count-1,i+1);
   const dx=(points[right]-points[left])*aspectX*width,dy=(points[right+1]-points[left+1])*aspectY*height;
   const length=Math.hypot(dx,dy);normals[i*2]=length>1e-4?-dy/length*haloPixels*2/width:0;normals[i*2+1]=length>1e-4?dx/length*haloPixels*2/height:0;
  }
  for(let i=0;i<count-1;i++){
   const j=start+i*2,k=j+2;
   const x1=points[j]*aspectX,y1=points[j+1]*aspectY,x2=points[k]*aspectX,y2=points[k+1]*aspectY;
   const dx1=normals[i*2],dy1=normals[i*2+1],dx2=normals[i*2+2],dy2=normals[i*2+3];
   const phase1=i/(count-1),phase2=(i+1)/(count-1),alpha=opacity*((freshest ? .94 : .76)+level*.12);
   vertexAt(x1,y1,dx1,dy1,-1,alpha,phase1,level);vertexAt(x1,y1,dx1,dy1,1,alpha,phase1,level);vertexAt(x2,y2,dx2,dy2,1,alpha,phase2,level);
   vertexAt(x1,y1,dx1,dy1,-1,alpha,phase1,level);vertexAt(x2,y2,dx2,dy2,1,alpha,phase2,level);vertexAt(x2,y2,dx2,dy2,-1,alpha,phase2,level);
  }
 }
 function rgb(color:string,value:Float32Array){for(let i=0;i<3;i++)value[i]=Math.max(0,Math.min(1,parseInt(color.slice(1+i*2,3+i*2),16)/255||0));}
 function render(trail:PhosphorTrail,now:number,mode:PhosphorTrace,color:string,secondaryColor:string,brightness:number,glow:number,thickness:number){
  width=gl.drawingBufferWidth;height=gl.drawingBufferHeight;const side=Math.min(width,height);
  aspectX=mode==='waveform'?1:side/width;aspectY=side/height;haloPixels=Math.max(2.2,Math.min(5,thickness*2.4));
  if(color!==oldColor){rgb(color,mainColor);oldColor=color;}if(secondaryColor!==oldSecondary){rgb(secondaryColor,secondColor);oldSecondary=secondaryColor;}
  offset=0;trail.each(now,paintLayer);
  gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.viewport(0,0,width,height);gl.disable(gl.DEPTH_TEST);gl.clearColor(0,0,0,1);gl.clear(gl.COLOR_BUFFER_BIT);
  if(!offset)return;
  gl.useProgram(program);gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferSubData(gl.ARRAY_BUFFER,0,data.subarray(0,offset));
  gl.enableVertexAttribArray(position);gl.vertexAttribPointer(position,2,gl.FLOAT,false,24,0);
  gl.enableVertexAttribArray(detail);gl.vertexAttribPointer(detail,4,gl.FLOAT,false,24,8);
  gl.uniform3fv(tint,mainColor);gl.uniform3fv(secondary,secondColor);gl.uniform1f(glowLocation,glow);gl.uniform1f(brightnessLocation,brightness);
  gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);gl.drawArrays(gl.TRIANGLES,0,offset/6);gl.disable(gl.BLEND);
 }
 render.dispose=()=>{gl.deleteProgram(program);if(buffer)gl.deleteBuffer(buffer);};return render;
}
export function drawPhosphorCanvas(ctx:CanvasRenderingContext2D,width:number,height:number,trail:PhosphorTrail,now:number,mode:PhosphorTrace,
 color:string,brightness:number,glow:number,thickness:number){
 ctx.save();ctx.fillStyle='#000';ctx.fillRect(0,0,width,height);ctx.strokeStyle=color;ctx.lineJoin='round';ctx.lineCap='round';
 const half=Math.min(width,height)*.5,sx=mode==='waveform'?width*.5:half;
 trail.each(now,(points,start,count,opacity,level,freshest)=>{
  ctx.beginPath();for(let i=0;i<count;i++){
   const offset=start+i*2,x=width*.5+points[offset]*sx,y=height*.5-points[offset+1]*half;
   if(i)ctx.lineTo(x,y);else ctx.moveTo(x,y);
  }
  ctx.lineWidth=Math.max(2.6,thickness*3.35);ctx.globalAlpha=Math.min(1,opacity*brightness*(freshest ? .16 : .09)*glow);ctx.stroke();
  ctx.lineWidth=Math.max(freshest?1.35:.9,thickness*(freshest?1.15:.85));ctx.globalAlpha=Math.min(1,opacity*brightness*((freshest ? .94 : .76)+level*.12));ctx.stroke();
 });ctx.restore();
}
