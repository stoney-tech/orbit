import {env} from 'cloudflare:workers';
import type {Track} from './library';
const CHUNK=8*1024*1024;
export async function streamTrack(request:Request,id:string,track:Track|null){
  const bucket = env.BUCKET;
  if (!track || !bucket) return new Response('Track not found', {status:404});
  let start = 0, end = track.size - 1;
  const range = request.headers.get('Range');
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match || (!match[1] && !match[2])) return new Response(null,{status:416,headers:{'Content-Range':`bytes */${track.size}`}});
    if (!match[1]) start = Math.max(0, track.size - Number(match[2]));
    else { start = Number(match[1]); if (match[2]) end = Math.min(end, Number(match[2])); }
    if (start > end || start >= track.size) return new Response(null,{status:416,headers:{'Content-Range':`bytes */${track.size}`}});
  }
  const headers: Record<string,string> = {'Content-Type':track.mime,'Accept-Ranges':'bytes','Content-Length':String(end-start+1),'Cache-Control':'private, max-age=3600','X-Content-Type-Options':'nosniff'};
  if(track.visibility==='private')headers['Cache-Control']='private, no-store';
  if(new URL(request.url).searchParams.get('download')==='1'){
    const extensions:Record<string,string>={'audio/mpeg':'mp3','audio/mp4':'m4a','audio/flac':'flac','audio/wav':'wav','audio/ogg':'ogg','audio/aac':'aac','video/mp4':'mp4','video/webm':'webm','video/quicktime':'mov','video/ogg':'ogv'};
    const name=`${track.artist} - ${track.title}`.replace(/[\u0000-\u001f\u007f/\\<>:"|?*]/g,'').slice(0,180)+'.'+(extensions[track.mime]||'bin');
    headers['Content-Disposition']=`attachment; filename="download.${extensions[track.mime]||'bin'}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16))}`;
    headers['Cache-Control']='private, no-store';
  }
  if (range) headers['Content-Range'] = `bytes ${start}-${end}/${track.size}`;
  if (request.method === 'HEAD') return new Response(null,{status:range?206:200,headers});
  const first = await bucket.get(`music/${id}/${Math.floor(start/CHUNK)}`,{range:{offset:start%CHUNK,length:Math.min(end-start+1,CHUNK-start%CHUNK)}});
  if (!first) return new Response('This song is still being added. Please try again shortly.',{status:503});
  let position = start;
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = first.body.getReader();
  let aborted = false;
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        while (!aborted) {
          if (!reader) {
            if (position > end) { controller.close(); return; }
            const object = await bucket.get(`music/${id}/${Math.floor(position/CHUNK)}`,{range:{offset:position%CHUNK,length:Math.min(end-position+1,CHUNK-position%CHUNK)}});
            if (!object) throw new Error('Missing audio segment');
            reader = object.body.getReader();
          }
          const result = await reader.read();
          if (aborted) return;
          if (result.done) { reader.releaseLock(); reader=null; continue; }
          position += result.value.byteLength;
          controller.enqueue(result.value);
          return;
        }
      } catch(error) { if (!aborted) controller.error(error); }
    },
    async cancel() { aborted=true; await reader?.cancel(); }
  });
  return new Response(stream,{status:range?206:200,headers});
}
