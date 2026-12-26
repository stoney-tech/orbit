// A one-shot, silent analysis branch reports the decoded channel layout.
class OrbitChannelTopology extends AudioWorkletProcessor {
 process(inputs) {
  const count=inputs[0]?.length??0;
  if(!count)return true;
  this.port.postMessage(count);
  return false;
 }
}
registerProcessor('orbit-channel-topology',OrbitChannelTopology);
