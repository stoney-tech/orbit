const {spawn}=require('node:child_process');
const fs=require('node:fs/promises');
const path=require('node:path');
module.exports=async function searchYoutube({query,signal,executable}){
 query=String(query||'').trim();if(query.length<2)return [];if(query.length>200)throw Error('Keep your search under 200 characters.');
 const local=path.join(require('node:os').homedir(),'.local/bin/yt-dlp');
 const bin=executable||await fs.access(local).then(()=>local).catch(()=>'yt-dlp');
 if(signal?.aborted)return [];
 return await new Promise((resolve,reject)=>{
  const target=/^https:\/\//i.test(query)?query:'ytsearch8:'+query;
  if(target===query){let url;try{url=new URL(query);}catch{reject(Error('Enter a YouTube link or a song name.'));return;}if(!['youtube.com','www.youtube.com','m.youtube.com','music.youtube.com','youtu.be'].includes(url.hostname)||url.username||url.password){reject(Error('Enter a YouTube link or a song name.'));return;}}
  const child=spawn(bin,['--ignore-config','--flat-playlist','--dump-single-json','--skip-download','--no-playlist','--playlist-end','8','--socket-timeout','8','--retries','0','--',target],{stdio:['ignore','pipe','ignore']});
  let output='',done=false;
  const finish=(error,value)=>{if(done)return;done=true;clearTimeout(timer);signal?.removeEventListener('abort',cancel);error?reject(error):resolve(value);};
  const cancel=()=>{child.kill('SIGTERM');finish(null,[]);};
  const timer=setTimeout(()=>{child.kill('SIGTERM');finish(Error('YouTube search timed out. Try again.'));},20000);
  signal?.addEventListener('abort',cancel,{once:true});
  child.on('error',()=>finish(Error('YouTube search needs yt-dlp installed.')));
  child.stdout.on('data',chunk=>{output+=chunk.toString();if(output.length>2*1024*1024){child.kill();finish(Error('YouTube search response was too large.'));}});
  child.on('close',code=>{if(done)return;if(code!==0)return finish(Error('Could not search YouTube. Check your connection and try again.'));try{
   const data=JSON.parse(output),seen=new Set();const entries=Array.isArray(data.entries)?data.entries:[data];
   const results=entries.filter(item=>item&&/^[a-zA-Z0-9_-]{11}$/.test(item.id)&&!seen.has(item.id)&&seen.add(item.id)).slice(0,8).map(item=>({id:item.id,title:String(item.title||'Untitled video').slice(0,300),artist:String(item.channel||item.uploader||'YouTube').slice(0,200),duration:Number.isFinite(item.duration)&&item.duration>0?item.duration:0,thumbnail:'https://i.ytimg.com/vi/'+item.id+'/mqdefault.jpg',url:'https://www.youtube.com/watch?v='+item.id}));
   finish(null,results);
  }catch{finish(Error('YouTube returned an invalid search response.'));}});
 });
};
