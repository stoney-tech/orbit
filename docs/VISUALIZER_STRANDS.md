# Strands on Linux desktop

Choose **Visualizer → Oscilloscope → Strands (preview)**. Classic remains the default. The website is maintained in its own private repository. Android and Fire TV retain the smooth particle-free scope.

The Linux player supplies real playback PCM and FFT bins through its existing analyser. Six strands follow sub-bass, bass, low-mid, mid, upper-mid and treble on a shared clock. Bass hits separate and twist the strands, shed fading particles and briefly zoom the aurora and traces together. The artwork varies particle placement without generating audio.

## Settings and motion

The selector writes `oscilloscope.scopeStyle` in `orbit-visualizer-options-v1`. Unrecognized or absent styles fall back to Classic. A saved `nebula` mode becomes `oscilloscope`.

Reduced motion clears active particles, pending emissions and zoom on the first repaint, even at zero elapsed time. The settings preview and main canvas then wait for invalidation. With motion enabled, three seconds of quiet park drawing. RMS thresholds are 0.001 for entering quiet and 0.003 for waking. The parked check runs every 125 ms during playback.

## Approved tuning

| Setting | Value |
|---|---|
| Pulse scale, attack, release | 0.035 maximum, 0.04 s, 0.2 s |
| Strength, reference, floor | 0.8, 0.45, 0.25 |
| Amplitude, spread, rest spread | 0.19, 0.055, 0.07 |
| Band freedom, beat ratio | 0.28, 1.22 |
| Pool limit, full burst | 1,200 particles, 130 particles |

Edit `shared-app-inputs/app/strands-core.ts` and `strands-visual.ts`. Run `node android/scripts/sync-visualizer-core.cjs` at the repository root to refresh the Linux files. The [audit](VISUALIZER_AUDIT.md) lists drift checks and the release handoff.
