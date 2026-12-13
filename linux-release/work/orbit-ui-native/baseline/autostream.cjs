const {execFile}=require('node:child_process');
const path=require('node:path');

module.exports=function createAutoStream(app){
 const controller=new AbortController();
 const script=app.isPackaged
  ?path.join(process.resourcesPath,'app.asar.unpacked','autostream.py')
  :path.join(__dirname,'autostream.py');
 app.once('before-quit',()=>controller.abort());
 return function resolve(request){
  const input=JSON.stringify(request);
  if(!input||Buffer.byteLength(input)>300000)throw Error('AutoStream request is too large');
  return new Promise((resolve,reject)=>{
   const child=execFile('python3',['-I','-B',script],{
    timeout:135000,maxBuffer:512*1024,signal:controller.signal
   },(error,output)=>{
    if(error){
     const message=error.code==='ENOENT'?'Install Python 3 to use AutoStream.':'The AutoStream Python helper did not finish.';
     reject(Error(message));
     return;
    }
    try{
     const result=JSON.parse(output);
     if(result.error)throw Error(result.error);
     if(!Number.isInteger(result.next)||!Array.isArray(result.errors))throw Error('Invalid AutoStream response');
     resolve(result);
    }catch(error){reject(error);}
   });
   child.stdin.on('error',()=>{});
   child.stdin.end(input);
  });
 };
};
