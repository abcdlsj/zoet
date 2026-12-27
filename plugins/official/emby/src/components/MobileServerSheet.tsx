import { For, Show } from "solid-js";
import type { PluginPreferences, ServerProfile } from "../api/types.ts";
import { formatHostLabel } from "../lib/format.ts";
import { type I18nKey, t } from "../lib/i18n.ts";
import { CheckIcon, EditIcon, LogOutIcon, PlusIcon, RefreshIcon, ServerIcon } from "./Icons.tsx";

const BITRATE_OPTIONS: Array<{ label?: string; labelKey?: I18nKey; value: number }> = [
  { labelKey: "sidebar.bitrateAuto", value: 0 },
  { label: "12 Mbps", value: 12_000_000 },
  { label: "8 Mbps", value: 8_000_000 },
  { label: "4 Mbps", value: 4_000_000 },
];

interface MobileServerSheetProps {
  activeServer: ServerProfile;
  servers: ServerProfile[];
  connectionStatus: "online" | "offline";
  preferences: PluginPreferences;
  onClose: () => void;
  onSwitchServer: (serverId: string) => void;
  onAddServer: () => void;
  onEditServer: (profile: ServerProfile) => void;
  onRefresh: () => void;
  onToggleAutoPlayNext: () => void;
  onChangePlayMethod: (method: "direct" | "transcode") => void;
  onChangeTranscodeBitrate: (bitrate: number) => void;
  onSignOut: () => void;
}

export function MobileServerSheet(props: MobileServerSheetProps) {
  return (
    <div class="zs-sheet-backdrop" onClick={props.onClose}>
      <div
        class="zs-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={t("sidebar.menuAria")}
        onClick={(e) => e.stopPropagation()}
      >
        <div class="zs-sheet-handle" />
        <div class="zs-sheet-header">
          <div class="emby-sheet-server-head">
            <h2 class="zs-sheet-title">{props.activeServer.name}</h2>
            <span
              class="emby-sheet-status"
              classList={{ "is-offline": props.connectionStatus === "offline" }}
            >
              {props.connectionStatus === "offline"
                ? t("sidebar.offline")
                : `${props.activeServer.username} · ${t("sidebar.connected")}`}
            </span>
          </div>
          <button type="button" class="zs-sheet-done" onClick={props.onClose}>
            {t("common.done")}
          </button>
        </div>

        <section class="zs-sheet-group">
          <div class="zs-sheet-label">{t("sidebar.servers")}</div>
          <div class="zs-sheet-card">
            <For each={props.servers}>
              {(srv) => {
                const isCurrent = () => srv.id === props.activeServer.id;
                return (
                  <div class="zs-sheet-row server-option is-static">
                    <button
                      type="button"
                      class="zs-sheet-row server-select"
                      onClick={() => {
                        props.onClose();
                        if (!isCurrent()) props.onSwitchServer(srv.id);
                      }}
                    >
                      <span class="zs-sheet-row-main">
                        <span class="zs-sheet-row-icon">
                          <ServerIcon size={15} />
                        </span>
                        <span class="zs-sheet-row-copy">
                          <span class="zs-sheet-row-title">{srv.name}</span>
                          <span class="zs-sheet-row-sub">
                            {srv.username} · {formatHostLabel(srv.serverUrl)}
                          </span>
                        </span>
                      </span>
                      <Show when={isCurrent()}>
                        <CheckIcon size={16} />
                      </Show>
                    </button>
                    <button
                      type="button"
                      class="server-edit"
                      title={t("login.editServer", { name: srv.name })}
                      aria-label={t("login.editServer", { name: srv.name })}
                      onClick={() => {
                        props.onClose();
                        props.onEditServer(srv);
                      }}
                    >
                      <EditIcon size={15} />
                    </button>
                  </div>
                );
              }}
            </For>
            <button
              type="button"
              class="zs-sheet-row"
              onClick={() => {
                props.onClose();
                props.onAddServer();
              }}
            >
              <span class="zs-sheet-row-main">
                <span class="zs-sheet-row-icon">
                  <PlusIcon size={15} />
                </span>
                <span class="zs-sheet-row-title">{t("sidebar.addServer")}</span>
              </span>
            </button>
          </div>
        </section>

        <section class="zs-sheet-group">
          <div class="zs-sheet-label">{t("sidebar.playback")}</div>
          <div class="zs-sheet-card">
            <div class="zs-sheet-row is-static">
              <span class="zs-sheet-row-title">{t("sidebar.autoPlayNext")}</span>
              <button
                type="button"
                role="switch"
                aria-checked={props.preferences.autoPlayNext}
                aria-label={t("sidebar.autoPlayNext")}
                class="zs-switch"
                classList={{ "is-on": props.preferences.autoPlayNext }}
                onClick={props.onToggleAutoPlayNext}
              >
                <span class="zs-switch-thumb" />
              </button>
            </div>

            <div class="zs-sheet-row is-stacked">
              <span class="zs-sheet-row-title">{t("sidebar.streamMode")}</span>
              <div class="zs-mobile-seg" role="radiogroup" aria-label={t("sidebar.streamMode")}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={props.preferences.playMethod === "direct"}
                  class="zs-mobile-seg-btn"
                  classList={{ "is-selected": props.preferences.playMethod === "direct" }}
                  onClick={() => props.onChangePlayMethod("direct")}
                >
                  {t("detail.directPlay")}
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={props.preferences.playMethod === "transcode"}
                  class="zs-mobile-seg-btn"
                  classList={{ "is-selected": props.preferences.playMethod === "transcode" }}
                  onClick={() => props.onChangePlayMethod("transcode")}
                >
                  {t("detail.hlsTranscode")}
                </button>
              </div>
            </div>

            <Show when={props.preferences.playMethod === "transcode"}>
              <div class="zs-sheet-row is-stacked">
                <span class="zs-sheet-row-title">{t("sidebar.maxBitrate")}</span>
                <div class="emby-sheet-bitrate-grid tabular-nums">
                  <For each={BITRATE_OPTIONS}>
                    {(opt) => (
                      <button
                        type="button"
                        class="emby-sheet-chip"
                        classList={{
                          "is-selected": props.preferences.transcodeMaxBitrate === opt.value,
                        }}
                        onClick={() => props.onChangeTranscodeBitrate(opt.value)}
                      >
                        {opt.labelKey ? t(opt.labelKey) : opt.label}
                      </button>
                    )}
                  </For>
                </div>
              </div>
            </Show>
          </div>
        </section>

        <section class="zs-sheet-group">
          <div class="zs-sheet-label">{t("sidebar.account")}</div>
          <div class="zs-sheet-card">
            <button
              type="button"
              class="zs-sheet-row"
              onClick={() => {
                props.onClose();
                props.onRefresh();
              }}
            >
              <span class="zs-sheet-row-main">
                <span class="zs-sheet-row-icon">
                  <RefreshIcon size={15} />
                </span>
                <span class="zs-sheet-row-title">{t("sidebar.refreshLibrary")}</span>
              </span>
            </button>
            <button
              type="button"
              class="zs-sheet-row is-danger"
              onClick={() => {
                props.onClose();
                props.onSignOut();
              }}
            >
              <span class="zs-sheet-row-main">
                <span class="zs-sheet-row-icon">
                  <LogOutIcon size={15} />
                </span>
                <span class="zs-sheet-row-title">
                  {t("sidebar.signOutUser", { username: props.activeServer.username })}
                </span>
              </span>
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
