# Aurora cached-tint stress results

[RGB decision and allocation measurements](REUSE.md) cover the current implementation. A uses four reusable tint buffers without a churn limit. OFF is still the default. Workloads below exercise rapid color changes, including more keys than fit in the FIFO.

## Current verification

Each active A frame is compared with OFF. The additional rapid-rotation test fills the four slots, then makes 32 consecutive misses using five distinct keys. It requires stable buffer identities, a new generation for the reused slot and pixel equality with a fresh A renderer on every draw.

| Resolution | Comparisons | Minimum SSIM | Worst input | Phase | Max absolute RGB difference |
|---|---:|---:|---|---:|---:|
| 1920×1080 | 273 | 0.999934486 | white-black | 15.75 | 1 |
| 3840×2160 | 273 | 0.999938353 | white-black | 15.75 | 1 |

### Whole-frame stress runs after removing the rate limit

Each pair is OFF / A. These are thread CPU timings from the unpaced stress harness. The [one-minute runs](REUSE.md) measure elapsed draw time instead. Allocation counts are JVM heap bytes per frame. The last column is the largest ten-frame mean.

| Width | Workload | CPU ms/frame | Median B/frame | Highest batch B/frame |
|---:|---|---:|---:|---:|
| 640 | steady | 12.00 / 4.05 | 0 / 0 | 0 / 0 |
| 1920 | steady | 81.93 / 36.59 | 0 / 0 | 0 / 0 |
| 1920 | hits | 78.90 / 34.67 | 0 / 0 | 0 / 0 |
| 1920 | evict | 86.05 / 40.07 | 1592 / 1592 | 1592 / 1595.2 |
| 3840 | steady | 305.37 / 151.56 | 0 / 0 | 0 / 0 |
| 3840 | hits | 304.95 / 151.53 | 0 / 0 | 0 / 0 |
| 3840 | evict | 303.74 / 152.42 | 1592 / 1592 | 1592 / 1592 |

A retained four 112×80 ARGB_8888 tint buffers totaling 143,360 bytes at both resolutions. Forced eviction reused all four. Preparing new gradient and filter colors still cost a median 1,592 JVM bytes per frame on both paths. No extra pixel storage was allocated per warm miss. The common 35,840-byte source mask, 147,456-byte ribbon mask, output surface and GPU copies are outside this cache.

## What was tested

Run `ORBIT_AURORA_STRESS=1 ORBIT_BACKDROP_COST=1 python3 scripts/ambient/run.py` after staging the usual app inputs. The stress filter selects only OFF and A. C stays parked. The current run uses the pinned API 34 SDK jar from local cache and executes both comparison sweeps and the rapid-rotation test in a disposable Fire TV project.

[Per-frame comparison results](stress.csv) cover 91 input cases at phases 0, 3.25 and 15.75 at each size. Cases count configurations, so the same color can occur under different settings. Each ordered sweep uses one persistent renderer per arm and switches palette every frame. Luma SSIM uses the [original 8×8 block method](README.md). The maximum is over all pixels and RGB channels. Each resolution also verifies identity reuse for four slots, FIFO eviction by the fifth key and exact agreement between a rebuilt A frame and a fresh A renderer.

- All four `TvTheme` presets and both `TvSpectrum` modes at 0°, 120° and 240° for each preset. Also each theme accent as a fixed single color and paired with its RGB complement.
- The six quick-picker swatches as accents and fixed singles, and all 36 ordered primary/secondary pairs including equal colors.
- Custom defaults with and without secondary, the original comparison palette, black/white in both orders, red/blue and gray as a custom accent. Arbitrary user-entered RGB values and all continuous animation times are not exhaustively enumerable in this test.

## Why the previous timings differ

PR #38's layer probe timed seven individual Canvas calls at 640×360. Their independent medians sum to 11.31 ms, excluding preparation and transforms. Its separate whole-frame result was 11.74 ms with 30 warm-up frames and five 20-frame batches. The independent cost harness measured 11.44 ms at that same size. PR #41's 82.44 ms covered the entire 1920×1080 frame after 12 warm-ups and five 10-frame batches. That target has nine times as many pixels. The runs also used different color settings. The matched size sweep above shows why the two historical numbers cannot be used as a before/after comparison.

The paired benchmark measures current-thread CPU for the entire native software Canvas draw. It alternates which renderer goes first each batch, uses the same prebuilt colors and phase sequence for both, warms each for 12 frames, then reports the median of five 10-frame means. Pixel reads, SSIM and cache inspection are outside the timed loop. Steady uses the original teal/violet pair. Hits rotate the four presets. Eviction adds the original pair as a fifth key to defeat the four-slot FIFO on every frame. The small cross-size control uses the steady pair only.

Host measurements are indicative. They exclude hardware display composition, GPU uploads, other threads and device GC pauses. The largest allocation batch is a ten-frame mean. It cannot identify the worst individual frame or attribute runtime overhead to the renderer.
