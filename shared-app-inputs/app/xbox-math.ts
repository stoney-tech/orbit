// The public Xbox scene and native GLES adapter use these same inputs.
export const xboxWaveSize=512;
export const xboxFftSize=1024;
export const xboxFftSmoothing=.85;
export const xboxMinDecibels=-100;
export const xboxMaxDecibels=-30;

export function xboxAttack(dt:number):number {
 return 1-Math.exp(-dt/.08);
}

export function xboxRelease(dt:number):number {
 return 1-Math.exp(-dt/.29);
}

export function xboxBass(bass:number,sensitivity:number):number {
 return Math.min(1,bass*sensitivity);
}

export function xboxLevel(mids:number,treble:number,rms:number,sensitivity:number):number {
 return Math.min(1,(mids*.62+treble*.18+rms*.5)*sensitivity);
}

export function xboxBeat(bass:number):number {
 return bass*.42;
}

export function xboxAdvance(dt:number,level:number,speed:number):number {
 return dt*(.43+level*.32)*speed;
}

export function xboxWaveByte(sample:number,sensitivity:number):number {
 return Math.max(0,Math.min(255,128+(sample-128)*sensitivity));
}

export function xboxDelta(seconds:number):number {
 return Math.min(.08,seconds);
}

export function xboxBalancedScale(dpr:number,area:number):number {
 return Math.min(dpr,1.5,Math.sqrt(1850000/area));
}

export function xboxHighScale(dpr:number,area:number):number {
 return Math.min(dpr,2.2,Math.sqrt(4000000/area));
}

export function xboxBassEnd(binCount:number,hertzPerBin:number):number {
 return Math.min(binCount-2,Math.max(2,Math.ceil(250/hertzPerBin)));
}

export function xboxMidsEnd(binCount:number,hertzPerBin:number,bassEnd:number):number {
 return Math.max(bassEnd+1,Math.min(binCount-1,Math.ceil(2000/hertzPerBin)));
}
