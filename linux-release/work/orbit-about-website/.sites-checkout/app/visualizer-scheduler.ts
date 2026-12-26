// One RAF authority for every active visualizer surface. Requests added during a
// paint wait for the next frame; hidden/unmounted surfaces cancel their work.
let raf=0,sequence=0;
let queued=new Map<number,FrameRequestCallback>(),drawing=new Map<number,FrameRequestCallback>();
function paint(now:number){
 raf=0;const old=drawing;drawing=queued;queued=old;queued.clear();
 for(const [id,callback] of drawing){drawing.delete(id);callback(now);}
 if(queued.size&&!raf)raf=requestAnimationFrame(paint);
}
export function requestVisualFrame(callback:FrameRequestCallback){
 const id=++sequence;queued.set(id,callback);if(!raf)raf=requestAnimationFrame(paint);return id;
}
export function cancelVisualFrame(id:number){
 queued.delete(id);drawing.delete(id);
 if(!queued.size&&raf){cancelAnimationFrame(raf);raf=0;}
}
