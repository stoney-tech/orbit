const http=require('node:http');
const fs=require('node:fs/promises');
const path=require('node:path');
function createMediaServer({webRoot,port=8787,library,authorization,tls,allowedOrigins=[],host="127.0.0.1",musicSync}={}){
 let server;const active=new Set();
 const root=webRoot&&path.resolve(webRoot);
 return {
 async start(){
  if(server?.listening)return server.address();
  server=(tls?require('node:https'):http).createServer(tls||{},async(req,res)=>{
   const json=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data));};

   try{
   const requestHost=(req.headers.host||'').split(':')[0];
   if(musicSync){
    if(!tls||requestHost!==host||req.headers.origin)return json(403,{message:'Local music sync only.'});
    return await musicSync(req,res,{json,authorization,active});
   }
   if(!['127.0.0.1','localhost'].includes(requestHost))return json(403,{error:{code:'HOST_DENIED',message:'Local host required'}});
   const url=new URL(req.url,'http://localhost');
   const origin=req.headers.origin,originAllowed=!!origin&&allowedOrigins.includes(origin);if(originAllowed){res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin');}if(req.method==='OPTIONS'){if(!originAllowed)return json(403,{error:{code:'ORIGIN_DENIED'}});res.writeHead(204,{'Access-Control-Allow-Methods':'GET,HEAD,POST,PATCH,DELETE','Access-Control-Allow-Headers':'Authorization,Content-Type','Access-Control-Max-Age':'300'});res.end();return;}

   if(await require('./media-api.cjs')(req,res,{json,library,authorization,active,originAllowed}))return;
   if(!['GET','HEAD'].includes(req.method))return json(405,{error:{code:'METHOD_NOT_ALLOWED',message:'Method not allowed'}});
   if(url.pathname==='/api/v1/server/info')return json(200,{name:'Orbit',apiVersion:'1',remoteAccess:false});
   if(url.pathname==='/api/v1/server/status')return json(200,{running:true,scope:'loopback',webInterface:!!root});
   if(url.pathname.startsWith('/api/'))return json(404,{error:{code:'NOT_FOUND',message:'Endpoint not implemented'}});
   if(!root)return json(404,{error:{code:'WEB_DISABLED',message:'Web interface disabled'}});
   try{
    const relative=decodeURIComponent(url.pathname)==='/'?'index.html':decodeURIComponent(url.pathname).replace(/^\/+/, '');
    const file=await fs.realpath(path.resolve(root,relative));const realRoot=await fs.realpath(root);
    if(!file.startsWith(realRoot+path.sep))return json(403,{error:{code:'FORBIDDEN',message:'Path not allowed'}});
    const body=await fs.readFile(file);const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.json':'application/json'};
    res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream','X-Content-Type-Options':'nosniff','Content-Length':body.length});res.end(req.method==='HEAD'?undefined:body);
   }catch{return json(404,{error:{code:'NOT_FOUND',message:'Resource not found'}});}
   }catch{if(!res.headersSent)return json(400,{error:{code:'INVALID_REQUEST',message:'Request could not be processed'}});res.destroy();}
  });
  server.requestTimeout=15000;server.headersTimeout=10000;
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,host,resolve);});return server.address();
 },
 streams(){return [...active].filter(e=>e.kind!=='events').map(({deviceId,started,bytes})=>({deviceId,started,bytes}));},
 revokeDevice(id){for(const entry of active)if(entry.deviceId===id)entry.res.destroy();},
 async stop(){for(const entry of active)entry.res.destroy();if(server?.listening)await new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve()));server=undefined;}
 };
}
module.exports={createMediaServer};
