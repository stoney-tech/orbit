'use client';

import {useEffect,useRef,useState} from 'react';

export type DownloadSong={id:string;title:string};
export type DownloadJob=DownloadSong&{state:'queued'|'working'|'ready'|'error';message:string;trackId?:string};

export async function jsonCall(url:string,signal:AbortSignal,body?:unknown){
 const response=await fetch(url,{signal,...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
 const data=await response.json().catch(()=>({})) as Record<string,unknown>;
 if(!response.ok)throw Error(typeof data.error==='string'?data.error:'The request failed. Try again.');
 return data;
}

async function saveAudio(song:DownloadSong,signal:AbortSignal,progress:(message:string)=>void){
 const created=await jsonCall('/api/youtube-downloads',signal,{videoId:song.id,title:song.title});
 if(created.state==='ready')return String(created.trackId);
 const url='/api/youtube-downloads/'+created.id;
 const deadline=Date.now()+240000;
 for(;;){
  const remote=await jsonCall(url,signal);
  if(remote.state==='ready')return String(remote.trackId);
  if(remote.state==='error'){
   await jsonCall(url,signal,{action:'retry'}).catch(()=>{});
   throw Error(String(remote.error||'YouTube could not provide this audio.'));
  }
  if(remote.state==='downloaded')break;
  if(Date.now()>deadline)throw Error('The download took too long. Retry to check again.');
  progress(typeof remote.message==='string'&&remote.message?remote.message:remote.state==='queued'?'Waiting for the PC…':remote.state==='tagging'?'Adding details and cover art…':'Downloading audio on the PC…');
  await new Promise(resolve=>setTimeout(resolve,1500));
 }
 const prepared=await jsonCall(url,signal,{action:'prepare'});
 if(prepared.state==='ready')return String(prepared.trackId);
 const parts=Number(prepared.parts);
 if(!Number.isSafeInteger(parts)||parts<1||parts>32)throw Error('Unexpected audio size.');
 for(let part=0;part<parts;part++){
  progress('Saving to your music · '+Math.round(part/parts*100)+'%');
  await jsonCall(url,signal,{action:'part',part});
 }
 progress('Saving details and cover art…');
 const completed=await jsonCall(url,signal,{action:'complete'});
 return String(completed.trackId);
}

export function useDownloadQueue(userId:string|undefined,onDownloaded:()=>void){
 const [jobs,setJobs]=useState<Record<string,DownloadJob>>({});
 const current=useRef<{owner:string|undefined;pending:DownloadSong[];jobs:Record<string,DownloadJob>;controller:AbortController;running:boolean}|null>(null);
 useEffect(()=>{
  const queue={owner:userId,pending:[] as DownloadSong[],jobs:{},controller:new AbortController(),running:false};
  current.current=queue;
  setJobs({});
  return ()=>queue.controller.abort();
 },[userId]);

 function enqueue(song:DownloadSong){
  const queue=current.current;
  if(!userId||!queue||queue.owner!==userId)return;
  const prior=queue.jobs[song.id];
  if(prior&&prior.state!=='error')return;
  const update=(item:DownloadSong,state:DownloadJob['state'],message:string,trackId?:string)=>{
   if(queue.controller.signal.aborted)return;
   queue.jobs[item.id]={...item,state,message,trackId};
   setJobs({...queue.jobs});
  };
  queue.pending.push(song);
  update(song,'queued','Queued');
  if(queue.running)return;
  queue.running=true;
  void (async()=>{
   try{
    while(!queue.controller.signal.aborted&&queue.pending.length){
     const item=queue.pending.shift()!;
     update(item,'working','Starting audio download…');
     try{
      const trackId=await saveAudio(item,queue.controller.signal,message=>update(item,'working',message));
      if(queue.controller.signal.aborted)return;
      update(item,'ready','Added to your music',trackId);
      onDownloaded();
     }catch(error){
      update(item,'error',error instanceof Error?error.message:'Download failed.');
     }
    }
   }finally{queue.running=false;}
  })();
 }
 return {jobs:current.current?.owner===userId?jobs:{},enqueue};
}
