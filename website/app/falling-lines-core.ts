// Geometry and response from the Linux Canvas scene. Android generates the same scalar operations.
export const fallingPoints=172;
export const fallingRows=11;
export const fallingRowInterval=.17;
export const fallingDefaultSpeed=.75;
export const fallingDefaultSmoothing=.46;
export const fallingDefaultThickness=1.15;
export const fallingDefaultGlow=.33;
export const fallingSpacing=.064;
export const fallingInset=.075;
export const fallingTop=.12;
export const fallingAmplitude=.37;
export const fallingAmbientY=.42;
export const fallingAmbientRadius=.76;

export function fallingFrameSeconds(elapsed:number):number {
 return Math.max(0,Math.min(elapsed,.1));
}

export function fallingWindow(rate:number,capacity:number):number {
 return Math.min(capacity,Math.max(2,Math.floor(rate*.014+.5)));
}

export function fallingTriggerRange(available:number,window:number):number {
 return Math.min(available,Math.ceil(window*.65));
}

export function fallingRising(before:number,after:number,zero:number):boolean {
 return before<zero&&after>=zero;
}

export function fallingSampleOffset(point:number,window:number):number {
 return Math.floor(point/(fallingPoints-1)*(window-1)+.5);
}

export function fallingAttack(dt:number,smoothing:number):number {
 return 1-Math.exp(-dt/(.012+smoothing*.075));
}

export function fallingRelease(dt:number,smoothing:number):number {
 return 1-Math.exp(-dt/(.075+smoothing*.18));
}

export function fallingAdvance(dt:number,speed:number):number {
 return dt*speed/fallingRowInterval;
}

export function fallingOpacity(depth:number,bass:number,brightness:number):number {
 return Math.max(0,Math.min(1,(.78-depth*.042+bass*.16)*Math.min(1,.16+depth)*Math.min(1,(fallingRows-depth)/1.6)*brightness));
}

export function fallingGlow(bass:number,glow:number):number {
 return glow*(2+bass*3);
}

export function fallingAmbientAlpha(bass:number,brightness:number):number {
 return Math.min(.34,(.07+bass*.10)*brightness);
}
