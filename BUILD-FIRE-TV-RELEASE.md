# Orbit Fire TV Preview 51 source and packaging

This local source packet prepares the regular Fire TV release variant, package `com.example.orbittv.firetv`, version `1.9.17-firetv-preview.51`, code `28`, minimum API 30, `armeabi-v7a`. It derives from the reviewed Orbit source commit `b267c535eeadb0d541be36acd292ee22be816e28` and the package-only delta in `fire-tv/`. The existing `fireTvDebug` and mobile variants retain their earlier identities. The normal launcher label is Orbit. The eleven Fire TV reference rasters remain with the private recovery checkpoint. The same named backdrop choices use their existing procedural rendering fallback in this source.

Use JDK 25, Android SDK Platform 37, Android Build Tools 36.0.0, Node.js 24, Python 3 and the checked-in Gradle 9.6.0 wrapper. Install the shared package dependencies from `shared-app-inputs/package-lock.json`. The Fire TV Xbox and shared media generators read their existing shared input files during the build.

Download the original [yt-dlp 2026.11.23 zipapp](https://github.com/yt-dlp/yt-dlp/releases/tag/2026.11.23) and [mpv-android 2026-09-17 universal APK](https://github.com/mpv-android/mpv-android/releases/tag/2026-09-17). The staging commands verify their exact expected digests. Gradle resolves the remaining pinned Maven artifacts, including youtubedl-android 0.18.1. Signing material and owner configuration live outside this source packet.

```sh
site_source="$(pwd)/shared-app-inputs"
(cd shared-app-inputs && npm ci --workspaces=false --include=dev --no-audit --no-fund)
python3 scripts/stage-android-download-input.py /path/to/yt-dlp
python3 scripts/stage-android-native.py /path/to/app-default-universal-release.apk fire-tv
(cd fire-tv && ./gradlew -PorbitWebsite="$site_source" \
  :app:assembleFireTvRelease :app:testFireTvDebugUnitTest :app:testMobileDebugUnitTest)
```

The release target writes the unsigned APK under `fire-tv/app/build/outputs/apk/fireTv/release/`. This source packet and functional host tests cover the build. Public release also requires the complete corresponding source and notices for the linked downloader and native components, a verified official signature, and qualification of the exact signed APK on supported Fire OS hardware. Keep any local development APK isolated from an installed owner profile.

The previous regular Preview 46 uses code `27`. On a production Android 11 user build, installing a lower-version package over an installed non-debuggable successor may be refused regardless of the archived APK's signer. Before installing Preview 51 on the owner device, verify an in-place recovery using the established signer, compatible data schemas and a package version code accepted by the same Fire OS runtime. Keep the existing owner build and exact private P46/P50 recovery packages intact until this is validated. [Android 11 downgrade policy](https://github.com/aosp-mirror/platform_frameworks_base/blob/android-11.0.0_r48/services/core/java/com/android/server/pm/PackageManagerServiceUtils.java#L809-L843)
