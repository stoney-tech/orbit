# Next task

Status as of 2026-12-15 (see docs/DEVELOPMENT_HISTORY.md for evidence).

TorBox's ordinary `requestdl` link works for browser-style delivery: CORS, exact 206 ranges, seeking and identity all check out. But the link carries the full account API key (`/dld/<id>?token=<key>`), so it must never reach the browser. A later check of TorBox's official options found no key-free direct link on the current plan: requestdl with redirect, user_ip, append_name, zip_link and batch all embed the key, and T3 rejects presigned URLs. Website playback without the computer therefore needs a server-side relay.

1. Confirm with the hosting-account owner that the site's Cloudflare plan permits relaying video bytes from TorBox. This needs a paid Developer Platform/Workers plan or Enterprise; see Cloudflare's CDN service-specific terms. Do not buy anything without the owner.
2. If permitted, build the bounded, account-isolated relay route:
   - same-origin route with a per-user session check
   - short-lived HMAC ticket bound to user, file and expiry
   - Range passthrough, preserving 206/416
   - size and time caps
   - the key stays server-side, and no CDN URL appears in responses or logs
   - add tests
   - Upstream can be the requestdl `/dld/` link or T3 (`t3.nexus`, header-signed). Both return exact 206 ranges server-side.
3. In web-stream.tsx, handle `reason:'review'` from PR #10. Keep the edit playback-only.
4. Decide on MKV handling. 453 of 503 library videos are MKV. Safari can't play them natively, and Chromium handles only some codecs. Do not use TorBox createstream conversion.
5. Optional: ask TorBox support whether a key-free, file-scoped or short-lived link (or T3 presigned URLs) is planned. That would remove the need for a relay.
6. When a browser with media output is available, verify playback in Safari and Chrome.

Out of scope here: Android/Fire TV, and the signed-out Stream search, which another agent owns.
