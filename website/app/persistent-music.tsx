'use client';

import {createContext,lazy,Suspense,useContext,useEffect,useState,type ReactNode} from 'react';
import {usePathname,useRouter} from 'next/navigation';
import type {Track} from '../lib/library';

const Music=lazy(()=>import('./music-runtime'));
const MusicData=createContext<(tracks:Track[])=>void>(()=>{});

export function MusicRouteData({tracks}:{tracks:Track[]}) {
 const register=useContext(MusicData);
 useEffect(()=>register(tracks),[register,tracks]);
 return null;
}

/** Keep the music session alive across client-side Music, Stream and Settings navigation. */
export default function PersistentMusic({children}:{children:ReactNode}) {
 const music=usePathname()==='/music';
 const router=useRouter();
 const [tracks,setTracks]=useState<Track[]|null>(null);
 const pending=<p className="orbit-music-loading" role="status">Loading your music…</p>;
 return <MusicData.Provider value={setTracks}>
  {children}
  {music&&!tracks&&pending}
  {tracks&&<div data-orbit-music-workspace hidden={!music}>
   <Suspense fallback={pending}>
    <Music tracks={tracks} visible={music} onStream={()=>router.push('/stream')} onSettings={()=>router.push('/settings')}/>
   </Suspense>
  </div>}
 </MusicData.Provider>;
}
