export const bandColors=['#64ddff','#c49bff','#ffb16d'] as const;
export function splitBands(samples:Uint8Array,sampleRate:number){
 const bands=[new Float32Array(samples.length),new Float32Array(samples.length),new Float32Array(samples.length)];
 const lowAlpha=1-Math.exp(-2*Math.PI*250/sampleRate),highAlpha=1-Math.exp(-2*Math.PI*2000/sampleRate);let low=0,upper=0;
 for(let i=0;i<samples.length;i++){const value=(samples[i]-128)/128;low+=lowAlpha*(value-low);upper+=highAlpha*(value-upper);bands[0][i]=low;bands[1][i]=upper-low;bands[2][i]=value-upper;}
 return bands;
}
