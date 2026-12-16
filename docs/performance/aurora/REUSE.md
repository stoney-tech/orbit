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

## Reproduction

After staging the normal app inputs, the first command runs all eight surviving OFF and A combinations. Omit `ORBIT_AURORA_MATRIX` for one 640×360 A run on the default 18 s cycle. The historical N30 control is absent from the product and tests.

```sh
ORBIT_AURORA_CYCLE=1 ORBIT_AURORA_MATRIX=1 python3 scripts/ambient/run.py
ORBIT_AURORA_STRESS=1 ORBIT_BACKDROP_COST=1 python3 scripts/ambient/run.py
```
