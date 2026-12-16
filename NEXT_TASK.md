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

## TorBox delivery follow-up for the website

The [December 15 checkpoint](docs/DEVELOPMENT_HISTORY.md) records historical server-side tests.
The tested download links exposed the account credential. Keep those links on the server.
T3 accepted header signing and rejected the tested presigned URLs.

1. Confirm video relay permissions and costs with the hosting-account owner before deployment.
   Check the current Cloudflare plan and terms. Do not buy anything without owner approval.
2. Review the [website relay proposal](https://github.com/stoney-tech/Orbitmedia-website/pull/5) against the current website.
   - Check the session and bind each short-lived ticket to the user, file and expiry.
   - Preserve 206 and 416 responses, enforce size and time limits, and test account isolation.
   - Keep credentials and upstream URLs out of browser responses and logs.
   - Compare server-side download links with header-signed T3 requests.
3. Verify that ambiguous releases open the file picker on both Stream routes.
   Website [#8](https://github.com/stoney-tech/Orbitmedia-website/pull/8) and Orbit #27 and #31 supersede the earlier matching proposal.
4. Check MKV container and codec support. The recorded sample included 453 MKVs among 503 videos.
   Avoid TorBox stream conversion for this test.
5. Ask TorBox whether a short-lived, file-scoped delivery option is available.
6. Verify seeking, sound and picture in Safari and Chrome using authorized media.
   Run the optional probe only on a trusted server with private output and an existing completed file.
   The probe sends the key only in the API request’s `Authorization: Bearer` header. Bearer auth has only been tested with mocks and has not been verified against real TorBox.
