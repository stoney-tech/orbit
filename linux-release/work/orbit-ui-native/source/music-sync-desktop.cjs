const os=require('node:os');
const path=require('node:path');
const fs=require('node:fs/promises');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const {X509Certificate}=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const {DeviceAuthorization}=require('./device-auth.cjs');
const {createMediaServer}=require('./media-server.cjs');
const {musicSyncRoutes}=require('./music-sync-server.cjs');
const {musicSyncYoutube}=require('./music-sync-youtube.cjs');

const exec=promisify(execFile);
const privateAddress=/^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/;
const port=8788;
async function identity(folder){
 const key=path.join(folder,'key.pem'),cert=path.join(folder,'cert.pem');
 try{
  const [keyText,certText]=await Promise.all([fs.readFile(key,'utf8'),fs.readFile(cert,'utf8')]);
  const certificate=new X509Certificate(certText);
  if(Date.parse(certificate.validTo)>Date.now()){
   return {key:keyText,cert:certText,minVersion:'TLSv1.2',fingerprint:certificate.fingerprint256.replace(/:/g,'').toLowerCase()};
  }
 }catch(error){if(error.code!=='ENOENT')throw error;}
 const stage=await fs.mkdtemp(path.join(folder,'tls-'));
 try{
  const stagedKey=path.join(stage,'key.pem'),stagedCert=path.join(stage,'cert.pem');
  await exec('/usr/bin/openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1825','-sha256',
   '-subj','/CN=Orbit Music Sync','-out',stagedCert,'-keyout',stagedKey],{timeout:15000});
  await fs.chmod(stagedKey,0o600);
  await fs.rename(stagedKey,key);
  await fs.rename(stagedCert,cert);
  return await identity(folder);
 }finally{await fs.rm(stage,{force:true,recursive:true});}
}

function musicSyncDesktop({app,library,onDownloaded}){
 const folder=path.join(app.getPath('userData'),'music-sync');
 const configuration=path.join(folder,'enabled');
 const routes=musicSyncRoutes(library,{youtubeJobs:()=>youtube});
 let database,authorization,server,connection,youtube;
 let queued=Promise.resolve();
 let error='';
 const state=()=>({running:!!connection,address:connection?.address||'',error,
  devices:authorization?.devices().map(({id,name})=>({id,name,youtubeDownloads:youtube?.allowed(id)===true}))||[]});
 async function start(){
  if(connection)return;
  const address=Object.values(os.networkInterfaces()).flat().find(row=>row.family==='IPv4'&&!row.internal&&privateAddress.test(row.address))?.address;
  if(!address)throw Error('Connect this computer to a private Wi-Fi or Ethernet network first.');
  await fs.mkdir(folder,{recursive:true,mode:0o700});
  if(!database){
   database=new DatabaseSync(path.join(folder,'devices.sqlite'));
   authorization=new DeviceAuthorization(database);
   const music=app.getPath('music'),videos=app.getPath('videos');
   youtube=musicSyncYoutube({
    database,audioFolder:path.join(music,'Orbit Downloads'),videoFolder:path.join(videos,'Orbit Downloads'),
    createWorker:()=>{
     const {YoutubeLocal}=require('./youtube-local.cjs');
     const downloader=new YoutubeLocal({profile:folder,music,videos,library});
     Object.assign(downloader.config,{auth:false,concurrency:1,music:downloader.defaults.music,video:downloader.defaults.video});
     downloader.onImported=onDownloaded;
     return downloader;
    },
   });
  }
  const tls=await identity(folder);
  const listener=createMediaServer({host:address,port,tls,authorization,musicSync:routes.route});
  await listener.start();
  server=listener;
  connection={host:address,address:'https://'+address+':'+port,pin:tls.fingerprint};
  try{youtube.resume();}catch{error='Music Sync is on. The computer could not restore its YouTube download queue.';}
 }
 async function stop(){
  connection=null;
  authorization&&(authorization.code=null);
  await server?.stop();
  server=null;
 }
 const run=(action,args={})=>{
  const result=queued.then(async()=>{
   try{
    if(action!=='status')error='';
    switch(action){
     case 'status':break;
     case 'enable':await start();await fs.writeFile(configuration,'1',{mode:0o600});break;
     case 'disable':await stop();await fs.unlink(configuration).catch(error=>{if(error.code!=='ENOENT')throw error;});break;
     case 'pair':{
      if(!connection)throw Error('Turn on Music Sync first.');
      const {code,expires}=authorization.start();
      return {...state(),pairing:{expires,code:'orbit-music://pair?'+new URLSearchParams({
       host:connection.host,port:String(port),pin:connection.pin,code
      })}};
     }
     case 'youtube-grant':
      if(!connection||!youtube)throw Error('Turn on Music Sync first.');
      youtube.setGrant(args.deviceId,args.enabled);
      break;
     case 'revoke':
      if(authorization&&authorization.devices().some(device=>device.id===args.deviceId)){
       youtube.setGrant(args.deviceId,false);
       authorization.revoke(args.deviceId);
       server?.revokeDevice(args.deviceId);
      }
      break;
     default:throw Error('Unknown Music Sync action.');
    }
   }catch(problem){
    error=problem.code==='EADDRINUSE'?'Port 8788 is already in use on this computer.':problem.message;
   }
   return state();
  });
  queued=result.catch(()=>{});
  return result;
 };
 queued=fs.access(configuration).then(()=>start()).catch(problem=>{if(problem.code!=='ENOENT')error=problem.message;});
 app.once('before-quit',()=>{youtube?.shutdown();void stop().finally(()=>database?.close());});
 return {run,changed:routes.changed};
}

module.exports={musicSyncDesktop};
