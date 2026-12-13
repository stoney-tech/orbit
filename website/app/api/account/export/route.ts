import {session} from '../../../../lib/accounts';
import {getLibrary} from '../../../../lib/library';
import {GET as audio} from '../../audio/[id]/route';

const encoder=new TextEncoder();
const extensions:Record<string,string>={'audio/mpeg':'mp3','audio/mp4':'m4a','audio/flac':'flac','audio/wav':'wav','audio/ogg':'ogg','audio/aac':'aac','audio/opus':'opus','video/mp4':'mp4','video/webm':'webm','video/quicktime':'mov','video/ogg':'ogv'};

function header(name:string,size:number){
 const bytes=new Uint8Array(512);
 const write=(value:string,offset:number)=>bytes.set(encoder.encode(value),offset);
 write(name,0);
 write('0000644\0',100);
 write('0000000\0',108);
 write('0000000\0',116);
 write(size.toString(8).padStart(11,'0')+'\0',124);
 write('00000000000\0',136);
 write('        ',148);
 write('0',156);
 write('ustar\0'+'00',257);
 write(bytes.reduce((sum,value)=>sum+value,0).toString(8).padStart(6,'0')+'\0 ',148);
 return bytes;
}

export async function GET(request:Request){
 const user=await session(request);
 if(!user)return new Response('Sign in to download your files.',{status:401});
 const tracks=(await getLibrary(request)).filter(track=>track.owner_id===user.id&&track.size>0);
 if(!tracks.length)return new Response('Your account has no cloud files to download.',{status:404});
 async function* archive(){
  for(const [index,track] of tracks.entries()){
   const source=await audio(new Request(request.url,{headers:{Cookie:request.headers.get('Cookie')||''}}),{params:Promise.resolve({id:track.id})});
   if(!source.ok||!source.body)throw Error('A cloud file is unavailable');
   const title=(track.artist+' - '+track.title).replace(/[^a-z0-9 _().-]/gi,'_').slice(0,80);
   const filename=(index+1)+' - '+title+'.'+(extensions[track.mime]||'bin');
   const reader=source.body.getReader();
   try{
    yield header(filename,track.size);
    let remaining=track.size;
    for(;;){
     const part=await reader.read();
     if(part.done)break;
     remaining-=part.value.length;
     yield part.value;
    }
    if(remaining!==0)throw Error('Incomplete cloud file');
   }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
   const padding=(512-track.size%512)%512;
   if(padding)yield new Uint8Array(padding);
  }
  yield new Uint8Array(1024);
 }
 const entries=archive();
 return new Response(new ReadableStream<Uint8Array>({
  async pull(controller){try{const entry=await entries.next();if(entry.done)controller.close();else controller.enqueue(entry.value);}catch(error){controller.error(error);}},
  async cancel(){await entries.return(undefined);}
 }),{headers:{'Content-Type':'application/x-tar','Content-Disposition':'attachment; filename="Orbit cloud files.tar"','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
}
