# Native and Linux visualizer audit

The website and its player live in a separate private repository. This handoff covers Android, both Fire TV app flavours and the Linux desktop app. Strands is [Linux only](VISUALIZER_STRANDS.md).

## Rendering and preferences

- **VIZ-01** — Adaptive quality accounts for the intended 33 ms fullscreen and 42 ms inline TV cadence. Intentional throttling, including paused Xbox, does not count as slow rendering.
- **VIZ-02** — Canvas scenes settle for three seconds after playback RMS falls to 0.001 or below. A reading of 0.003 or above wakes them. Parked playback checks PCM every 125 ms without drawing a frame or requesting a full FFT. Linux explicit pause waits for a playback change. Xbox may retain capped ambient drift with motion enabled.
- **VIZ-03 and VIZ-09** — Reduced motion clears Linux Strands particles, queued bursts and zoom immediately. Linux scopes repaint on invalidation. Android and Fire TV mobile use an 80 ms reduced-motion cadence, television scope uses 90 ms. Xbox holds still and Falling Lines stops advancing.
- **VIZ-04** — Parking clears every Falling Lines row and cached path, including slow rows that outlive the settle interval.
- **VIZ-07** — Saved Nebula modes migrate to Oscilloscope. Native apps consume the old quality preference once. An existing scope preference wins. Fire TV retains Velvet Nebula as a background.
- **VIZ-10** — Shared inputs generate the native Kotlin math and supply real Linux source files. The native renderer uses playback PCM, reuses FFT work and draws the smooth particle-free ORB-024 scope. Classic caches its gradient by context, size and accent.

## Verification

From the repository root, install the shared and Linux renderer dependencies and run these checks.

```sh
node android/scripts/sync-visualizer-core.cjs --check
node --test linux-overlay/tests/visualizer-strands.test.cjs
```

The Linux suite covers the selector, persistence, migration, motion transition, scheduling, response limits and Classic defaults. The 120-frame Classic comparison at 44.1, 48 and 96 kHz matches all 54,240 values from the approved scope in ac842d0. The pre-fixes renderer in 75ef524 lacks automatic gain and matches 42,520 values. Disabling gain in a separate comparison reproduces that older trace exactly.

## Release owner handoff

**VIZ-06 remains open.** Leave the pinned digest unchanged pending a reproducible rebuild. On 75ef524 the legacy lock already contains @emnapi/core and @emnapi/runtime 1.11.3. The previous exact 1.10.0 requirement is gone. The legacy project pinned React and React DOM 19.2.6, below the ^19.3.1 peer range of react-server-dom-webpack 19.3.1. Aligning both to 19.3.1 requires scheduler 0.28.0 and restores clean npm installation. The audit still reports two low and eight moderate findings.

The fresh Vite chunk set differs from the historical archive. The base header also rejects connector-video.cjs and repacking rejects the changed unpacked norbits_torbox.py. Testing the overlay against a matching historical checkpoint verifies the visualizer bundle separately. The resulting ASAR still fails the release pin. Reconcile these inputs before publishing. Electron sandbox startup, real-device appearance, CPU and frame timing, and installer verification remain outstanding.
