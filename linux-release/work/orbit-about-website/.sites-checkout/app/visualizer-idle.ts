/** Three seconds below the quiet threshold, with a separate wake threshold. */
export class VisualizerIdle {
 private quietSince:number|null=null;
 private pcm=new Float32Array(0);

 update(now:number,rms:number){
  if(rms>=.003||(this.quietSince===null&&rms>.001)){
   this.quietSince=null;
   return false;
  }
  this.quietSince??=now;
  return now-this.quietSince>=3000;
 }

 // Byte waveform rounding hides very quiet passages. Read float PCM only near silence
 // or on a parked poll, where no FFT or canvas repaint is needed.
 energy(node:AnalyserNode){
  if(this.pcm.length!==node.fftSize)this.pcm=new Float32Array(node.fftSize);
  node.getFloatTimeDomainData(this.pcm);
  let power=0;
  for(let i=0;i<this.pcm.length;i++)power+=this.pcm[i]*this.pcm[i];
  return Math.sqrt(power/this.pcm.length);
 }
}

// The ambient light and every visible canvas follow the same playback source.
// Replacing the analyser starts a fresh quiet window without retaining the old node.
const gates=new WeakMap<AnalyserNode,VisualizerIdle>();
export function idleFor(analyser:AnalyserNode){
 let gate=gates.get(analyser);
 if(!gate){
  gate=new VisualizerIdle();
  gates.set(analyser,gate);
 }
 return gate;
}
