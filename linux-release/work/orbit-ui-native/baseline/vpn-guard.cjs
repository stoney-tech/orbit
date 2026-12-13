const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const run=promisify(execFile);
const message='VPN disconnected or not routing internet traffic. Streaming stopped.';
async function status(){
 try{
  const [route,connections]=await Promise.all([
   run('ip',['-j','-4','route','get','1.1.1.1'],{timeout:1500}),
   run('nmcli',['-t','-f','DEVICE,TYPE','connection','show','--active'],{timeout:1500})
  ]);
  const entry=JSON.parse(route.stdout)[0];
  const connected=connections.stdout.split('\n').some(line=>{const [device,type]=line.split(':');return device===entry.dev&&(type==='wireguard'||type==='vpn');});
  if(!connected||!entry.prefsrc||!entry.dev)return null;
  return {device:entry.dev,address:entry.prefsrc};
 }catch{return null;}
}
function watch(expected,onLost,{interval=1000,check=status}={}){
 let stopped=false,busy=false;
 const timer=setInterval(async()=>{
  if(stopped||busy)return;busy=true;
  const now=await check().catch(()=>null);busy=false;
  if(!stopped&&(!now||now.device!==expected.device||now.address!==expected.address)){stopped=true;clearInterval(timer);onLost();}
 },interval);
 return ()=>{stopped=true;clearInterval(timer);};
}
module.exports={status,watch,message};
