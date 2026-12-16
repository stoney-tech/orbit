# Stream first load — 16 December 2026

Follows the audit in the separate performance-baseline pull request. This change only delivers the same interface with less on the first request. No artwork, animation, or glass treatment was removed.

## Root causes

### Connect preload 404

`/connect` modulepreloaded `connection-DqkORz61.js` (HTTP 404) beside the chunk the browser actually executes (`connection--GREHf9p.js`). Nothing in the source hardcodes that hash.

`@vitejs/plugin-rsc` walks `chunk.imports` when it builds `clientReferenceDeps` (`collectAssetDepsInner`). `website/app/connect/connection.tsx` imports `connection.css`, and so do the account-sync, transfer, and Apple Music screens. Rolldown gives that shared CSS module its own JavaScript facade. After CSS extraction the facade is not written, and each importer is rewritten to `/* empty css */`. The assets manifest is captured before that drop, so the HTML still preloads the missing hash. The stylesheet `connection.*.css` is a separate, real file and was already linked.

The fix is `website/scripts/vite/emitted-preloads.mjs`. After the client build it removes JavaScript URLs in `clientReferenceDeps` that are not files in the client output, then the manifest is written. The omitted name on this build was `connection-DkiNg1ha.js` (the hash moves whenever the graph changes; the filter does not pin a hash).

### Shell CSS and the stream chunk

`website/app/(media)/layout.tsx` imported `globals.css`, and `globals.css` imported the full Tailwind sheet. The built media layout CSS was 232,531 bytes (39,805 gzip). About 89,094 bytes of that file were `@layer utilities` generated for the shadcn component library. Stream, music, settings, and connect do not render those components.

`web-stream.tsx` statically imported the player, TorBox picker, watch history, and Orion search, and `personal-videos.tsx` statically imported the uploader. Those modules were in the first-load graph even when the guest stream home did not render them.

## What changed

- `globals.css` imports Tailwind theme and preflight only. `components/ui/utilities.css` holds `@import "tailwindcss/utilities"` and is imported by `components/ui/button.tsx`, so the utility sheet travels with that library.
- `uploads.css` moved from the media layout to `uploader.tsx`. The layout edit is that one import. The metadata block, including where a referrer declaration would go, was not touched.
- `web-stream.tsx` loads the player, TorBox picker, watch history, and Orion search with `lazy()`. `personal-videos.tsx` loads the uploader the same way, and only after Add a video file is chosen.
- The preload filter above.

## Measurements

Same method as the audit: Node v22.24.0, local `npm run start` (workerd on 127.0.0.1:8787), Chrome 157 headless, `--disable-gpu`, no `/dev/dri`, a fresh profile per navigation. Byte totals are `performance.getEntriesByType('resource')` for URLs containing `/_next/`.

| | Audit baseline | This build |
| --- | --- | --- |
| `/stream` `/_next` transfer | 294,605 | 254,822 (−39,783, −13.5%) |
| `/stream` `/_next` decoded | 1,080,152 | 874,814 (−205,338, −19.0%) |
| `/stream` document TTFB | 15 ms | 18 ms and 29 ms |
| `/stream` DOMContentLoaded | 76 ms | 56 ms and 111 ms |
| `/stream` load | 136 ms | 144 ms and 159 ms |
| `/app` `/_next` transfer | 230,944 | 216,028 (−14,916, −6.5%) |
| `/app` `/_next` decoded | 841,688 | 739,978 (−101,710, −12.1%) |
| `/app` final title | Set up Orbit | Set up Orbit |
| Layout CSS raw / gzip6 | 232,531 / 39,805 | 130,181 / 24,242 |
| `web-stream` chunk raw / gzip6 | 205,006 / 61,063 | 130,381 / 38,675 |
| Wire layout CSS on `/stream` | (inside the 294,605) | 24,542 |
| Wire `web-stream` chunk | (inside the 294,605) | 38,979 |

The two after timing samples are the same byte totals. DOMContentLoaded moved both below and above the single audit sample. Treat the byte totals as the comparison. This machine still has no GPU, so these are not frame times.

`/connect` modulepreloads: 14 script URLs, every one HTTP 200. No request for a missing `connection-*.js` facade.

Build: `npm run build` exit 0 in 10.567 s. Release-manifest tests 7/7. Linux overlay tests 12/12.

## Visual check

Headless Chrome, 1280×800, same five routes before and after. Glass, type, accent buttons, the music orb, the stream empty library, the settings General panel, and the connect sign-in state match. Background motion means the PNGs are not pixel-identical. No missing artwork or flat fallback was introduced.

## Verification

| Check | Class |
| --- | --- |
| Production build | PASSED |
| Release-manifest tests, overlay tests | PASSED |
| Connect modulepreload URLs exist | PASSED (previously FAILED) |
| Cold `/stream` and `/app` byte totals below the audit baselines | PASSED |
| Cold `/stream` DCL/load versus the single audit sample | PASSED as two noisy samples (56/144 ms and 111/159 ms) around the audit's 76/136 ms. Not a claimed speedup. |
| Visual check of `/stream`, `/app`, `/connect`, `/music`, `/settings` | PASSED |
| Frame rate, playback start, device traces | SKIPPED. No GPU and no device. |
| Android, Fire TV, packaged Electron | BLOCKED. Unchanged from the audit. |

## Files

- `website/scripts/vite/emitted-preloads.mjs` (new)
- `website/vite.config.ts`
- `website/app/globals.css`
- `website/components/ui/utilities.css` (new)
- `website/components/ui/button.tsx`
- `website/app/(media)/layout.tsx` (removed the `uploads.css` import only)
- `website/app/uploader.tsx`
- `website/app/stream/web-stream.tsx`
- `website/app/stream/personal-videos.tsx`

Not edited, because another change is pending there: `music-blueprint.css`, `settings/orion-settings.tsx`, `settings/settings.css`, `settings/stream-home-settings.tsx`, `stream/catalog-rows.tsx`.
