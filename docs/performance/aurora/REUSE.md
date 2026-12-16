# Aurora A — buffer reuse and RGB cycling

**Keep all experiments OFF by default.** For the cached-tint experiment, use the four reusable buffers without a rate limit. Mean elapsed draw time beat OFF at both resolutions and both cycle speeds. The N30 branch never switched to the original lenses, so its timing differences do not measure fallback performance. The older eight-change limit spent 1,787 of 1,800 frames using the original path on the 18 s cycle. It has been removed.

## Codex's one-minute comparisons

OFF uses the original lenses. A keeps reusing the tint buffers at any color speed. N30 used the same buffers with the old rolling window enlarged to 30 changes per second. Time columns are milliseconds per entire draw, excluding pacing sleeps. Both allocation columns are cumulative bytes within the timed interval.

| Canvas | Cycle s | Arm | Elapsed s | Mean ms | P95 ms | Max ms | JVM B | Bitmap B | GC count | GC pause ms |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 640×360 | 18 | OFF | 60.000 | 13.222 | 17.132 | 107.797 | 1,359,896 | 0 | 0 | 0.0 |
| 640×360 | 18 | A | 60.000 | 4.844 | 6.162 | 48.394 | 953,800 | 107,520 | 0 | 0.0 |
| 640×360 | 18 | N30 | 60.001 | 4.860 | 6.236 | 27.241 | 839,560 | 107,520 | 0 | 0.0 |
| 640×360 | 45 | OFF | 60.000 | 12.525 | 14.657 | 36.843 | 325,520 | 0 | 0 | 0.0 |
| 640×360 | 45 | A | 60.000 | 4.396 | 5.461 | 46.812 | 327,848 | 107,520 | 0 | 0.0 |
| 640×360 | 45 | N30 | 60.000 | 4.520 | 6.657 | 23.774 | 327,880 | 107,520 | 0 | 0.0 |
| 1920×1080 | 18 | OFF | 60.005 | 83.600 | 95.905 | 134.501 | 471,560 | 0 | 0 | 0.0 |
| 1920×1080 | 18 | A | 60.000 | 33.651 | 36.440 | 93.020 | 524,840 | 107,520 | 0 | 0.0 |
| 1920×1080 | 18 | N30 | 60.000 | 34.206 | 39.038 | 94.339 | 473,888 | 107,520 | 0 | 0.0 |
| 1920×1080 | 45 | OFF | 60.000 | 82.097 | 89.747 | 130.925 | 324,928 | 0 | 0 | 0.0 |
| 1920×1080 | 45 | A | 60.000 | 34.464 | 39.375 | 94.453 | 327,256 | 107,520 | 0 | 0.0 |
| 1920×1080 | 45 | N30 | 60.000 | 33.280 | 36.573 | 63.140 | 327,256 | 107,520 | 0 | 0.0 |

### Decision criteria

A without a limit beat OFF on both mean and P95 in four of four workloads. It did not win every individual metric. On the 45 s cycle at 640×360 its maximum was 46.812 ms versus 36.843 ms for OFF. N30 had a lower mean than A at 1080p on the 45 s cycle, but it never bypassed tinting. These single runs cannot establish a difference between identical draw paths or a reduction in GC pauses.

### Measurement and interpretation

- The benchmark used a disposable copy of `4491c8e` with the original renderer, an ungated A path, and the previous gate with a 30-entry time window. It ran serially on API 34 Robolectric native Canvas in one JVM. At each resolution the 18 s order was OFF, A, N30. The 45 s order was reversed. Each row is one run. Peak timings can include scheduling or JIT work.
- Each renderer warmed up with 60 draws of its first color. The clock covered 60 seconds of the app's precomputed RGB sequence. At 640×360 the target was 30 Hz (1,800 draws). At 1920×1080 the baseline took around 80 ms per draw, so the target was 10 Hz (600 draws). Draw counts match across arms within each resolution. Slower draws catch up without skipping scheduled samples. Use within-resolution comparisons.
- The 18 s and 45 s cycles produced 1,199 and 480 color transitions at 640×360 and 599 and 479 at 1080p. Neither workload can sustain more than 30 changes/s. N30 is a control for the cost of monitoring.
- Elapsed draw time uses the monotonic clock, including thread allocation and CPU counter reads. P95 is the nearest-rank value. JVM bytes sum calling-thread heap allocations during draws only. GC count is the JVM-wide collector MXBean delta. Pause time sums stop-the-world GC log events ending in the measurement window. No GC was forced.
- Bitmap bytes count new tint pixel buffers observed on the Canvas, separately from wrappers. Warm-up fills one slot and the remaining three allocate 107,520 bytes total. Four mutable 112×80 ARGB_8888 buffers retain 143,360 bytes at either resolution. No new buffer is needed on a warm eviction. Shared source masks, output surfaces, native object internals, and GPU copies are excluded.
- Each FIFO slot owns a Canvas. Eviction marks the tint dirty. The next use clears it and redraws the tint in place. The original gradient and filter objects can still allocate when colors change. The [stress checks](STRESS.md) compare active A against OFF and reused buffers against a fresh A renderer.
- These measurements cover software rendering. Verify hardware display-list behavior, texture uploads, GC and frame pacing on a low-end Fire TV Stick before considering any default change.

## Follow-up on the 46.812 ms draw

**A did not repeat the original spike in 5,400 additional draws.** The original 640×360 run with a 45 s RGB cycle peaked at 46.812419 ms for A and 36.843059 ms for OFF. The original harness sorted durations in memory and logged only the mean, P95 and maximum. The peak frame index, timestamp, P99 and P99.9 cannot be recovered. The original log recorded zero GC pauses. The precise cause remains unknown.

### Three repeats per configuration

A temporary host probe retained individual draw times, thread CPU time, JVM allocations, bitmap fills and palette transitions. Each round ran N30, A and OFF in sequence on API 34 software Canvas at 640×360 with the 45 s cycle. Each renderer warmed up for 60 draws before recording 1,800 draws over 60 s at 30 Hz. Peak frames are zero-based. Times in the last column are draw starts relative to each measurement window.

| Arm | Run | P99 ms | P99.9 ms | Max ms | Peak frame | Start s |
|---|---:|---:|---:|---:|---:|---:|
| A | 1 | 9.649 | 23.979 | 25.136 | 501 | 16.700 |
| A | 2 | 7.413 | 34.054 | 34.736 | 1691 | 56.367 |
| A | 3 | 11.634 | 20.388 | 32.589 | 452 | 15.067 |
| OFF | 1 | 24.642 | 52.044 | 66.054 | 1059 | 35.300 |
| OFF | 2 | 21.144 | 31.098 | 60.119 | 1277 | 42.567 |
| OFF | 3 | 18.766 | 33.776 | 36.488 | 414 | 13.800 |
| N30 | 1 | 17.354 | 34.246 | 40.401 | 119 | 3.967 |
| N30 | 2 | 9.039 | 19.262 | 29.617 | 1545 | 51.502 |
| N30 | 3 | 9.614 | 23.719 | 31.564 | 1690 | 56.333 |

### Combined results

Each row pools all 5,400 draws for one configuration. Both tables use nearest-rank percentiles. The last two columns count draws over the 30 Hz budget and draws reaching the original A maximum.

| Arm | P99 ms | P99.9 ms | Max ms | >33.33 ms | ≥46.812419 ms |
|---|---:|---:|---:|---:|---:|
| A | 9.570 | 22.599 | 34.736 | 2 | 0 |
| OFF | 21.818 | 37.354 | 66.054 | 10 | 3 |
| N30 | 11.826 | 29.617 | 40.401 | 3 | 0 |

### Causes checked and hardware follow-up

- **GC and warm-up.** All nine windows recorded zero collections and pauses. A's slowest first draw was 4.405 ms. Its three peaks came 15–57 seconds into the timed windows.
- **Buffer fills and cache misses.** The nine A draws that filled new buffers took at most 6.996 ms each. Two A peaks coincided with palette changes, but none allocated a bitmap. Both over-budget draws used an unchanged palette and allocated zero measured JVM bytes.
- **Scheduling and host variability.** A's peaks used 24.750, 34.710 and 32.584 ms of drawing-thread CPU respectively. That leaves little elapsed time for scheduling delays. All three configurations had occasional CPU-heavy draws at different frames. Host rendering variability is plausible, but the repeats cannot identify the cause of the original spike.

**Keep A with buffer reuse and no churn fallback. Keep all experiments OFF by default.** A had the lowest pooled P99 and P99.9. N30 never triggered during the repeats.

On a low-end Fire TV Stick, repeat the 45 s cycle with frame tracing. Watch for the two slow draws from A run 2, frame 431 at 14.367 s (34.054 ms) and frame 1691 at 56.367 s (34.736 ms). Check whether unchanged palettes still exceed the 33.33 ms budget and whether those draws miss a display deadline. Host draw timings alone cannot establish dropped frames on hardware.

## Reproduction

After staging the normal app inputs, the first command runs all eight surviving OFF and A combinations. Omit `ORBIT_AURORA_MATRIX` for one 640×360 A run on the default 18 s cycle. The historical N30 control is absent from the product and tests.

```sh
ORBIT_AURORA_CYCLE=1 ORBIT_AURORA_MATRIX=1 python3 scripts/ambient/run.py
ORBIT_AURORA_STRESS=1 ORBIT_BACKDROP_COST=1 python3 scripts/ambient/run.py
```
