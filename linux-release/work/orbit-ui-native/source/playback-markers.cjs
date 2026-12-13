// One marker controller belongs to one selected file in the current mpv session.
let retryAt=0;
function playbackMarkers(context, run, seek, notify) {
 const lifecycle=new AbortController();
 let markers=[], diagnostics=[], checked=0, remoteChecked=false, generation=0;
 let furthest=0, automaticUsed=false, dispatched=null;
 function active(state){
  if(!state.seekable||state.seeking||!Number.isFinite(state.position)||Math.abs(state.duration*1000-checked)>1000)return null;
  const position=Math.round(state.position*1000);
  return markers.find(item=>position>=item.start&&position<item.end&&item.end<=state.duration*1000-1000)??null;
 }
 function skip(state,kind){
  const item=active(state);
  if(!item||item.kind!==kind||item===dispatched)return false;
  if(item.kind==='intro')automaticUsed=true;
  dispatched=item;
  seek(item.end/1000);
  return true;
 }
 function update(state,chapters){
  if(lifecycle.signal.aborted)return;
  if(Number.isFinite(state.position))furthest=Math.max(furthest,state.position*1000);
  const runtime=Math.round(state.duration*1000);
  if(state.seekable&&Array.isArray(chapters)&&Number.isFinite(runtime)&&runtime>1000&&Math.abs(runtime-checked)>1000){
   checked=runtime;
   markers=[];
   const remote=!remoteChecked&&Date.now()>=retryAt&&state.prefs.episodeMarkers&&!!context.imdb&&Number.isInteger(context.episode);
   if(remote||chapters.length){
    remoteChecked=remoteChecked||remote;
    const revision=++generation;
    const timeline=chapters.slice(0,257).map(row=>({start:Math.round(row.time*1000),title:row.title}));
    const query=online=>run('markers',{context:{...context,runtime,seekable:true},chapters:timeline,remote:online},lifecycle.signal);
    function accept(result){
     if(lifecycle.signal.aborted||revision!==generation||result?.status!=='ready')return;
     markers=Array.isArray(result.markers)?result.markers:[];
     diagnostics=Array.isArray(result.diagnostics)?result.diagnostics:[];
     if(result.retryAfter>0)retryAt=Date.now()+Math.min(result.retryAfter,86400)*1000;
     notify();
    }
    void (async()=>{
     if(timeline.length)accept(await query(false));
     if(remote&&revision===generation&&!lifecycle.signal.aborted&&markers.length<2)accept(await query(true));
    })().catch(()=>{});
   }
  }
  const item=active(state);
  if(!state.seeking&&item!==dispatched)dispatched=null;
  if(item?.kind==='intro'&&item.automatic&&!automaticUsed&&furthest<item.end&&state.prefs.autoSkipIntros&&
     !state.paused&&!state.buffering)skip(state,'intro');
 }
 return {close:()=>lifecycle.abort(),update,skip,snapshot:state=>{
  const item=active(state);
  if(!item||item===dispatched)return null;
  return {kind:item.kind,source:item.source};
 },diagnostics:()=>diagnostics};
}
module.exports={playbackMarkers};
