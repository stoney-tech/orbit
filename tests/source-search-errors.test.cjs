const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const http=require('node:http');
const {once}=require('node:events');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const root=path.resolve(__dirname,'../linux-release/work/orbit-ui-native');
const tmp=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'orbit-source-search-'));
after(()=>fs.rmSync(tmp,{recursive:true,force:true}));

for(const [variant,dir] of [['overlay',path.resolve(__dirname,'../linux-overlay')],['release',path.join(root,'source')]]){
  const folder=path.join(tmp,variant);
  fs.mkdirSync(folder);
  for(const file of ['connector-video.cjs','connector-source-offers.cjs','source-quality.cjs','connector-video-match.cjs']){
    fs.copyFileSync(path.join(fs.existsSync(path.join(dir,file))?dir:path.join(root,'baseline'),file),path.join(folder,file));
  }
  fs.symlinkSync(path.join(root,'checkpoint/app.asar.unpacked/norbits'),path.join(folder,'norbits'));
  const {createVideoWorker}=require(path.join(folder,'connector-video.cjs'));
  const {configuredSourceOffers}=require(path.join(folder,'connector-source-offers.cjs'));

  for(const [scenario,expected] of [
    ['unset endpoint','source-configuration'],['empty endpoint','source-configuration'],
    ['job deadline','limits'],['shutdown',null],
    [401,'source-auth'],[403,'source-auth'],['broken XML','source-malformed'],
    ['wrong document','source-malformed'],['timeout','source-timeout'],['empty','not-found'],
  ]) test(variant+' configured search: '+scenario,{timeout:15000},async t=>{
    const searching=Promise.withResolvers();
    const deadline=new AbortController();
    if(scenario==='job deadline'){
      // Replace only the worker's whole-job timer, leaving the indexer timeout intact.
      const timeout=AbortSignal.timeout.bind(AbortSignal);
      t.mock.method(AbortSignal,'timeout',ms=>ms===(4*60*60+90)*1000?deadline.signal:timeout(ms));
    }
    const server=http.createServer((req,res)=>{
      if(scenario==='job deadline'||scenario==='shutdown'){
        searching.resolve();
        return;
      }
      if(scenario==='timeout')return;
      if(typeof scenario==='number')res.writeHead(scenario);
      res.end(scenario==='empty'?'<rss><channel/></rss>':scenario==='wrong document'?'<html/>':'<broken');
    });
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    t.after(()=>{server.closeAllConnections();server.close();});
    const env={HOME:tmp,NORBITS_TORZNAB_URL:'http://127.0.0.1:'+server.address().port};
    if(scenario==='unset endpoint')delete env.NORBITS_TORZNAB_URL;
    if(scenario==='empty endpoint')env.NORBITS_TORZNAB_URL='';
    const job={id:randomUUID(),lookup:{title:'Fixture',year:2026},searchConfiguredSources:true};
    const failure=Promise.withResolvers();
    const messages=[];
    const worker=createVideoWorker({
      transport:{control:async message=>{
        if(message.action==='claim')return {job};
        messages.push(message);
        failure.resolve(message);
      }},
      getToken:randomUUID,
      fetchImpl:async()=>Response.json({success:true,data:[]}),
      findConfiguredOffers:(lookup,signal)=>configuredSourceOffers(lookup,signal,{env}),
    });
    worker.start();
    try {
      if(scenario==='job deadline'||scenario==='shutdown')await searching.promise;
      if(scenario==='job deadline')deadline.abort(new DOMException('Deadline expired','TimeoutError'));
      if(scenario!=='shutdown')await failure.promise;
    } finally {await worker.stop();}
    assert.deepEqual(messages,expected===null?[]:[{action:'fail',id:job.id,reason:expected}]);
  });
}
