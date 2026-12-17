# Orbit Media

Orbit brings your Music and Stream libraries into one app. It plays media you own or can access through connections you configure. Local playback does not require an Orbit account. Separately hosted services and third-party providers have their own access requirements.

| Platform | Current release |
| --- | --- |
| Android | [Beta 18](https://github.com/stoney-tech/orbit/releases/tag/android-1.9.18-beta.18) for Android 14 and later on ARM64 and x86-64. |
| Fire TV | [Preview 51](https://github.com/stoney-tech/orbit/releases/tag/fire-tv-1.9.17-preview.51) for ARMv7 Fire OS 8 test devices. Exact physical and upgrade verification remain open. |
| Linux | [Experimental Ubuntu 26.04 AMD64 installer](https://github.com/stoney-tech/orbit/releases/tag/linux-1.5.3-beta.1.stability.3-2), verified in an Ubuntu guest with virtual X11 and sandboxing active. |
| Web | The project site and its existing web player are available at [orbitmedia.app](https://orbitmedia.app/). |

Use [Orbit Downloads](https://orbitmedia.app/downloads) for current release availability. [Build instructions](BUILDING.md) explain each source tree and its prerequisites. [Installation and recovery](INSTALLATION.md) explains how to verify an official download and retain saved data. [Screenshots from running Orbit builds](https://orbitmedia.app/features#gallery) are available on the project site.

Read [Contributing](CONTRIBUTING.md) for reporting and proposing changes, and [Security](SECURITY.md) for private reporting. Original Orbit code is available under the [GNU General Public License v3.0 only](LICENSE) (`GPL-3.0-only`). Third-party code and artwork retain their own terms. See [Third-party notices](THIRD_PARTY_NOTICES.md).

## Android and Fire TV playback in Codex

Add this line to the Codex environment setup script after checkout and before Gradle builds.

```sh
bash /workspace/orbit/scripts/setup-native-mpv.sh
```

For another worktree, run `bash scripts/setup-native-mpv.sh` from its root.
The script downloads the pinned mpv-android universal release only if
`/workspace/.orbit/mpv-android-2026-09-17.apk` is missing. It verifies the
SHA-256 in `native-inputs.json` on every run and stops on a mismatch.
It then runs the existing native staging helper for both apps. Repeating
the command reuses verified files. Keep the separate yt-dlp setup in
[BUILDING.md](BUILDING.md). The mpv license and redistribution review
remains open.
