const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {openWatching}=require('../watching-client.cjs');

const identity={kind:'movie',imdb:'tt9900001',title:'Example',season:0,episode:0};
const old={key:'movie-1',identity,position:20,duration:100,status:'progress',updated:1,revision:4};
const page={epoch:'one',cursor:4,records:[],acknowledgements:[],more:false,reset:false};
const ack={operation:'change',accepted:true};

async function exchange(t,response,queued=true){
 t.mock.timers.enable({apis:['Date','setTimeout'],now:100000});
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'watch-exchange-'));
 const file=path.join(folder,'watching-mirror.json');
 const queue=queued?[{...old,operation:ack.operation,localTime:2}]:[];
 await fs.writeFile(path.join(folder,'watching-device.enc'),'fixture');
 await fs.writeFile(file,JSON.stringify({device:'fixture',epoch:'one',after:4,rows:[old],queue}));
 const calls=[],notifications=[];
 const notified=Promise.withResolvers();
 const client=openWatching({folder,changed:()=>{notifications.push(true);notified.resolve();},safeStorage:{isEncryptionAvailable:()=>true,
  decryptString:()=>JSON.stringify({device:'fixture',token:'a'.repeat(64)})},
  fetchImpl:async (_,options)=>{
   calls.push(JSON.parse(options.body));
   return response instanceof Response?response:Response.json(response);
  }});
 t.after(async()=>{client.close();await fs.rm(folder,{recursive:true,force:true});});
 const status=()=>client.run('status');
 await status();
 // The client notifies after the atomic rename, or after rejecting the page.
 // A healthy empty poll has no changes to persist or announce.
 if(queued||response.more)await notified.promise;
 else await new Promise(resolve=>setImmediate(resolve));
 return {client,calls,status,notifications,stored:async()=>JSON.parse(await fs.readFile(file))};
}

test('malformed reset page preserves cursor, records and queued changes',async t=>{
 const {client,status,stored,notifications}=await exchange(t,{...page,reset:true,cursor:6,acknowledgements:[ack],
  records:[{...old,revision:5,position:35},null]});
 assert.equal((await stored()).after,4);
 assert.deepEqual(client.find(identity),old);
 assert.equal((await status()).pending,1);
 assert.match((await status()).error,/invalid/i);
 assert.equal(notifications.length,1);
});

test('HTTP 200 without progress stops after one exchange',async t=>{
 const {calls,status}=await exchange(t,page);
 assert.equal(calls.length,1);
 assert.equal((await status()).pending,1);
 assert.match((await status()).error,/progress/i);
});

test('stalled exchanges back off even on wake',async t=>{
 const {client,calls}=await exchange(t,page);
 for(const [i,delay] of [5000,10000,20000,40000,80000,120000,120000].entries()){
  t.mock.timers.tick(delay-1);
  client.wake();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(calls.length,i+1);
  t.mock.timers.tick(1);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(calls.length,i+2);
  assert.equal(calls.at(-1).after,4);
  assert.equal(calls.at(-1).changes[0].operation,ack.operation);
 }
});

test('a matching acknowledgement with unchanged cursor drains the queue',async t=>{
 const {status,calls}=await exchange(t,{...page,acknowledgements:[ack]});
 assert.equal((await status()).pending,0);
 assert.equal((await status()).error,'');
 assert.equal(calls.length,1);
});

test('empty idle poll is healthy',async t=>{
 const {status,calls}=await exchange(t,page,false);
 assert.equal((await status()).error,'');
 assert.equal(calls.length,1);
});

test('invalid record fields, unrelated acknowledgements and stalled pagination are rejected',async t=>{
 for(const invalid of [
  {cursor:5,records:[{...old,position:101}]},
  {cursor:5,records:[{...old,revision:1.5}]},
  {cursor:5,records:[{...old,identity:{kind:'movie'}}]},
  {acknowledgements:[{...ack,operation:'other'}]},
  {more:true},
 ]){
  await t.test(JSON.stringify(invalid),async child=>{
   const {status,stored}=await exchange(child,{...page,...invalid},!invalid.more);
   assert.match((await status()).error,/invalid|progress/i);
   assert.equal((await stored()).after,4);
  });
 }
});

const limit=128*1024;
const update=JSON.stringify({...page,cursor:5,records:[{...old,revision:5,position:35}],acknowledgements:[ack]});

for(const [name,size,declared] of [
 ['valid 50 MiB page',50*1024*1024,true],
 ['chunked page without Content-Length',limit*3,false],
]){
 test(name+' cancels the read and keeps the mirror and queue',async t=>{
  // Trailing JSON whitespace keeps the update and acknowledgement valid.
  let sent=0,cancelled=false;
  const stream=new ReadableStream({
   pull(controller){
    if(sent===size)return controller.close();
    const chunk=sent?Buffer.alloc(Math.min(16384,size-sent),32):Buffer.from(update);
    sent+=chunk.length;
    controller.enqueue(chunk);
   },
   cancel(){cancelled=true;},
  },{highWaterMark:0});
  const response=new Response(stream,{headers:declared?{'Content-Length':String(size)}:{'Transfer-Encoding':'chunked'}});
  const {client,status,stored,notifications}=await exchange(t,response);
  assert.match((await status()).error,/sync.*128 KiB/i);
  assert.equal(cancelled,true);
  assert.ok(sent<=limit+16384);
  assert.deepEqual(client.find(identity),old);
  assert.equal((await status()).pending,1);
  assert.deepEqual(await stored(),{device:'fixture',epoch:'one',after:4,rows:[old],queue:[{...old,operation:ack.operation,localTime:2}]});
  assert.equal(notifications.length,1);
 });
}

test('a valid page exactly 128 KiB still applies',async t=>{
 const {status,stored}=await exchange(t,new Response(update.padEnd(limit)));
 assert.equal((await status()).error,'');
 assert.equal((await status()).pending,0);
 assert.equal((await stored()).after,5);
});

test('invalid UTF-8 inside valid JSON cannot advance the cursor or acknowledge a change',async t=>{
 const bytes=Buffer.from(update);
 bytes[bytes.indexOf(identity.title)]=0xff;
 const {client,status,stored}=await exchange(t,new Response(bytes));
 const mirror=await stored();
 assert.equal(mirror.after,4);
 assert.deepEqual(mirror.queue,[{...old,operation:ack.operation,localTime:2}]);
 assert.deepEqual(mirror.rows,[old]);
 assert.deepEqual(client.find(identity),old);
 assert.equal((await status()).pending,1);
 assert.match((await status()).error,/invalid/i);
});

for(const code of [401,403]){
 test('HTTP '+code+' stops sync before reading an oversized body',async t=>{
  let cancelled=false,reads=0;
  const body=new ReadableStream({
   pull(controller){reads++;controller.enqueue(Buffer.alloc(limit+1));},
   cancel(){cancelled=true;},
  },{highWaterMark:0});
  const response=new Response(body,{status:code,headers:code===401?{'Content-Length':String(limit+1)}:{}});
  const {client,status,stored,calls}=await exchange(t,response);
  const state=await status();
  assert.equal(state.enabled,false);
  assert.match(state.error,code===401?/no longer linked/i:/forbidden/i);
  assert.equal(reads,0);
  assert.equal(cancelled,true);
  const mirror=await stored();
  assert.equal(mirror.enabled,false);
  assert.equal(mirror.after,4);
  assert.deepEqual(mirror.queue,[{...old,operation:ack.operation,localTime:2}]);
  t.mock.timers.tick(120000);
  client.wake();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(calls.length,1);
 });
}
