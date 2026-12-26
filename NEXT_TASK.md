# Next task

The stream first-load change is measured in `docs/performance/2026-12-16-stream-first-load.md`. `/stream` first-load transfer is 254,822 bytes (was 294,605) and decoded bytes are 874,814 (was 1,080,152). The connect preload 404 is gone. Visuals on `/stream`, `/app`, `/connect`, `/music`, and `/settings` were checked in headless Chrome.

Do not treat DOMContentLoaded on this VM as a win or a regression. Two cold samples were 56 ms and 111 ms against the audit's single 76 ms sample. The byte totals are the stable result.

## Do this next

1. On a device, trace `OrbitMotionView` (50 ms Android, 58 ms Fire TV Aurora, plus `motion.invalidate()` on every scroll) and `MainActivity.render()` rebuilding the foreground. Those are the larger user-facing costs, and this VM cannot show the frame-time delta.
2. After that, run the three TMDB home reads concurrently and defer the Linux library scan and the empty account-sync poll.

## Leave alone unless a new trace says otherwise

Catalogue spelling, the warm search cache, dynamic `hls.js` / `dashjs`, Glide poster sizes, and the liquid-glass slow-frame quality drop.

A pending edit adds a referrer declaration to `website/app/(media)/layout.tsx` and also touches `music-blueprint.css`, `settings/orion-settings.tsx`, `settings/settings.css`, `settings/stream-home-settings.tsx`, and `stream/catalog-rows.tsx`. This change only removed the `uploads.css` import from the layout.

## Orbit visualizer handoff

Android and Fire TV share the smooth, particle-free Oscilloscope (ORB-024). The TV Velvet Nebula background remains available. Linux alone offers [Strands (preview)](docs/VISUALIZER_STRANDS.md) alongside Classic, the default. The website lives in a separate private repository.

### Native idle and scope verification

Parked native canvases check playback-aligned channel power every 125 ms. The first poll at or above 0.003 RMS supplies the waveform and requests the spectrum. Anti-phase stereo keeps the gate awake even when the unchanged mono trace is flat. See [the audit](docs/VISUALIZER_AUDIT.md) for the PCM tests, bitmap comparisons and CI drift check.

### Before release

1. Refresh the Linux source records with the release owner. Verify a clean rebuild before updating any digest. See [the audit](docs/VISUALIZER_AUDIT.md).
2. Run the packaged app with a working Chromium sandbox. Play real music and check the style selector, reduced motion, pause and quiet-to-live wake. Compare CPU and frame times in Classic and Strands. Verify the installer on Linux.
3. Check native scope quality on Android and a Fire TV Stick at normal and throttled cadence. Measure redraws and memory use during background, battery saver and video transitions.

Keep the [existing performance work](docs/performance/) separate. Run the shared generator check after changing visualizer inputs.

## Cross-platform source review · 2026-12-26

Keep the source changes on a review branch. Before a release, qualify ordinary episode playback with a verified, authorized file on physical Fire TV hardware. Confirm advancing picture and native time, audio activity, seek, Back, and cold Resume within 500 ms of saved progress. Verify cancellation and an independently eligible alternate without a second viewer selection. Keep account creation and live service submissions separate from controlled recovery tests.

Retain open checks for TV focus stalls, physical Android coverage, desktop playback recovery after the first frame, and native Windows packaging, installation and execution. Review the scope of diagnostic logging before distributing binaries. Keep the existing release and upgrade channels unchanged.

## Paired discovery follow-up · 2026-12-26

Keep the episode-window regression in the [paired adapter checks](scripts/test_torznab_computer.py). For a new installation, verify the paired client's pinned TLS connection and a cold indexer response against the client's timeout. Keep these checks separate from playback and package qualification. See [paired lookup setup](docs/DEV_WORKFLOW.md#paired-torznab-lookup).
