'use client';
import {useEffect,useRef,useState} from 'react';
import {Upload,Music2,X,Check,AlertCircle,FolderOpen,RotateCcw} from 'lucide-react';
type Pending={key:string;file:File;title:string;artist:string;album:string;albumArtist?:string;trackNumber?:number;discNumber?:number;duration:number;mime:string;status:string;progress:number;error?:string;fingerprint?:string;cover?:Blob;existingPublic?:boolean};
const CHUNK=8*1024*1024;
const mimeTypes:Record<string,string>={mp3:'audio/mpeg',m4a:'audio/mp4',mp4:'audio/mp4',aac:'audio/aac',flac:'audio/flac',wav:'audio/wav',ogg:'audio/ogg',opus:'audio/ogg'};
const hex=(value:ArrayBuffer)=>Array.from(new Uint8Array(value),v=>v.toString(16).padStart(2,'0')).join('');
async function digest(value:BufferSource){return hex(await crypto.subtle.digest('SHA-256',value));}
async function call(url:string,options?:RequestInit){
 let response:Response|undefined;
 for(let attempt=0;attempt<3;attempt++){
  try{response=await fetch(url,{...options,redirect:'error',signal:options?.signal?AbortSignal.any([options.signal,AbortSignal.timeout(120000)]):AbortSignal.timeout(120000)});if(response.status<500&&response.status!==429)return response;await response.body?.cancel();}catch(error){if(options?.signal?.aborted||attempt===2)throw error;}
  await new Promise(r=>setTimeout(r,(attempt+1)*1000));
 }
 throw new Error('Connection interrupted. Tap Retry to resume.');
}
export default function Uploader({onBusyChange,initialFiles,onClose,onComplete,mode='audio',embedded=false,autoUpload=false,privateOnly=false}:{onBusyChange?:(busy:boolean)=>void;initialFiles?:File[];onClose:()=>void;onComplete:()=>void;mode?:'audio'|'video';embedded?:boolean;autoUpload?:boolean;privateOnly?:boolean}){
 const lifecycle=useRef(new AbortController());
 const seeded=useRef(false);
 useEffect(()=>{if(lifecycle.current.signal.aborted)lifecycle.current=new AbortController();return()=>lifecycle.current.abort();},[]);
 async function safeCall(url:string,options?:RequestInit){if(lifecycle.current.signal.aborted)throw new DOMException('Import closed','AbortError');return call(url,{...options,signal:lifecycle.current.signal});}
 const input=useRef<HTMLInputElement>(null);
 const uploadLock=useRef(false);

 const [items,setItems]=useState<Pending[]>([]);
 const [parsing,setParsing]=useState(false);
 const [uploading,setUploading]=useState(false);
 const [drag,setDrag]=useState(false);
 const [notice,setNotice]=useState('');
 const patch=(key:string,value:Partial<Pending>)=>setItems(previous=>previous.map(t=>t.key===key?{...t,...value}:t));
 async function addFiles(files:File[]){
  if(uploading||parsing)return;
  setParsing(true);setNotice('');
  let parseBlob:typeof import('music-metadata')['parseBlob'];
  try{({parseBlob}=await import('music-metadata'));}catch{setParsing(false);setNotice('Could not load the song reader. Check your connection and choose the files again.');return;}
  const added:Pending[]=[];const rejected:string[]=[];
  for(const file of files){
   const ext=file.name.split('.').pop()?.toLowerCase()||'';
   const videoTypes:Record<string,string>={mp4:'video/mp4',m4v:'video/mp4',mov:'video/quicktime',webm:'video/webm',ogv:'video/ogg'};
   const mime=mode==='video'?videoTypes[ext]:file.type.startsWith('video/')&&ext!=='mp4'?undefined:mimeTypes[ext];
   if(!mime||!file.size||file.size>256*1024*1024){rejected.push(`${file.name}: ${!mime?'unsupported format':!file.size?'empty file':'over 256 MB'}`);continue;}
   if(items.some(t=>t.file.name===file.name&&t.file.size===file.size)||added.some(t=>t.file.name===file.name&&t.file.size===file.size))continue;
   let title=file.name.replace(/\.[^.]+$/,'').replace(/^yt5s\.com - /,'').replace(/ \(\d+ kbps\)$/,'');
   let artist=mode==='video'?'Videos':'Unknown Artist',album=mode==='video'?'Video library':'Unknown Album',duration=0,cover:Blob|undefined,albumArtist='',trackNumber=0,discNumber=0;
   const folder=(file.webkitRelativePath||'').split('/').filter(Boolean);
   if(folder.length>=3){artist=folder[folder.length-3];album=folder[folder.length-2];}
   const split=title.split(' - ');if(split.length>=2){if(artist==='Unknown Artist')artist=split.shift()!;title=split.join(' - ');}
   try{
    const metadata=await parseBlob(file,{skipCovers:mode==='video',duration:false});
    const tags=metadata.common;
    albumArtist=tags.albumartist||'';trackNumber=tags.track.no||0;discNumber=tags.disk.no||0;
    title=tags.title?.trim()||title;artist=tags.artist?.trim()||tags.albumartist?.trim()||artist;album=tags.album?.trim()||album;
    duration=metadata.format.duration||0;
    const picture=metadata.common.picture?.[0];
    if(picture&&mode==='audio')try{
     const image=new Image(),url=URL.createObjectURL(new Blob([new Uint8Array(picture.data).buffer],{type:picture.format}));
     try{image.src=url;await image.decode();const canvas=document.createElement('canvas'),scale=Math.min(1,600/Math.max(image.naturalWidth,image.naturalHeight));canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));canvas.getContext('2d')!.drawImage(image,0,0,canvas.width,canvas.height);cover=await new Promise(resolve=>canvas.toBlob(blob=>resolve(blob||undefined),'image/jpeg',.82));}finally{URL.revokeObjectURL(url);}
    }catch{}

   }catch{/* Untagged files can still be named and organized before uploading. */}
   added.push({key:crypto.randomUUID(),file,title,artist,album,albumArtist,trackNumber,discNumber,duration,mime,cover,status:'ready',progress:0});
  }
  setItems(previous=>[...previous,...added]);setParsing(false);
  if(rejected.length)setNotice(rejected.join('\n'));
 }
 async function upload(){
  if(uploadLock.current)return;
  uploadLock.current=true;
  try{
  setUploading(true);setNotice('Keep this screen open until your uploads finish.');
  for(const item of items){
   if(item.status==='done'||item.status==='duplicate')continue;
   patch(item.key,{status:'hashing',progress:0,error:undefined});
   try{
    const hashes:string[]=[];
    for(let part=0;part<Math.ceil(item.file.size/CHUNK);part++)hashes.push(await digest(await item.file.slice(part*CHUNK,Math.min(item.file.size,(part+1)*CHUNK)).arrayBuffer()));
    // A stable digest of bounded chunks identifies repeats without loading a large file into phone memory.
    const fingerprint=await digest(new TextEncoder().encode(`${item.file.size}:${hashes.join(':')}`));
    const response=await safeCall('/api/import',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:item.title,artist:item.artist,album:item.album,albumArtist:item.albumArtist,trackNumber:item.trackNumber,discNumber:item.discNumber,duration:item.duration,size:item.file.size,mime:item.mime,fingerprint,visibility:mode==='audio'?'public':'private'})});
    const created=await response.json() as {id:string;complete:boolean;error?:string;visibility?:string};if(!response.ok)throw new Error(created.error||'Could not prepare this upload.');
    if(created.complete){patch(item.key,{status:'duplicate',progress:100,existingPublic:created.visibility==='public'});continue;}
    patch(item.key,{status:'uploading',existingPublic:created.visibility==='public'});
    for(let part=0;part<hashes.length;part++){
     const url=`/api/upload/${created.id}/${part}`;
     const exists=await safeCall(url,{method:'HEAD'});
     if(exists.status!==200){
      if(exists.status!==404)throw new Error('Your sign-in expired. Sign in again to resume your upload.');
      const chunk=item.file.slice(part*CHUNK,Math.min(item.file.size,(part+1)*CHUNK));
      const result=await safeCall(url,{method:'PUT',headers:{'Content-Type':'application/octet-stream'},body:chunk});
      if(result.status!==204)throw new Error('Upload interrupted. Tap Retry to resume.');
     }
     patch(item.key,{progress:Math.round((part+1)/hashes.length*100)});
    }
    if(item.cover){const artwork=await safeCall('/api/artwork/'+created.id,{method:'PUT',headers:{'Content-Type':'image/jpeg'},body:item.cover});if(!artwork.ok)throw Error('Artwork upload interrupted. Tap Retry to finish.');}
    const complete=await safeCall(`/api/import/${created.id}/complete`,{method:'POST'});const result=await complete.json() as {error?:string};
    if(!complete.ok)throw new Error(result.error||'Could not finish this upload.');
    patch(item.key,{status:'done',progress:100});onComplete();
   }catch(error){patch(item.key,{status:'error',error:error instanceof Error?error.message:'Could not upload. Tap Retry.'});}
  }
  setUploading(false);setNotice(mode==='video'?'Finished this batch. Your videos are in Media; any interrupted files can be retried below.':'Finished this batch. Completed songs are in your library; any interrupted files can be retried below.');onComplete();
  }finally{uploadLock.current=false;setUploading(false);}
 }
 useEffect(()=>{if(initialFiles?.length&&!seeded.current){seeded.current=true;void addFiles(initialFiles);}},[initialFiles]);
 useEffect(()=>{if(autoUpload&&!parsing&&!uploading&&items.some(item=>item.status==='ready'))void upload();},[autoUpload,parsing,uploading,items]);
 useEffect(()=>{onBusyChange?.(uploading||parsing);return()=>onBusyChange?.(false);},[uploading,parsing,onBusyChange]);
 const pending=items.filter(t=>t.status!=='done'&&t.status!=='duplicate');
 return <div className={embedded?'embedded-upload':'overlay upload-overlay'}><section className="dialog upload-dialog upload-flow" role={embedded?'region':'dialog'} aria-modal={embedded?undefined:true} aria-label={mode==='video'?'Upload videos':'Upload music'}><div className="dialog-heading upload-heading"><div><h2>{mode==='video'?'Add your videos':'Add your music'}</h2></div><button className="icon-button" aria-label="Close uploads" disabled={uploading||parsing} onClick={onClose}><X/></button></div><div className="upload-body"><p className="muted">{autoUpload?'Choose your downloaded audio files. Orbit reads their tags, organizes them, and starts uploading automatically. Keep this screen open until the uploads finish.':mode==='video'?'Choose videos, check their titles, then add them to Media.':'Song tags fill in the artist, album, and title. Check the details below, then add them to your collection.'}</p><input ref={input} className="file-input" type="file" multiple accept={mode==='video'?'.mp4,.m4v,.mov,.webm,.ogv,video/*':'.mp3,.m4a,.mp4,.aac,.flac,.wav,.ogg,.opus,audio/*'} onChange={e=>{addFiles(Array.from(e.target.files||[]));e.target.value='';}}/><button className={drag?'upload-drop dragging':'upload-drop'} disabled={uploading||parsing} onClick={()=>input.current?.click()} onDragOver={e=>{e.preventDefault();setDrag(true);}} onDragLeave={()=>setDrag(false)} onDrop={e=>{e.preventDefault();setDrag(false);addFiles(Array.from(e.dataTransfer.files));}}><Upload size={29}/><strong>{parsing?'Reading your song details…':mode==='video'?'Choose video files':'Choose music files'}</strong><span>or drop them here · multiple files welcome</span><small>{mode==='video'?'MP4, M4V, MOV, WebM, OGV · up to 256 MB each':'MP3, M4A, MP4 audio, AAC, FLAC, WAV, OGG · up to 256 MB each'}</small></button>
  {notice&&<p className="upload-notice" role="status">{notice}</p>}
  <div className="upload-items">{items.map(item=><div className={`upload-item ${item.status}`} key={item.key}><div className="upload-item-header"><Music2 size={17}/><strong>{item.file.name}</strong><small>{(item.file.size/1024/1024).toFixed(1)} MB</small>{!uploading&&item.status!=='done'&&item.status!=='duplicate'&&<button className="icon-button" aria-label={`Remove ${item.file.name}`} onClick={()=>setItems(previous=>previous.filter(t=>t.key!==item.key))}><X size={16}/></button>}</div><div className="upload-fields"><label>Title<input aria-label={`Title for ${item.file.name}`} value={item.title} disabled={uploading||item.status==='done'||item.status==='duplicate'} onChange={e=>patch(item.key,{title:e.target.value})}/></label><label>Artist<input aria-label={`Artist for ${item.file.name}`} value={item.artist} disabled={uploading||item.status==='done'||item.status==='duplicate'} onChange={e=>patch(item.key,{artist:e.target.value})}/></label><label>Album<input aria-label={`Album for ${item.file.name}`} value={item.album} disabled={uploading||item.status==='done'||item.status==='duplicate'} onChange={e=>patch(item.key,{album:e.target.value})}/></label></div><div className="upload-state">{item.status==='done'||item.status==='duplicate'?<><Check size={14}/>{privateOnly&&item.existingPublic?'Already in your library · currently public.':item.status==='duplicate'?'Already in your uploaded collection':'Added to library'}</>:item.status==='error'?<><AlertCircle size={14}/>{item.error}</>:item.status==='hashing'?<>Preparing file…</>:item.status==='uploading'?<>Uploading · {item.progress}%</>:<>Will appear under {item.artist} / {item.album}</>}</div>{item.status==='uploading'&&<progress aria-label={`Uploading ${item.title}`} max="100" value={item.progress}/>}</div>)}</div>
  <p className="upload-footnote">{mode==='audio'?'New music uploads are public and listed under your username. ':''}Account limit: 10 GB or 5,000 files.</p></div>
  {items.length>0&&<div className="upload-footer"><span>{items.filter(t=>t.status==='done'||t.status==='duplicate').length} of {items.length} added</span><button className="button primary" disabled={uploading||parsing||!pending.length} onClick={upload}>{uploading?<><Upload size={15}/>Uploading…</>:pending.some(t=>t.status==='error')?<><RotateCcw size={15}/>Retry remaining</>:<><FolderOpen size={16}/>Add {pending.length||''} {mode==='video'?(pending.length===1?'video':'videos'):(pending.length===1?'song':'songs')}</>}</button>{!pending.length&&items.length>0&&<button className="button secondary" onClick={onClose}>{autoUpload?'Done':'View library'}</button>}</div>}</section></div>;
}
