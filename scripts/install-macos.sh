#!/usr/bin/env bash
# Build Zoet.app, install it into /Applications, and sign it with the shared local identity
# ("abcdlsj Local Dev", see github.com/abcdlsj/macos-codesign) so macOS permissions survive rebuilds.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
APP_NAME="Zoet"
TARGET="/Applications/${APP_NAME}.app"
KEYCHAIN="${HOME}/Library/Keychains/login.keychain-db"

[[ "$(uname -s)" == "Darwin" ]] || { echo "install-macos.sh only runs on macOS" >&2; exit 1; }
command -v cargo-tauri >/dev/null || { echo "missing tauri CLI: cargo install tauri-cli --version '^2'" >&2; exit 1; }

SIGN_ID="${APPLE_SIGNING_IDENTITY:-}"
if [[ -z "$SIGN_ID" ]] &&
  security find-identity -v -p codesigning "$KEYCHAIN" 2>/dev/null | grep -Fq '"abcdlsj Local Dev"'; then
  SIGN_ID="abcdlsj Local Dev"
fi

cd "$ROOT_DIR"
pnpm install --frozen-lockfile

# Bundle with an ad-hoc signature; the final signature is applied explicitly below.
(cd apps/desktop/src-tauri && APPLE_SIGNING_IDENTITY="-" cargo tauri build --bundles app)

BUILT="${ROOT_DIR}/target/release/bundle/macos/${APP_NAME}.app"
[[ -d "$BUILT" ]] || BUILT="${ROOT_DIR}/apps/desktop/src-tauri/target/release/bundle/macos/${APP_NAME}.app"
[[ -d "$BUILT" ]] || { echo "bundle not found after build" >&2; exit 1; }

osascript -e "quit app \"${APP_NAME}\"" >/dev/null 2>&1 || true
pkill -x zoet-desktop 2>/dev/null || true
rm -rf "$TARGET"
ditto "$BUILT" "$TARGET"

if [[ -n "$SIGN_ID" ]]; then
  echo "Signing ${TARGET} with identity: ${SIGN_ID}"
  codesign --force --deep --keychain "$KEYCHAIN" --sign "$SIGN_ID" "$TARGET"
else
  echo "'abcdlsj Local Dev' not found; falling back to ad-hoc signing."
  echo "Run install.sh from abcdlsj/macos-codesign to set up the shared identity."
  codesign --force --deep --sign - "$TARGET"
fi
codesign --verify --deep --strict "$TARGET"

if [[ "${ZOET_NO_LAUNCH:-0}" != "1" ]]; then
  open "$TARGET"
fi
echo "Installed ${TARGET}"
