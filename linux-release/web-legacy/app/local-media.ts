export type LocalMedia={id:string;title:string;artist:string;album:string;duration:number;size:number;mime:string;localUrl?:string;localName?:string;source?:string;removed?:boolean};
const key='orbit-local-media-v1';
export function rememberedLocal(kind:'audio'|'video'):LocalMedia[]{try{return (JSON.parse(localStorage.getItem(key)||'[]') as LocalMedia[]).filter(t=>t.mime.startsWith(kind+'/'));}catch{return [];}}
export function rememberLocal(track:LocalMedia,removed=false){try{const old=JSON.parse(localStorage.getItem(key)||'[]') as LocalMedia[];const {localUrl,...metadata}=track;localStorage.setItem(key,JSON.stringify([...old.filter(t=>t.id!==track.id),{...metadata,removed}]));}catch{}}
export async function readLocal(file:File,kind:'audio'|'video'):Promise<LocalMedia>{
 const bytes=new TextEncoder().encode(`${file.name}:${file.size}:${file.lastModified}`),hash=await crypto.subtle.digest('SHA-256',bytes);const id='local-'+Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('').slice(0,24);
 const track:LocalMedia={id,title:file.name.replace(/\.[^.]+$/,''),artist:'On this device',album:'Local files',duration:0,size:file.size,mime:file.type||kind+'/mp4',localName:file.name,source:'This device',localUrl:URL.createObjectURL(file)};
 if(kind==='audio')try{const {parseBlob}=await import('music-metadata');const metadata=await parseBlob(file,{skipCovers:true});track.title=metadata.common.title||track.title;track.artist=metadata.common.artist||track.artist;track.album=metadata.common.album||track.album;track.duration=metadata.format.duration||0;}catch{}
 rememberLocal(track);return track;
}
