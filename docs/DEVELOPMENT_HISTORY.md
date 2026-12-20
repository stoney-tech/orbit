# Development history

This archive preserves the December 15 observations from Orbit #12. The website now lives in [Orbitmedia-website](https://github.com/stoney-tech/Orbitmedia-website). See [current follow-up steps](../NEXT_TASK.md#torbox-delivery-follow-up-for-the-website).

## 2026-12-15: TorBox direct-delivery checkpoint (website, no computer)

Goal: can the Orbit website play an existing, completed TorBox file in the browser without the owner's computer, TorBox stream conversion (createstream) or a relay?

Scope and constraints:
- One existing completed file from the account library. No new search, nothing added or acquired.
- No createstream/transcode, no owner computer, no purchases.
- Browser player and site UI unchanged.

Run: Tue Dec 15 2026, 10:15–10:17 PM CST. It ran from a Linux box with Node 24, server-side only. The key came from an environment variable and was never printed.

File under test:
- Title "Sintel" (Blender open movie). MP4, 49,205,262 bytes, torrents library.
- The library snapshot contained 123 torrent items with 503 completed video files (453 MKV, 47 MP4 and 3 AVI).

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
The historical server-side request to `/torrents/requestdl` returned HTTP 200 with one CDN URL. The current probe sends the key only in the API request’s `Authorization: Bearer` header. Bearer authentication has only been tested with mocks and remains unverified against real TorBox.

### 2. URL hygiene and tamper tests
The CDN returned a file-specific path under `/dld/` with a credential in the query string. The full URL is omitted.

The raw and decoded query both contained the full account API key. The website delivery code blocked disclosure to the browser.

The path id is stable across requestdl calls for the same file. Tamper results (Range bytes=0-15):

| Request | Status |
|---|---|
| original | 206 |
| token removed | 400 ("missing field token") |
| path id altered, token kept | 400 |
| path id altered, no token | 400 |
| token altered | 401 |

The path identified one file, but playback required the full account key. The credential exposure ruled out handing this link to the browser.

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
  - The short retest below established a lower bound only. No link lifetime could be inferred from the account key lifetime.

### 4/5. Relay
- A relay is needed only because of stage 2. Transport itself works.
- The tested site used Cloudflare Workers. Check the current hosting configuration in the separate website repository.
- The team flagged Cloudflare video delivery restrictions for review with the plan owner. Confirm the applicable terms before deployment.
- The hosting plan was unconfirmed at this checkpoint. The subsequent [website relay proposal](https://github.com/stoney-tech/Orbitmedia-website/pull/5) needs separate review.
- Design notes for when it is confirmed:
  - same-origin route
  - per-user session check
  - short-lived HMAC ticket bound to user, file and expiry
  - the server re-requests the link
  - Range passthrough with 206/416 preserved
  - size and time caps
  - no key or CDN URL in responses or logs

### 6. Mediabunny and Safari
- The team ran **Mediabunny 1.66.8** in a scratch directory and parsed the delivered bytes via `UrlSource` in Node.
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
  - **Current probe policy** (separate from the historical documentation) — use server-side Bearer authentication for `requestdl`. Real TorBox support for this method is unverified.
  - "With `redirect=true` this URL works as a permalink that redirects to the CDN link. To invalidate such permalinks, reset your API key or delete the item from your dashboard."
  - TorBox warns that download links carrying the credential should be protected like the account key.
  - OAuth: "The access token you receive is the user's API key: there is no refresh token and it does not expire."
- **api-docs.torbox.app/operations/request_torrent_download_link:**
  - "This endpoint opens the link for 3 hours for downloads. … The 1 hour time limit is simply for starting downloads."
  - The probe sends only `torrent_id`, `file_id` and `redirect` as request parameters.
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
| requestdl `redirect=true` | 307 to CDN download | yes | no (token removed → 400) | FAILED |
| requestdl `redirect=false` | CDN download | yes | no (400) | FAILED |
| requestdl `user_ip=8.8.8.8` | Different CDN node | yes | no (400) | FAILED |
| requestdl `append_name=true` | CDN download with filename | yes | n/a | FAILED |
| requestdl `zip_link=true` | CDN ZIP download | yes | n/a | FAILED (also a zip, not playable) |
| `requestdl/batch` (GET) | Batch CDN download | yes | n/a | FAILED |
| T3 SigV2 presigned URL (`AWSAccessKeyId/Expires/Signature`, no key in URL) | `t3.nexus/torbox/<object>` | no | — | FAILED: 400 `InvalidRequest`: "Query string authentication (presigned URLs) is not accepted, sign the request in the Authorization header instead." |
| T3 SigV4 presigned URL (`us-east-1` and `auto`) | same | no | — | FAILED: same 400 |
| T3 header-signed GET (server-side, for comparison) | — | — | — | Works (206, `bytes 0-15/49205262`, `ftyp`) but needs the key to sign. A `<video>` element can't send an Authorization header. |

Notes:
- T3 is reachable on this plan: ListBuckets 200 (`torbox`), 123 top-level prefixes, and the Sintel object is found by matching size.
- The `/dld/<36>` path id is not the account Auth ID.
- The earlier scope tests found that altering the file-specific path ID returned 400 and altering the credential returned 401. The key-free variants failed authorization, so the earlier range and seek results apply only to the historical credential-bearing link. The current probe blocks such links before contacting the CDN.

### Conclusion
- None of the tested options on this account let a browser fetch the file directly without access to the account credential.
- All historically tested `requestdl` links embedded the key. The current Bearer-header probe has not been tested against real TorBox. The earlier results do not establish whether Bearer works or what links it returns.
- T3 rejects presigned URLs.
- WebDAV uses the key or the password as Basic auth, per the support article.
- OAuth tokens are the key itself.
- The hosted, account-isolated relay remained a fallback pending confirmation of the hosting plan at the time of the check.
- A relay could fetch from either the `/dld/` link or T3 with header signing. Both were shown to return exact 206 ranges server-side.
