# Next task

The 16 December 2026 performance audit is recorded in `docs/performance/2026-12-16-audit.md`. Development memory is `docs/performance/DEVELOPMENT_MEMORY.md`. No runtime optimization has been made, and none of the bottlenecks below is a verified improvement.

There was no `AGENTS.md` or prior `NEXT_TASK.md` in the tree. This file is the handoff.

## Do this next

1. Cut the web media shell's first load, and fix the `/connect` preload that requests `connection-DqkORz61.js` (HTTP 404). The chunk the client imports is `connection--GREHf9p.js`.
2. Re-measure before calling it done. Cold headless `/stream` baseline on this class of machine: document TTFB 15 ms, DOMContentLoaded 76 ms, load 136 ms, `/_next` transfer 294,605 bytes, decoded 1,080,152 bytes. Referenced assets 284,816 bytes gzip6. Shared shell CSS `layout.KbJ-CmTW.css` is 232,531 bytes raw / 39,805 gzip6. Method and host are in the audit. A smaller number on a different browser or a warm cache is not a win.
3. Do not start the Android or Fire TV paint changes until a device trace exists. The highest user-impact code is the always-on `OrbitMotionView` redraw (50 ms Android, 58 ms Fire TV Aurora, plus `motion.invalidate()` on every scroll) and `MainActivity.render()` rebuilding the foreground tree. Those edits are unverified if the only evidence is a local web build.

## Leave alone unless a new trace says otherwise

- Catalogue spelling (`rank()` median 3.5–4.2 ms at 4,096 candidates) and the warm search cache (3.1 ms TTFB for `q=daft`).
- Dynamic `hls.js` / `dashjs` imports, lazy music runtime, Glide poster sizes (`w185` / `w342`).
- Liquid-glass shader and its existing slow-frame quality drop.

## Still blocked here

Android and Fire TV Gradle (no SDK 37, JDK 21 versus CI JDK 25, native inputs not in git), device FPS, playback, battery, packaged Electron, Windows, automotive hardware, production edge latency, and signed-in sync. Classify those SKIPPED or BLOCKED. Do not estimate them.
