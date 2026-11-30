import { For, Show } from "solid-js";
import type { Messages } from "../lib/i18n.ts";
import { formatHostLabel } from "../lib/url.ts";
import type { WebDavPreferences, WebDavServerProfile } from "../types.ts";
import { CheckIcon, EditIcon, PlusIcon, RefreshIcon, ServerIcon, TrashIcon } from "./Icons.tsx";

interface MobileServerSheetProps {
  activeServer: WebDavServerProfile;
  servers: WebDavServerProfile[];
  connectionStatus: "online" | "offline";
  preferences: WebDavPreferences;
  messages: Messages;
  onClose: () => void;
  onSwitchServer: (serverId: string) => void;
  onAddServer: () => void;
  onEditServer: (server: WebDavServerProfile) => void;
  onRemoveServer: (serverId: string) => void;
  onRefresh: () => void;
  onToggleAutoPlayNext: () => void;
}

export function MobileServerSheet(props: MobileServerSheetProps) {
  const subLabel = (srv: WebDavServerProfile) =>
    srv.username ? `${srv.username} · ${formatHostLabel(srv.baseUrl)}` : formatHostLabel(srv.baseUrl);

  return (
    <div class="zs-sheet-backdrop" onClick={props.onClose}>
      <div
        class="zs-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={props.messages.openMenu}
        onClick={(e) => e.stopPropagation()}
      >
        <div class="zs-sheet-handle" />
        <div class="zs-sheet-header">
          <div class="dav-sheet-server-head">
            <h2 class="zs-sheet-title">{props.activeServer.name}</h2>
            <span
              class="dav-sheet-status"
              classList={{ "is-offline": props.connectionStatus === "offline" }}
            >
              {props.connectionStatus === "offline"
                ? props.messages.offline
                : `${props.activeServer.username || props.messages.anonymous} · ${props.messages.connected}`}
            </span>
          </div>
          <button type="button" class="zs-sheet-done" onClick={props.onClose}>
            {props.messages.done}
          </button>
        </div>

        <section class="zs-sheet-group">
          <div class="zs-sheet-label">{props.messages.servers}</div>
          <div class="zs-sheet-card">
            <For each={props.servers}>
              {(srv) => {
                const isCurrent = () => srv.id === props.activeServer.id;
                return (
                  <button
                    type="button"
                    class="zs-sheet-row"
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
                        <span class="zs-sheet-row-sub">{subLabel(srv)}</span>
                      </span>
                    </span>
                    <Show when={isCurrent()}>
                      <CheckIcon size={16} />
                    </Show>
                  </button>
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
                <span class="zs-sheet-row-title">{props.messages.addServer}</span>
              </span>
            </button>
          </div>
        </section>

        <section class="zs-sheet-group">
          <div class="zs-sheet-label">{props.messages.options}</div>
          <div class="zs-sheet-card">
            <div class="zs-sheet-row is-static">
              <span class="zs-sheet-row-title">{props.messages.autoPlayNext}</span>
              <button
                type="button"
                role="switch"
                aria-checked={props.preferences.autoPlayNext}
                aria-label={props.messages.autoPlayNext}
                class="zs-switch"
                classList={{ "is-on": props.preferences.autoPlayNext }}
                onClick={props.onToggleAutoPlayNext}
              >
                <span class="zs-switch-thumb" />
              </button>
            </div>
            <button
              type="button"
              class="zs-sheet-row"
              onClick={() => {
                props.onClose();
                props.onEditServer(props.activeServer);
              }}
            >
              <span class="zs-sheet-row-main">
                <span class="zs-sheet-row-icon">
                  <EditIcon size={15} />
                </span>
                <span class="zs-sheet-row-title">{props.messages.editServer}</span>
              </span>
            </button>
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
                <span class="zs-sheet-row-title">{props.messages.refresh}</span>
              </span>
            </button>
          </div>
        </section>

        <section class="zs-sheet-group">
          <div class="zs-sheet-card">
            <button
              type="button"
              class="zs-sheet-row is-danger"
              onClick={() => {
                props.onClose();
                props.onRemoveServer(props.activeServer.id);
              }}
            >
              <span class="zs-sheet-row-main">
                <span class="zs-sheet-row-icon">
                  <TrashIcon size={15} />
                </span>
                <span class="zs-sheet-row-title">{props.messages.removeServer}</span>
              </span>
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
