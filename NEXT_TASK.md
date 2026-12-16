# Next task

The stream first-load change is measured in `docs/performance/2026-12-16-stream-first-load.md`. `/stream` first-load transfer is 254,822 bytes (was 294,605) and decoded bytes are 874,814 (was 1,080,152). The connect preload 404 is gone. Visuals on `/stream`, `/app`, `/connect`, `/music`, and `/settings` were checked in headless Chrome.

Do not treat DOMContentLoaded on this VM as a win or a regression. Two cold samples were 56 ms and 111 ms against the audit's single 76 ms sample. The byte totals are the stable result.

## Do this next

1. On a device, trace `OrbitMotionView` (50 ms Android, 58 ms Fire TV Aurora, plus `motion.invalidate()` on every scroll) and `MainActivity.render()` rebuilding the foreground. Those are the larger user-facing costs, and this VM cannot show the frame-time delta.
2. After that, run the three TMDB home reads concurrently and defer the Linux library scan and the empty account-sync poll.

## Leave alone unless a new trace says otherwise

Catalogue spelling, the warm search cache, dynamic `hls.js` / `dashjs`, Glide poster sizes, and the liquid-glass slow-frame quality drop.

A pending edit adds a referrer declaration to `website/app/(media)/layout.tsx` and also touches `music-blueprint.css`, `settings/orion-settings.tsx`, `settings/settings.css`, `settings/stream-home-settings.tsx`, and `stream/catalog-rows.tsx`. This change only removed the `uploads.css` import from the layout.
