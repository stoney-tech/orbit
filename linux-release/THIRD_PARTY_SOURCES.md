# Orbit Media for Linux third-party source and notices

This draft covers the upstream components verified in the Electron 45.2.1 runtime and the separately packaged npm modules. Confirm the companion filenames against the final installer before publication. The original Orbit source and its GPL-3.0-only license are handled in the matching Orbit source record. Third-party code retains the licenses below.

## Electron, Chromium and Chromium FFmpeg

The runtime is the official Electron v45.2.1 Linux x64 release, built from Electron commit `f81ca3d4f09f57667238120adacb01239d5ecd89`. The executable is named `orbit-media-linux` in the installer. The upstream MIT license and Chromium attribution bundle are `LICENSE.electron.txt` and `LICENSES.chromium.html`. [Electron v45.2.1 release and upstream checksums](https://github.com/electron/electron/releases/tag/v45.2.1) · [Electron sources at the tagged commit](https://github.com/electron/electron/tree/f81ca3d4f09f57667238120adacb01239d5ecd89)

The Electron source archive includes the dependency manifest, Linux build documentation, GN release arguments and patches. Its manifest selects Chromium `156.0.8078.75` at commit `861389936bf33ea77529ee5dcc0605e68f6bb620` and Node.js `v24.22.1`. Chromium's manifest provides the exact dependency graph for the distributed configuration. [Electron dependency pins](https://github.com/electron/electron/blob/f81ca3d4f09f57667238120adacb01239d5ecd89/DEPS) · [Pinned Chromium checkout](https://chromium.googlesource.com/chromium/src/+/861389936bf33ea77529ee5dcc0605e68f6bb620/) · [Pinned Node.js checkout](https://github.com/nodejs/node/tree/v24.22.1)

Electron includes a replaceable shared `libffmpeg.so`. The built library reports LGPL version 2.1 or later. The `Chrome` branding build configuration enables AAC and H.264 decoding. The corresponding FFmpeg fork is Chromium revision `9db86ce5b5b454dfc96c435f9f0723012980c37f`. The build also includes Chromium's vendored Opus, upstream revision `55513e81d8f606bd75d0ff773d2144e5f2a732f5`. Keep the LGPL and Opus license copies adjacent to the runtime's notices. Recipients can rebuild the matching shared library using the source below and can replace it with a compatible modified version. [Electron GN build instructions](https://github.com/electron/electron/blob/f81ca3d4f09f57667238120adacb01239d5ecd89/docs/development/build-instructions-gn.md) · [FFmpeg fork](https://chromium.googlesource.com/chromium/third_party/ffmpeg/+/9db86ce5b5b454dfc96c435f9f0723012980c37f/) · [Electron FFmpeg patch series](https://github.com/electron/electron/tree/f81ca3d4f09f57667238120adacb01239d5ecd89/patches/ffmpeg) · [Chromium Opus sources](https://chromium.googlesource.com/chromium/src/+/861389936bf33ea77529ee5dcc0605e68f6bb620/third_party/opus/)

Use the pinned Electron checkout and dependency graph, including Chromium GN build support, to produce the Linux x64 runtime target with `electron/build/args/release.gn`. The FFmpeg source archive includes its GN rules and generated per-platform C and assembly configuration. Electron's `all.gn` selects FFmpeg `Chrome` branding and its `release.gn` selects a shared library. The Electron FFmpeg patch is the macOS loader-path adjustment in `patches/ffmpeg`; the pinned Linux compilation does not select that branch.

| Companion source | SHA-256 |
| --- | --- |
| [Electron v45.2.1 source archive](https://codeload.github.com/electron/electron/tar.gz/refs/tags/v45.2.1) | `7c788efc441297679411e880898412081bd71ede37671e0c48c45322e9a1de38` |
| [Chromium FFmpeg source, revision 9db86ce5](https://chromium.googlesource.com/chromium/third_party/ffmpeg/+archive/9db86ce5b5b454dfc96c435f9f0723012980c37f.tar.gz) | `14485d571d7a1457b2a7ffec3ce37d2d0359fd630a35489ad249855c9b9e932f` |
| [Chromium Opus source, Chromium revision 86138993](https://chromium.googlesource.com/chromium/src/+archive/861389936bf33ea77529ee5dcc0605e68f6bb620/third_party/opus.tar.gz) | `fd6f72c589c0b0779790c2dcb96a63033196773238040cdf1385e20b0989814f` |

## Separately packaged npm modules

The application archive includes original license files for each package. The npm provenance index records its exact version, registry digest and preferred-form source commit. The original license terms and attributions stay in force.

| Components | Versions | License and corresponding source |
| --- | --- | --- |
| `@ghostery/adblocker`, `adblocker-content`, `adblocker-electron`, `adblocker-electron-preload`, `adblocker-extended-selectors` | 2.20.3 | [MPL-2.0 and source at 6f0610bf](https://github.com/ghostery/adblocker/tree/6f0610bf5eec1f31c4975ce0e707cdf47023e5b5) |
| `@ghostery/url-parser` | 1.3.1 | [MPL-2.0 and source at d866962e](https://github.com/ghostery/url-parser/tree/d866962e2d65f03fc461425801b603d905cb4bbc) |
| `@remusao/guess-url-type`, `small`, `trie` | 2.1.0 | [MPL-2.0 and source at 27c72bf6](https://github.com/remusao/mono/tree/27c72bf6f12f8e500b19509eef5eb14445e6e2d5) |
| `@remusao/smaz`, `smaz-compress`, `smaz-decompress` | 2.2.0 | [MPL-2.0 and source at 27c72bf6](https://github.com/remusao/mono/tree/27c72bf6f12f8e500b19509eef5eb14445e6e2d5) |
| `tldts-core`, `tldts-experimental` | 7.5.5 | [MIT and source at 30f32825](https://github.com/remusao/tldts/tree/30f32825e9b587489b21e0ac70370c59ee3f6412) |

The app archive omits some nonruntime package metadata keys such as build scripts and upstream Git references. The accompanying registry packages and matching source exports preserve the complete upstream metadata and attributions. The JavaScript, declarations, maps, notices and other shipped files match the exact npm tarballs where present.

## Browser renderer dependencies and artwork

The Vite frontend includes modules from the versions below. The renderer source includes pinned npm specifications. The renderer notice archive contains the actual license files and a package-by-package module inventory.

| License | Packages |
| --- | --- |
| Apache-2.0 | hls.js 1.7.4 |
| BSD-3-Clause | ieee754 1.2.1 |
| ISC | lucide-react 1.31.0 |
| MIT | @borewit/text-codec 0.2.3, @tokenizer/inflate 0.6.0, content-type 3.1.1, debug 4.4.3, file-type 22.3.0, media-typer 2.0.0, ms 2.1.3, music-metadata 12.3.4, react and react-dom 19.2.6, scheduler 0.27.0, strtok3 10.7.0, token-types 6.2.0, uint8array-extras 1.6.0 and win-guid 0.2.1 |

Orbit uses the TMDB API for metadata and artwork and is independent of TMDB. The TMDB attribution and logo remain subject to TMDB's terms. The Orbit application license applies to the original Orbit code. [TMDB attribution and use terms](https://developer.themoviedb.org/docs/faq)

## System applications

The Ubuntu package route uses distribution packages for FFmpeg/ffprobe, mpv, Python, system and windowing libraries, and yt-dlp. The archive may include Orbit's own Python workers and Lua control code, which are separate from the Python, mpv and ffmpeg systems. The optional OS keyring adapter uses the system Secret Service. Use the distribution's available package versions and its notices for those system dependencies. The Chromium FFmpeg shared library described above is part of Orbit's bundled Electron runtime.
