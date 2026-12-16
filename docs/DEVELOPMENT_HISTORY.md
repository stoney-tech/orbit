# Development history

Short, factual log of checkpoints. Newest first. Signed URLs are redacted to scheme, host and path shape; account keys are never recorded.

## 2026-12-15: TorBox direct-delivery checkpoint (website, no computer)

Goal: can the Orbit website play an existing, completed TorBox file in the browser without the owner's computer, TorBox stream conversion (createstream) or a relay?

Scope and constraints:
- One existing completed file from the account library. No new search, nothing added or acquired.
- No createstream/transcode, no owner computer, no purchases.
- Browser player and site UI unchanged.

Run: Tue Dec 15 2026, 10:15–10:17 PM CST. It ran from a Linux box with Node 24, server-side only. The key came from an environment variable and was never printed.

File under test:
- Title "Sintel" (Blender open movie). MP4, 49,205,262 bytes, torrents library.
- The library has 123 torrent items with 503 completed video files: 453 MKV, 47 MP4, 3 AVI.

| Stage | Result | Evidence |
|---|---|---|
| 1. requestdl (redirect=false) | PASSED | HTTP 200, success=true, 1.9 s |
| 2. URL hygiene / tamper | FAILED (key exposure) | see 2 below |
| 3. CORS / ranges / identity / seek | PASSED (server-side, key-bearing URL) | see 3 below |
| 3. Expiry | see 3 below | no expiry in URL or headers |
| 4/5. Relay | BLOCKED | hosting plan not confirmed; nothing built |
| 6. Mediabunny parse (Node) | PASSED | MP4, H.264 + AAC, 888.09 s |
| 6. Safari | BLOCKED | no Safari available; codecs are Safari-compatible |

### 1. requestdl
`GET api.torbox.app/v1/api/torrents/requestdl?torrent_id=…&file_id=0&redirect=false` (key in `token`, server-side) returned 200 with one CDN URL.

### 2. URL hygiene and tamper tests
The URL shape is `https://nexus-240.cnam.tb-cdn.io/dld/<36-char id>?token=<ACCOUNT KEY>`.

The full account API key is in the query. It is present both raw and after %-decoding. This is the "private /dld/?token=" form that lib/stream-torbox.ts already refuses to send to browsers (`requiresPrivateTorBoxDownload`).

The path id is stable across requestdl calls for the same file. Tamper results (Range bytes=0-15):

| Request | Status |
|---|---|
| original | 206 |
| token removed | 400 ("missing field token") |
| path id altered, token kept | 400 |
| path id altered, no token | 400 |
| token altered | 401 |

The path id limits the link to one file, but the link cannot be used without the full account key. Giving it to a browser would expose a credential with full account access. **Direct browser delivery fails here, at the credential stage, not on transport.**

### 3. Transport, from the server (curl/Node), key-bearing URL
- **CORS:**
  - `Access-Control-Allow-Origin` reflects any Origin; tested `https://orbitmedia.app` and `https://example.invalid`.
  - The preflight (`OPTIONS`, request headers `range`) returns 200 with allow-methods `HEAD, GET` and allow-headers `range`.
  - There is no `Access-Control-Expose-Headers`, so browser JS cannot read `Content-Range`, `Accept-Ranges` or `ETag`. `Content-Length` and `Content-Type` are safelisted.
- **Ranges:**
  - `Accept-Ranges: bytes`.
  - `bytes=0-0`, `0-1023`, mid-file 1 KiB, suffix `-1024`, an EOF-overlapping range and 5 random 64 KiB seeks all returned 206 with exact Content-Range and Content-Length.
  - `bytes=<size>-` returned 416 with `bytes */49205262`.
- **Identity:**
  - A full GET returned 49,205,262 bytes, equal to the listing size, in 1.7 s.
  - First box `ftyp`, brand `isom`, `Content-Type: video/mp4`.
  - A repeated mid-file range was byte-identical (sha256 prefix 52efd087ad9df6f8).
- **Seek latency:** 360–552 ms per 64 KiB range.
- **Expiry:**
  - No expiry parameter in the URL. No `Expires` or `Cache-Control`. An `ETag` is present.
  - The URL is effectively the file path plus the account key, so it lasts as long as the key does. See the retest note at the end of this entry.

### 4/5. Relay
- A relay is needed only because of stage 2. Transport itself works.
- Hosting is a Cloudflare Workers site, and the repo has no wrangler config.
- Cloudflare's CDN terms (Free/Pro/Business) require a paid service, such as the Developer Platform, Stream or R2, to serve video. Video hosted outside Cloudflare remains restricted on the CDN.
- Whether this site's hosting account permits relaying TorBox bytes is unconfirmed, so it is BLOCKED. No relay was built.
- Design notes for when it is confirmed:
  - same-origin route
  - per-user session check
  - short-lived HMAC ticket bound to user, file and expiry
  - the server re-requests the link
  - Range passthrough with 206/416 preserved
  - size and time caps
  - no key or CDN URL in responses or logs

### 6. Mediabunny and Safari
- **Mediabunny 1.66.8**, installed in a scratch dir and not added to website deps, parsed the delivered bytes via `UrlSource` in Node:
  - container MP4, `video/mp4; codecs="avc1.64001f, mp4a.40.2"`
  - H.264 High L3.1, 563×240; AAC-LC 44.1 kHz stereo
  - duration 888.09 s
  - a packet read at 300 s worked; 2 HTTP requests
- **Safari:** BLOCKED, not run. MP4 + H.264 + AAC is Safari-compatible.
- **Caveat:** most of this library is MKV, which Safari does not play natively, and which Chromium plays only for some codecs.

### Expiry retest
- Same file path, re-authorized with the key, retested 8.4 min after it was saved (10:25 PM CST): still 206 with `ftyp`.
- The URL from the first requestdl call (about 10:15 PM) was not kept, because it contains the key.
- No TTL was observed within this window. Longer expiry is untested, and no TTL is documented in the response.
