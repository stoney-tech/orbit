'use client';
import {useEffect,useRef} from 'react';
import type {Appearance} from './appearance';
export default function LauncherBackground({appearance}:{appearance:Appearance}){
 const canvas=useRef<HTMLCanvasElement>(null);
 useEffect(()=>{
  const element=canvas.current;if(!element)return;const ctx=element.getContext('2d');if(!ctx)return;
  let width=1,height=1,frame=0,last=0;
  const reduced=document.body.dataset.platform!=='linux'&&matchMedia('(prefers-reduced-motion: reduce)').matches;
  const moving=appearance.motion&&!reduced;
  const channels=[1,3,5].map(i=>parseInt(appearance.color.slice(i,i+2),16));
  const tint=(alpha:number)=>`rgba(${channels.join(',')},${alpha})`;
  function resize(){const w=element!.clientWidth,h=element!.clientHeight,scale=Math.min(devicePixelRatio||1,1.25);if(w===width&&h===height&&element!.width===Math.round(w*scale))return;width=w;height=h;element!.width=Math.round(width*scale);element!.height=Math.round(height*scale);ctx!.setTransform(scale,0,0,scale,0,0);if(!moving)frame=requestAnimationFrame(draw);}
  resize();const observer=new ResizeObserver(resize);observer.observe(element);
  function draw(now:number){
   if(moving)frame=requestAnimationFrame(draw);if(document.hidden||!element!.getClientRects().length||!width||!height||moving&&now-last<40)return;last=now;
   const c=ctx!;const t=moving?now/1000:12;const glow=appearance.glow/100;
   c.fillStyle=`rgb(${channels.map(v=>Math.round(5+v*.035)).join(',')})`;c.fillRect(0,0,width,height);
   const gradient=c.createRadialGradient(width*.42,height*.35,0,width*.42,height*.35,Math.max(width,height)*.8);gradient.addColorStop(0,tint(.05+glow*.16));gradient.addColorStop(1,tint(0));c.fillStyle=gradient;c.fillRect(0,0,width,height);
   for(let i=0;i<42;i++){const x=(i*137.3+Math.sin(t*.13+i)*18+width)%width,y=((i*91.7-t*(3+i%5))%height+height)%height,size=1+i%3;c.fillStyle=tint(.12+glow*.28);c.shadowColor=tint(.5);c.shadowBlur=5*glow;c.fillRect(x,y,size,size);}c.shadowBlur=0;
   const style=appearance.background;
   if(style==='snow'||style==='stars'){
    const count=style==='snow'?75:105;
    for(let i=0;i<count;i++){
     const seed=((i*73+17)%997)/997;
     const x=((i*137.5+Math.sin(t*.14+i)*10)%Math.max(1,width)+width)%width;
     const y=style==='snow'?(seed*height+t*(9+seed*25))%(height+20)-10:((i*193.13)%height);
     const alpha=style==='snow'?.2+seed*.65:.15+seed*.4+(moving?Math.sin(t*.4+i)*.12:0);
     c.fillStyle=style==='snow'?`rgba(245,245,245,${alpha})`:tint(alpha);c.beginPath();c.arc(x,y,style==='snow'?.8+seed*1.7:.5+seed*1.1,0,Math.PI*2);c.fill();
    }
   }else if(style==='waves'||style==='aurora'){
    for(let line=0;line<(style==='aurora'?10:24);line++){
     c.beginPath();for(let x=-10;x<=width+10;x+=10){const y=height*(style==='aurora'?.35:.56)+line*(style==='aurora'?17:8)+Math.sin(x/width*5+t*.23+line*.11)*(height*.075)+Math.cos(x/width*8-t*.15+line*.1)*22;x===-10?c.moveTo(x,y):c.lineTo(x,y);}
     c.strokeStyle=tint(style==='aurora'?.035+glow*.03:.04+glow*.08);c.lineWidth=style==='aurora'?20:1;c.stroke();
    }
   }else if(style==='hexagons'){
    for(let row=-1;row<7;row++)for(let column=-1;column<10;column++){const depth=.45+(row+1)/10,r=35*depth,x=width*.5+(column-4.5)*r*1.8+Math.sin(t*.07+row)*12,y=height*.5+(row-3)*r*1.6; c.beginPath();for(let n=0;n<=6;n++){const angle=n/6*Math.PI*2+t*.025,px=x+Math.cos(angle)*r,py=y+Math.sin(angle)*r*.65;n?c.lineTo(px,py):c.moveTo(px,py);}c.strokeStyle=tint((.04+glow*.1)*depth);c.lineWidth=depth*1.2;c.stroke();}
   }else if(style==='ribbons'){
    for(let line=0;line<12;line++){c.beginPath();for(let i=0;i<=120;i++){const u=i/120,x=u*width,y=height*.5+Math.sin(u*7+t*.1+line*.12)*height*.17+Math.cos(u*3-t*.08)*height*.12+line*6;i?c.lineTo(x,y):c.moveTo(x,y);}c.strokeStyle=tint(.035+glow*.055);c.lineWidth=2;c.stroke();}
   }else if(style==='nebula'){
    for(let i=0;i<7;i++){const x=width*(.5+Math.sin(t*.025+i*1.7)*.4),y=height*(.5+Math.cos(t*.02+i*2.1)*.4),r=Math.max(width,height)*(.16+i*.018),g=c.createRadialGradient(x,y,0,x,y,r);g.addColorStop(0,tint(.025+glow*.035));g.addColorStop(1,tint(0));c.fillStyle=g;c.fillRect(x-r,y-r,r*2,r*2);}
   }else if(style==='prism'){
    const center={x:width*.45,y:height*.45},r=Math.min(width,height)*.34;const points=Array.from({length:12},(_,i)=>{const a=i/12*Math.PI*2+t*.035,z=Math.sin(a*2+t*.025);return{x:center.x+Math.cos(a)*r*(.8+z*.2),y:center.y+Math.sin(a)*r*.65,z};});for(let i=0;i<12;i++)for(let j=i+1;j<12;j++)if((i+j)%3===0){c.beginPath();c.moveTo(points[i].x,points[i].y);c.lineTo(points[j].x,points[j].y);c.strokeStyle=tint((.035+glow*.07)*(1+(points[i].z+points[j].z)*.2));c.lineWidth=1;c.stroke();}
   }else if(style==='grid'){

    c.strokeStyle=tint(.06+glow*.09);c.lineWidth=.7;const offset=moving?(t*5)%45:0;
    for(let x=-height;x<width+height;x+=60){c.beginPath();c.moveTo(width/2,height*.3);c.lineTo(x,height);c.stroke();}
    for(let y=height*.3+offset;y<height;y+=45){c.beginPath();c.moveTo(0,y);c.lineTo(width,y);c.stroke();}
   }else{
    for(let i=0;i<7;i++){c.beginPath();c.ellipse(width*.42,height*.4,width*.24+i*45,height*.18+i*36,Math.sin(t*.03)*.15,0,Math.PI*2);c.strokeStyle=tint(.025+glow*.045);c.lineWidth=1;c.stroke();}
   }
  }
  frame=requestAnimationFrame(draw);return()=>{cancelAnimationFrame(frame);observer.disconnect();};
 },[appearance]);
 return <canvas ref={canvas} className="launcher-background" aria-hidden="true"/>;
}
