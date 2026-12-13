'use client';
import {useEffect,useRef} from 'react';

// The desktop Orbit glass icosahedron, with no app artwork inside.
export default function OrbitLogo({color='#92b0ff',motion=true,compact=false,rotationSpeed=1}:{color?:string;motion?:boolean;compact?:boolean;rotationSpeed?:number}){
 if(Math.max(...[1,3,5].map(index=>parseInt(color.slice(index,index+2),16)))<40)color='#aaaaaa';
 const ref=useRef<HTMLCanvasElement>(null);
 useEffect(()=>{
  const canvas=ref.current;if(!canvas)return;const ctx=canvas.getContext('2d');if(!ctx)return;
  const phi=(1+Math.sqrt(5))/2;
  const vertices=[[0,1,phi],[0,-1,phi],[0,1,-phi],[0,-1,-phi],[1,phi,0],[-1,phi,0],[1,-phi,0],[-1,-phi,0],[phi,0,1],[phi,0,-1],[-phi,0,1],[-phi,0,-1]].map(p=>p.map(x=>x/Math.hypot(...p)*1.7));
  const distance=(a:number[],b:number[])=>Math.hypot(...a.map((x,i)=>x-b[i]));
  const edge=Math.min(...vertices.flatMap((a,i)=>vertices.slice(i+1).map(b=>distance(a,b))));const faces:number[][]=[];
  for(let a=0;a<12;a++)for(let b=a+1;b<12;b++)for(let c=b+1;c<12;c++)if([distance(vertices[a],vertices[b]),distance(vertices[b],vertices[c]),distance(vertices[c],vertices[a])].every(d=>Math.abs(d-edge)<.01))faces.push([a,b,c]);
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');const reduceMotion=()=>document.body.dataset.platform!=='linux'&&reduced.matches;let raf=0,last=-Infinity;
  const rgb=[1,3,5].map(i=>parseInt(color.slice(i,i+2),16)).join(',');const ink=(a:number)=>`rgba(${rgb},${a})`;
  function frame(now:number){
   if(motion&&!reduceMotion())raf=requestAnimationFrame(frame);
   if(!canvas||!ctx||document.hidden||!canvas.getClientRects().length||now-last<40)return;last=now;
   const size=canvas.clientWidth;if(!size)return;const scale=Math.min(Math.max(devicePixelRatio||1,2),3);
   if(canvas.width!==Math.round(size*scale))canvas.width=canvas.height=Math.round(size*scale);
   ctx.setTransform(scale,0,0,scale,0,0);ctx.clearRect(0,0,size,size);
   const t=reduceMotion()||!motion?0:now/1000,x=size*.5,y=size*.48+Math.sin(t*.24)*size/64;
   ctx.save();ctx.translate(x,size*.94);ctx.scale(1,.2);const floor=ctx.createRadialGradient(0,0,0,0,0,size*.31);floor.addColorStop(0,ink(.35));floor.addColorStop(1,ink(0));ctx.fillStyle=floor;ctx.fillRect(-size*.5,-size*.5,size,size);ctx.restore();
   const core=ctx.createRadialGradient(x-size*.08,y-size*.07,0,x,y,size*.34);core.addColorStop(0,ink(.32));core.addColorStop(.55,ink(.12));core.addColorStop(1,ink(0));ctx.fillStyle=core;ctx.fillRect(0,0,size,size);
   const ry=t*.22*rotationSpeed,rx=.26+Math.sin(t*.075)*.15;
   const points=vertices.map(p=>{const a=p[0]*Math.cos(ry)-p[2]*Math.sin(ry),b=p[0]*Math.sin(ry)+p[2]*Math.cos(ry),c=p[1]*Math.cos(rx)-b*Math.sin(rx),z=p[1]*Math.sin(rx)+b*Math.cos(rx),depth=3.8/(4.8+z);return {x:x+a*size*.29*depth,y:y+c*size*.29*depth,z};});
   const ordered=faces.map(face=>({face,z:face.reduce((sum,i)=>sum+points[i].z,0)/3})).sort((a,b)=>b.z-a.z);
   const weight=compact?Math.max(.3,size/320):size/320;
   for(const item of ordered){const p=item.face.map(i=>points[i]),front=item.z<0;ctx.beginPath();ctx.moveTo(p[0].x,p[0].y);ctx.lineTo(p[1].x,p[1].y);ctx.lineTo(p[2].x,p[2].y);ctx.closePath();
    const glass=ctx.createLinearGradient(p[0].x,p[0].y,p[2].x,p[2].y);glass.addColorStop(0,ink(front?.12:.025));glass.addColorStop(1,ink(front?.025:.01));ctx.fillStyle=glass;ctx.fill();ctx.lineJoin='round';ctx.shadowBlur=front?3*weight:0;ctx.shadowColor=ink(.55);ctx.strokeStyle=front?'rgba(10,10,10,.8)':ink(.14);ctx.lineWidth=(front?8:3)*weight;ctx.stroke();ctx.shadowBlur=0;
    const bevel=ctx.createLinearGradient(p[0].x,p[0].y,p[1].x,p[1].y);bevel.addColorStop(0,front?'rgba(245,245,245,.8)':ink(.2));bevel.addColorStop(.45,ink(front?.8:.15));bevel.addColorStop(1,ink(front?.25:.07));ctx.strokeStyle=bevel;ctx.lineWidth=(front?2.4:1.2)*weight;ctx.stroke();
   }
  }
  const redraw=()=>{cancelAnimationFrame(raf);last=-Infinity;raf=requestAnimationFrame(frame);};
  const observer=new ResizeObserver(redraw);observer.observe(canvas);
  reduced.addEventListener('change',redraw);document.addEventListener('visibilitychange',redraw);
  redraw();return()=>{cancelAnimationFrame(raf);observer.disconnect();reduced.removeEventListener('change',redraw);document.removeEventListener('visibilitychange',redraw);};
 },[color,motion,compact,rotationSpeed]);
 return <canvas ref={ref} className={compact?'desktop-orb-logo compact':'desktop-orb-logo'} aria-hidden="true" data-shape="icosahedron"/>;
}
