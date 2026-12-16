// Linux desktop Strands preview. Classic remains the default.

/** Strand i follows band i: sub-bass, bass, low-mid, mid, upper-mid, treble. */
export const strandCount=6;
export const strandPoints=220;
export const strandBandEdges=[20,60,250,500,2000,4000,16000] as const;
/** Spatial cycles across the width per band: low bands move broadly, high bands add fine ripple. */
export const strandBandCycles=[1.25,1.9,2.8,4.2,6.4,9.5] as const;
/** Integer multiples of one shared phase keep every strand on the same time base. */
export const strandBandRates=[1,1,2,2,3,4] as const;
export const strandBandAmplitude=[.62,.54,.40,.30,.22,.16] as const;
/** How much of the real waveform's fine detail each strand carries (treble strands are the most jagged). */
export const strandBandJag=[.25,.35,.5,.7,.85,1] as const;

export const strandBaseline=.49;
export const strandAmplitude=.19;          // share of canvas height for the braided waveform
export const strandSpread=.055;            // share of canvas height the strands separate on a bass hit
export const strandRestSpread=.07;         // spread between hits, as a share of strandSpread (near-single line)
export const strandDetail=.10;
/** Share of each strand's own band motion kept between hits (1 = fully independent, 0 = one line). */
export const strandBandFreedom=.28;             // real-waveform detail before soft clipping
export const strandBodyCycles=2.1;
export const strandTwistCycles=2.2;
export const strandPhaseRate=1.15;         // radians/s of the shared time base at rest
export const strandTwistRate=.45;
export const strandTwistBeatRate=2.6;
export const strandIdleAmplitude=.06;

export const strandMaxParticles=1200;
export const strandBurstParticles=130;     // emitted by a full-strength bass hit
export const strandTrickleParticles=80;    // per second at full level
export const strandParticleLifeMin=.8;
export const strandParticleLifeMax=2.3;
export const strandParticleDrag=1.25;

export const strandBeatLowHz=150;
export const strandBeatRatio=1.22;
export const strandBeatFloor=.035;
export const strandBeatRearm=1.06;
export const strandBeatMinGap=.16;
export const strandBeatAttack=.03;
export const strandBeatRelease=.14;
/** Strands open with a smoothstep of the beat envelope between these levels, so they rejoin quickly between dense hits. */
export const strandOpenLow=.28;
export const strandOpenHigh=.7;

export function strandOpen(beat:number):number {
 return Math.min(1,Math.max(0,(beat-strandOpenLow)/(strandOpenHigh-strandOpenLow)))**2*(3-2*Math.min(1,Math.max(0,(beat-strandOpenLow)/(strandOpenHigh-strandOpenLow))));
}
export const strandBeatHold=.06;

/**
 * Bass-hit "thump" (owner's YouTube reference): the whole Strands scene (aurora, strands, particles) scales up around
 * the centre on each detected bass hit and eases back. Peak zoom = strandPulseScale × hit strength (0.035 ≈ 3.5%).
 * Set strandPulseScale to 0 to turn the pulse off. Reduced motion disables it.
 */
export const strandPulseScale=.035;
export const strandPulseAttack=.04;      // seconds
export const strandPulseRelease=.2;      // seconds
/** How much of the pulse comes from hit strength; the rest is a fixed thump. 0 = every hit the same, 1 = fully proportional. */
export const strandPulseStrength=.8;
/** Low-band level (150 Hz low-passed RMS) that counts as a full-strength hit. */
export const strandPulseReference=.45;
/** Weakest detected hit still thumps at least this share of its level. */
export const strandPulseFloor=.25;

/** Pulse level for a detected hit: mostly the low-band level at the hit, partly a fixed thump. */
export function strandPulseLevel(low:number,strength:number):number {
 const level=Math.min(1,Math.max(0,low/strandPulseReference));
 return Math.min(1,Math.max(strandPulseFloor*Math.min(1,strength),(1-strandPulseStrength)+strandPulseStrength*level));
}
/** One step of the pulse envelope: a fixed-length rise (smoothstep over strandPulseAttack) to the hit level, then an exponential fall. */
export function strandPulseStep(pulse:number,from:number,level:number,age:number,dt:number):number {
 if(age<strandPulseAttack){
  const k=Math.min(1,(age+dt)/strandPulseAttack);
  return Math.max(pulse,from+(level-from)*k*k*(3-2*k));
 }
 return pulse*Math.exp(-dt/strandPulseRelease);
}
/** Zoom limit that the background overscan always covers. */
export function strandPulseZoom(pulse:number):number {
 return 1+strandPulseScale*Math.min(1,Math.max(0,pulse));
}

export const strandReducedSpread=.35;

export function strandFollow(dt:number,seconds:number):number {
 return 1-Math.exp(-dt/seconds);
}

/** Per-band normalisation: a slow peak follower so treble is visible next to bass, while silence stays near zero. */
export function strandBandNormal(level:number,peak:number):number {
 return Math.min(1,level/Math.max(.22,peak*.9));
}
