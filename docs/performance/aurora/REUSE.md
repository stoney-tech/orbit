# Aurora A — buffer reuse and churn control

**All defaults remain OFF.** This follow-up compares the experiment against `49ab8d9`. C is parked. Keep A experimental until a physical Stick has been checked for display-list reuse, GPU uploads, color changes and pauses.

## Policy

One Aurora renderer owns four FIFO slots. A lazily gives each slot one mutable 112×80 ARGB_8888 bitmap and one Canvas bound to that bitmap. Eviction invalidates the tint. The next active A draw clears the slot to transparent and redraws it with the existing lens paint and destination rectangle. The three on-screen placements reuse the result. No bitmap is recycled or passed between renderers. While bypassed, stale slots remain dirty until actually needed.

I chose **eight observed palette transitions per rolling second**. At the ninth transition within a second, use the original OFF lens path for all three placements. Even a cache hit counts as a palette change. Keep using OFF until 500 ms without a change, then start a fresh window and repaint if needed. The clock is monotonic. Unchanged draws and size-only changes do not count toward the limit.

The threshold separates slow color sweeps from the default and faster sweeps. At 30 samples/s for one minute, using the app's actual integer hue conversion, the measured transition counts were:

| Seconds per revolution | Changes in 60 s | Changes/s |
|---:|---:|---:|
| 90 | 240 | 4 |
| 60 | 360 | 6 |
| 45 | 480 | 8 |
| 30 | 720 | 12 |
| 18 (default) | 1,199 | 19.98 |
| 6 | 1,799 | 29.98 |

The half-second hold spans twice the 250 ms between changes of the slowest tested cycle. It avoids resuming mid-cycle after a short stall. This is a policy choice to limit repeated texture updates. A hardware crossover has not been measured. The original unbaked path costs more host raster CPU. In particular, even fast changes among four already-cached entries can trigger it.

## Before and after

**Allocation result:** after the four slots are warm, A adds zero median JVM bytes and zero new bitmap bytes per forced miss over OFF. A complete palette miss still costs 1,592 JVM bytes in this five-key workload. The common renderer builds immutable gradient and filter objects when their inputs change. Their allocation remains in both modes.

### Active A with a controlled clock

The host benchmark advances the gate's clock by 250 ms per draw so that the real A path, including its cache misses, is exercised at both resolutions. Draws are not paced by the injected clock. The [original paired benchmark](STRESS.md) provides the before numbers. CPU is indicative thread time per entire frame, with 12 warm-ups then five batches of 10. Values are median batch means. Each pair is before → after.

| Resolution | Palette pattern | JVM B/frame | New bitmap B/frame | A CPU ms/frame |
|---|---|---:|---:|---:|
| 1080p | Steady | 0 → 0 | 0 → 0 | 35.82 → 78.09 |
| 1080p | Four hits | 0 → 0 | 0 → 0 | 34.25 → 37.32 |
| 1080p | Five-key FIFO eviction | 2,880 → 1,592 | 35,840 → 0 | 35.12 → 35.05 |
| 4K | Steady | 0 → 0 | 0 → 0 | 151.90 → 150.59 |
| 4K | Four hits | 0 → 0 | 0 → 0 | 147.97 → 154.17 |
| 4K | Five-key FIFO eviction | 2,880 → 1,592 | 35,840 → 0 | 151.20 → 146.53 |

The 1080p steady result was unusually high during concurrent testing. A focused repeat with the memory agent measured 37.71 ms for A and 79.21 ms for OFF. With that agent both eviction paths measured 1,784 JVM bytes per miss. Treat these as host observations only. In the original uninstrumented stress run the highest post-change ten-frame mean allocation on A misses was 1,595.2 B/frame at 1080p and 1,592 at 4K.

### 60-second default RGB cycle

| Measurement | Before | After |
|---|---:|---:|
| Scheduled frames | 1,800 | 1,800 |
| Color changes | 1,199 | 1,199 |
| JVM bytes in draws | 2,988,600 | 1,274,056 |
| Mean JVM B/frame | 1,660.33 | 707.81 |
| New tint buffers after warm-up | 1,199 | 3 |
| Cumulative new tint pixel bytes | 42,972,160 | 107,520 |
| GC collections / pauses | 0 / 0 | 0 / 0 |
| Total logged GC pause ms | 0 | 0 |
| Mean draw CPU ms | 5.64 | 13.55 |
| Mean wall ms per draw | 7.44 | 14.32 |
| P95 wall ms per draw | 15.05 | 20.25 |
| Entries into fallback | 0 | 1 |
| Frames drawn with original lenses | 0 | 1,787 |

One slot was filled in warm-up. The remaining three fill during the measured minute. The full cache retains 143,360 pixel bytes at either size. The cumulative bytes above are allocation traffic, not live memory. No pause improvement was demonstrated. The gate reduced repeated tint work but gave up most of A's CPU advantage while cycling. Test both sustained cycling and slow palette changes on hardware before considering a default change.

### Correctness

The clock boundary test allows exactly eight changes/s, switches to OFF above that, and checks the 499,999,999 ns and 500,000,000 ns recovery boundary. Sixteen bypass frames must match OFF exactly, with no buffer writes. The settled frame must match a new A renderer and refresh the dirty buffer. The forced eviction checks verify the same four identities, changed generation on reuse and pixel parity with a freshly built tint.

The [546 recorded comparisons](stress.csv) from the parent were checked again with A active. All SSIM and maximum-difference values matched. Minimum SSIM was 0.999934486 at 1080p and 0.999938353 at 4K, both on white/black at phase 15.75. No channel differed by more than one 8-bit level.

The [Java size probe](../tv-backdrop-cache.md) measured 2,616 B for A's palette graph and gate at both sizes, up from 2,272 B. Four Canvas wrappers add 224 B and the gate plus timestamp array add 120 B. This counts shallow Canvas wrappers and excludes native backing, renderer-wide scratch space and the test clock. OFF's four-slot graph stayed at 2,016 B. Tints are never recycled manually. On a TV, check that queued hardware draws see the intended bitmap generation across rapid eviction.

## Reproduction

Run after staging the app inputs. The baseline command uses the current test fixture with the archived app.

```sh
ORBIT_AURORA_CYCLE=1 python3 scripts/ambient/run.py --baseline 49ab8d9
ORBIT_AURORA_CYCLE=1 python3 scripts/ambient/run.py
ORBIT_AURORA_STRESS=1 ORBIT_BACKDROP_COST=1 python3 scripts/ambient/run.py
```

The recorded cycle runs used a checksum-verified local copy of the same Robolectric API 34 jar and the Fire TV task. The host test draws 1,800 scheduled frames over 60 real seconds on a 640×360 software Canvas after 60 warm-up draws of the initial color. The 18 s RGB sequence is prepared using `TvColorSettings.withPhase` outside the measurement. This smaller target allows the host to exercise rapid changes instead of limiting hue updates to its 4K software raster speed.

The probe checks all three placements and identifies OFF by its color matrix. It counts distinct new tint buffers outside the last four observed identities. Java heap and thread CPU cover the draw calls. Wall time includes measurement overhead and excludes pacing sleeps. GC counts are JVM-wide collector MXBean deltas. Pause time sums the JVM's logged stop-the-world GC events ending inside the uptime window. No collection is forced. These are host results. Android ART, native memory and GPU measurements remain open.
