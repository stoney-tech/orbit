export type SearchResult={id:string;title:string;source:string;quality:string;url:string;downloadUrl?:string;kind?:'song'|'album'};
type Node={videoRenderer?:{videoId?:string;title?:Text;ownerText?:Text;shortBylineText?:Text};[key:string]:unknown};
type Text={simpleText?:string;runs?:{text:string}[]};
const label=(t?:Text)=>t?.simpleText||t?.runs?.map(r=>r.text).join('')||'';
export function youtubeResults(html:string,kind:'song'|'album'='song',playlist=false):SearchResult[]{
 const marker=/(?:var\s+ytInitialData|window\["ytInitialData"\])\s*=\s*/.exec(html);if(!marker)throw Error('YouTube search is temporarily unavailable.');const start=html.indexOf('{',marker.index+marker[0].length);if(start<0)throw Error('YouTube search is temporarily unavailable.');let quoted=false,escaped=false,depth=0,end=-1;
 for(let i=start;i<html.length;i++){const c=html[i];if(quoted){if(escaped)escaped=false;else if(c==='\\')escaped=true;else if(c==='"')quoted=false;}else if(c==='"')quoted=true;else if(c==='{')depth++;else if(c==='}'&&--depth===0){end=i+1;break;}}
 if(end<0)throw Error('YouTube search is temporarily unavailable.');const data=JSON.parse(html.slice(start,end));const results=new Map<string,SearchResult>();
 function walk(value:unknown){if(!value||typeof value!=='object')return;if(Array.isArray(value)){for(const child of value)walk(child);return;}const node=value as Node,video=node.videoRenderer||(node.playlistVideoRenderer as Node['videoRenderer']);if(kind==='song'&&video&&/^[\w-]{11}$/.test(video.videoId||'')){const id=video.videoId!;results.set(id,{id,title:label(video.title),source:'YouTube · '+label(video.ownerText||video.shortBylineText),quality:'Provider stream · quality varies',url:'https://www.youtube.com/watch?v='+id});}const videoLockup=node.lockupViewModel as {contentId?:string;contentType?:string;metadata?:{lockupMetadataViewModel?:{title?:{content?:string}}}}|undefined;
 if(kind==='song'&&videoLockup?.contentType==='LOCKUP_CONTENT_TYPE_VIDEO'&&/^[a-zA-Z0-9_-]{11}$/.test(videoLockup.contentId||'')){
  const id=videoLockup.contentId!;
  results.set(id,{id,title:videoLockup.metadata?.lockupMetadataViewModel?.title?.content||'',source:'YouTube',quality:'Original AAC/M4A · audio only',url:'https://www.youtube.com/watch?v='+id});
 }
 if(kind==='album'){
 const playlist=node.playlistRenderer as {playlistId?:string;title?:Text;shortBylineText?:Text}|undefined;
 if(playlist&&/^[a-zA-Z0-9_-]{10,120}$/.test(playlist.playlistId||'')){
  const id=playlist.playlistId!;
  results.set(id,{id,title:label(playlist.title),source:'YouTube · '+label(playlist.shortBylineText),quality:'Album / playlist',url:'https://www.youtube.com/playlist?list='+id,kind:'album'});
 }
 const lockup=node.lockupViewModel as {contentId?:string;contentType?:string;metadata?:{lockupMetadataViewModel?:{title?:{content?:string}}}}|undefined;
 if(lockup?.contentType==='LOCKUP_CONTENT_TYPE_PLAYLIST'&&/^[a-zA-Z0-9_-]{10,120}$/.test(lockup.contentId||'')){
  const id=lockup.contentId!;
  results.set(id,{id,title:lockup.metadata?.lockupMetadataViewModel?.title?.content||'',source:'YouTube',quality:'Album / playlist',url:'https://www.youtube.com/playlist?list='+id,kind:'album'});
 }
}for(const child of Object.values(node))walk(child);}
 walk(playlist?data.contents:data);return [...results.values()].filter(t=>t.title).slice(0,kind==='album'?8:100);
}
export async function publicText(url:string,limit=4*1024*1024){const response=await fetch(url,{headers:{'Accept-Language':'en-US,en;q=0.9'},signal:AbortSignal.timeout(20000)});if(!response.ok)throw Error('The service is temporarily unavailable. Try again later.');const reader=response.body?.getReader();if(!reader)throw Error('The service returned no results.');let bytes=0;const parts:Uint8Array[]=[];try{for(;;){const next=await reader.read();if(next.done)break;bytes+=next.value.length;if(bytes>limit)throw Error('The search response was too large. Try a more specific title.');parts.push(next.value);}}finally{await reader.cancel().catch(()=>{});}const all=new Uint8Array(bytes);let at=0;for(const part of parts){all.set(part,at);at+=part.length;}return new TextDecoder().decode(all);}
