// Portable audio feature and perspective constants used by the native and Linux terrain.
export const reactiveSubBassHz = 25;
export const reactiveBassHz = 60;
export const reactiveLowMidHz = 160;
export const reactiveMidHz = 400;
export const reactiveUpperMidHz = 1200;
export const reactiveTrebleHz = 4000;
export const reactiveTopHz = 12000;
export const reactiveSpectrumSize = 48;
export const reactiveHistoryRows = 88;
export const reactiveRowSeconds = .045;
export const reactiveNoise = .0003;
export const reactiveReference = .035;
export const reactiveMinGain = .8;
export const reactiveMaxGain = 42;
export const reactiveMaxAge = .35;
export const reactiveWorldHalfWidth = 4.4;
export const reactiveHorizon = .46;
export const reactiveNearHeight = .54;
export const reactiveDepthFactor = 7;
export const reactiveLowColumns = 64;
export const reactiveLowRows = 32;
export const reactiveBalancedColumns = 112;
export const reactiveBalancedRows = 56;
export const reactiveHighColumns = 176;
export const reactiveHighRows = 88;
export const reactiveSubBassAttack = .040;
export const reactiveSubBassRelease = .360;
export const reactiveBassAttack = .025;
export const reactiveBassRelease = .260;
export const reactiveLowMidAttack = .045;
export const reactiveLowMidRelease = .240;
export const reactiveMidAttack = .035;
export const reactiveMidRelease = .180;
export const reactiveUpperMidAttack = .025;
export const reactiveUpperMidRelease = .150;
export const reactiveTrebleAttack = .015;
export const reactiveTrebleRelease = .110;

export function reactiveFollow(previous: number, target: number, dt: number, tau: number): number {
    return previous + (target - previous) * (1 - Math.exp(-Math.max(0, Math.min(.2, dt)) / tau));
}

export function reactiveAmplitude(linear: number, gain: number): number {
    return Math.max(0, Math.min(1, (linear - reactiveNoise) * gain));
}

export function reactiveDepthScale(depth: number): number {
    return 1 / (1 + depth * reactiveDepthFactor);
}

export function reactiveDisplacement(subBass: number, bass: number, lowMid: number, mid: number, upperMid: number, treble: number, local: number, broadShape: number, shoulderShape: number, detailShape: number): number {
    return .10 * subBass + .065 * bass * (.55 + .45 * broadShape) + .035 * lowMid * (.45 + .55 * shoulderShape) + .075 * mid * local + .025 * upperMid * (.4 + .6 * detailShape) + .012 * treble * local;
}
