#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 2 ]]; then
  printf '%s\n' "Usage: $0 /path/to/npm-companion/upstream/npm /path/to/@electron/asar" >&2
  exit 2
fi
npm_artifacts="$(realpath "$1")"
asar_module="$(realpath "$2")"
cd "$(dirname "$0")"

base="work/orbit-ui-native"
shared="work/orbit-about-website/.sites-checkout"
evidence="source-records"
if [[ -e release || -e "$base/checkpoint/app.asar" || -e "$base/baseline/desktop-ui" ]]; then
  printf '%s\n' 'Use a fresh extraction of the source package.' >&2
  exit 2
fi
for source in "web-legacy/node_modules/vite/bin/vite.js" "$shared/node_modules/typescript/package.json"; do
  if [[ ! -f "$source" ]]; then
    printf '%s\n' 'Install the two source packages from their npm lockfiles first.' >&2
    exit 2
  fi
done

(
  cd web-legacy
  node node_modules/vite/bin/vite.js build --config desktop/vite.config.mjs --configLoader native
)
python3 "$evidence/canonicalize-renderer-output.py" "$evidence/renderer-build-comparison.json" \
  desktop/desktop-ui "$base/baseline/desktop-ui"
gzip -dc "$evidence/legacy-renderer.patch.gz" |
  patch --batch --forward --fuzz=0 -p1 -d "$base/baseline/desktop-ui"
python3 "$evidence/restore-base-archive-dependencies.py" "$npm_artifacts" \
  "$evidence/vendored-npm-sources.json" "$evidence/base-vendor-members.json" "$base/baseline"
python3 "$evidence/rebuild-base-asar.py" "$evidence/legacy-base-asar-header.bin" \
  "$base/baseline" "$base/checkpoint/app.asar"

mkdir release
ORBIT_DESKTOP_PACKAGE_VERSION=1.5.3-beta.1.stability.2 node "$base/source/build-overlay.cjs" "$base" \
  release/app.asar "$shared/node_modules/typescript" "$asar_module"
cp -a "$base/checkpoint/app.asar.unpacked" release/app.asar.unpacked
cp release/overlay/icon.png release/icon.png
(
  cd release
  sha256sum -c ../source-records/app-components.sha256
)
