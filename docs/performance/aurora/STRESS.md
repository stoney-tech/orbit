# Aurora cached-tint stress results

[Latest buffer reuse and RGB tests](REUSE.md) supersede the original miss-allocation figures below. The earlier measurements remain here for comparison.

**Recommendation for Sean** — keep the default OFF. A is a candidate for a device trial with stable or repeating colors. An ever-changing palette can allocate a new 35 KiB bitmap every frame, so test continuous RGB cycling and memory pressure on a low-end Stick first.

## Codex's measurements

The single comparison to use for 1080p is **79.01 ms OFF versus 35.82 ms A** for a warm, steady palette on the host. These are whole-frame CPU times. They are not display frame rates.

| Resolution | Comparisons | Minimum SSIM | Worst input | Phase | Max absolute RGB difference |
|---|---:|---:|---|---:|---:|
| 1920×1080 | 273 | 0.999934486 | white-black | 15.75 | 1 |
| 3840×2160 | 273 | 0.999938353 | white-black | 15.75 | 1 |

Each pair below is OFF / A. Allocations are calling-thread Java heap bytes per frame. The last column is the largest batch mean.

| Width | Workload | CPU ms/frame | Median B/frame | Highest batch B/frame |
|---:|---|---:|---:|---:|
| 640 | steady | 12.48 / 4.01 | 0 / 0 | 0 / 0 |
| 1920 | steady | 79.01 / 35.82 | 0 / 0 | 0 / 0 |
| 1920 | hits | 78.76 / 34.25 | 0 / 0 | 0 / 0 |
| 1920 | evict | 80.93 / 35.12 | 1592 / 2880 | 1664.8 / 22684 |
| 3840 | steady | 320.70 / 151.90 | 0 / 0 | 0 / 0 |
| 3840 | hits | 308.08 / 147.97 | 0 / 0 | 0 / 0 |
| 3840 | evict | 299.20 / 151.20 | 1592 / 2880 | 1592 / 2880 |

### Retained memory and churn

At both resolutions the four-slot Java graphs were 2,016 B OFF and 2,272 B A, including wrappers. A retained four 112×80 ARGB_8888 buffers totaling 143,360 B. OFF retained zero cached pixel bytes. The difference was 143,616 accounted bytes per renderer. Both used the same shared 35,840 B source mask, 147,456 B ribbon mask and 16 shader/filter handles. The [identity walk](../tv-backdrop-cache.md) excludes opaque native internals, runtime infrastructure, GPU copies and the destination.

On a five-key rotation every key misses. A therefore creates 35,840 pixel bytes per frame on top of the JVM figures. Fifty measured misses mean 1,792,000 pixel bytes created even though only four entries remain referenced. Evicted bitmaps may await collection. A high batch in the 1080p churn run is included above rather than discarded. The probe cannot assign that outlier to a specific call.

## What was tested

Run `ORBIT_AURORA_STRESS=1 ORBIT_BACKDROP_COST=1 python3 scripts/ambient/run.py` after staging the usual app inputs. The stress filter selects only OFF and A. C stays parked. The recorded runs used the pinned API 34 SDK jar from local cache and split the two stress methods across disposable Fire TV projects. No change to the app or its defaults.

[Per-frame comparison results](stress.csv) cover 91 input cases at phases 0, 3.25 and 15.75 at each size. Cases count configurations, so the same color can occur under different settings. Each ordered sweep uses one persistent renderer per arm and switches palette every frame. Luma SSIM uses the [original 8×8 block method](README.md). The maximum is over all pixels and RGB channels. Each resolution also verifies identity reuse for four slots, FIFO eviction by the fifth key and exact agreement between a rebuilt A frame and a fresh A renderer.

- All four `TvTheme` presets and both `TvSpectrum` modes at 0°, 120° and 240° for each preset. Also each theme accent as a fixed single color and paired with its RGB complement.
- The six quick-picker swatches as accents and fixed singles, and all 36 ordered primary/secondary pairs including equal colors.
- Custom defaults with and without secondary, the original comparison palette, black/white in both orders, red/blue and gray as a custom accent. Arbitrary user-entered RGB values and all continuous animation times are not exhaustively enumerable in this test.

## Why the previous timings differ

PR #38's layer probe timed seven individual Canvas calls at 640×360. Their independent medians sum to 11.31 ms, excluding preparation and transforms. Its separate whole-frame result was 11.74 ms with 30 warm-up frames and five 20-frame batches. The independent cost harness measured 11.44 ms at that same size. PR #41's 82.44 ms covered the entire 1920×1080 frame after 12 warm-ups and five 10-frame batches. That target has nine times as many pixels. The runs also used different color settings. The matched size sweep above shows why the two historical numbers cannot be used as a before/after comparison.

The paired benchmark measures current-thread CPU for the entire native software Canvas draw. It alternates which renderer goes first each batch, uses the same prebuilt colors and phase sequence for both, warms each for 12 frames, then reports the median of five 10-frame means. Pixel reads, SSIM and cache inspection are outside the timed loop. Steady uses the original teal/violet pair. Hits rotate the four presets. Eviction adds the original pair as a fifth key to defeat the four-slot FIFO on every frame. The small cross-size control uses the steady pair only.

Host measurements are indicative. They exclude hardware display composition, GPU uploads, other threads and device GC pauses. The largest allocation batch is a ten-frame mean. It cannot identify the worst individual frame or attribute runtime overhead to the renderer.
