import {useEffect,useRef,useState,type RefObject} from 'react';
import {torBoxArtworkMatch,type TorBoxFileDescription} from '../../lib/torbox-file-artwork';
import type {StreamTitle} from '../../lib/stream-catalog';

type FileRow = {key:string;filename:string;description:TorBoxFileDescription};
type Artwork = NonNullable<ReturnType<typeof torBoxArtworkMatch>>;
const metadataKey = (file:TorBoxFileDescription) => file.kind && file.title.length >= 2 && file.title.length <= 100 ?
 JSON.stringify([file.kind,file.title.toLowerCase(),file.year ?? 0]) : undefined;

export function useTorBoxFileArtwork(list:RefObject<HTMLUListElement|null>,files:readonly FileRow[],waiting:boolean) {
 const cache = useRef(new Map<string,Artwork|null>());
 const stopped = useRef(false);
 const [artwork,setArtwork] = useState<ReadonlyMap<string,Artwork|null>>(cache.current);
 useEffect(() => {
  if (!list.current || waiting || stopped.current || typeof IntersectionObserver !== 'function') return;
  const controller = new AbortController();
  const {signal} = controller;
  const rows = new Map(files.map(file => [file.key,file]));
  const pending = new Map<string,FileRow>();
  const running = new Set<string>();

  function start() {
   if (signal.aborted || stopped.current) return;
   while (running.size < 2 && pending.size) {
    const [key,file] = pending.entries().next().value!;
    pending.delete(key);
    running.add(key);
    const query = new URLSearchParams({q:file.description.title,kind:file.description.kind!});
    void fetch('/api/stream/catalog?' + query,{
     signal:AbortSignal.any([signal,AbortSignal.timeout(8000)]),
    }).then(async response => {
     if (signal.aborted) return;
     if ([401,409,429].includes(response.status)) stopped.current = true;
     if (!response.ok) return;
     const data = await response.json() as {items?:StreamTitle[]};
     if (signal.aborted || !Array.isArray(data.items)) return;
     const result = torBoxArtworkMatch(file.filename,file.description,data.items);
     const next = new Map(cache.current).set(key,result ?? null);
     if (next.size > 160) next.delete(next.keys().next().value!);
     cache.current = next;
     setArtwork(next);
    }).catch(() => {}).finally(() => {running.delete(key);start();});
   }
  }

  const observer = new IntersectionObserver(entries => {
   for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    observer.unobserve(entry.target);
    const file = rows.get((entry.target as HTMLElement).dataset.torBoxFile ?? '');
    const key = file && metadataKey(file.description);
    if (file && key && !cache.current.has(key) && !running.has(key)) pending.set(key,file);
   }
   start();
  },{rootMargin:'100px'});
  for (const row of list.current.querySelectorAll('[data-tor-box-file]')) observer.observe(row);
  return () => {controller.abort();observer.disconnect();pending.clear();};
 },[files,list,waiting]);

 return (file:TorBoxFileDescription) => {
  const key = metadataKey(file);
  return key ? artwork.get(key) : undefined;
 };
}
