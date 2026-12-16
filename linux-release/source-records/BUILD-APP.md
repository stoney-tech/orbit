# Rebuild the Orbit Linux application components

Build from a fresh extraction on x86-64 Linux with Node.js 24, npm, Python 3.12 or newer, Bash, GNU patch, gzip and coreutils. The app component rebuild was verified on Node.js 24.22.3. Use the source archive and the npm companion from the matching release.

## Visualizer inputs

Linux desktop offers Classic (default) and Strands (preview). Android and Fire TV use the particle-free scope. The website lives in its own private repository. The historical path `work/orbit-about-website/.sites-checkout/app` contains the actual Linux renderer. Its checked-in visualizer sources are regular files, so a standalone Linux export needs no links or website checkout.

Before export, run `node android/scripts/sync-visualizer-core.cjs --check` at the full repository root with the shared TypeScript dependency installed. Edit the originals in `shared-app-inputs/app` and regenerate without `--check`.

## Historical rebuild procedure

The commands below describe the matching release kit. The legacy React pins are aligned here. Historical archive inputs still need reconciliation. See [the release handoff](../../docs/VISUALIZER_AUDIT.md#release-owner-handoff) before interpreting a digest mismatch.

Install the locked development dependencies from the source directory. The separate .sites-checkout manifest still has a React peer conflict, so the compatibility flag applies only to that install.

```sh
npm ci --prefix web-legacy
npm ci --legacy-peer-deps --prefix work/orbit-about-website/.sites-checkout
npm install --prefix build-tools --save-exact @electron/asar@3.4.1
```

Extract the supplied npm companion separately. Its `upstream/npm` directory contains exact registry archives for use by the base assembler. The source kit checks the npm archive digest and every file consumed from it. Running the build creates a `release` directory with the verified app components.

```sh
bash rebuild-app-components.sh \
  /path/to/extracted/npm-companion/upstream/npm \
  build-tools/node_modules/@electron/asar
```

The recipe builds the original editable renderer with Vite. It checks all 29 original renderer file digests, reapplies the existing post-build renderer edits, and reconstructs the historical ASAR from checked source and the original archive metadata. The Linux overlay then rebuilds the native wrapper, renderer integrations, approved icon and public publisher helper. The script checks both the full app archive hash and the separate source-only payloads.

The application component output uses the historical application version `1.5.3-beta.1.stability.2`. The Ubuntu installer's packaging step updates the package metadata to the new release version and uses the official Electron runtime and Ubuntu's system FFmpeg helpers. See the Ubuntu packaging instructions accompanying the release for the final runtime inputs and installer build instructions.

## Source layout

| Path | Contents |
| --- | --- |
| `web-legacy` | Recovered Vite/React source and lockfile for the original Linux desktop renderer. |
| `work/orbit-ui-native/baseline` | Native application source and npm metadata required by the historical base. |
| `work/orbit-ui-native/checkpoint/app.asar.unpacked` | Plain provider and worker source, and the Lua player controls. |
| `work/orbit-ui-native/source` | Linux overlay, test sources and archive build scripts. |
| `work/orbit-about-website/.sites-checkout` | Shared visualizer, materials, approved artwork, playback add-ons and plugin sources required by the compiled overlay. |
| `work/orbit-ytdlp-desktop/app` | Existing local downloader and media database source used by the overlay. |
| `source-records` | Historical renderer delta, archive metadata, source file checksums, exact vendor sources and reproducers. |

The first renderer build is a historical reconstruction. Its older provider control presentation, storage screen, folder-registration controls, website header and Continue Watching inputs come from the older matching source. The subsequent renderer patch and Linux overlay produce the release behavior. The source kit preserves that sequence to build the exact installed-format components.

See `THIRD_PARTY_SOURCES.md` for license notices and corresponding source for the distributed Electron and npm components.
