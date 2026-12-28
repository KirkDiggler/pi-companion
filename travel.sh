#!/usr/bin/env bash
# Opt-in only. This script never changes Tailscale or sudo settings.
set -euo pipefail
umask 077
base="$HOME/.local/share/pi-companion"
app="$base/app"
marker="$base/travel.enabled"
unit=pi-companion-travel.service
units="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
case ${1:-} in
  run)
    [[ -f $marker ]] || exit 0
    runtime="${XDG_RUNTIME_DIR:?}/pi-companion"
    mkdir -p "$runtime"
    [[ -O $runtime && ! -L $runtime && $(stat -c %a "$runtime") == 700 ]] || exit 1
    export PATH="$(dirname "$(readlink -e "$base/travel-node")"):$PATH"
    exec flock -n -F "$runtime/hub.sock.lock" "$base/travel-node" "$app/hub.mjs" tailscale --travel
    ;;
  enable)
    [[ -f $app/.installed-by-companion && -f $app/$unit ]] || { echo 'Travel Mode requires the managed Linux installation. Run bash install.sh from a trusted Pi Companion checkout first.' >&2; exit 1; }
    command -v tailscale >/dev/null
    node -e 'if (Number(process.versions.node.split(".")[0])<22) process.exit(1)'
    if systemctl --user is-active --quiet "$unit"; then echo 'Travel mode is already running.'; exit 0; fi
    runtime="${XDG_RUNTIME_DIR:?}/pi-companion"
    mkdir -p "$runtime" "$units"
    [[ -O $runtime && ! -L $runtime && $(stat -c %a "$runtime") == 700 ]] || exit 1
    if [[ -e $units/$unit || -L $units/$unit ]]; then
      [[ $(readlink "$units/$unit") == "$app/$unit" ]] || { echo 'Refusing to replace another unit.' >&2; exit 1; }
    fi
    exec 8>"$runtime/hub.sock.lock"
    flock -n 8 || { echo 'Stop the existing dashboard with /remote shutdown first.' >&2; exit 1; }
    ln -sfnT "$(node -p 'process.execPath')" "$base/travel-node"
    ln -sfnT "$app/$unit" "$units/$unit"
    systemctl --user daemon-reload
    touch "$marker"
    exec 8>&-
    if ! systemctl --user enable --now "$unit"; then rm -f "$marker"; exit 1; fi
    echo 'Travel mode enabled. Check status; use /join then /remote pair in Pi.'
    ;;
  disable)
    rm -f "$marker"
    systemctl --user disable --now "$unit"
    ;;
  status) systemctl --user status "$unit" --no-pager ;;
  *) echo 'Usage: bash travel.sh enable|disable|status' >&2; exit 2 ;;
esac
