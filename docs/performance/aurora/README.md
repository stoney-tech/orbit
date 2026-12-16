# Aurora colloid experiment for Sean

**Current decision.** A reuses four tint buffers at all color speeds. The [twelve one-minute RGB runs](REUSE.md) showed lower mean and P95 draw times than OFF in all four workloads. The churn monitor has been removed. C remains parked.

[Follow-up stress results](STRESS.md) cover all named themes and quick swatches, cache eviction, and matched timings at 1080p and 4K.

**No default visual change ships without Sean's approval.** The renderer defaults to `AuroraExperiment.OFF`. The three arms are mutually exclusive constructor flags. There is no user setting. This experiment is based on PR #38 at `75361e1`.

**Recommendation** — evaluate A on a low-end Fire TV Stick. It retained the folded outlines and changed no sampled RGB channel by more than one level in this frame. It also cut warm host CPU time by about 55%. B saved source pixels with little CPU benefit. C lost the colored rims and replaced the folds with soft pools of light.

## Codex's original 1080p measurements

| Arm | CPU ms/frame | Four-slot Java B | Shared colloid B | Four-slot bitmap B | SSIM | Max RGB difference | Changed pixels |
|---|---:|---:|---:|---:|---:|---:|---:|
| OFF | 82.44 | 2,016 | 35,840 | 0 | 1.000000 | 0 | 0 |
| [A — cached tint](cached_tint.png) | 36.88 | 2,272 | 35,840 | 143,360 | 0.999956 | 1 | 41,990 |
| [B — half size](half_size.png) | 82.15 | 2,016 | 8,960 | 0 | 0.999343 | 16 | 102,908 |
| [C — two stops](two_stop.png) | 33.53 | 1,856 | 0 | 0 | 0.983657 | 73 | 176,364 |

Each PNG has the current 1920×1080 frame on the left and the experiment at the same phase on the right. Open at full size and inspect the lower-right rim.

- **A** applies the existing matrix once per palette and viewport size to one 112×80 ARGB_8888 bitmap shared by the three moving placements. Each populated slot costs 35,840 pixel bytes. Sampling after tint changes rounding. On eviction the renderer clears and redraws the same buffer. The four retained pixel buffers total 143,360 bytes.
- **B** generates the same analytic mask at 56×40 and upscales it using the original filter. The display area and matrix work remain. The two source masks are separately lazy. If both modes run in one process, both shared sources can remain loaded.
- **C** approximates the field with a two-stop radial gradient from the blended tone to transparent. The existing colloid has no gradient stops to remove. Its procedural bitmap encodes reflection and key-light weights. The separate background gradient stays unchanged.

## Reproduction and limits

After staging the standard app inputs, run this from the repo root.

```sh
ORBIT_AURORA_DIR="$PWD/docs/performance/aurora" ORBIT_BACKDROP_COST=1 python3 scripts/ambient/run.py
```

The Fire TV test uses Robolectric native Canvas on API 34. Timing covers the entire Aurora draw at 1920×1080. It uses JVM thread CPU time, 12 warm-ups and the median of five ten-frame batches at phase increments of 0.058. All arms measured 0 steady-state JVM bytes per frame in the final run. A first pass measured 80.14, 36.28, 85.39 and 33.01 ms respectively with a boxed test color, since hoisted. PNGs were byte-identical between runs. Host timings are indicative. Device GPU cost, frame pacing, native allocation sizes and cache-miss latency remain unverified.

The comparison frame uses phase 3.25, intensity 1, base #080810 and custom colors #28CCB0 and #9149EE. SSIM averages 8×8 non-overlapping blocks of BT.601 luma with population moments, 8-bit range and K1/K2 of 0.01/0.03. Max difference is the largest absolute per-channel RGB delta out of 255. Metrics cover one frame and palette. The harness also checks a resize and palette eviction round trip.

Memory uses the [PR #38 identity walk](../tv-backdrop-cache.md) on four distinct custom palettes and Bitmap.getAllocationByteCount for pixel storage. Java counts include bitmap wrappers. Each arm had 16 shader/filter handles. A also held four bitmap buffers. The original Java measurements predate the retained Canvas wrappers. See the [current memory notes](REUSE.md) for the scope of the new measurements. The table excludes the common 147,456-byte aurora ribbon mask, renderer scratch state, output surface, native object internals and GPU copies.
