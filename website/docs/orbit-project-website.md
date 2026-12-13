# Orbit project website

Public project links use native browser anchors for route and fragment navigation. The web player keeps its existing navigation.

The project homepage lives at `/`. The existing player opens at `/app`, then follows the saved startup preference. The Music, Stream, Settings, connection, and sync URLs keep their original paths. The two route groups load separate layouts. Public pages use the existing theme clock and orb without loading the persistent playback workspace. The PWA keeps its existing application ID and starts at `/app`. Legacy installed launches, setup links, and password-reset links still reach the player.

## Repository and distribution

Set the verified GitHub repository in [`lib/project/project-config.json`](../lib/project/project-config.json) using the `owner/repository` format. Keep it empty while the source release is being prepared. The site uses the source status on About, and Downloads explains which platform builds are available.

- Set `license` to the selected license name once the actual repository license is approved. Set `licenseFile` and `noticeFile` to the existing repository-relative paths. The site only describes the project as publicly open source when its repository and license link are configured.
- Set `contributingFile` and `securityFile` only after those files exist. Configure `supportContact`, `securityContact`, and `copyrightContact` with approved project addresses. The latter two default to the support mailbox. Set `discussions` to `true` after Discussions is enabled. Source, releases, and issues URLs all derive from the same repository setting.
- Use [`lib/project/release-manifest.json`](../lib/project/release-manifest.json) for the release review and the Downloads page. Android, Fire TV, and Linux have explicit recommended, experimental, and previous selections. A candidate with `publication: null` has no download action.
- After an approved release is uploaded and its public assets are reachable, download the complete binary without authentication. Match its size, SHA-256, identity, architecture, signing information and source provenance to the manifest. Retain the readback evidence with the release review.
- Fill the publication date, exact versioned binary URL, release-notes URL, `SHA256SUMS` asset URL, source commit and platform-prefixed tag, and public readback receipt. Update the selected release intentionally and run the manifest tests before deploying. For materially changed binary bytes, use a new version and filename.
- Downloads renders the reviewed manifest shipped with the site. Its data remains available when live release metadata is unavailable. Website requests to GitHub stay in explicit user links.

## Hosting and private libraries

The site uses its existing D1 and R2 bindings. Audio objects, playlist IDs, and saved playback progress retain their existing paths and identifiers. Historic bundled audio metadata and covers are read from a private R2 object only after the existing owner account is authenticated. New uploads are private by default. An explicit Share action is required to make a track visible to other listeners. Uploads created when audio was automatically public remain available to their owners.

An operator can restore the backed-up private catalogue without exposing it as a static asset. The restore action requires a short-lived runtime secret and accepts only one archive with the exact approved hash and size. It is disabled when the secret is absent or expired. Store the encrypted runtime configuration in Sites and keep all restore files outside the source tree and deployment artifact.

Orbit’s desktop host and the optional paired-computer relay use separate connection paths. The current desktop host is loopback-only and authorizes clients with HTTPS pairing. The browser relay requires a paired computer to be online. See [the Stream setup guide](orbit-stream.md) for the relay’s playback requirements.

## Development and review

With the existing dependencies installed, run `node scripts/run-framework.mjs dev --port 5187` for a loopback preview or `node scripts/run-framework.mjs build` to build the existing Cloudflare Worker. The project content and platform status are in `lib/project/content.ts`. Update availability when testing or release evidence changes. Capture screenshots using controlled media and check that artwork, accounts, and servers in each image are suitable for publication.

Run `node --test scripts/project-releases.test.cjs` for the manifest and release-link checks. Use the existing Electron test environment with `ORBIT_PROJECT_PREVIEW` pointing to a local preview to run `scripts/project-site-browser.test.cjs`. Set `ORBIT_PROJECT_SCREENSHOTS` to a directory for browser screenshots and metrics. Run `scripts/music-workspace-browser.test.cjs` and `scripts/stream-setup-browser.test.cjs` against the same local preview for playback and setup regression coverage.

Before a source release, use the existing Orbit attribution registry and inspect exact package contents. Bundled native components need release-specific notice and corresponding-source review. The published website build excludes the historic personal library. The old private Git history still contains those files. Export a clean, reviewed source snapshot before any public repository release. Review the draft privacy policy and terms against the final hosting, distribution, and account configuration.

- [GitHub release API](https://docs.github.com/en/rest/releases/releases)
- [Orbit plugin SDK](orbit-plugin-sdk.md)
- [FFmpeg licensing guidance](https://ffmpeg.org/legal.html)
- [TMDB API attribution guidance](https://developer.themoviedb.org/docs/faq)
