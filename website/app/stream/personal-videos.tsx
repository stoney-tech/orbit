'use client';

import {lazy,Suspense,useEffect,useState} from 'react';
import {Download,Film,Play,Upload} from 'lucide-react';
const Uploader = lazy(() => import('../uploader'));

export type PersonalVideo = {id:string;title:string;size:number;mime:string};
const sizeLabel = (bytes:number) => new Intl.NumberFormat(undefined,{maximumFractionDigits:1,style:'unit',unit:'megabyte'}).format(bytes / 1_000_000);

export function usePersonalVideos(userId?:string) {
 const [stored,setStored] = useState<{userId:string;videos:PersonalVideo[]}>();
 const [loading,setLoading] = useState(false);
 const [error,setError] = useState('');
 const [revision,setRevision] = useState(0);
 useEffect(() => {
  if (!userId) {setStored(undefined);setLoading(false);setError('');return;}
  const controller = new AbortController();
  setLoading(true);
  setError('');
  void fetch('/api/library',{signal:controller.signal}).then(async response => {
   if (!response.ok) throw Error();
   const entries = await response.json() as (PersonalVideo & {owner_id?:string})[];
   if (!controller.signal.aborted) setStored({userId,videos:entries.filter(item => item.owner_id === userId && item.mime.startsWith('video/') &&
    Number.isSafeInteger(item.size) && item.size >= 0 && /^u-[a-f0-9-]{36}$/.test(item.id))});
  }).catch(() => {
   if (!controller.signal.aborted) setError('Could not load your stored videos.');
  }).finally(() => {if (!controller.signal.aborted) setLoading(false);});
  return () => controller.abort();
 },[userId,revision]);
 return {videos:stored && stored.userId === userId ? stored.videos : [],loading,error,refresh:() => setRevision(value => value+1)};
}

export default function PersonalVideos({library, onPlay}:{
 library:ReturnType<typeof usePersonalVideos>; onPlay:(item:PersonalVideo)=>void;
}) {
 const [upload,setUpload] = useState(false);
 const {videos,loading,error,refresh} = library;
 return <section className="glass-panel web-stream-library" aria-label="Personal storage">
  <div className="stream-detail-toolbar">
   <h2>Personal storage</h2>
   <button type="button" onClick={() => setUpload(value => !value)} aria-expanded={upload}><Upload size={18}/>{upload ? 'Close upload' : 'Add a video file'}</button>
  </div>
  {upload && <Suspense fallback={null}><Uploader mode="video" privateOnly embedded onClose={() => setUpload(false)} onComplete={refresh}/></Suspense>}
  {loading && <p role="status">Loading personal storage…</p>}
  {error && <p role="status">{error} <button type="button" onClick={refresh}>Retry</button></p>}
  {!error && !loading && <p>{videos.length.toLocaleString()} {videos.length === 1 ? 'video' : 'videos'} · {sizeLabel(videos.reduce((total,item) => total + item.size,0))} in your video library</p>}
  {!!videos.length && <ul>{videos.map(item => <li key={item.id}>
   <Film size={19} aria-hidden="true"/>
   <span className="web-stream-item-title"><strong>{item.title}</strong><small>{sizeLabel(item.size)}</small></span>
   <button type="button" aria-label={'Play ' + item.title} onClick={() => onPlay(item)}><Play size={18}/></button>
   <a className="button secondary" href={'/api/media/' + item.id} download aria-label={'Download ' + item.title}><Download size={18}/></a>
  </li>)}</ul>}
 </section>;
}
