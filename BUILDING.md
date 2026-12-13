# Build Orbit

| Directory | What it contains |
| --- | --- |
| `website` | Existing public site, browser media app and desktop/shared helpers. This includes the mobile build's shared Xbox and provider source paths. |
| `android` | Android Beta 18 source and Gradle wrapper. |
| `fire-tv` | Fire TV Preview 50 source and Gradle wrapper. This is still the H61 Scope, including the earlier particles. |
| `linux-overlay` | The maintained desktop overlay modules and tests. The base Electron app needs separate source and build provenance. |

## Website

Use Node.js 24 and npm with the checked-in lockfile. Run from `website`.

```sh
npm run install:ci
npm run dev
```

To package the Worker locally, use the development bindings.

```sh
test -e .openai/hosting.json || cp .openai/hosting.example.json .openai/hosting.json
npm run build
```

Use separate test storage and credentials for account-backed flows. The publishing project identity and production configuration live outside this source snapshot.

## Native Android and Fire TV

Install Android SDK Platform 37, the matching available build-tools, JDK 25 and Node.js. The Gradle wrapper pins its distribution and checksum. The `orbitWebsite` property points at the shared generators and provider inputs. On the workstation the same SDK and wrappers assembled the private archives. A GitHub-hosted toolchain run is a separate check.

Obtain the `yt-dlp` zipapp asset from the [pinned upstream 2026.11.23 release](https://github.com/yt-dlp/yt-dlp/releases/tag/2026.11.23). The staging command verifies the exact bytes already expected by the two application sources. APKs and upstream executable build inputs stay outside Git.

```sh
site_source="$(pwd)/website"
(cd website && npm run install:ci)
python3 scripts/stage-android-download-input.py /path/to/yt-dlp
(cd android && ./gradlew -PorbitWebsite="$site_source" :app:testDebugUnitTest)
(cd fire-tv && ./gradlew -PorbitWebsite="$site_source" :app:testFireTvDebugUnitTest :app:testMobileDebugUnitTest)
```

For a runnable local APK, stage playback libraries from a locally obtained, matching mpv-android APK. `native-inputs.json` records each expected binary and the entire upstream APK digest. The helper verifies both before writing libraries. Review the accompanying source and notice requirements before redistributing a resulting package.

```sh
python3 scripts/stage-android-native.py /path/to/upstream-2026-09-17.apk android
python3 scripts/stage-android-native.py /path/to/upstream-2026-09-17.apk fire-tv
(cd android && ./gradlew -PorbitWebsite="$site_source" :app:assembleDebug)
(cd fire-tv && ./gradlew -PorbitWebsite="$site_source" :app:assembleFireTvDebug)
```

`android` also has the original `:app:assemblePublicBeta` production configuration. Official APKs are signed locally with the recorded compatible release certificate. An ordinary local development APK has a different signing context and must be tested in a separate profile or device.

The existing Fire TV target creates a debuggable private preview. Public Fire TV packaging requires a qualified release variant, explicit signing verification and the complete downloader/runtime notices. Keep that packaging change separate from the player and its buffering presentation.

The Fire TV source build uses the existing procedural background fallback for raster artwork held out of this source snapshot.

## Linux

Run the standalone overlay tests from this root.

```sh
node --test linux-overlay/tests/audio-policy.test.cjs linux-overlay/tests/catalogue-spelling.test.cjs
```

The existing `build-overlay.cjs` takes the checkpoint parent, output ASAR path, TypeScript module path and Electron ASAR module path. It also requires the matched unpacked assets and baseline renderer code. The original private packaging layout supplies the existing visualizer generator and desktop download helper. Some tests consequently require their exact base package or an isolated desktop with native media. See [release preparation](RELEASE.md) for the portable packaging gate.

Linux distribution needs a complete Electron runtime and normal sandboxed launcher validated against a clean profile. Preserve the verified host security context for current local installations.
