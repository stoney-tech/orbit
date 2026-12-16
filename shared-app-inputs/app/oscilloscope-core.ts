// Geometry and response for the approved Oscilloscope. Linux, Android and Fire TV share these values.
// scripts/sync-visualizer-core.cjs generates the Kotlin copy, so keep to numeric constants and single-expression functions.
export const scopePoints=172;
export const scopeWindowSeconds=.014;
export const scopeTriggerShare=.65;
export const scopeInset=.075;
export const scopeBaseline=.49;
export const scopeAmplitude=.22;
export const scopeGridTop=.21;
export const scopeGridBottom=.76;
export const scopeGridColumns=12;
export const scopeGridRows=8;
export const scopeGridAlpha=.12;
export const scopeGridWidth=.7;
export const scopeDefaultThickness=1.6;
export const scopeAgcTarget=.6;
export const scopeAgcFloor=.04;
export const scopeAgcMaxGain=3.0;

export function scopeFrameSeconds(elapsed:number):number {
 return Math.max(0,Math.min(elapsed,.1));
}

export function scopeWindow(rate:number,capacity:number):number {
 return Math.min(capacity,Math.max(2,Math.floor(rate*scopeWindowSeconds+.5)));
}

export function scopeTriggerRange(available:number,window:number):number {
 return Math.min(available,Math.ceil(window*scopeTriggerShare));
}

export function scopeSampleOffset(point:number,window:number):number {
 return Math.floor(point/(scopePoints-1)*(window-1)+.5);
}

export function scopeAttack(dt:number,smoothing:number):number {
 return 1-Math.exp(-dt/(.012+smoothing*.075));
}

export function scopeRelease(dt:number,smoothing:number):number {
 return 1-Math.exp(-dt/(.075+smoothing*.18));
}

/** Automatic gain: the window peak rises quickly and falls over about a second. */
export function scopeAgcRise(dt:number):number {
 return 1-Math.exp(-dt/.05);
}

export function scopeAgcFall(dt:number):number {
 return 1-Math.exp(-dt/1.2);
}

/** Quiet passages are lifted up to three times. Loud material is never attenuated, and silence stays flat. */
export function scopeAgcGain(envelope:number):number {
 return Math.min(scopeAgcMaxGain,Math.max(1,scopeAgcTarget/Math.max(scopeAgcFloor,envelope)));
}

export function scopeTraceAlpha(bass:number,brightness:number):number {
 return Math.min(1,brightness*(.74+bass*.25));
}

export function scopeGlow(bass:number,glow:number):number {
 return glow*(2+bass*5);
}
