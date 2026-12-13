#!/usr/bin/env bash
set -euo pipefail

if [[ $# -eq 5 && "$1" == --components ]]; then
    electron_zip=$(realpath -- "$2")
    app_payload=$(realpath -- "$3")
    asar_module=$(realpath -- "$4")
    output_directory=$(realpath -m -- "$5")
elif [[ $# -eq 3 && "$1" != --components ]]; then
    archive=$(realpath -- "$1")
    asar_module=$(realpath -- "$2")
    output_directory=$(realpath -m -- "$3")
else
    printf '%s\n' \
        'Usage: build-deb.sh --components ELECTRON_ZIP REBUILT_H50_APP_STAGE ASAR_MODULE_PATH OUTPUT_DIRECTORY' \
        '   or: build-deb.sh H50_RUNTIME_TAR_GZ ASAR_MODULE_PATH OUTPUT_DIRECTORY' >&2
    exit 2
fi
source_directory=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)
base_sha256=6dae61428a902d73e284892981875e3c80fc7ffd24c693aed6e65e5b6ffd3f30
deb_version=1.5.3~beta.1.stability.3-2
output="$output_directory/Orbit-Media-Ubuntu-26.04-amd64-${deb_version}.deb"

umask 077
mkdir -p -- "$output_directory"
if [[ -e "$output" ]]; then
    printf '%s\n' 'The candidate already exists. Build in a separate directory to compare it.' >&2
    exit 1
fi
stage=$(mktemp -d "$output_directory/.build.XXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT
package="$stage/package"
application="$package/opt/orbit-media"
mkdir -p -- "$stage/archive" "$stage/version" \
    "$package/DEBIAN" "$package/opt" "$package/etc/apparmor.d" \
    "$package/usr/bin" "$package/usr/share/applications" \
    "$package/usr/share/doc/orbit-media-linux/renderer" \
    "$package/usr/share/icons/hicolor/512x512/apps"

if [[ -n "${archive:-}" ]]; then
    printf '%s  %s\n' "$base_sha256" "$archive" | sha256sum --check --status
    tar -xzf "$archive" -C "$stage/archive"
    mv -- "$stage/archive/Orbit-Linux-x86_64" "$application"
    rm -- "$application/README.txt" "$application/SHA256SUMS" \
        "$application/resources/tools/ffmpeg" "$application/resources/tools/ffprobe"
else
    python3 "$source_directory/packaging/ubuntu/stage-components.py" "$electron_zip" "$app_payload" "$application"
fi
mkdir -p -- "$application/resources/tools"
ln -s -- /usr/bin/ffmpeg "$application/resources/tools/ffmpeg"
ln -s -- /usr/bin/ffprobe "$application/resources/tools/ffprobe"
ln -s -- /opt/orbit-media/icon.png \
    "$package/usr/share/icons/hicolor/512x512/apps/orbit-media-linux.png"
mv -- "$application/LICENSE.electron.txt" "$application/LICENSES.chromium.html" \
    "$package/usr/share/doc/orbit-media-linux/"
install -m 644 "$source_directory/packaging/ubuntu/copyright" "$package/usr/share/doc/orbit-media-linux/"
install -m 644 "$source_directory/packaging/ubuntu/notices/"{Chromium-FFmpeg-COPYING.LGPLv2.1,Chromium-FFmpeg-CREDITS.chromium,Chromium-Opus-COPYING,GPL-3.0-only-LICENSE} \
    "$package/usr/share/doc/orbit-media-linux/"
install -m 644 "$source_directory/packaging/ubuntu/notices/renderer/"* \
    "$package/usr/share/doc/orbit-media-linux/renderer/"

node - "$asar_module" "$application/resources/app.asar" "$stage/version/package.json" <<'NODE'
const {writeFileSync} = require('node:fs');
const [asarModule, archive, output] = process.argv.slice(2);
const asar = require(asarModule);
const manifest = asar.extractFile(archive, 'package.json').toString('utf8');
const previousVersion = '1.5.3-beta.1.stability.2';
const currentVersion = '1.5.3-beta.1.stability.3';
const previousEntry = '"version": "' + previousVersion + '"';
if (!manifest.includes(previousEntry) || JSON.parse(manifest).version !== previousVersion) {
    throw new Error('Unexpected application version');
}
writeFileSync(output, manifest.replace(previousEntry, '"version": "' + currentVersion + '"'));
NODE
ORBIT_PATCH_ROOT="$stage/version" node "$source_directory/repack.cjs" "$asar_module" \
    "$application/resources/app.asar" "$stage/app.asar" package.json
mv -- "$stage/app.asar" "$application/resources/app.asar"

install -m 755 "$source_directory/packaging/ubuntu/launch-orbit" "$application/launch-orbit"
ln -s -- /opt/orbit-media/launch-orbit "$package/usr/bin/orbit-media-linux"
install -m 644 "$source_directory/packaging/ubuntu/orbit-media-linux.desktop" \
    "$package/usr/share/applications/orbit-media-linux.desktop"
install -m 644 "$source_directory/packaging/ubuntu/orbit-media-linux.apparmor" \
    "$package/etc/apparmor.d/orbit-media-linux"
install -m 755 "$source_directory/packaging/ubuntu/postinst" "$package/DEBIAN/postinst"
install -m 755 "$source_directory/packaging/ubuntu/prerm" "$package/DEBIAN/prerm"
printf '%s\n' /etc/apparmor.d/orbit-media-linux > "$package/DEBIAN/conffiles"

cat > "$package/DEBIAN/control" <<CONTROL
Package: orbit-media-linux
Version: $deb_version
Architecture: amd64
Maintainer: Orbit Media <368411269+stoney-tech@users.noreply.github.com>
Section: video
Priority: optional
Installed-Size: $(du -sk "$package" | cut -f1)
Depends: apparmor, ca-certificates, ffmpeg, mpv, python3, libasound2t64, libatk-bridge2.0-0t64, libatk1.0-0t64, libatomic1, libatspi2.0-0t64, libc6, libcairo2, libcups2t64, libdbus-1-3, libexpat1, libgbm1, libgcc-s1, libglib2.0-0t64, libgtk-3-0t64, libnspr4, libnss3, libpango-1.0-0, libudev1, libx11-6, libxcb1, libxcomposite1, libxdamage1, libxext6, libxfixes3, libxkbcommon0, libxrandr2
Recommends: fonts-liberation, libsecret-1-0, python3-secretstorage, xwayland, yt-dlp
Homepage: https://orbitmedia.app
Description: Orbit Media desktop application
 Orbit Media organizes a music library and plays audio and video using
 user-configured connections. This preview targets Ubuntu 26.04 on amd64.
CONTROL

find "$package" -type d -exec chmod 755 {} +
find "$package" -type f -perm /111 -exec chmod 755 {} +
find "$package" -type f ! -perm /111 -exec chmod 644 {} +
if [[ -n "$(find "$package" -perm /6000 -print -quit)" ]]; then
    printf '%s\n' 'Unexpected privileged file mode in package' >&2
    exit 1
fi

export SOURCE_DATE_EPOCH=1797033600
find "$package" -exec touch -h --date="@$SOURCE_DATE_EPOCH" {} +
dpkg-deb --root-owner-group --threads-max=2 -Zzstd -z9 --build "$package" "$stage/candidate.deb"
mv -n -- "$stage/candidate.deb" "$output"
test ! -e "$stage/candidate.deb"
printf '%s\n' "$output"
