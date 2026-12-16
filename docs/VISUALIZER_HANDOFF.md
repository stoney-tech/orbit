# Visualizer handoff

Codex verified main `abb134fb261a2a00cc5291a2f420a5dd0186d06b`. [PR #25](https://github.com/stoney-tech/orbit/pull/25) merged the native fixes and Linux-only Strands preview in `f986d44` (head `459f345`). This revision also includes PR #29. Use real playback audio for device checks. The website and its visualizers live in a separate private repository.

## Visualizers on main

Android and Fire TV use the smooth, particle-free ORB-024 oscilloscope. Linux alone offers **Strands (preview)**. Classic is the default and the fallback for unknown styles. Classic matched `459f345` including auto-gain. The mixed-rate run and three fixed-rate runs (44.1, 48 and 96 kHz) each matched 54,240/54,240 values over 120 frames.

Strands draws six band-driven traces. Bass hits spread and twist them, release particles and zoom the scene by at most 3.5%. Approved tuning is `pulseScale .035, attack .04 s, release .2 s, strength .8, reference .45, floor .25, amplitude .19, spread .055, restSpread .07, bandFreedom .28, beatRatio 1.22, maxParticles 1200, burstParticles 130`.

- **VIZ-01 fixed.** Fire TV allows 33 ms fullscreen and 42 ms inline. Deliberate throttling does not lower quality.
- **VIZ-02 fixed.** RMS ≤0.001 for 3 s parks drawing. Poll every 125 ms and wake at ≥0.003. Native polls read playback-aligned channel power before downmixing. Each variant submitted zero FFT jobs in 40 parked polls and supplied a fresh trace at 125 ms on the fixture clock. Audible equal-and-opposite stereo keeps the gate awake and draws a flat mono trace.
- **VIZ-03 and VIZ-09 fixed.** Reduced motion clears Strands particles, pending bursts and zoom immediately. Linux scopes repaint on invalidation. Android and Fire TV mobile use 80 ms, TV scope 90 ms. Xbox holds still and Falling Lines stops advancing.
- **VIZ-04 fixed.** Parking clears all Falling Lines rows and cached paths.
- **VIZ-05 fixed.** The audit and performance handoff are preserved.
- **VIZ-06 pending a Linux release-owner decision.** The owner must decide whether to reproduce the historical artifact or establish a new reproducible baseline. Neither path requires a physical device to verify the archive. Keep the digest unchanged until the selected build is reproducible.
- **VIZ-07 fixed.** Nebula was removed as a visualizer. Saved Nebula opens Oscilloscope. Native quality migrates once unless scope quality already exists. Fire TV retains the separate Velvet Nebula backdrop.
- **VIZ-08 web only.** The overlay preference fallback fix belongs in the private website repo. Deployment there is unverified.
- **VIZ-10 fixed.** Edit the cores in `shared-app-inputs/app/`. Run `node android/scripts/sync-visualizer-core.cjs` to refresh Linux sources and native Kotlin math. CI runs the same command with `--check`. All four drift probes passed.

## Read-only verification on `abb134f`

Codex’s results use the current source matching helper for the desktop tests and the repository baseline files for the overlay. The Linux suites overlap. Only the three native unit suites are summed.

| Suite | Passed | Failed | Skipped |
|---|---:|---:|---:|
| Android | 98 | 0 | 0 |
| Fire TV television | 126 | 0 | 0 |
| Fire TV mobile | 126 | 0 | 0 |
| **Native unit total** | **350** | **0** | **0** |
| Native ambient redraw harness | 8 | 0 | 0 |
| Native scope rendering harness | 8 | 0 | 0 |
| Desktop source | 58 | 0 | 0 |
| Linux overlay | 89 | 0 | 0 |
| Renderer | 13 | 0 | 0 |
| Strands combined | 23 | 0 | 0 |
| Audio policy and catalogue | 13 | 0 | 0 |
| Catalogue scan | 8 | 0 | 0 |

Linux TypeScript and the shared-core generator check both passed. All six waveform sequence hashes and eight backdrop bitmap hashes matched `459f345`. The device checklist below remains open.

## Open checks

- Stock Vite output differs from the archived chunks. Historical checks reject `connector-video.cjs` and `norbits_torbox.py`. The matching checkpoint assembles and contains Strands but fails the ASAR pin. Its old matching helper also fails four yearless tests (54/58). Current main’s helper passes 58/58 in a separate fixture. Resolve the source records before release.
- Linux legacy audit found 2 low and 8 moderate issues. Electron is blocked because the Chromium sandbox helper lacks the required root ownership and mode 4755. Native channel power adds 512 KiB per allocated analyzer.
- The [YouTube test race](https://github.com/stoney-tech/orbit/issues/33) has a separate test fix in [draft PR #34](https://github.com/stoney-tech/orbit/pull/34). Ordinary suites passed 20/20 before and after. Delayed cleanup failed 3/3 before and passed 3/3 after. Keep yt-dlp staged.

## Real-device checklist

Record device, OS, build, track, measurements and any visible defects.

1. **Linux with a working Electron sandbox.** Play real music, switch Classic → Strands → Classic and resize. Pass if Classic stays smooth, six strands respond to the music and bass zoom stays within 3.5%.
2. **Linux, Android and Fire TV.** Enable reduced motion during a bass hit, then disable it. Pass if the behaviors above apply immediately, no old burst appears and normal motion resumes.
3. **All three platforms.** Play a track with over 3 s of silence and a clear onset. Trace draws and record the screen against audio. Pass if drawing parks after 3 s, the first eligible 125 ms poll wakes it and the next rendered frame is fresh. Report actual display latency separately.
4. **Android phone.** Play, pause, background and resume in full screen. Pass if the scope stays bounded, symmetric and particle-free, settles in silence and resumes without stale frames.
5. **Low-end Fire TV Stick.** Profile memory, CPU and frame times inline, fullscreen and parked across repeated switches. Pass if the ring allocation stabilizes, idle work falls, parked FFT submissions stay zero and intentional cadence causes no quality drop.
6. **Fire TV.** Choose Velvet Nebula, switch visualizers and return home. Pass if the backdrop remains available without restoring a Nebula visualizer.
7. **Android and Fire TV.** Play verified opposite-channel stereo, then ordinary music. Pass if the gate stays awake and detail returns immediately. Ask the owner to judge the flat trace.
8. **Linux installer.** After release verification, install on a clean machine, launch, play music, upgrade and uninstall. Pass if the sandbox works, both styles load and removal succeeds.
9. **Linux, Android and Fire TV upgrades.** Upgrade profiles with saved Nebula and with or without existing scope quality. Restart twice. Pass if Oscilloscope persists, native scope quality takes precedence and Linux keeps the selected style or falls back to Classic for an invalid value.
