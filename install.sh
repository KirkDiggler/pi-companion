#!/usr/bin/env bash
# Personal install, from a trusted checkout. Never installs Pi or starts a session.
set -euo pipefail
umask 077
cd -- "$(dirname -- "$0")"
command -v pi >/dev/null
command -v flock >/dev/null
command -v openssl >/dev/null
node -e 'if (Number(process.versions.node.split(".")[0]) < 22) throw Error("Node 22 or later required")'
agent=${PI_CODING_AGENT_DIR:-"$HOME/.pi/agent"}
for old in "$agent"/extensions/pi-companion-*-trial.ts; do
  if [[ -e $old || -L $old ]]; then
    echo "Temporary extension at $old. Wait for its loader to expire before installing." >&2
    exit 1
  fi
done
base="$HOME/.local/share/pi-companion"
mkdir -p "$base"
exec 9>"$base/.install.lock"
flock -n 9 || { echo 'Another Companion install is running.' >&2; exit 1; }
runtime=${XDG_RUNTIME_DIR:-"$HOME/.pi"}/pi-companion
mkdir -p "$runtime"
[[ -O "$runtime" && ! -L "$runtime" ]] || { echo 'Unsafe Companion runtime directory.' >&2; exit 1; }
exec 8>"$runtime/hub.sock.lock"
flock -n 8 || { echo 'Stop the running Companion service with /remote shutdown before updating.' >&2; exit 1; }
stage=$(mktemp -d "$base/.stage.XXXXXXXX")
replacing=false
cleanup() {
  if [[ $replacing == true ]]; then
    if [[ -d "$base/app" ]]; then mv "$base/app" "$stage/failed" || return 1; fi
    if [[ -d "$stage/previous" ]]; then mv "$stage/previous" "$base/app" || return 1; fi
  fi
  rm -rf -- "$stage"
}
trap cleanup EXIT
archive=$(npm pack --silent --ignore-scripts --pack-destination "$stage")
tar -xzf "$stage/$archive" -C "$stage"
cp package-lock.json "$stage/package/"
# Pi loads local packages in place. Keep the installation independent of the checkout.
if [[ -e "$base/app" || -L "$base/app" ]]; then
  [[ ! -L "$base/app" && -d "$base/app" && -f "$base/app/.installed-by-companion" ]] || { echo "Refusing to replace an unmanaged $base/app" >&2; exit 1; }
fi
(cd "$stage/package" && npm ci --ignore-scripts --omit=dev --legacy-peer-deps --no-fund --no-audit && node --input-type=module -e "await import('./phone.mjs'); await import('./images.mjs'); await import('./shape.mjs'); await import('./dispatch.mjs')")
touch "$stage/package/.installed-by-companion"
if [[ -d "$base/app" ]]; then mv "$base/app" "$stage/previous"; fi
replacing=true
mv "$stage/package" "$base/app"
pi install "$base/app"
replacing=false
echo 'Pi Companion installed. Restart idle Pi processes, resume with pi -r and check /remote version and /remote status.'
