#!/usr/bin/env bash
set -euo pipefail
root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
binary="$root/orbit-media-linux"
policy=/proc/sys/kernel/apparmor_restrict_unprivileged_userns

if [[ ! -x "$binary" ]]; then
    printf '%s\n' 'Orbit needs its executable next to this launcher. Extract the complete Linux archive.' >&2
    exit 1
fi

args=(--ozone-platform=x11 "$@")
if [[ "$binary" != "$HOME/.local/opt/orbit-media/orbit-media-linux" &&
      -r "$policy" && $(<"$policy") == 1 && -r /etc/apparmor.d/orbit-media ]] &&
      command -v aa-exec >/dev/null; then
    exec aa-exec -p orbit-media -- "$binary" "${args[@]}"
fi
exec "$binary" "${args[@]}"
