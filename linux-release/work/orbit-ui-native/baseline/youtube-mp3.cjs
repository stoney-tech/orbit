const path=require('node:path');const fs=require('node:fs/promises');const {spawn}=require('node:child_process');
module.exports=async function downloadYoutube({url,folder,library,executable}){
 let parsed;try{parsed=new URL(url);}catch{throw Error('Enter a valid YouTube video link.');}
 const host=parsed.hostname.toLowerCase().replace(/^www\./,'');
 if(parsed.protocol!=='https:'||parsed.username||parsed.password||!['youtube.com','m.youtube.com','youtu.be','music.youtube.com'].includes(host))throw Error('Enter an HTTPS YouTube video link.');
 const id=host==='youtu.be'?parsed.pathname.split('/')[1]:parsed.pathname==='/watch'?parsed.searchParams.get('v'):parsed.pathname.match(/^\/(?:shorts|live|embed)\/([^/]+)$/)?.[1];
 if(!id||!/^[a-zA-Z0-9_-]{11}$/.test(id))throw Error('Enter a link to one YouTube video.');
 await fs.mkdir(folder,{recursive:true});const output=path.join(folder,'%(title).180B [%(id)s].%(ext)s');
 const bin=executable||path.join(require('node:os').homedir(),'.local/bin/yt-dlp');
 const selected=executable?bin:await fs.access(bin).then(()=>bin).catch(()=> 'yt-dlp');
 return await new Promise((resolve,reject)=>{
  const args=['--ignore-config','--no-playlist','--no-overwrites','-f','bestaudio/best','--extract-audio','--audio-format','mp3','--audio-quality','0','--print','after_move:filepath','-o',output,'--','https://www.youtube.com/watch?v='+id];
  const child=spawn(selected,args,{stdio:['ignore','pipe','ignore']});let out='',settled=false;
  function done(error,value){if(settled)return;settled=true;error?reject(error):resolve(value);}
  child.stdout.on('data',chunk=>{out+=chunk.toString();if(out.length>16384){child.kill();done(Error('Downloader returned an invalid response.'));}});
  child.on('error',()=>done(Error('yt-dlp is unavailable. Install it and try again.')));
  child.on('close',async code=>{if(code!==0)return done(Error('Download failed. Check the link, network connection, and yt-dlp installation.'));try{const file=out.trim().split(/\r?\n/).pop();const root=await fs.realpath(folder),real=await fs.realpath(file);if(!real.startsWith(root+path.sep)||path.extname(real).toLowerCase()!=='.mp3')throw Error();const imported=await library.importFiles([real]);done(null,{name:path.basename(real),imported});}catch{done(Error('The MP3 could not be added to the music library.'));}});
 });
};
