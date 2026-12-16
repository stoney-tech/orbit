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

## 2026-12-15 (later): T3 question. Can Orbit authorize while TorBox serves bytes directly, without the key reaching the browser?

Run: 10:49–10:52 PM CST, server-side only, on the same "Sintel" MP4 (torrent item, file 0, 49,205,262 bytes). Same constraints as above: no search, no new files, no createstream/conversion, no computer, no purchases.

Account: `/user/me` reports `plan: 1`, which looks like Essential. Neither the API key nor the account Auth ID was printed or recorded.

### What TorBox's official docs say (quoted)
- **api-docs.torbox.app/docs/authentication:**
  - "The key gives full access to your account, so keep it out of source control and client-side code."
  - "The download link endpoints (`/torrents/requestdl`, `/usenet/requestdl`, `/webdl/requestdl` and their `/batch` variants) take the key as the `token` query parameter".
  - "With `redirect=true` this URL works as a permalink that redirects to the CDN link. To invalidate such permalinks, reset your API key or delete the item from your dashboard."
  - "A URL with `token=` contains your key. Share it only with people you would give your key to."
  - OAuth: "The access token you receive is the user's API key: there is no refresh token and it does not expire."
- **api-docs.torbox.app/operations/request_torrent_download_link:**
  - "This endpoint opens the link for 3 hours for downloads. … The 1 hour time limit is simply for starting downloads."
  - Parameters: `token` ("Your API Key"), `torrent_id`, `file_id`, `zip_link`, `user_ip` ("The user's IP to determine the closest CDN"), `redirect`, `append_name`.
  - Responses include `307`.
  - There is no scoped, short-lived or public-link parameter.
- **support.torbox.app/en/articles/15315517:** "TorBox download links are valid for 3 hours." An expired link "returns an invalid presigned token error".
- **support.torbox.app/en/articles/15531689-torbox-t3:**
  - "T3 (TorBox Tunneled Transfer) is TorBox's S3 Compatible service … currently, TorBox's T3 is Read Only".
  - "Server URL: https://t3.nexus", "Access Key ID: Your TorBox Auth ID", "Secret Access Key: Your TorBox API Key".
  - "T3 is only served over CloudFlare".
- **torbox.app/changelog:**
  - v9.3.1 adds `files`/`active` to `/mylist`.
  - v9.3 adds `/requestdl/batch`.
  - The T3 entries are v9.1 ("Allows v4a authentication … T3 supports all authentication types available") and v9.3 (efficiency).
  - `/myitem` is listed in the API reference (`GET /v1/api/torrents/myitem`).
  - No entry adds scoped or key-free download links.
- **torbox.app/pricing:** Essential ($3/mo) includes "API Access", "3rd Party Apps" and "Web Downloads". It does not include "Web Player"; that and "Unlimited Usenet Downloads + NNTP" are Pro-only.

### Per-variant results (Range `bytes=0-15` unless noted)

| Variant | Browser-facing URL | Key in URL (raw/decoded) | Works without key | Result |
|---|---|---|---|---|
| requestdl `redirect=true` | 307 → `nexus-240.cnam.tb-cdn.io/dld/<36>?token` | yes | no (token removed → 400) | FAILED |
| requestdl `redirect=false` | `nexus-240.cnam.tb-cdn.io/dld/<36>?token` | yes | no (400) | FAILED |
| requestdl `user_ip=8.8.8.8` | `nexus-336.wnam.tb-cdn.io/dld/<36>?token` (different CDN node) | yes | no (400) | FAILED |
| requestdl `append_name=true` | `…/dld/<36>?token&filename` | yes | n/a | FAILED |
| requestdl `zip_link=true` | `store-085.wnam.tb-cdn.io/zip/<36>?token` | yes | n/a | FAILED (also a zip, not playable) |
| `requestdl/batch` (GET) | `nexus-220.cnam.tb-cdn.io/…?token` | yes | n/a | FAILED |
| T3 SigV2 presigned URL (`AWSAccessKeyId/Expires/Signature`, no key in URL) | `t3.nexus/torbox/<object>` | no | — | FAILED: 400 `InvalidRequest`: "Query string authentication (presigned URLs) is not accepted, sign the request in the Authorization header instead." |
| T3 SigV4 presigned URL (`us-east-1` and `auto`) | same | no | — | FAILED: same 400 |
| T3 header-signed GET (server-side, for comparison) | — | — | — | Works (206, `bytes 0-15/49205262`, `ftyp`) but needs the key to sign. A `<video>` element can't send an Authorization header. |

Notes:
- T3 is reachable on this plan: ListBuckets 200 (`torbox`), 123 top-level prefixes, and the Sintel object is found by matching size.
- The `/dld/<36>` path id is not the account Auth ID.
- The scope tests from the first checkpoint still apply: the path id is file-specific (altered → 400) and an altered token gives 401. Because every key-free variant failed at authorization, the CORS, range, identity and seek checks were not repeated. They already PASSED on the key-bearing `/dld/` URL earlier today.

### Conclusion
- No variant passed. On the current plan, TorBox offers no official way for Orbit's server to authorize a browser to fetch bytes directly from TorBox without the browser holding the account key.
- `requestdl` links always embed the key.
- T3 rejects presigned URLs.
- WebDAV uses the key or the password as Basic auth, per the support article.
- OAuth tokens are the key itself.
- The hosted, account-isolated relay remains the fallback, and it is still BLOCKED pending confirmation that the hosting plan allows relaying video bytes.
- A relay could fetch from either the `/dld/` link or T3 with header signing. Both were shown to return exact 206 ranges server-side.
