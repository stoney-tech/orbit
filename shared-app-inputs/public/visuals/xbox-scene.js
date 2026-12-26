// The original slow feedback tunnel, with pixel-aware contours and disposable GPU state.
window.createXboxScene=gl=>{
 const vertexSource=`attribute vec2 position;
 varying vec2 uv;
 void main(){uv=position*.5+.5;gl_Position=vec4(position,0.,1.);}`;
 const fragmentSource=`precision highp float;
 varying vec2 uv;
 uniform sampler2D history,audio;
 uniform vec2 resolution;
 uniform float time,bass,level,beat,waveLevel,hue,copyOnly,dt,brightness;
 vec3 hsv(float h,float s,float v){
  return v*mix(vec3(1.),clamp(abs(fract(vec3(h)+vec3(0.,.666667,.333333))*6.-3.)-1.,0.,1.),s);
 }
 mat2 turn(float a){return mat2(cos(a),-sin(a),sin(a),cos(a));}
 float noise(vec2 p){return sin(p.x*1.5+sin(p.y*1.2))*cos(p.y*.9+sin(p.x*.8));}
 float wave(float x){return (texture2D(audio,vec2(fract(x),.5)).r-128./255.)*2.;}
 void main(){
  if(copyOnly>.5){gl_FragColor=texture2D(history,uv);return;}
  vec2 p=(uv*2.-1.)*vec2(resolution.x/resolution.y,1.);
  float t=time;
  vec2 centre=vec2(sin(t*.15),cos(t*.12))*.12;
  vec2 q=turn(t*.16+sin(t*.22)*.55+length(p)*(.2+.15*sin(t*.17)))*(p-centre);
  float r=length(q),a=atan(q.y,q.x);
  float cloud=noise(q*.75+vec2(t*.06,-t*.03))*.6+noise(q*1.6-vec2(t*.02,t*.04))*.3;
  vec3 wash=hsv(hue,.64,.075+(cloud+.8)*.063+level*.056);
  vec3 light=vec3(0.);
  float pixel=2./resolution.y;
  for(int i=0;i<11;i++){
   float layer=float(i);
   float depth=mod(layer*.57-t*.19,6.27)+.38;
   vec2 drift=vec2(sin(depth*.72+t*.2),cos(depth*.61-t*.13))*(.09+bass*.052);
   vec2 section=turn(depth*(.4+.16*sin(t*.21))+t*.28+sin(depth+t*.35)*.2)*(q*depth*.59-drift);
   float angle=atan(section.y,section.x);
   float contour=.64+.10*sin(depth*.55+t*.37)+sin(angle*3.+depth*.65+t*.36)*(.14+.06*sin(t*.31)+bass*.12)
    +cos(angle*5.-t*.27)*(.085+level*.09);
   contour+=wave(angle/6.283+.5)*(.018+waveLevel*.041)+beat*.078;
   float distance=abs(length(section)-contour);
   float coverage=1.-smoothstep(.003,max(.008,pixel*depth*1.05),distance);
   float envelope=exp(-depth*.20)*smoothstep(.38,.9,depth)*(1.-smoothstep(6.05,6.65,depth));
   float edge=(coverage*.39+exp(-distance*31.)*.105)*envelope;
   light+=hsv(hue,.55+.15*depth/6.65,edge);
  }
  float ribbons=abs(sin(a*3.+r*2.-t*.23+wave(fract(a/6.283+.5))*.16));
  light+=hsv(hue,.64,exp(-ribbons*89.)*.041*exp(-r*.2));
  vec2 old=turn(.004*sin(t*.21))*(uv-.5)*(.998-bass*.001)+.5;
  vec3 previous=texture2D(history,old).rgb;
  float shadow=1.-smoothstep(.012,.065,abs(r-(.8+.2*sin(a*3.+t*.16))));
  vec3 fresh=(wash*(1.-shadow*.57)+light*(1.-shadow*.24))*brightness;
  float persistence=dt>0.?pow(.84,max(.3,dt*30.)):0.;
  vec3 colour=mix(fresh,previous,persistence)+light*.075*brightness;
  float vignette=1.-smoothstep(.38,2.15,length(p));
  gl_FragColor=vec4(clamp(colour*(.69+.31*vignette),0.,1.),1.);
 }`;

 function compile(type,source){
  const shader=gl.createShader(type);
  if(!shader)throw Error('No visualizer shader available');
  gl.shaderSource(shader,source);
  gl.compileShader(shader);
  if(gl.getShaderParameter(shader,gl.COMPILE_STATUS))return shader;
  const failure=gl.getShaderInfoLog(shader);
  gl.deleteShader(shader);
  throw Error(failure||'Visualizer shader compilation failed');
 }
 const vertex=compile(gl.VERTEX_SHADER,vertexSource);
 let fragment;
 try{fragment=compile(gl.FRAGMENT_SHADER,fragmentSource);}
 catch(error){gl.deleteShader(vertex);throw error;}
 const program=gl.createProgram();
 gl.attachShader(program,vertex);
 gl.attachShader(program,fragment);
 gl.linkProgram(program);
 gl.deleteShader(vertex);
 gl.deleteShader(fragment);
 if(!gl.getProgramParameter(program,gl.LINK_STATUS)){
  const failure=gl.getProgramInfoLog(program);
  gl.deleteProgram(program);
  throw Error(failure||'Visualizer shader could not link');
 }
 const uniforms=['time','bass','level','beat','waveLevel','hue','dt','brightness'];
 const locations={};
 for(const name of ['history','audio','resolution','copyOnly',...uniforms])locations[name]=gl.getUniformLocation(program,name);
 const position=gl.getAttribLocation(program,'position');
 const quad=gl.createBuffer();
 gl.bindBuffer(gl.ARRAY_BUFFER,quad);
 gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,-1,1,1,-1,1,1]),gl.STATIC_DRAW);

 function texture(){
  const result=gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D,result);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  return result;
 }
 const history=[texture(),texture()];
 const targets=[gl.createFramebuffer(),gl.createFramebuffer()];
 const audio=texture();
 const wave=new Uint8Array(512).fill(128);
 gl.texImage2D(gl.TEXTURE_2D,0,gl.LUMINANCE,wave.length,1,0,gl.LUMINANCE,gl.UNSIGNED_BYTE,wave);
 gl.useProgram(program);
 gl.bindBuffer(gl.ARRAY_BUFFER,quad);
 gl.enableVertexAttribArray(position);
 gl.vertexAttribPointer(position,2,gl.FLOAT,false,0,0);
 gl.disable(gl.DEPTH_TEST);
 gl.uniform1i(locations.history,0);
 gl.uniform1i(locations.audio,1);
 let width=0,height=0,index=0;

 function draw(state,offscreen){
  // Terrain shares this exact plasma pass in the same WebGL context. A regular
  // caller still presents the original full-size scene and feedback unchanged.
  const nextWidth=offscreen?.width??gl.canvas.width,nextHeight=offscreen?.height??gl.canvas.height;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER,quad);
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position,2,gl.FLOAT,false,0,0);
  gl.disable(gl.DEPTH_TEST);
  gl.disable(gl.BLEND);
  gl.activeTexture(gl.TEXTURE0);
  if(width!==nextWidth||height!==nextHeight){
   width=nextWidth;height=nextHeight;index=0;
   gl.viewport(0,0,width,height);
   for(let target=0;target<2;target++){
    gl.bindTexture(gl.TEXTURE_2D,history[target]);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,width,height,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
    gl.bindFramebuffer(gl.FRAMEBUFFER,targets[target]);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,history[target],0);
    gl.clear(gl.COLOR_BUFFER_BIT);
   }
   gl.uniform2f(locations.resolution,width,height);
  }
  gl.viewport(0,0,width,height);
  for(const name of uniforms)gl.uniform1f(locations[name],state[name]??(name==='brightness'?1:0));
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D,audio);
  if(state.wave?.length===wave.length)wave.set(state.wave);
  gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,wave.length,1,gl.LUMINANCE,gl.UNSIGNED_BYTE,wave);

  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D,history[index]);
  gl.uniform1f(locations.copyOnly,0);
  gl.bindFramebuffer(gl.FRAMEBUFFER,targets[1-index]);
  gl.drawArrays(gl.TRIANGLES,0,6);
  index=1-index;
  gl.bindFramebuffer(gl.FRAMEBUFFER,null);
  if(offscreen)return history[index];
  gl.bindTexture(gl.TEXTURE_2D,history[index]);
  gl.uniform1f(locations.copyOnly,1);
  gl.drawArrays(gl.TRIANGLES,0,6);
 }
 draw.dispose=()=>{
  gl.deleteBuffer(quad);
  gl.deleteProgram(program);
  for(const tex of [...history,audio])gl.deleteTexture(tex);
  for(const frame of targets)gl.deleteFramebuffer(frame);
 };
 return draw;
};
