import dimensionFragment from '../public/visuals/dimension-scenes.glsl';
import type {DimensionFrame} from './dimension-motion';

const vertexSource=`attribute vec2 position;void main(){gl_Position=vec4(position,0.,1.);}`;
const uniformNames={time:'uTime',travel:'uTravel',mode:'uMode',from:'uFrom',to:'uTo',blend:'uBlend',bass:'uBass',mid:'uMid',treble:'uTreble',
 rms:'uRms',onset:'uOnset',intensity:'uIntensity',seed:'uSeed',quality:'uQuality',palette:'uPalette',exposure:'uExposure'} as const;
/** Avoid compiling the expensive procedural shader on a known software adapter.
 * The simpler Canvas stage keeps the app responsive on such desktop systems. */
export function hasSoftwareDimensionAdapter(gl:WebGLRenderingContext){
 const debug=gl.getExtension('WEBGL_debug_renderer_info');
 const renderer=String(gl.getParameter(debug?debug.UNMASKED_RENDERER_WEBGL:gl.RENDERER));
 return /llvmpipe|softpipe|swiftshader|software rasterizer|microsoft basic render/i.test(renderer);
}
type DimensionProgram={program:WebGLProgram;attribute:number;resolution:WebGLUniformLocation|null;accent:WebGLUniformLocation|null;
 fields:ReadonlyArray<readonly [keyof typeof uniformNames,WebGLUniformLocation|null]>};

export function dimensionVariant(frame:Pick<DimensionFrame,'mode'|'from'|'to'|'blend'>){
 if(frame.mode===0)return 'obsidian';
 if(frame.blend>=1||frame.from===frame.to)return 'world-'+frame.to;
 return `transition-${frame.from}-${frame.to}`;
}
function specializedSource(key:string){
 if(key==='obsidian')return '#define DIMENSION_OBSIDIAN 1\n'+dimensionFragment;
 if(key.startsWith('world-'))return `#define DIMENSION_WORLD ${key.slice(6)}\n`+dimensionFragment;
 if(key.startsWith('transition-')){
  const [,from,to]=key.split('-');return `#define DIMENSION_FROM ${from}\n#define DIMENSION_TO ${to}\n`+dimensionFragment;
 }
 return dimensionFragment;
}

/** Keep a generic transition program ready; prewarm optional variants only in steady scenes. */
export function createDimensionRenderer(gl:WebGLRenderingContext,mode:'obsidian'|'prism'='prism'){
 const vertex=gl.createShader(gl.VERTEX_SHADER),quad=gl.createBuffer();
 if(!vertex||!quad){if(vertex)gl.deleteShader(vertex);if(quad)gl.deleteBuffer(quad);throw Error('Dimension geometry unavailable');}
 const parallel=gl.getExtension('KHR_parallel_shader_compile') as {COMPLETION_STATUS_KHR:number}|null;
 const cache=new Map<string,DimensionProgram>(),failed=new Set<string>();
 let pending:{key:string;program:WebGLProgram}|null=null;
 let idle:number|null=null,timer:number|null=null,disposed=false,steady=false,lastDraw=0,warmingWorld=-1;
 let wanted:string[]=[];
 function link(key:string){
  const program=gl.createProgram(),fragment=gl.createShader(gl.FRAGMENT_SHADER);
  if(!program||!fragment){if(program)gl.deleteProgram(program);if(fragment)gl.deleteShader(fragment);throw Error('Dimension program unavailable');}
  gl.shaderSource(fragment,specializedSource(key));gl.compileShader(fragment);
  gl.attachShader(program,vertex!);gl.attachShader(program,fragment);gl.linkProgram(program);gl.deleteShader(fragment);
  return program;
 }
 function bind(program:WebGLProgram):DimensionProgram{
  if(!gl.getProgramParameter(program,gl.LINK_STATUS)){const message=gl.getProgramInfoLog(program);gl.deleteProgram(program);throw Error(message||'Dimension shader link failed');}
  return {program,attribute:gl.getAttribLocation(program,'position'),resolution:gl.getUniformLocation(program,'uResolution'),accent:gl.getUniformLocation(program,'uAccent'),
   fields:Object.entries(uniformNames).map(([key,name])=>[key as keyof typeof uniformNames,gl.getUniformLocation(program,name)] as const)};
 }
 let base:DimensionProgram|null=null;
 let baseKey=mode==='obsidian'?'obsidian':'generic';
 try{
  gl.shaderSource(vertex,vertexSource);gl.compileShader(vertex);
  if(!gl.getShaderParameter(vertex,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(vertex)||'Dimension vertex compilation failed');
  try{base=bind(link(baseKey));}catch(error){if(baseKey==='generic')throw error;baseKey='generic';base=bind(link(baseKey));}
  gl.bindBuffer(gl.ARRAY_BUFFER,quad);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,-1,1,1,-1,1,1]),gl.STATIC_DRAW);
 }catch(error){if(base)gl.deleteProgram((base as DimensionProgram).program);gl.deleteBuffer(quad);gl.deleteShader(vertex);throw error;}
 const fallback=base;
 function remember(key:string,program:DimensionProgram){cache.set(key,program);}

 function finish(){
  if(!pending)return true;
  if(parallel&&!gl.getProgramParameter(pending.program,parallel.COMPLETION_STATUS_KHR))return false;
  const {key,program}=pending;pending=null;
  try{remember(key,bind(program));}catch(error){failed.add(key);console.info(`Orbit Dimension variant ${key} unavailable; using the generic program.`,error);}
  return true;
 }
 function schedule(){
  if(disposed||!steady||document.hidden||performance.now()-lastDraw>650||idle!==null||timer!==null)return;
  if(!pending&&!wanted.some(key=>!cache.has(key)&&!failed.has(key)))return;
  if(typeof window.requestIdleCallback==='function')idle=window.requestIdleCallback(()=>{idle=null;prewarm();});
  else timer=window.setTimeout(()=>{timer=null;prewarm();},32);
 }
 function prewarm(){
  if(disposed||!steady||document.hidden||performance.now()-lastDraw>650)return;
  if(!finish()){schedule();return;}
  const key=wanted.find(candidate=>!cache.has(candidate)&&!failed.has(candidate));
  if(key){try{pending={key,program:link(key)};finish();}catch(error){failed.add(key);console.info(`Orbit Dimension variant ${key} unavailable.`,error);}}
  schedule();
 }
 function render(frame:DimensionFrame){
  const width=gl.drawingBufferWidth,height=gl.drawingBufferHeight;
  const key=dimensionVariant(frame);lastDraw=performance.now();steady=frame.mode===1&&(frame.blend>=1||frame.from===frame.to);
  const variant=cache.get(key),selected=variant??fallback;
  if(variant){cache.delete(key);cache.set(key,variant);}
  render.variant=variant?key:baseKey;
  gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.viewport(0,0,width,height);gl.disable(gl.DEPTH_TEST);gl.disable(gl.BLEND);
  gl.useProgram(selected.program);gl.bindBuffer(gl.ARRAY_BUFFER,quad);gl.enableVertexAttribArray(selected.attribute);gl.vertexAttribPointer(selected.attribute,2,gl.FLOAT,false,0,0);
  gl.uniform2f(selected.resolution,width,height);gl.uniform3fv(selected.accent,frame.accent);
  for(const [name,location] of selected.fields)gl.uniform1f(location,frame[name]);
  gl.drawArrays(gl.TRIANGLES,0,6);
  if(steady){
   const world=frame.to;
   if(world!==warmingWorld){
    // Compiling unused programs can stall the readback compositor on XWayland.
    // The ready generic program handles transitions; specialize only the selected settled world.
    warmingWorld=world;wanted=[`world-${world}`];
   }
   schedule();
  }
 }
 render.variant=baseKey;
 render.dispose=()=>{disposed=true;if(idle!==null)window.cancelIdleCallback(idle);if(timer!==null)clearTimeout(timer);if(pending)gl.deleteProgram(pending.program);for(const entry of cache.values())gl.deleteProgram(entry.program);cache.clear();gl.deleteProgram(fallback.program);gl.deleteBuffer(quad);gl.deleteShader(vertex);};
 return render;
}

// Simplified procedural path for unavailable WebGL. It preserves each world's composition
// and camera controls, but does not claim the primary shader's glass/refraction fidelity.
const tau=Math.PI*2;
const fract=(value:number)=>value-Math.floor(value);
const cycle=(value:number,speed:number)=>value*(Math.round(speed*3072)/3072);
const angle=(value:number,speed:number)=>cycle(value,speed/tau)*tau;
const cameraFlow=(value:number,speed:number,period:number)=>value*(Math.round(speed*3072/period)*period/3072);
const layerFade=(depth:number,count:number)=>Math.max(0,Math.min(1,depth,count-depth));
const hash=(value:number)=>fract(Math.sin(value*12.9898+78.233)*43758.5453);
const colors=['#35e9ff','#a078ff','#ff54d8','#ffd281'];
const clampAlpha=(value:number)=>Math.max(0,Math.min(1,value));
const tier=(frame:DimensionFrame,low:number,balanced:number,high:number)=>frame.quality===0?low:frame.quality===1?balanced:high;
function paintColor(frame:DimensionFrame,index:number,warm=false){
 if(frame.palette===1&&index%4===0)return `rgb(${Math.round(frame.accent[0]*255)} ${Math.round(frame.accent[1]*255)} ${Math.round(frame.accent[2]*255)})`;
 if(frame.palette===3||warm)return ['#ffd58b','#ffac55','#748cff','#c5a4ff'][index%4];
 return colors[index%4];
}
function luminousStroke(ctx:CanvasRenderingContext2D,color:string|CanvasGradient,opacity:number,width:number,halo:number,path?:Path2D){
 ctx.strokeStyle=color;
 if(halo>0){ctx.globalAlpha=clampAlpha(opacity*.17);ctx.lineWidth=width+halo;if(path)ctx.stroke(path);else ctx.stroke();}
 ctx.globalAlpha=clampAlpha(opacity);ctx.lineWidth=width;if(path)ctx.stroke(path);else ctx.stroke();
}
function polygon(ctx:CanvasRenderingContext2D,x:number,y:number,r:number,sides:number,turn:number,distortion=0){
 for(let i=0;i<=sides;i++){
  const a=tau*i/sides+turn,rr=r*(1+distortion*Math.sin(a*3));
  const px=x+Math.cos(a)*rr,py=y+Math.sin(a)*rr;
  if(i)ctx.lineTo(px,py);else ctx.moveTo(px,py);
 }ctx.closePath();
}
function radialEdge(theta:number,radius:number,sides:number,turn:number,distortion:number){
 const sector=tau/sides,local=((theta-turn)%sector+sector)%sector;
 return radius*Math.cos(sector*.5)/Math.cos(local-sector*.5)*(1+distortion*Math.sin(theta*3));
}
function emitStars(ctx:CanvasRenderingContext2D,width:number,height:number,frame:DimensionFrame,alpha:number){
 ctx.fillStyle='#b6c9fc';
 const travel=cycle(frame.travel,.15*.14);
 for(let i=0;i<tier(frame,38,55,65);i++){
  const phase=fract(hash(i+34)+travel),depth=.3+phase*6;
  const a=hash(i+7)*tau,r=(.16+hash(i+11)*.9)/depth;
  const x=width*.5+Math.cos(a)*r*width,y=height*.5+Math.sin(a)*r*height;
  const size=Math.min(2.2,.74/depth+.81),fade=Math.min(1,phase*10,(1-phase)*10);
  ctx.globalAlpha=clampAlpha(alpha*fade*(.82+.18*frame.treble)/(1+depth*.16));ctx.fillRect(x,y,size,size);
 }
}
function tunnel(ctx:CanvasRenderingContext2D,w:number,h:number,frame:DimensionFrame,alpha:number){
 const size=Math.max(w,h),phase=cameraFlow(frame.travel,1.9,12),layers=tier(frame,12,16,20),rails=tier(frame,8,10,12);
 const cx=w*.5,cy=h*.5;
 const atmosphere=ctx.createRadialGradient(cx,cy,0,cx,cy,size*.52);
 atmosphere.addColorStop(0,'#20104a');atmosphere.addColorStop(.42,'#07172f');atmosphere.addColorStop(1,'#00000000');
 ctx.fillStyle=atmosphere;ctx.globalAlpha=alpha*.63;ctx.fillRect(0,0,w,h);
 let far:{radius:number;turn:number;sides:number}|undefined;
 const twist=angle(frame.time,.12);
 for(let i=layers-1;i>=0;i--){
  const depth=i+1-fract(phase),z=.42+depth*(.61+.034*depth),slot=(Math.floor(phase)+i)%12;
  const radius=size*(.85+frame.bass*.045)/z;
  const turn=.36+Math.sin(twist+z*.26)*.16,sides=slot%4===1?6:8,distortion=frame.mid*.042;
  const opacity=alpha*layerFade(depth,layers)*Math.min(1,1.32/(1+z*.10));
  const color=paintColor(frame,slot%3),other=paintColor(frame,(slot+2)%3);
  if(far){
   // Short directional facets, with black gaps between banks of lights.
   for(let rail=0;rail<rails;rail++){
    if((rail+slot)%4===0)continue;
    const theta=tau*rail/rails+Math.sin(twist)*.11;
    const outer=radialEdge(theta,radius,sides,turn,distortion),inner=radialEdge(theta,far.radius,far.sides,far.turn,distortion);
    const end=inner+(outer-inner)*(.4+.5*hash(slot*17+rail));
    ctx.beginPath();ctx.moveTo(cx+Math.cos(theta)*inner,cy+Math.sin(theta)*inner);ctx.lineTo(cx+Math.cos(theta)*end,cy+Math.sin(theta)*end);
    luminousStroke(ctx,paintColor(frame,(rail+slot)%3),opacity*(.42+.24*frame.treble),Math.max(.86,1.45/z+.48),z<4?3:0);
   }
  }
  const bevel=ctx.createLinearGradient(cx-radius,cy-radius,cx+radius,cy+radius);
  bevel.addColorStop(0,color);bevel.addColorStop(.29,other);bevel.addColorStop(.47,'#e4faff');
  bevel.addColorStop(.53,color);bevel.addColorStop(.72,other);bevel.addColorStop(1,color);
  ctx.beginPath();polygon(ctx,cx,cy,radius,sides,turn,distortion);
  luminousStroke(ctx,bevel,opacity,Math.min(2.8,1.12+1.42/z),z<5?6:1.4);
  const lip=radius*(.948+.014*Math.sin(slot));
  polygon(ctx,cx,cy,lip,sides,turn,distortion);
  ctx.fillStyle=bevel;ctx.globalAlpha=opacity*(.105+.045*frame.mid);ctx.fill('evenodd');
  ctx.beginPath();polygon(ctx,cx,cy,lip,sides,turn,distortion);
  luminousStroke(ctx,other,opacity*.81,Math.min(1.85,.92+.71/z),z<3?2.5:0);
  far={radius,turn,sides};
 }
 emitStars(ctx,w,h,frame,alpha*.66);
}
function cathedral(ctx:CanvasRenderingContext2D,w:number,h:number,frame:DimensionFrame,alpha:number){
 const size=Math.max(w,h),phase=cameraFlow(frame.travel,1.4,24),layers=tier(frame,5,6,8),faces=tier(frame,10,12,14);
 for(let layer=layers-1;layer>=0;layer--){
  const depth=layer+1-fract(phase),z=.68+depth*1.10,slot=(Math.floor(phase)+layer)%24,opacity=alpha*layerFade(depth,layers);
  const radius=size*.91/z,turn=Math.sin(angle(frame.time,.19)+slot*.7)*.23+slot*.43;
  const centerX=w*.5+radius*.10*Math.sin(slot*3.4),centerY=h*.5+radius*.09*Math.cos(slot*2.2);
  for(let i=0;i<faces;i++){
   const a=tau*i/faces+turn,b=tau*(i+1)/faces+turn;
   const shape=hash(i*13+slot*17),inner=radius*(.22+.29*shape+.045*frame.mid);
   const apex=tau*(i+.38+.21*shape)/faces+turn+.11*Math.sin(frame.seed*8+i*.81+slot);
   const edgeRadius=radius*(.86+.20*hash(i*5+slot*7));
   const x=centerX+Math.cos(a)*radius,y=centerY+Math.sin(a)*radius;
   const nx=centerX+Math.cos(b)*edgeRadius,ny=centerY+Math.sin(b)*edgeRadius;
   const px=centerX+Math.cos(apex)*inner,py=centerY+Math.sin(apex)*inner;
   ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(nx,ny);ctx.lineTo(px,py);ctx.closePath();
   const light=ctx.createLinearGradient(px,py,x,y);
   light.addColorStop(0,paintColor(frame,i+slot));light.addColorStop(.12,'#1c3159');
   light.addColorStop(.40,'#04061a');light.addColorStop(.69,'#0c1231');light.addColorStop(.93,paintColor(frame,i+slot+1));light.addColorStop(1,'#e1e9ff');
   ctx.globalAlpha=clampAlpha(opacity*(.72+.24*shape)*Math.max(.36,1-z/13));ctx.fillStyle=light;ctx.fill();
   luminousStroke(ctx,paintColor(frame,i+1),opacity*(.56+.28*frame.onset+.16*shape),Math.max(.85,1.5/z+.50),z<2.6?1.8:0);
   const edgeX=x+(nx-x)*(.35+.3*shape),edgeY=y+(ny-y)*(.35+.3*shape);
   // A dark reverse plane under the bright edge gives the shard thickness.
   ctx.beginPath();ctx.moveTo(px,py);ctx.lineTo(edgeX,edgeY);ctx.lineTo(nx,ny);ctx.closePath();
   ctx.globalAlpha=opacity*.57;ctx.fillStyle='#020315';ctx.fill();
   if(z<5&&shape>.32){
    const gleam=ctx.createLinearGradient(px,py,(x+nx)*.5,(y+ny)*.5);
    gleam.addColorStop(0,'#0a122900');gleam.addColorStop(.38,paintColor(frame,i+slot));gleam.addColorStop(.58,'#e7f3ff');gleam.addColorStop(1,'#0a122900');
    ctx.beginPath();ctx.moveTo(px,py);ctx.lineTo(edgeX,edgeY);
    luminousStroke(ctx,gleam,opacity*(.68+.29*frame.treble),1.24,2.2);
   }
  }
 }
}
// Midpoint quadratic joins are tangent-continuous, including the closing
// seam. Both membranes share the same angular samples at every tier.
const loopPoints=new Float32Array(2*176),innerPoints=new Float32Array(2*80);
function smoothLoop(points:Float32Array,count:number){
 const path=new Path2D();
 path.moveTo((points[0]+points[count*2-2])*.5,(points[1]+points[count*2-1])*.5);
 for(let i=0;i<count;i++){
  const a=2*i,b=i+1===count?0:a+2;
  path.quadraticCurveTo(points[a],points[a+1],(points[a]+points[b])*.5,(points[a+1]+points[b+1])*.5);
 }
 path.closePath();return path;
}
function mandala(ctx:CanvasRenderingContext2D,w:number,h:number,frame:DimensionFrame,alpha:number){
 const size=Math.min(w,h),phase=cameraFlow(frame.travel,1.4,24),layers=tier(frame,8,9,10),samples=tier(frame,128,152,176),traces=tier(frame,4,5,6);
 const shimmer=angle(frame.time,.31);
 for(let layer=layers-1;layer>=0;layer--){
  const depth=layer+1-fract(phase),z=.39+depth*(.57+depth*.052),base=size*.57/z,slot=(Math.floor(phase)+layer)%24;
  const petals=slot%2===0?8:12,turn=angle(frame.time,slot%2?-.168:.21)+slot*.15;
  const detail=clampAlpha((base-18)/65),opacity=alpha*layerFade(depth,layers)*(.86+frame.treble*.14)*Math.min(1,2.15/z);
  for(let trace=0;trace<traces;trace++){
   const tint=paintColor(frame,(trace+slot)%3);
   const twist=trace*.39+.24*Math.sin(shimmer+slot+trace*.5),fold=.155+frame.bass*.031+.015*Math.cos(shimmer+trace);
   for(let i=0;i<samples;i++){
    const a=tau*i/samples,p=a*petals+twist;
    const r=base*(.69+.038*trace+fold*Math.cos(p)+detail*(.041*Math.cos(p*3+slot)+(.025+.021*frame.mid)*Math.sin(a*petals*2+shimmer)));
    loopPoints[i*2]=w*.5+Math.cos(a+turn)*r;loopPoints[i*2+1]=h*.5+Math.sin(a+turn)*r;
   }
   const path=smoothLoop(loopPoints,samples);
   luminousStroke(ctx,tint,opacity*(trace<2?1:.51+.39*detail),trace===0?1.62:1.04,z<4?3.5:0,path);
  }
 }
}
function portals(ctx:CanvasRenderingContext2D,w:number,h:number,frame:DimensionFrame,alpha:number){
 emitStars(ctx,w,h,frame,alpha*.8);
 const size=Math.min(w,h),phase=cameraFlow(frame.travel,1,24),layers=tier(frame,6,7,8);
 for(let i=layers-1;i>=0;i--){
  const depth=i+1-fract(phase),z=.34+depth*1.16,r=size*.64*(1+.075*frame.bass)/z,slot=(Math.floor(phase)+i)%24;
  const x=w*.5+Math.sin(slot*.61+frame.seed*3)*r*.09,y=h*.5+Math.cos(slot*.43)*r*.06;
  const oval=.90+.10*hash(slot*3+frame.seed),tilt=angle(frame.time,.045)+slot*.07;
  const opacity=alpha*layerFade(depth,layers)*Math.min(.99,2.56/z);
  const focus=angle(frame.time,.15)+slot*1.19,dx=Math.cos(focus)*r,dy=Math.sin(focus)*r;
  const edge=ctx.createLinearGradient(x-dx,y-dy,x+dx,y+dy);
  edge.addColorStop(0,'#6a320d');edge.addColorStop(.22,paintColor(frame,0,true));edge.addColorStop(.39,'#fff0be');
  edge.addColorStop(.63,'#e8a954');edge.addColorStop(.84,'#ffda95');edge.addColorStop(1,'#fff8e6');
  ctx.beginPath();ctx.ellipse(x,y,r,r*oval,tilt,0,tau);luminousStroke(ctx,edge,opacity,Math.max(1.35,Math.min(2.75,1.2+1.1/z)),z<5?4.5:1.4);
  ctx.beginPath();ctx.ellipse(x,y,r*.964,r*oval*.964,tilt,0,tau);luminousStroke(ctx,'#ffe7ac',opacity*.65,1.02,0);
  if(z<4){
   const start=focus-tilt-.16;
   ctx.beginPath();ctx.ellipse(x,y,r,r*oval,tilt,start,start+.25+.32*frame.onset);
   luminousStroke(ctx,'#fff9df',opacity*.84,2.2,3.0);
  }
 }
}
/** Closed irregular ribbons keep dark apertures open while their separated rims catch light. */
function liquid(ctx:CanvasRenderingContext2D,w:number,h:number,frame:DimensionFrame,alpha:number){
 const size=Math.max(w,h),phase=cameraFlow(frame.travel,1.2,24),layers=tier(frame,5,6,7),membranes=tier(frame,4,5,6),samples=tier(frame,48,64,80);
 const time=angle(frame.time,.19),stretch=angle(frame.time,.247),flow=angle(frame.time,-.114);
 const elastic=.115+.070*frame.bass,fold=.048+.031*frame.mid;
 for(let layer=layers-1;layer>=0;layer--){
  const depth=layer+1-fract(phase),z=.45+depth*.92,base=size*.77/z,slot=(Math.floor(phase)+layer)%24;
  const opacity=alpha*layerFade(depth,layers)*Math.min(1,2.78/z),turn=angle(frame.time,slot%2?.14:-.11)+slot*.39;
  for(let membrane=0;membrane<membranes;membrane++){
   const rotation=turn+tau*membrane/membranes,local=slot*.79+membrane*1.33;
   const cx=w*.5+Math.cos(rotation)*base*.46,cy=h*.5+Math.sin(rotation)*base*.46;
   const radius=base*(.33+.064*hash(slot+membrane*11));
   const cool=(slot+membrane)%2===0;
   const rim=frame.palette===1?paintColor(frame,0):frame.palette===2?paintColor(frame,cool?0:2):cool?'#35afff':'#ffb94c';
   const inner=frame.palette===2?paintColor(frame,cool?1:3):cool?'#759bff':'#fff1bd';
   const scaleY=.87+.095*Math.cos(local+time),spin=rotation+.22*Math.cos(stretch+local);
   for(let i=0;i<samples;i++){
    const a=tau*i/samples,b=a+spin;
    const r=radius*(.98+elastic*Math.sin(a*3+local+time)+fold*Math.cos(a*5+flow)+.09*Math.sin(a*2+stretch));
    const ratio=.813+.066*Math.sin(a*2+local+flow)+.027*Math.cos(a*3-time);
    const x=Math.cos(b)*r,y=Math.sin(b)*r*scaleY;
    loopPoints[i*2]=cx+x;loopPoints[i*2+1]=cy+y;
    innerPoints[i*2]=cx+x*ratio;innerPoints[i*2+1]=cy+y*ratio;
   }
   const outerPath=smoothLoop(loopPoints,samples),innerPath=smoothLoop(innerPoints,samples);
   const skin=new Path2D(outerPath);skin.addPath(innerPath);
   const dx=Math.cos(local+stretch)*radius,dy=Math.sin(local+stretch)*radius;
   const film=ctx.createLinearGradient(cx-dx,cy-dy,cx+dx,cy+dy);
   film.addColorStop(0,rim);film.addColorStop(.11,cool?'#151661':'#662936');film.addColorStop(.22,inner);
   film.addColorStop(.27,rim);film.addColorStop(.38,cool?'#0b143a':'#2e132b');film.addColorStop(.65,'#0a0a1c');
   film.addColorStop(.80,rim);film.addColorStop(.83,cool?'#b1eeff':'#fffde7');film.addColorStop(.94,'#201232');film.addColorStop(1,inner);
   ctx.fillStyle=film;ctx.globalAlpha=clampAlpha(opacity*.89);ctx.fill(skin,'evenodd');
   luminousStroke(ctx,rim,opacity*.92,Math.min(2.22,.99+1/z),z<4?4.6:1.4,outerPath);
   luminousStroke(ctx,inner,opacity*(.67+.21*frame.treble),Math.min(1.65,.76+.69/z),z<3?2.0:0,innerPath);
  }
 }
}
type CrystalVertex=[number,number,number];
const crystalVertices:CrystalVertex[]=[[0,1.35,0],[0,-1.35,0]];
const crystalFaces:[number,number,number][]=[];
for(let ring=0;ring<2;ring++)for(let i=0;i<6;i++){
 const a=tau*i/6+(ring===0?0:.15);
 crystalVertices.push([Math.cos(a)*(ring===0?.72:.91),ring===0?.60:-.44,Math.sin(a)*(ring===0?.72:.91)]);
}
for(let i=0;i<6;i++){
 const a=2+i,b=2+(i+1)%6,c=8+i,d=8+(i+1)%6;
 crystalFaces.push([0,a,b],[a,c,d],[a,d,b],[1,d,c]);
}
function crystal(ctx:CanvasRenderingContext2D,cx:number,cy:number,r:number,yaw:number,pitch:number,tilt:number,frame:DimensionFrame,alpha:number,assembly=1){
 const sy=Math.sin(yaw),cyaw=Math.cos(yaw),sp=Math.sin(pitch),cp=Math.cos(pitch),st=Math.sin(tilt),ct=Math.cos(tilt);
 const points=crystalVertices.map(([x,y,z])=>{
  const rx=x*cyaw+z*sy,rz=z*cyaw-x*sy,ry=y*cp-rz*sp,depth=y*sp+rz*cp;
  const scale=2.9/(2.9-depth);
  return {x:cx+(rx*ct-ry*st)*r*scale,y:cy-(rx*st+ry*ct)*r*scale,z:depth};
 });
 const faces=crystalFaces.map((indices,i)=>({indices,i,z:indices.reduce((sum,v)=>sum+points[v].z,0)/3})).sort((a,b)=>a.z-b.z);
 for(const face of faces){
  const vertices=face.indices.map(index=>points[index]);
  const separation=(1-assembly)*(.28+.24*hash(face.i+frame.seed));
  const dx=((vertices[0].x+vertices[1].x+vertices[2].x)/3-cx)*separation;
  const dy=((vertices[0].y+vertices[1].y+vertices[2].y)/3-cy)*separation;
  const [a,b,c]=vertices.map(point=>({x:point.x+dx,y:point.y+dy}));
  const highlight=paintColor(frame,face.i%4),mirror=paintColor(frame,(face.i+1)%4);
  ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.lineTo(c.x,c.y);ctx.closePath();
  const refraction=ctx.createLinearGradient(a.x,a.y,c.x,c.y);
  refraction.addColorStop(0,highlight);refraction.addColorStop(.12,'#344e82');
  refraction.addColorStop(.39,'#10182e');refraction.addColorStop(.66,'#061121');refraction.addColorStop(.88,mirror);refraction.addColorStop(1,'#def2ff');
  const depth=clampAlpha((face.z+.85)/1.7);
  ctx.globalAlpha=clampAlpha(alpha*(.42+.30*depth)*(.68+.32*assembly));ctx.fillStyle=refraction;ctx.fill();
  luminousStroke(ctx,highlight,alpha*(.48+.40*depth+.13*frame.treble),1.12+frame.onset*.32,depth>.55?2.6:0);
  // Only front edges pick up the strongest narrow gleam.
  if(face.z>.16){
   const gleam=ctx.createLinearGradient(a.x,a.y,b.x,b.y);gleam.addColorStop(0,'#dbe8ff00');
   gleam.addColorStop(.37,highlight);gleam.addColorStop(.48,'#edf7ff');gleam.addColorStop(.7,mirror);gleam.addColorStop(1,'#dbe8ff00');
   ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.strokeStyle=gleam;
   luminousStroke(ctx,gleam,alpha*(.76+.21*frame.onset),1.18,2.2);
  }
 }
}
function obsidian(ctx:CanvasRenderingContext2D,w:number,h:number,frame:DimensionFrame,alpha:number){
 const size=Math.min(w,h),t=frame.time,seed=frame.seed*tau;
 const cx=w*.5+size*.025*Math.sin(angle(t,.19)+seed),cy=h*.48+size*.035*Math.cos(angle(t,.16)+seed);
 const radius=size*(.225+.014*frame.bass),yaw=angle(t,.22)+seed,tilt=.33*Math.sin(angle(t,.19)+seed);
 const phase=tau*t/24+seed,fold=.5+.5*Math.cos(phase+.33*Math.sin(phase));
 const raw=clampAlpha(.085+fold*.85+frame.rms*.18+frame.bass*.11);
 const assembly=raw*raw*(3-2*raw);
 // Curvilinear reflections and small detached prisms give the central sculpture room to breathe on black.
 for(let ring=0;ring<3;ring++){
  const turn=angle(t,.12)+ring*1.09+seed,radiusX=radius*(1.33+ring*.12);
  ctx.beginPath();ctx.ellipse(cx,cy,radiusX,radius*(.46+.07*ring),turn,tau*.10,tau*.91);
  const edge=ctx.createLinearGradient(cx-radiusX,cy,cx+radiusX,cy);edge.addColorStop(0,'#0a0c1800');
  edge.addColorStop(.27,paintColor(frame,ring));edge.addColorStop(.60,'#b4ddff88');edge.addColorStop(1,'#0a0c1800');
  luminousStroke(ctx,edge,alpha*(.52+.21*frame.mid),1.10,2.5);
 }
 const spread=1+.31*(1-assembly)+frame.onset*.06;
 crystal(ctx,cx-radius*1.75*spread,cy+radius*.39,radius*.30,angle(t,-.1562)-seed*.71,.40,tilt-.6,frame,alpha*.72,assembly);
 crystal(ctx,cx+radius*1.85*spread,cy-radius*.24,radius*.22,angle(t,.1848)+seed*.84,-.55,-tilt+.7,frame,alpha*.65,assembly);
 crystal(ctx,cx,cy,radius,yaw,.25*Math.sin(angle(t,.17)+.4),tilt,frame,alpha,.33+.67*assembly);
 if(assembly<.8||frame.onset>.01){
  const span=radius*(1.30+.25*frame.bass),edge=ctx.createLinearGradient(cx-span,cy,cx+span,cy);
  edge.addColorStop(0,'#00000000');edge.addColorStop(.40,paintColor(frame,0));edge.addColorStop(.51,'#e8fdff');edge.addColorStop(1,'#00000000');
  ctx.beginPath();ctx.moveTo(cx-span,cy);ctx.lineTo(cx+span,cy);
  luminousStroke(ctx,edge,alpha*(.24*Math.max(0,.8-assembly)+frame.onset*.52),1.1,3.6);
 }
}
const worlds=[tunnel,cathedral,mandala,portals,liquid];
export function drawDimensionCanvas(ctx:CanvasRenderingContext2D,width:number,height:number,frame:DimensionFrame){
 ctx.save();ctx.fillStyle='#000';ctx.fillRect(0,0,width,height);ctx.lineJoin='round';ctx.lineCap='round';
 const alpha=Math.min(1,Math.max(0,frame.exposure*frame.intensity));
 if(frame.mode===0)obsidian(ctx,width,height,frame,alpha);
 else{
  // Bound the overlap to the middle of the handoff. Scene primitives fade
  // in place on the same camera, without a full-frame mask or readback.
  const phase=clampAlpha((frame.blend-.14)/.72);
  const mix=phase*phase*(3-2*phase);
  if(frame.from===frame.to||mix===1)worlds[frame.to](ctx,width,height,frame,alpha);
  else if(mix===0)worlds[frame.from](ctx,width,height,frame,alpha);
  else{
   worlds[frame.from](ctx,width,height,frame,alpha*(1-mix)*(1+.41*mix));
   worlds[frame.to](ctx,width,height,frame,alpha*mix*(1+.41*(1-mix)));
  }
 }
 ctx.restore();
}
