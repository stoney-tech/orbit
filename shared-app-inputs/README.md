# Shared app build inputs

The Android and Fire TV builds read these files through `-PorbitWebsite=<this directory>`:

- `app/xbox-math.ts` and `public/visuals/xbox-scene.js` generate the Xbox visualizer math and shader.
- `lib/universal-media/catalogue`, `lib/torbox-python`, `lib/torznab-discovery`, `lib/publisher-discovery` and `lib/playback-extras` are packaged as app assets.
- `package.json` and `package-lock.json` install the TypeScript compiler that the generator uses.

These files were copied unchanged from `website/` when the website moved to its own repository. If the website repository changes any of them, update this copy deliberately and rebuild the affected apps.

## Visualizer sources

The canonical Falling Lines and Oscilloscope math and the Linux-only Strands core and painter live in `app/`. Run `node android/scripts/sync-visualizer-core.cjs` from the repository root to refresh the Linux source copies and both native Kotlin cores. Add `--check` to verify them without writing. Only the two shared math modules generate Kotlin. Strands uses Linux renderer types when bundled.
