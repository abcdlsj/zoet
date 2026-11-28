import { formatMessage, type Locale } from "./i18n";
import type { PluginPermissions } from "./types";

/** Human-readable capability chips derived from a plugin's `manifest.json` allowlist. */
export function describePermissions(
  permissions: PluginPermissions,
  locale: Locale = "en",
): string[] {
  const chips: string[] = [];
  if (permissions.network.length > 0) {
    chips.push(
      permissions.network.includes("*")
        ? formatMessage(locale, "plugins.permAnyNetwork")
        : formatMessage(locale, "plugins.permNetwork", {
            hosts: permissions.network.join(", "),
          }),
    );
  }
  if (permissions.allowSelfSignedTls) chips.push(formatMessage(locale, "plugins.permSelfSigned"));
  if (permissions.storage) chips.push(formatMessage(locale, "plugins.permStorage"));
  if (permissions.player) chips.push(formatMessage(locale, "plugins.permPlayer"));
  if (permissions.overlay) chips.push(formatMessage(locale, "plugins.permOverlay"));
  return chips;
}
