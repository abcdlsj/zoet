#!/usr/bin/env bash
# Build Zoet for a physical iPhone, install it over USB, and leave the repo clean.
#
# `tauri ios build` rewrites two tracked files on every run: it injects
# `DEVELOPMENT_TEAM` into gen/apple/zoet-desktop.xcodeproj/project.pbxproj and
# regenerates LSItemContentTypes/CFBundleTypeName in gen/apple/zoet-desktop_iOS/Info.plist
# from `tauri.conf.json`'s fileAssociations. This script restores those files afterwards,
# but only the ones that were clean before the build, so local edits are never clobbered.
#
# Environment:
#   ZOET_IOS_TEAM     Apple development team ID (default: first "Apple Development" identity)
#   ZOET_IOS_DEVICE   devicectl device identifier, UDID, or name (default: the only connected device)
#   ZOET_NO_LAUNCH=1  Install without launching the app
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
GEN_DIR="apps/desktop/src-tauri/gen/apple"
GEN_PBXPROJ="${GEN_DIR}/zoet-desktop.xcodeproj/project.pbxproj"
GEN_PLIST="${GEN_DIR}/zoet-desktop_iOS/Info.plist"
IPA="${GEN_DIR}/build/arm64/Zoet.ipa"

log() { printf '==> %s\n' "$*"; }
warn() { printf 'warning: %s\n' "$*" >&2; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }

cd "$ROOT_DIR"

command -v cargo-tauri >/dev/null || die "missing tauri CLI: cargo install tauri-cli --version '^2'"
command -v xcrun >/dev/null || die "xcode command line tools not found"
[[ -d "$GEN_DIR" ]] || die "missing ${GEN_DIR}; run 'pnpm --filter @zoet/desktop exec tauri ios init' first"

# --- resolve team -----------------------------------------------------------
# The team ID in an "Apple Development: ... (TEAMID)" identity name is not always the team
# Xcode is signed into, so read it from a provisioning profile issued for this bundle ID.
TEAM="${ZOET_IOS_TEAM:-}"
if [[ -z "$TEAM" ]]; then
  while IFS= read -r profile; do
    plist="$(security cms -D -i "$profile" 2>/dev/null)" || continue
    app_id="$(printf '%s' "$plist" | plutil -extract Entitlements.application-identifier raw -o - - 2>/dev/null)" || continue
    case "$app_id" in
      *.app.zoet.player)
        TEAM="$(printf '%s' "$plist" | plutil -extract TeamIdentifier.0 raw -o - - 2>/dev/null || true)"
        break
        ;;
    esac
  done <<< "$(find "$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles" \
    "$HOME/Library/MobileDevice/Provisioning Profiles" \
    -name '*.mobileprovision' 2>/dev/null || true)"
fi

# Fallback for a fresh machine with no profile yet: use the team Xcode itself has selected.
if [[ -z "$TEAM" ]]; then
  TEAM="$(plutil -extract IDEProvisioningTeamByIdentifier json -o - \
    "$HOME/Library/Preferences/com.apple.dt.Xcode.plist" 2>/dev/null | python3 -c '
import json, subprocess, sys

try:
    accounts = json.load(sys.stdin)
except Exception:
    sys.exit(0)

teams = [t for account in accounts.values() for t in account if t.get("teamID")]
if not teams:
    sys.exit(0)

last = subprocess.run(
    ["defaults", "read", "com.apple.dt.Xcode", "IDEProvisioningTeamManagerLastSelectedTeamID"],
    capture_output=True, text=True,
).stdout.strip()

picked = next((t["teamID"] for t in teams if t["teamID"] == last), None)
if picked is None and len(teams) == 1:
    picked = teams[0]["teamID"]
print(picked or "")
' 2>/dev/null || true)"
fi

[[ -n "$TEAM" ]] || die "could not determine a development team; set ZOET_IOS_TEAM (find it with: defaults read com.apple.dt.Xcode IDEProvisioningTeamManagerLastSelectedTeamID)"

# --- resolve device ---------------------------------------------------------
DEVICE="${ZOET_IOS_DEVICE:-}"
if [[ -z "$DEVICE" ]]; then
  DEVICES_JSON="$(mktemp)"
  xcrun devicectl list devices --json-output "$DEVICES_JSON" --quiet >/dev/null 2>&1 || true
  DEVICE="$(python3 - "$DEVICES_JSON" <<'PY'
import json, sys
try:
    devices = json.load(open(sys.argv[1]))["result"]["devices"]
except Exception:
    devices = []
connected = [
    (d.get("deviceProperties", {}).get("name", "?"), d["identifier"])
    for d in devices
    if d.get("connectionProperties", {}).get("tunnelState") == "connected"
]
if len(connected) == 1:
    print(connected[0][1])
else:
    for name, ident in connected:
        print(f"{name}  {ident}", file=sys.stderr)
PY
)"
  rm -f "$DEVICES_JSON"
fi
[[ -n "$DEVICE" ]] || die "need exactly one connected device; set ZOET_IOS_DEVICE (list with: xcrun devicectl list devices)"

# --- remember which generated files were dirty before the build --------------
PBXPROJ_WAS_DIRTY=0
PLIST_WAS_DIRTY=0
git diff --quiet -- "$GEN_PBXPROJ" || PBXPROJ_WAS_DIRTY=1
git diff --quiet -- "$GEN_PLIST" || PLIST_WAS_DIRTY=1

restore_generated() {
  [[ "$PBXPROJ_WAS_DIRTY" == "1" ]] || git checkout -- "$GEN_PBXPROJ" 2>/dev/null || true
  [[ "$PLIST_WAS_DIRTY" == "1" ]] || git checkout -- "$GEN_PLIST" 2>/dev/null || true
}
trap restore_generated EXIT

# --- build ------------------------------------------------------------------
log "Ensuring ZoetMpvKit iOS XCFrameworks are cached"
python3 scripts/prefetch-mpvkit-ios.py

log "Building plugins and frontend (pnpm build)"
pnpm build

log "Building Zoet for iPhone (aarch64, team ${TEAM})"
pnpm --filter @zoet/desktop exec tauri ios build \
  -t aarch64 \
  --export-method debugging \
  --ci \
  -c "{\"bundle\":{\"iOS\":{\"developmentTeam\":\"${TEAM}\"}}}"

[[ -f "$IPA" ]] || die "IPA not found at ${IPA}"

# --- install ----------------------------------------------------------------
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"; restore_generated' EXIT
unzip -q "$IPA" -d "$STAGE"
[[ -d "$STAGE/Payload/Zoet.app" ]] || die "unexpected IPA layout"

log "Installing onto ${DEVICE}"
xcrun devicectl device install app --device "$DEVICE" "$STAGE/Payload/Zoet.app" \
  | grep -E 'bundleID|installationURL' || die "install failed"

if [[ "${ZOET_NO_LAUNCH:-0}" != "1" ]]; then
  if xcrun devicectl device process launch --device "$DEVICE" --terminate-existing app.zoet.player >/dev/null 2>&1; then
    log "Launched app.zoet.player"
  else
    warn "installed, but the app could not be launched (device locked? unlock it and open Zoet)"
  fi
fi

log "Installed ${IPA} onto ${DEVICE}"
