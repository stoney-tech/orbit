# Native visualizer rendering cost

Codex’s JVM measurements compare `abb134f` with the visualizer changes in this branch. The reliable win is lower steady-state allocation. The same pixels still require the same number of Canvas draws. Do not infer Fire TV Stick FPS, battery or GPU gains from these host timings.

## Reproduce

Stage the pinned Android download input and shared generator dependencies as in [BUILDING.md](../BUILDING.md). Run both commands from the candidate checkout. The baseline option exports the named commit into a disposable directory and applies the same test probes.

```sh
python3 scripts/ambient/run.py --cost --baseline abb134f
python3 scripts/ambient/run.py --cost
```

CI runs `python3 scripts/ambient/run.py --budgets-only` through the Android, Fire TV and mobile debug unit tasks in disposable copies. This mode leaves app sources intact. It uses a 320 × 180 software Canvas and allows 2 JVM bytes/frame for Falling Lines, inline scope and changing inline accents, measured separately after 180 warm-up frames (median of five 30-frame batches). A counting Paint checks one shadow set and one clear on each of 30 software-glow frames. No CPU time limit is enforced.

The normal `--cost` run includes the guards on Android and Fire TV. Historical `--cost --baseline` runs remain measurement-only. To exercise the guards against the pre-optimization source, use `--budgets-only --baseline abb134f`. Expect the first platform to exit unsuccessfully.

An optional `--sdk-jar PATH` reuses the exact pinned Robolectric SDK after SHA-256 verification. No test-only accessors ship. The script exposes the private ambient and orb draw methods only in temporary copies.

## Reading the results

- API 34 Robolectric native Skia on a 640 × 360 bitmap, density 1 for the visualizers, compact renderer, 240 × 240 orb. The CPU column is the median of five batch means on the calling thread. Each drawing batch has 30 frames after 60 warm-ups. Draws count Canvas calls averaged across 150 measured frames. Allocation is JVM thread heap bytes per operation, excluding Skia, GPU and other threads. Small timing differences also occur on unchanged code.
- The audio fixture uses a 1,024-sample window at 48 kHz. RMS, full FFT analysis and Xbox motion are timed independently (2,000, 500 and 2,000 operations per batch respectively). The live FFT row includes spectrum smoothing, band reduction and waveform conversion. The RMS rows measure the power-ring read. They exclude queueing, synchronization and decoding. Timing an FFT per operation does not imply one job per display frame.
- Xbox motion includes a frame copy. Its two GL draws are counted from source and excluded from the Canvas column. Two-pass rows select the hardware glow branch on a software target to count and compare both strokes. Inline is a TV feature exercised on both equivalent scope adapters. The mobile rows on TV exercise the phone fallback. Accent rows change color on every measured draw to isolate a cache miss.
- The TV backdrop harness uses the renderer without a Context for deterministic mask-only draws. The checked debug APK has no `vivid-tv/` WebP entries. The separate Velvet bitmap case injects a decoded bitmap fixture in test memory. This exercises the optional image layer without measuring file I/O or claiming device artwork verification. The harness forces Static Gradient paints even though its normal scheduler parks.

## Common paths

Each pair is baseline → candidate. CPU in ns, heap in bytes. The draw counts were unchanged.

| Operation | Android CPU | Android heap | Fire TV CPU | Fire TV heap | Canvas calls |
|---|---:|---:|---:|---:|---:|
| parked-rms | 863 → 908 | 0 → 0 | 941 → 868 | 0 → 0 | 0 |
| live-rms | 872 → 889 | 0 → 0 | 868 → 866 | 0 → 0 | 0 |
| live-fft | 22598 → 23133 | 0 → 0 | 22851 → 23461 | 0 → 0 | 0 |
| xbox-motion | 1062 → 1141 | 0 → 0 | 1069 → 1056 | 0 → 0 | 0 |
| xbox-drift | 1058 → 1088 | 0 → 0 | 1057 → 1067 | 0 → 0 | 0 |
| scope | 1373670 → 1514114 | 48 → 0 | 1449603 → 1436299 | 48 → 0 | 4 |
| inline | 454638 → 445361 | 48 → 0 | 466143 → 459965 | 48 → 0 | 1 |
| inline-accent | 466348 → 454065 | 264 → 0 | 465462 → 436147 | 264 → 0 | 1 |
| scope-return | 1382659 → 1403872 | 48 → 0 | 1347674 → 1365211 | 48 → 0 | 4 |
| lines-HIGH | 3522396 → 3586179 | 9.6 → 0 | 3500788 → 3435392 | 9.6 → 0 | 13 |
| lines-LOW | 1672281 → 1713787 | 9.6 → 0 | 1759895 → 1617547 | 9.6 → 0 | 13 |
| scope-two-pass | 1415039 → 1301694 | 48 → 0 | 1409256 → 1339519 | 48 → 0 | 5 |
| lines-two-pass | 3395386 → 3394805 | 9.6 → 0 | 3388427 → 3390900 | 9.6 → 0 | 24 |
| mobile | 1454789 → 1440558 | 0 → 0 | 1468807 → 1450943 | 0 → 0 | 8 |
| mobile-low | 1406550 → 1408595 | 0 → 0 | 1422375 → 1424946 | 0 → 0 | 5 |
| mobile-accent | 1487473 → 1446911 | 568 → 520 | 1444583 → 1462085 | 568 → 520 | 5 |
| orb | 836456 → 782769 | 3886.67 → 3838.93 | 781125 → 810000 | 3838.93 → 3838.93 | 37.33 |

## Fire TV backdrops

| Style | CPU ns | Heap bytes | Canvas calls |
|---|---:|---:|---:|
| AURORA | 11444612 → 11933693 | 0 → 0 | 7 |
| CLOUD_DRIFT | 4922756 → 5038714 | 0 → 0 | 4 |
| ORBITAL_WAVES | 3102974 → 3107867 | 0 → 0 | 3 |
| STARFIELD | 2618434 → 2728303 | 0 → 0 | 63 |
| STATIC_GRADIENT | 3325445 → 3533323 | 0 → 0 | 3 |
| AURORA_SILK | 1590635 → 1698794 | 0 → 0 | 4 |
| LIQUID_PEARLS | 1527712 → 1573824 | 0 → 0 | 5 |
| MIDNIGHT_TIDES | 2305329 → 2427904 | 0 → 0 | 4 |
| AMBER_DUNES | 1754920 → 1857154 | 0 → 0 | 4 |
| PRISM_VEIL | 1728987 → 1768390 | 0 → 0 | 4 |
| ORBITAL_HAZE | 1029863 → 1082011 | 0 → 0 | 4 |
| VELVET_NEBULA | 2111417 → 2152363 | 0 → 0 | 4 |
| QUIET_COSMOS | 1676367 → 1811446 | 0 → 0 | 21 |
| OPAL_BLOOM | 2042524 → 2145435 | 0 → 0 | 5 |
| RAINLIGHT | 1255867 → 1311745 | 0 → 0 | 13 |
| accent-AURORA | 12369397 → 12984704 | 1668 → 1668 | 7 |
| accent-VELVET_NEBULA | 2063352 → 2233411 | 1216 → 1216 | 4 |
| velvet-bitmap | 2212729 → 2380082 | 0 → 0 | 5 |

## Hotspots and overdraw

Source lines below refer to the candidate under `fire-tv/app/src/main/java/com/example/orbittv/` unless specified. These are submitted layers. Actual per-pixel GPU overdraw requires a device capture.

1. **Aurora** (`OrbitTvAmbient.kt:118–142,241–250`) draws a full gradient and six overlapping filtered bitmap masks. Palette changes rebuild a shader and color filters at lines 190–214. The masks bake soft edges into bitmaps with no live blur layer. Profile mask coverage and compare precomposed variants on hardware before changing this shared backdrop.
2. **Cloud Drift** (`OrbitTvAmbient.kt:143–152`) draws three large moving masks over a full gradient. Orbital Waves and Static Gradient use two each (153–179). Starfield has more commands but smaller coverage, with one mask and 61 circles. Consider tighter transparent bounds only after a pixel comparison.
3. **Falling Lines** (`OrbitMusicVisuals.kt:230–303`, Android 220–288) paints two full surfaces and 11 paths. High software quality shadows all 11 strokes. One shadow setup and clear now covers the whole row loop instead of 11 pairs. Hardware uses 11 additional translucent strokes, with no shadow filter. Low quality omits glow. Indexed iteration removes temporary stepped progressions without changing vertex order.
4. **Vivid scenes** (`TvVividBackdrop.kt:87–143`, `TvVividMotion.kt:32–83`) paint a ground, optional full artwork, then transformed masks. Quiet Cosmos adds specks and Rainlight adds streaks. Check the shipping artwork package and evaluate tint reuse separately. Changing these paths would affect shared backgrounds.
5. **Scope** (`OrbitScopeVisual.kt:71–139`, both apps) paints a clear, radial wash, grid and trace. Software shadows one trace. Hardware draws a wider under-stroke. Inline omits the first three draws and now skips their grid and shader preparation too. An indexed loop retains the exact final point. The regression test switches size and accent while inline and compares fullscreen output with a fresh renderer.
6. **Glass orb and mobile ambient** (`OrbitMotionView.kt:442–476,567–673`, Android 361–395,484–590) have different costs. The orb has the largest observed JVM heap traffic. Profile face ordering, facet shader transforms and edge paths before proposing a shared change. Ambient draws one radial wash and seven or four rings. Changing the accent invalidates the wash. Shared glass composition separately samples the scene five times per diffusion operation (`OrbitLiquidGlass.kt:600–620`). That compositor is outside these isolated renderer timings.

**Xbox and parked work.** `WebsiteXboxRenderer.kt:103–118` uploads one waveform texture, draws once to a feedback target and once to the display. The shader samples history without a separate blur pass. The 2D scenes park after 3 s at RMS ≤0.001 and poll every 125 ms until RMS ≥0.003. Xbox can continue drifting with a 33 ms requested delay while silent (`OrbitMotionView.kt:273–291,396–408,483–484`). The FFT is still gated. Keep the current playback-aligned RMS and worker scheduling. Measure GPU feedback cost and live frame pacing on a low-end Stick before considering a cadence change.

## Verification and limits

- Against the approved `459f345` reference, the six native waveform sequence hashes and eight ambient bitmap hashes were identical. Across the two measured builds, all 42 drawing cases also retained the same draw counts and final bitmap checksums. The ten audio and Xbox motion cases draw no Canvas pixels.
- The 2D idle gate and background scheduler are separate. In 600 simulated traversal opportunities, the mobile ambient scheduler drew 200 times and TV Aurora drew 150 times. Scroll produced the same counts. Both drew zero times for static, hidden, reduced-motion and screen-off cases after priming. The pause transition produced one final draw in each. These counts describe the test scheduler only.
- The changing inline accent case fell from 264 to 0 JVM bytes per draw on both adapters. A steady trace fell from 48 to 0, and Falling Lines averaged 9.6 fewer bytes per draw at the tested row advance rate. No GPU commands were removed. The Android software fullscreen trace took 1.374 → 1.514 ms while its two-pass case took 1.415 → 1.302 ms. Most unchanged TV backdrops also timed higher on the second run. The allocation improvement is repeatable. A general CPU speedup remains unproven.
- To check a Stick, profile at the actual display resolution with Aurora, an inline scope, a fullscreen scope and Xbox. Compare steady music, changing accents, a silent passage and wake. Record UI and render thread time, dropped frames, GPU overdraw and graphics memory separately. Include a second run with shared glass enabled to isolate compositor cost.

`PlaybackPowerTest.kt:42–112` verified zero worker submissions over 40 parked silence polls and a further hysteresis poll in each of Android, Fire TV television and mobile. Each submitted one job at the first live poll, 125 ms on the fixture clock. This excludes physical display latency. The input ring records power even while parked. No playback or analysis implementation changed.
