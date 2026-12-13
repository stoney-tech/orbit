type Vertex = [number,number,number];
type Point = {x:number;y:number;z:number};
const fullTurn = Math.PI*2;
const goldenRatio = (1+Math.sqrt(5))/2;
const vertices:Vertex[] = [[0,1,goldenRatio],[0,-1,goldenRatio],[0,1,-goldenRatio],[0,-1,-goldenRatio],
 [1,goldenRatio,0],[-1,goldenRatio,0],[1,-goldenRatio,0],[-1,-goldenRatio,0],
 [goldenRatio,0,1],[goldenRatio,0,-1],[-goldenRatio,0,1],[-goldenRatio,0,-1]];
const edges:[number,number][] = [];
const faces:[number,number,number][] = [];
for (let a=0;a<vertices.length;a++) {
 for (let b=a+1;b<vertices.length;b++) {
  const [x,y,z] = vertices[a];
  const [u,v,w] = vertices[b];
  if (Math.abs(Math.hypot(x-u,y-v,z-w)-2)<.01) edges.push([a,b]);
 }
}
for (const [a,b] of edges) {
 for (const [from,c] of edges) {
  if (from === b && edges.some(([left,right]) => left === a && right === c)) faces.push([a,b,c]);
 }
}

export function renderOrbitOrb(ctx:CanvasRenderingContext2D,width:number,height:number,color:string,time:number) {
 const size = Math.min(width,height);
 const x = width/2;
 const y = height/2-size*.048+Math.sin(time/6*fullTurn)*size*.011;
 const tint = /^#[0-9a-f]{6}$/i.test(color) ? color : '#92b0ff';
 const rgb = [1,3,5].map(i => parseInt(tint.slice(i,i+2),16));
 const ink = (alpha:number) => `rgba(${rgb.join(',')},${alpha})`;
 const rotation = -.54+time/24*fullTurn;
 const pitch = Math.PI/18;
 const roll = -.16;
 const points = vertices.map(([u,v,w]) => {
  const horizontal = u*Math.cos(rotation)-w*Math.sin(rotation);
  const depth = u*Math.sin(rotation)+w*Math.cos(rotation);
  const vertical = v*Math.cos(pitch)-depth*Math.sin(pitch);
  const z = v*Math.sin(pitch)+depth*Math.cos(pitch);
  const perspective = 5.8/(5.8+z);
  return {
   x:x+(horizontal*Math.cos(roll)-vertical*Math.sin(roll))*size*.226*perspective,
   y:y+(horizontal*Math.sin(roll)+vertical*Math.cos(roll))*size*.226*perspective,
   z,
  };
 });
 const unit = size/310;
 const facing = (depth:number) => {
  const blend = Math.max(0,Math.min(1,(.32-depth)/.55));
  return blend*blend*(3-2*blend);
 };
 ctx.clearRect(0,0,width,height);
 ctx.save();
 ctx.translate(x,height*.879);
 ctx.scale(1,.15);
 const ground = ctx.createRadialGradient(0,0,0,0,0,size*.38);
 ground.addColorStop(0,ink(.52));
 ground.addColorStop(.2,ink(.33));
 ground.addColorStop(.40,ink(.13));
 ground.addColorStop(1,ink(0));
 ctx.fillStyle = ground;
 ctx.fillRect(-size*.45,-size*.45,size*.9,size*.9);
 ctx.restore();
 ctx.save();
 ctx.translate(x,height*.868);
 ctx.scale(1,.09);
 const groundLight = ctx.createRadialGradient(0,0,0,0,0,size*.16);
 groundLight.addColorStop(0,'rgba(230,251,248,.48)');
 groundLight.addColorStop(.20,ink(.52));
 groundLight.addColorStop(.54,ink(.15));
 groundLight.addColorStop(1,ink(0));
 ctx.fillStyle = groundLight;
 ctx.fillRect(-size*.16,-size*.16,size*.32,size*.32);
 ctx.restore();
 const faceDepth = ([a,b,c]:[number,number,number]) => (points[a].z+points[b].z+points[c].z)/3;
 const sortedFaces = [...faces].sort((a,b) => faceDepth(b)-faceDepth(a));
 const line = (a:Point,b:Point) => {ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();};
 ctx.lineJoin = 'round';
 ctx.lineCap = 'round';
 function paintEdges(far:boolean) {
  for (const [a,b] of edges) {
   const start = points[a], end = points[b];
   const z = (start.z+end.z)/2;
   const front = facing(z);
   ctx.globalAlpha = far ? 1-front : front;
   if (!ctx.globalAlpha) continue;
   const edge = ctx.createLinearGradient(start.x,start.y,end.x,end.y);
   const lit = start.x+start.y*.55 < end.x+end.y*.55;
   edge.addColorStop(0,far ? ink(.58) : lit ? '#f1f8f8' : '#596a6d');
   edge.addColorStop(lit ? .28 : .52,far ? ink(.23) : '#a8b5b7');
   if (!far) edge.addColorStop(lit ? .64 : .73,lit ? '#52686a' : '#c4d5db');
   edge.addColorStop(1,far ? ink(.14) : lit ? '#4b5d60' : '#f0f7f5');
   if (!far) {
    ctx.strokeStyle = '#263438';
    ctx.lineWidth = Math.max(.9,unit*5.8);
    line(start,end);
   }
   ctx.strokeStyle = edge;
   ctx.lineWidth = Math.max(.38,unit*(far ? 1.16 : 3.75));
   line(start,end);
   if (!far) {
    const glint = ctx.createLinearGradient(start.x,start.y,end.x,end.y);
    glint.addColorStop(0,ink(.05));
    glint.addColorStop(.56,ink(.92));
    glint.addColorStop(1,ink(.06));
    ctx.strokeStyle = glint;
    ctx.lineWidth = Math.max(.38,unit*1);
    line({...start,y:start.y+unit*1.85},{...end,y:end.y+unit*1.85});
   }
  }
  ctx.globalAlpha = 1;
 }
 for (const face of sortedFaces) {
  const rear = 1-facing(faceDepth(face));
  if (!rear) break;
  ctx.globalAlpha = rear;
  const [a,b,c] = face.map(index => points[index]);
  ctx.beginPath();
  ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.lineTo(c.x,c.y);ctx.closePath();
  ctx.fillStyle = ink(.065);
  ctx.fill();
 }
 ctx.globalAlpha = 1;
 paintEdges(true);
 for (const face of sortedFaces) {
  const front = facing(faceDepth(face));
  if (!front) continue;
  ctx.globalAlpha = front;
  const [a,b,c] = face.map(index => points[index]);
  const middle = {x:(a.x+b.x+c.x)/3,y:(a.y+b.y+c.y)/3};
  const reflection = Math.max(.10,Math.min(.74,.43+(middle.x-x)/size*.42-(middle.y-y)/size*.57));
  ctx.beginPath();
  ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.lineTo(c.x,c.y);ctx.closePath();
  ctx.fillStyle = 'rgba(5,15,19,.37)';
  ctx.fill();
  const glass = ctx.createLinearGradient(middle.x-size*.12,middle.y-size*.17,middle.x+size*.12,middle.y+size*.16);
  glass.addColorStop(0,ink(.22));
  glass.addColorStop(.29,ink(.055));
  glass.addColorStop(.59,ink(.09));
  glass.addColorStop(.80,ink(reflection*.62));
  glass.addColorStop(.91,ink(reflection*1.05));
  glass.addColorStop(1,ink(.10));
  ctx.fillStyle = glass;
  ctx.fill();
  const litVertex = [a,b,c].reduce((first,point) => first.x+first.y*.8 < point.x+point.y*.8 ? first : point);
  const facetLight = ctx.createRadialGradient(litVertex.x,litVertex.y,0,litVertex.x,litVertex.y,size*.19);
  facetLight.addColorStop(0,'rgba(231,250,248,.35)');
  facetLight.addColorStop(.19,ink(reflection*.90));
  facetLight.addColorStop(.48,ink(reflection*.27));
  facetLight.addColorStop(1,ink(0));
  ctx.fillStyle = facetLight;
  ctx.fill();
 }
 ctx.globalAlpha = 1;
 paintEdges(false);
}

