import {
  handleSidebarKeyDown,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  type SidebarMode,
} from "@zoet/plugin-sdk/sidebar";
import { createSignal, For, Show } from "solid-js";
import type { Messages } from "../lib/i18n.ts";
import { formatHostLabel } from "../lib/url.ts";
import type { WebDavPreferences, WebDavServerProfile } from "../types.ts";
import {
  CheckIcon,
  ChevronDownIcon,
  EditIcon,
  PlusIcon,
  RefreshIcon,
  ServerIcon,
  SidebarCollapseIcon,
  SidebarExpandIcon,
  TrashIcon,
} from "./Icons.tsx";

interface SidebarProps {
  mode: SidebarMode;
  width: number;
  activeServer: WebDavServerProfile;
  servers: WebDavServerProfile[];
  connectionStatus: "online" | "offline";
  preferences: WebDavPreferences;
  messages: Messages;
  onToggleSidebar: () => void;
  onResizeWidth: (width: number, persist?: boolean) => void;
  onResizeStateChange: (active: boolean) => void;
  onResetWidth: () => void;
  onSwitchServer: (serverId: string) => void;
  onAddServer: () => void;
  onEditServer: (server: WebDavServerProfile) => void;
  onRemoveServer: (serverId: string) => void;
  onRefresh: () => void;
  onToggleAutoPlayNext: () => void;
}

export function Sidebar(props: SidebarProps) {
  const [menuOpen, setMenuOpen] = createSignal(false);
  const rail = () => props.mode === "rail";
  const offline = () => props.connectionStatus === "offline";
  const initial = () => (props.activeServer.name.trim()[0] ?? "W").toUpperCase();

  let dragStartX = 0;
  let dragStartWidth = props.width;
  let activePointerId: number | null = null;

  const handleResizePointerDown = (e: PointerEvent & { currentTarget: HTMLDivElement }) => {
    if (e.button !== 0 || rail()) return;
    e.preventDefault();
    activePointerId = e.pointerId;
    dragStartX = e.clientX;
    dragStartWidth = props.width;
    props.onResizeStateChange(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleResizePointerMove = (e: PointerEvent) => {
    if (activePointerId !== e.pointerId) return;
    props.onResizeWidth(dragStartWidth + (e.clientX - dragStartX), false);
  };

  const finishResize = (e: PointerEvent & { currentTarget: HTMLDivElement }) => {
    if (activePointerId !== e.pointerId) return;
    activePointerId = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    props.onResizeWidth(dragStartWidth + (e.clientX - dragStartX), true);
    props.onResizeStateChange(false);
  };

  const handleResizeKeyDown = (e: KeyboardEvent) => {
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      props.onResizeWidth(props.width - 12, true);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      props.onResizeWidth(props.width + 12, true);
    } else if (e.key === "Home") {
      e.preventDefault();
      props.onResetWidth();
    }
  };

  const subLabel = (srv: WebDavServerProfile) =>
    srv.username ? `${srv.username} · ${formatHostLabel(srv.baseUrl)}` : formatHostLabel(srv.baseUrl);

  return (
    <aside class="zs-sidebar dav-sidebar" aria-label="WebDAV navigation">
      <div class="zs-sidebar-header">
        <div class="zs-header-row">
          <div class="server-menu-wrap">
            <button
              type="button"
              class="server-switch"
              classList={{ "is-active": menuOpen() }}
              aria-haspopup="menu"
              aria-expanded={menuOpen()}
              aria-label={props.activeServer.name}
              title={rail() ? `${props.activeServer.name} · ${formatHostLabel(props.activeServer.baseUrl)}` : undefined}
              onClick={() => setMenuOpen((o) => !o)}
            >
              <span class="server-avatar" aria-hidden="true">
                {initial()}
                <Show when={offline()}>
                  <span
                    class="server-dot is-offline"
                    title={props.messages.offline}
                  />
                </Show>
              </span>
              <span class="server-switch-copy zs-full-only">
                <span class="server-switch-name">{props.activeServer.name}</span>
                <span class="server-switch-sub">
                  {offline()
                    ? props.messages.offline
                    : props.activeServer.username || props.messages.anonymous}
                </span>
              </span>
              <ChevronDownIcon size={13} class="server-switch-chevron zs-full-only" />
            </button>

            <Show when={menuOpen()}>
              <div class="menu-scrim" onClick={() => setMenuOpen(false)} />
              <div
                class="server-popover"
                role="menu"
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.stopPropagation();
                    setMenuOpen(false);
                  }
                }}
              >
                <div class="popover-section-label">{props.messages.servers}</div>
                <div class="server-list">
                  <For each={props.servers}>
                    {(srv) => {
                      const isCurrent = () => srv.id === props.activeServer.id;
                      return (
                        <button
                          type="button"
                          class="popover-item"
                          classList={{ "is-selected": isCurrent() }}
                          role="menuitem"
                          onClick={() => {
                            setMenuOpen(false);
                            if (!isCurrent()) props.onSwitchServer(srv.id);
                          }}
                        >
                          <div class="popover-item-main">
                            <ServerIcon size={14} />
                            <div class="popover-item-copy">
                              <span class="popover-item-title">{srv.name}</span>
                              <span class="popover-item-sub">{subLabel(srv)}</span>
                            </div>
                          </div>
                          <Show when={isCurrent()}>
                            <CheckIcon size={14} />
                          </Show>
                        </button>
                      );
                    }}
                  </For>
                </div>

                <div class="popover-divider" />

                <button
                  type="button"
                  class="popover-item"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    props.onAddServer();
                  }}
                >
                  <span class="popover-item-main">
                    <PlusIcon size={14} />
                    <span>{props.messages.addServer}</span>
                  </span>
                </button>

                <button
                  type="button"
                  class="popover-item"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    props.onEditServer(props.activeServer);
                  }}
                >
                  <span class="popover-item-main">
                    <EditIcon size={14} />
                    <span>{props.messages.editServer}</span>
                  </span>
                </button>

                <button
                  type="button"
                  class="popover-item"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    props.onRefresh();
                  }}
                >
                  <span class="popover-item-main">
                    <RefreshIcon size={14} />
                    <span>{props.messages.refresh}</span>
                  </span>
                </button>

                <button
                  type="button"
                  class="popover-item"
                  role="menuitemcheckbox"
                  aria-checked={props.preferences.autoPlayNext}
                  onClick={props.onToggleAutoPlayNext}
                >
                  <span class="popover-item-main">
                    <span>{props.messages.autoPlayNext}</span>
                  </span>
                  <span class="toggle-chip" classList={{ "is-on": props.preferences.autoPlayNext }}>
                    {props.preferences.autoPlayNext ? props.messages.on : props.messages.off}
                  </span>
                </button>

                <div class="popover-divider" />

                <button
                  type="button"
                  class="popover-item popover-item-danger"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    props.onRemoveServer(props.activeServer.id);
                  }}
                >
                  <span class="popover-item-main">
                    <TrashIcon size={14} />
                    <span>{props.messages.removeServer}</span>
                  </span>
                </button>
              </div>
            </Show>
          </div>

          <button
            type="button"
            class="zs-icon-btn"
            title={rail() ? props.messages.showSidebar : props.messages.hideSidebar}
            aria-label={rail() ? props.messages.showSidebar : props.messages.hideSidebar}
            onClick={props.onToggleSidebar}
          >
            {rail() ? <SidebarExpandIcon /> : <SidebarCollapseIcon />}
          </button>
        </div>
      </div>

      <div class="zs-sidebar-body" onKeyDown={(e) => handleSidebarKeyDown(e, e.currentTarget)}>
        <nav class="zs-section" aria-label={props.messages.servers}>
          <div class="zs-section-label">{props.messages.servers}</div>
          <For each={props.servers}>
            {(srv) => {
              const selected = () => srv.id === props.activeServer.id;
              return (
                <button
                  type="button"
                  class="zs-item"
                  classList={{ "is-selected": selected() }}
                  data-sidebar-item
                  aria-current={selected() ? "page" : undefined}
                  title={rail() ? srv.name : subLabel(srv)}
                  onClick={() => props.onSwitchServer(srv.id)}
                >
                  <span class="zs-item-icon">
                    <ServerIcon size={15} />
                  </span>
                  <span class="zs-item-label">{srv.name}</span>
                </button>
              );
            }}
          </For>
        </nav>
      </div>

      <div class="zs-sidebar-footer">
        <button
          type="button"
          class="zs-item"
          title={rail() ? props.messages.addServer : undefined}
          onClick={props.onAddServer}
        >
          <span class="zs-item-icon">
            <PlusIcon size={15} />
          </span>
          <span class="zs-item-label">{props.messages.addServer}</span>
        </button>
      </div>

      <Show when={!rail()}>
        <div
          class="zs-resize-handle"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize sidebar"
          aria-valuemin={SIDEBAR_MIN_WIDTH}
          aria-valuemax={SIDEBAR_MAX_WIDTH}
          aria-valuenow={props.width}
          tabIndex={0}
          onPointerDown={handleResizePointerDown}
          onPointerMove={handleResizePointerMove}
          onPointerUp={finishResize}
          onPointerCancel={finishResize}
          onDblClick={props.onResetWidth}
          onKeyDown={handleResizeKeyDown}
        />
      </Show>
    </aside>
  );
}
