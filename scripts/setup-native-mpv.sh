#!/usr/bin/env bash
# Stage the pinned playback libraries in this checkout, sharing only the APK.
set -euo pipefail
cd "$(dirname "$0")/.."

cache=/workspace/.orbit
apk="$cache/mpv-android-2026-09-17.apk"
url=https://github.com/mpv-android/mpv-android/releases/download/2026-09-17/app-default-universal-release.apk
expected=$(python3 -c 'import json; print(json.load(open("native-inputs.json"))["mpvAndroidInput"]["sha256"])')

verify_apk() {
    printf '%s  %s\n' "$expected" "$1" | sha256sum --check -
}

if [[ -e "$apk" ]]; then
    verify_apk "$apk"
else
    mkdir -p "$cache"
    # Keep partial downloads and invalid responses out of the shared cache.
    tmp=$(mktemp "$cache/.mpv-android.XXXXXXXX")
    trap 'rm -f -- "$tmp"' EXIT
    curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' \
        --output "$tmp" "$url"
    verify_apk "$tmp"
    mv -- "$tmp" "$apk"
fi

for platform in android fire-tv; do
    python3 scripts/stage-android-native.py "$apk" "$platform"
done
