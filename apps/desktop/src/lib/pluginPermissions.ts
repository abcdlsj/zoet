import type { PluginPermissions } from "./types";

/** Human-readable capability chips derived from a plugin's `manifest.json` allowlist. */
export function describePermissions(permissions: PluginPermissions): string[] {
  const chips: string[] = [];
  if (permissions.network.length > 0) {
    chips.push(
      permissions.network.includes("*")
        ? "Any network host"
        : `Network: ${permissions.network.join(", ")}`,
    );
  }
  if (permissions.allowSelfSignedTls) chips.push("Self-signed TLS");
  if (permissions.storage) chips.push("Storage");
  if (permissions.player) chips.push("Playback");
  if (permissions.overlay) chips.push("Overlay");
  return chips;
}
