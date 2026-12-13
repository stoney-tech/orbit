const fs=require('node:fs'),path=require('node:path'),{Readable}=require('node:stream'),{pathToFileURL,fileURLToPath}=require('node:url');const {byteRange}=require('./http-media.cjs');
module.exports=({library,resolvePlayback})=>async request=>{
 const url=new URL(request.url),match=/^\/([a-f0-9-]{36})\/(stream|artwork)$/.exec(url.pathname);if(url.hostname!=='media'||!match||!['GET','HEAD'].includes(request.method))return new Response(null,{status:404});
 const row=library.describe(match[1]),file=library.file(match[1]);if(!row||!file||file.missing)return new Response(null,{status:404});
 try{let target;if(match[2]==='artwork'){if(!row.thumbnail?.startsWith('file:'))return new Response(null,{status:404});target=fileURLToPath(row.thumbnail);}else{target=fileURLToPath(await resolvePlayback(pathToFileURL(file.path).href));library.played(file.path);}
 const stat=await fs.promises.stat(target),range=byteRange(request.headers.get('range'),stat.size);if(!range)return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+stat.size}});
 const types={'.mp3':'audio/mpeg','.m4a':'audio/mp4','.flac':'audio/flac','.wav':'audio/wav','.ogg':'audio/ogg','.opus':'audio/ogg','.mp4':'video/mp4','.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.webp':'image/webp'};const headers={'Access-Control-Allow-Origin':'null','Content-Type':types[path.extname(target).toLowerCase()]||'application/octet-stream','Content-Length':String(stat.size?range.end-range.start+1:0),'Accept-Ranges':'bytes','Cache-Control':'no-store'};if(range.partial)headers['Content-Range']=`bytes ${range.start}-${range.end}/${stat.size}`;
 return new Response(request.method==='HEAD'||!stat.size?null:Readable.toWeb(fs.createReadStream(target,{start:range.start,end:range.end})),{status:range.partial?206:200,headers});
 }catch{return new Response(null,{status:404});}
};
