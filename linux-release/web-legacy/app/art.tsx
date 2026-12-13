'use client';
import {useState} from 'react';
import artwork from '../data/artwork.json';
type Track={id:string;artist:string;album:string;artwork?:string};
const colors=[65,72,80,85,90,95].map(amount=>`color-mix(in srgb,var(--accent) ${amount}%,#dddddd)`);
export function artFor(track:Track|null|undefined){return track?.artwork||(track&&(artwork as Record<string,string>)[track.id])||undefined;}
export default function Art({seed,track,large=false,spinning=false}:{seed:string;track?:Track|null;large?:boolean;spinning?:boolean}){
 const [failed,setFailed]=useState<string|null>(null),source=artFor(track);const image=source&&source!==failed?source:undefined;
 const color=colors[Array.from(seed).reduce((a,c)=>a+c.charCodeAt(0),0)%colors.length];
 return <div className={`art ${large?'art-large':''} ${spinning?'spinning':''} ${image?'has-artwork':''}`} style={{'--art':color} as React.CSSProperties}>{image&&<img className="album-sleeve" src={image} alt="" loading={large?'eager':'lazy'} onError={()=>setFailed(image)}/>}{(large||!image)&&<div className="record"><div className="record-label">{image&&<img src={image} alt="" loading={large?'eager':'lazy'} onError={()=>setFailed(image)}/>}<span/></div></div>}</div>;
}
