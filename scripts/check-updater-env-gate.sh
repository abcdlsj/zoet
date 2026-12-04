#!/usr/bin/env bash
# Guard: the updater's test overrides must stay debug-only.
#
# `ZOET_UPDATE_TEST_VERSION` / `ZOET_UPDATE_MANIFEST_URL` / `ZOET_UPDATE_TEST_PUBKEY`
# let the updater integration tests point the client at a local manifest. They must
# never be readable from a shipped binary: an attacker-controlled environment could
# otherwise swap the update channel or the trusted signing key.
#
# This script enforces the shape of that gate at the source level, so a future edit
# cannot quietly reintroduce a release-readable env lookup:
#   1. every `env::var`/`env::var_os` read in updater.rs sits inside `fn env_override`
#   2. `env_override` has a `#[cfg(not(debug_assertions))]` arm that returns `None`
#   3. the knob names are only spelled out inside the `debug_assertions` arm
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
src="$repo_root/apps/desktop/src-tauri/src/updater.rs"
[[ -f "$src" ]] || { echo "check-updater-env-gate: missing $src" >&2; exit 1; }

fail() {
  echo "check-updater-env-gate: $*" >&2
  exit 1
}

# 1. Locate `fn env_override` and its byte/line range.
fn_line="$(grep -n '^fn env_override(' "$src" | head -n 1 | cut -d: -f1 || true)"
[[ -n "$fn_line" ]] || fail "fn env_override not found in updater.rs"
fn_end="$(
  awk -v start="$fn_line" 'NR >= start && /^}/ { print NR; exit }' "$src"
)"
[[ -n "$fn_end" ]] || fail "could not find the end of fn env_override"

# 2. No env read outside that range (attribute/cfg lines are harmless, so only the
#    actual read calls are rejected).
outside="$(
  awk -v start="$fn_line" -v stop="$fn_end" '
    NR < start || NR > stop {
      if ($0 ~ /env::var(_os)?[[:space:]]*\(/ && $0 !~ /^[[:space:]]*(\/\/|\*)/) {
        printf "%d:%s\n", NR, $0
      }
    }
  ' "$src"
)"
if [[ -n "$outside" ]]; then
  fail "env lookup outside fn env_override (line:content):
$outside"
fi

# 3. The gate must actually be a compile-time gate.
body="$(sed -n "${fn_line},${fn_end}p" "$src")"
grep -q 'cfg(not(debug_assertions))' <<<"$body" \
  || fail "fn env_override has no #[cfg(not(debug_assertions))] arm"
grep -q 'cfg(debug_assertions)' <<<"$body" \
  || fail "fn env_override has no #[cfg(debug_assertions)] arm"

# 4. Knob names may only appear inside the debug arm, never at a call site.
knob_names='ZOET_UPDATE_TEST_VERSION|ZOET_UPDATE_MANIFEST_URL|ZOET_UPDATE_TEST_PUBKEY'
stray="$(
  grep -nE "$knob_names" "$src" \
    | awk -F: -v start="$fn_line" -v stop="$fn_end" '
        { n = $1 + 0 }
        n < start || n > stop { print }
      ' || true
)"
if [[ -n "$stray" ]]; then
  fail "updater knob names appear outside fn env_override:
$stray"
fi

echo "check-updater-env-gate: OK (env overrides are debug-only)"
