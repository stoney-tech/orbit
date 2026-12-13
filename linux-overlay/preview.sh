#!/usr/bin/env bash
set -euo pipefail
base="$(cd "$(dirname "$0")/.." && pwd)"
install="${ORBIT_INSTALLED_RUNTIME:-$HOME/.local/opt/orbit-media}"
release="${ORBIT_NATIVE_RELEASE:-$base/release-visualizers-final}"
unpacked="${ORBIT_PREVIEW_UNPACKED:-$base/checkpoint/app.asar.unpacked}"
runtime="$release/preview-runtime"
profile="$release/preview-profile"

mkdir -p "$runtime/resources" "$profile"
for item in "$install"/*; do
  name="${item##*/}"
  if [[ "$name" != resources && ! -e "$runtime/$name" ]]; then
    cp -a --reflink=auto "$item" "$runtime/$name"
  fi
done
ln -sfn "$unpacked" "$runtime/resources/app.asar.unpacked"
ln -sfn "$install/resources/tools" "$runtime/resources/tools"
cp "$release/app.asar" "$runtime/resources/app.asar.pending"
mv -f "$runtime/resources/app.asar.pending" "$runtime/resources/app.asar"
if [[ -f "$release/orbit_blender_discovery.py" ]]; then
  cp "$release/orbit_blender_discovery.py" "$runtime/resources/orbit_blender_discovery.py"
fi
install -m 755 "$base/source/launch-linux.sh" "$runtime/launch-linux.sh"
exec "$runtime/launch-linux.sh" --profile-dir="$profile" "$@"
