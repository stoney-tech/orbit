# Fire TV backdrop palette memory

Codex measured PR #38 at `e03a8c1`. **Both full caches together retained 4,384 measured Java bytes per renderer at either resolution.** The palette entries retained zero bitmaps. Native objects are counted separately because their backing allocations are opaque to Java.

## Four distinct custom palettes per backdrop

The heap columns cover the active four-slot array and its owned object graph, including the Java wrappers. Each row starts with a fresh renderer. Native counts show distinct handles after normal draws / after exercising every cached filter and shader. Counts and mask bytes were identical at both sizes. Masks are shared outside the caches and are listed separately to prevent double counting.

| Backdrop | 1920×1080 Java B | 3840×2160 Java B | Handles drawn / warmed | Shared masks | Shared mask B |
|---|---:|---:|---:|---:|---:|
| Aurora | 1,984 | 1,984 | 16 / 16 | 2 | 183,296 |
| Cloud Drift | 1,344 | 1,344 | 12 / 12 | 1 | 71,680 |
| Orbital Waves | 1,344 | 1,344 | 12 / 12 | 1 | 140,800 |
| Starfield | 1,344 | 1,344 | 8 / 12 | 1 | 71,680 |
| Static Gradient | 1,344 | 1,344 | 12 / 12 | 1 | 71,680 |
| Aurora Silk | 2,400 | 2,400 | 12 / 20 | 1 | 82,944 |
| Liquid Pearls | 2,400 | 2,400 | 16 / 20 | 1 | 43,008 |
| Midnight Tides | 2,400 | 2,400 | 16 / 20 | 1 | 82,944 |
| Amber Dunes | 2,400 | 2,400 | 12 / 20 | 1 | 82,944 |
| Prism Veil | 2,400 | 2,400 | 16 / 20 | 1 | 71,680 |
| Orbital Haze | 2,400 | 2,400 | 16 / 20 | 1 | 83,968 |
| Velvet Nebula | 2,400 | 2,400 | 12 / 20 | 1 | 53,760 |
| Quiet Cosmos | 2,400 | 2,400 | 12 / 20 | 1 | 53,760 |
| Opal Bloom | 2,400 | 2,400 | 16 / 20 | 1 | 64,512 |
| Rainlight | 2,400 | 2,400 | 12 / 20 | 2 | 62,976 |

## Residency across scenes

- The first five styles share one FIFO. Its four empty records and array cost 352 B. Four gradients and eight Porter-Duff filters bring the filled graph to 1,344 B. Aurora adds four matrix filters and their matrices for 640 B more. Other styles can keep those lenses resident after an Aurora visit. Budget 1,984 B and 16 native handles for this family across style switches.
- The ten Vivid scenes share a second FIFO created on first use. Each entry owns a motion renderer, three tone filters, a paint, a rectangle, arrays and a custom tint. The four slots together include four paints, twelve Porter-Duff filters and four matrix filters. The original empty standard FIFO also exists, so a fresh renderer displaying Vivid holds 2,752 B across both arrays.
- Filling Aurora then Velvet Nebula on one renderer gave 4,384 B at both resolutions. The two independently warmed maxima sum to 36 native handles. With no artwork and only the filters used by these two scenes, the combined draw measured 28 handles. Do not sum all 15 rows. These are full cache footprints, not deltas against main or whole-renderer totals.
- The ARGB_8888 output surface used 8,294,400 B at 1080p and 33,177,600 B at 4K. Neither surface is retained by the palettes. Masks are lazy shared objects and can recur across styles. The optional Vivid artwork and preview belong to the artwork loader and were absent in this run. No per-palette artwork copies exist.

## Measurement method

1. Run the Fire TV debug unit task in a disposable copy with the existing Robolectric 4.16.1 native Canvas harness, API 34 and 64-bit HotSpot 25.0.5.1 with a 512 MiB heap. A temporary Java agent supplied `Instrumentation.getObjectSize`. No probe code ships.
2. For each resolution and style draw four frames at intensity 1 and phases 0 through 3. Use base `ff080810`, disable accent following, cycle ARGB keys `ffff2010`, `ff10ff20`, `ff2010ff`, `ffffdf10` and pair each with the next as its secondary, wrapping around. Check all four primary keys are present. This fills the custom tint paths without sharing rounded gradients or filters.
3. Walk the active `palettes` array recursively by identity. Sum shallow object sizes once per distinct object including arrays, boxed secondary colors and graphics wrappers. Skip static fields, shared enums, locale and color-space singletons, Robolectric shadow references and platform cleanup machinery. Exclude renderer-wide scratch buffers and paints outside the array. This estimates owned Java storage on the host. ART layout, native allocation bytes, GPU textures and device RSS remain unmeasured.
4. Reject any bitmap encountered in the cache graph. Separately intercept Canvas bitmap draws and sum `Bitmap.getAllocationByteCount()` once per distinct source mask per scene. Count unique nonzero `mNativePaint` and `mNativeInstance` handles. In a second pass bind every cached shader and filter to a temporary paint and draw a 2×2 rectangle to materialize lazy handles. Exclude that temporary paint. The warmed column is an upper bound for these wrappers, including otherwise unused tones and artwork tints.
5. Compare both passes across 15 scenes and two resolutions. All 30 Java sizes, normal handle counts and mask measurements repeated exactly. Warming did not change the measured Java sizes.

Source anchors under `fire-tv/app/src/main/java/com/example/orbittv/` at the measured head are `OrbitTvAmbient.kt:83–116,159–160,213–248`, `TvVividBackdrop.kt:75–105,115–129,135–163` and `TvVividMotion.kt:19–35,96–111`.
