# Performance development memory

Handoff after the 16 December 2026 audit. Detail and every measured figure live in `docs/performance/2026-12-16-audit.md`. This file is the running memory. Update it when a later change is measured.

## Problems identified

1. Android and Fire TV keep a full-screen ambient draw scheduled for the whole resumed session (about 50 ms, 58 ms on an animated Fire TV backdrop, 80 ms on low decoration) and also invalidate that view on every page scroll.
2. `MainActivity.render()` destroys and rebuilds the foreground view tree on navigation. Music lists are virtual. Stream, settings, and poster strips are not.
3. Cold `/stream` on the local worker transferred 294,605 bytes of `/_next` assets (1,080,152 decoded) in headless Chrome. The shared media stylesheet is 232,531 bytes. First paint used 145,099 of 268,945 parsed stylesheet bytes. `/app` shows "Opening Orbit…" and then client-redirects.
4. Uncached stream home runs movie discover, series discover, and trending serially, then walks Netflix rank metadata serially. Local artwork decode is a single thread.
5. Linux desktop starts `scanCatalog()` immediately when auto-scan is on (the default) and, once an account is connected, GETs watch-later and rewrites the encrypted sync file every 15 seconds. Library search plans as `SCAN media`.
6. `/connect` preloads `connection-DqkORz61.js`, which 404s. The chunk the client imports is `connection--GREHf9p.js`.

## Root causes

- `OrbitMotionView.onDraw` reschedules itself whenever motion is allowed and the background is enabled. Scroll listeners call `motion.invalidate()` on top of that clock. Fire TV's default style is Aurora.
- Page changes call `foreground.removeAllViews()` and construct new widgets on the UI thread.
- `website/app/(media)/layout.tsx` loads the full shell (theme, background, persistent music, eleven CSS entry points that build into one 232 KB stylesheet) for every media route. `startup-entry.tsx` navigates only after the client module runs.
- `loadHomeCatalogue` and `loadNetflixMetadata` are straight-line loops on `providerExecutor`. `OrbitArtwork` uses `Executors.newSingleThreadExecutor()`.
- `personal-main.cjs` starts the scan and the 15 second sync timer during `app.whenReady`. `runSync` always fetches and persists. `listMedia` filters with `title LIKE` / `corrections LIKE` / `metadata.value LIKE`.

## Optimizations implemented

None. This pass is the audit.

## Files modified

- `docs/performance/2026-12-16-audit.md` (created)
- `docs/performance/DEVELOPMENT_MEMORY.md` (created)
- `NEXT_TASK.md` (created)

## Before and after measurements

There is no "after". The before figures are the baselines in the audit. The ones a later patch in this environment can remeasure directly:

- Cold headless `/stream`: document TTFB 15 ms, DOMContentLoaded 76 ms, load 136 ms, `/_next` transfer 294,605 bytes, decoded 1,080,152 bytes. Chrome 157 headless, `--disable-gpu`, no `/dev/dri`, local workerd.
- `/stream` referenced assets: 32 files, 1,080,152 raw, 284,816 gzip6.
- `css/layout.KbJ-CmTW.css`: 232,531 raw, 39,805 gzip6.
- Cached `GET /api/search?q=daft`: 3.1 ms TTFB. Uncached sample: 727.8 ms TTFB including YouTube.
- Spelling `rank()` at 4,096 candidates: median 3.449–4.234 ms. Do not regress this for no gain, and do not treat it as the search bottleneck.
- Library page query, 20,000 synthetic rows: median 19.524 ms, plan `SCAN media`.

Device frame times, playback start, battery, and edge TTFB were not measured. Do not invent them.

## Functional verification

| Result | Class |
| --- | --- |
| Website install, build, release-manifest tests, overlay tests, local HTTP 200s, one cached and one uncached search | PASSED |
| Connect preload URL | FAILED (404). Page chunk that is actually imported returns 200. |
| FPS, playback, battery, production edge | SKIPPED |
| Android, Fire TV, packaged Linux, Windows, automotive, account sync, provider home latency | BLOCKED |

See the audit for the exact commands and the reason each blocked check could not run.

## Remaining bottlenecks

The six items above, in that order. Also still open, and explicitly not the next edit: liquid-glass shader cost (already adaptive), dash/hls payload at playback start (already lazy), and the duplicate Android/Fire TV trees (40 identical Kotlin files, 32 diverged). The duplication is a drift risk, not a runtime cost on one device.

## Platform-specific limitations

- This VM can rebuild `website` and remeasure loopback plus headless Chrome. It cannot produce a believable FPS number.
- Android and Fire TV need SDK platform 37, JDK 25, the pinned yt-dlp zipapp, and a matching mpv-android APK before Gradle will run. Device traces need the hardware named in the role (Tab A7 Lite, Fire TV Stick, and a desktop GPU).
- Linux Electron needs the packaged runtime and a display. The last repo-stated verification is the Ubuntu guest for `linux-1.5.3-beta.1.stability.3-2`, not this audit.
- Preview 51 on a real Fire Stick is still unverified by the project's own README. Do not describe a Fire TV performance change as device-verified until that hardware is in the loop.

## Recommended next actions

1. Reduce the media shell's first load and fix the connect preload. Re-run the cold `/stream` headless measurement and the gzip sums against the numbers above. This is the change this environment can prove.
2. On a device, trace `OrbitMotionView` and `render()` before editing them. The scroll `invalidate()` and the full-tree rebuild are the highest user-impact code, and this VM cannot show the frame-time delta.
3. After those, parallelize the three TMDB home reads and defer the Linux scan and the empty account-sync poll. Keep provider order, cancellation, and the encrypted sync file format.
4. Leave spelling, Glide poster sizing, lazy dash/hls, and the liquid-glass quality drop alone unless a new trace shows they dominate.
