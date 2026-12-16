# Build Orbit

| Directory | What it contains |
| --- | --- |
| `shared-app-inputs` | The shared Xbox generator inputs, provider and catalogue assets, and locked npm dependencies that the Android and Fire TV builds read. These files came from `website/` before the website moved to its own repository. |
| `release-manifest` | The reviewed release manifest and project configuration used by the public release readback. |
| `android` | Android Beta 18 source and Gradle wrapper. |
| `fire-tv` | Fire TV Preview 51 source and Gradle wrapper. |
| `linux-overlay` | The maintained desktop overlay modules and tests. |
| `linux-release` | The editable renderer, base application source, overlay and packaging inputs that rebuild the Ubuntu installer. |

## Website

The public site and browser media app now live in a separate website repository. Build and test them there. The Downloads page and other site links to this repository's GitHub releases are unchanged.

## Native Android and Fire TV

Install Android SDK Platform 37, the matching available build-tools, JDK 25 and Node.js. The Gradle wrapper pins its distribution and checksum. The `orbitWebsite` property points at the shared generators and provider inputs. On the workstation the same SDK and wrappers assembled the private archives. A GitHub-hosted toolchain run is a separate check.

Obtain the `yt-dlp` zipapp asset from the [pinned upstream 2026.11.23 release](https://github.com/yt-dlp/yt-dlp/releases/tag/2026.11.23). The staging command verifies the exact bytes already expected by the two application sources. APKs and upstream executable build inputs stay outside Git.

```sh
site_source="$(pwd)/shared-app-inputs"
(cd shared-app-inputs && npm ci --workspaces=false --include=dev --no-audit --no-fund)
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

For the regular signed Fire TV release variant, follow [the Fire TV release build instructions](BUILD-FIRE-TV-RELEASE.md). Build `:app:assembleFireTvRelease` and use the matched native and downloader inputs. Review the exact build's qualification before upgrading an existing device.

The Fire TV source build uses the existing procedural background fallback for raster artwork held out of this source snapshot.

## Linux

Run the standalone overlay tests from this root.

```sh
node --test linux-overlay/tests/audio-policy.test.cjs linux-overlay/tests/catalogue-spelling.test.cjs
```

For the Ubuntu 26.04 AMD64 release, [rebuild the app components](linux-release/source-records/BUILD-APP.md) using the matching npm source companion. The build verifies the original renderer, the Linux overlay and the complete application archive. Then [build the Ubuntu package](linux-release/packaging/ubuntu/README.md) from those components and the pinned Electron release. The [third-party source inventory](linux-release/THIRD_PARTY_SOURCES.md) lists the dependency sources, checksums and notices.
