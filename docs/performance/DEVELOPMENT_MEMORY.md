# Performance development memory

Updated after the stream first-load change. The audit baselines and the ranked list live in the performance-audit pull request. This branch records what was implemented and remeasured.

## Problems identified

1. `/connect` preloaded a CSS-facade chunk that Rolldown does not emit.
2. The media layout CSS carried the full Tailwind utility sheet (89,094 bytes in `@layer utilities`) onto `/stream`.
3. The stream page statically imported the player, TorBox picker, watch history, Orion search, and uploader.

## Root causes

- `collectAssetDepsInner` in `@vitejs/plugin-rsc` records `chunk.imports` before empty CSS facades are dropped.
- `globals.css` imported `tailwindcss`, and the media layout imports `globals.css`.
- `web-stream.tsx` and `personal-videos.tsx` used static imports for panels that the guest home does not render.

## Optimizations implemented

- Drop unemitted JavaScript URLs from the client-reference manifest before it is written.
- Keep Tailwind theme and preflight on the shell. Load utilities with `components/ui/button.tsx`.
- Load upload styles with the uploader. Lazy-load the player, TorBox picker, watch history, Orion search, and uploader.

## Files modified

See `docs/performance/2026-12-16-stream-first-load.md`. The media layout change is the removal of the `uploads.css` import. Metadata was not edited.

## Before and after

| | Before | After |
| --- | --- | --- |
| `/stream` transfer | 294,605 | 254,822 |
| `/stream` decoded | 1,080,152 | 874,814 |
| `/app` transfer | 230,944 | 216,028 |
| Layout CSS raw | 232,531 | 130,181 |
| `web-stream` chunk raw | 205,006 | 130,381 |

Timing samples on this VM stayed in the same band as the audit's single sample. No frame-rate claim.

## Functional verification

| Result | Class |
| --- | --- |
| Build, release-manifest tests, overlay tests, connect preloads, byte reductions, visual check of five routes | PASSED |
| FPS, playback, battery, edge latency | SKIPPED |
| Android, Fire TV, packaged Linux, Windows, automotive | BLOCKED |

## Remaining bottlenecks

1. Always-on `OrbitMotionView` redraw, plus scroll calling `motion.invalidate()`. Needs a device trace.
2. `MainActivity.render()` rebuilds the foreground tree.
3. Serial TMDB discover on the uncached stream home.
4. Linux desktop scan at startup and the 15 second account-sync poll.

## Recommended next actions

Trace `OrbitMotionView` and `render()` on a Fire Stick or a low-RAM Android device before editing them. Do not rewrite catalogue spelling or remove glass, dash/hls splitting, or the liquid-glass quality drop.

## Cross-platform review · 2026-12-26

This source update covers episode identity and discovery diagnostics, verified-source recovery and cancellation, TV focus and transport, native Android progress labels, shared visualizer inputs, desktop packaging checks and platform-specific fullscreen handling. The local workflow is documented in [Local Orbit checks](../DEV_WORKFLOW.md).

Controlled TV playback verified a switch to another eligible source without an additional selection, plus pause, seek and cold restoration. The isolated Android run verified the returning Resume label. Desktop fixture checks cover exact matching and ready-file startup recovery. These scopes do not establish live provider availability, speaker audibility, physical handset latency, sustained graphics performance or native Windows operation. The branch contains source and tests only. Release qualification remains open.

## Paired episode result limit · 2026-12-26

The computer adapter applied its 30-reference limit before episode matching. A synthetic 100-row search reproduced a valid label falling outside that window at rank 45. The updated adapter places matching title and episode labels first while preserving provider order within each group. It keeps original metadata intact and never submits a release. The initial regression failed and the corrected eight-case offline suite passed. The client still verifies the actual child and requires explicit confirmation for an undated episode when the edition cannot be verified.
