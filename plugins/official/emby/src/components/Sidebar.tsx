import {
  handleSidebarKeyDown,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  type SidebarMode,
} from "@zoet/plugin-sdk/sidebar";
import { createSignal, For, type JSX, Show } from "solid-js";
import type { LibraryCollectionType, PluginPreferences, ServerProfile } from "../api/types.ts";
import { formatHostLabel } from "../lib/format.ts";
import { type I18nKey, t } from "../lib/i18n.ts";
import type { Route } from "../state/router.ts";
import {
  CheckIcon,
  EditIcon,
  ChevronDownIcon,
  CollectionIcon,
  FilmIcon,
  FolderIcon,
  HeartIcon,
  HomeIcon,
  LogOutIcon,
  MediaLibraryIcon,
  MusicIcon,
  PlusIcon,
  RefreshIcon,
  ServerIcon,
  SidebarCollapseIcon,
  SidebarExpandIcon,
  TvIcon,
  VideoIcon,
} from "./Icons.tsx";

interface SidebarProps {
  mode: SidebarMode;
  width: number;
  /** The sidebar section of the current page (detail pages pass their parent). */
  section: Route;
  hasLibraries: boolean;
  activeServer: ServerProfile;
  servers: ServerProfile[];
  connectionStatus: "online" | "offline";
  preferences: PluginPreferences;
  onToggleSidebar: () => void;
  onResizeWidth: (width: number, persist?: boolean) => void;
  onResizeStateChange: (active: boolean) => void;
  onResetWidth: () => void;
  onSelectHome: () => void;
  onSelectFavorites: () => void;
  onSelectMedia: () => void;
  onSwitchServer: (serverId: string) => void;
  onAddServer: () => void;
  onEditServer: (profile: ServerProfile) => void;
  onRefresh: () => void;
  onToggleAutoPlayNext: () => void;
  onChangePlayMethod: (method: "direct" | "transcode") => void;
  onChangeTranscodeBitrate: (bitrate: number) => void;
  onSignOut: () => void;
}

const BITRATE_OPTIONS: Array<{ label?: string; labelKey?: I18nKey; value: number }> = [
  { labelKey: "sidebar.bitrateAuto", value: 0 },
  { label: "12 Mbps", value: 12_000_000 },
  { label: "8 Mbps", value: 8_000_000 },
  { label: "4 Mbps", value: 4_000_000 },
];

export function libraryIcon(collectionType: LibraryCollectionType, size = 15): JSX.Element {
  switch (String(collectionType ?? "").toLowerCase()) {
    case "movies":
      return <FilmIcon size={size} />;
    case "tvshows":
      return <TvIcon size={size} />;
    case "boxsets":
      return <CollectionIcon size={size} />;
    case "homevideos":
      return <VideoIcon size={size} />;
    case "musicvideos":
      return <MusicIcon size={size} />;
    default:
      return <FolderIcon size={size} />;
  }
}

function SidebarItem(props: {
  label: string;
  icon: JSX.Element;
  selected: boolean;
  rail: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      class="zs-item"
      classList={{ "is-selected": props.selected }}
      data-sidebar-item
      aria-current={props.selected ? "page" : undefined}
      title={props.rail ? props.label : undefined}
      onClick={props.onSelect}
    >
      <span class="zs-item-icon">{props.icon}</span>
      <span class="zs-item-label">{props.label}</span>
    </button>
  );
}

export function Sidebar(props: SidebarProps) {
  const [menuOpen, setMenuOpen] = createSignal(false);
  const rail = () => props.mode === "rail";
  const offline = () => props.connectionStatus === "offline";
  const initial = () => (props.activeServer.name.trim()[0] ?? "E").toUpperCase();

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

  return (
    <aside class="zs-sidebar emby-sidebar" aria-label={t("nav.navigation")}>
      <div class="zs-sidebar-header">
        <div class="zs-header-row">
          <div class="server-menu-wrap">
            <button
              type="button"
              class="server-switch"
              classList={{ "is-active": menuOpen() }}
              aria-haspopup="menu"
              aria-expanded={menuOpen()}
              aria-label={t("sidebar.serverAria", { name: props.activeServer.name })}
              title={rail() ? `${props.activeServer.name} · ${props.activeServer.username}` : undefined}
              onClick={() => setMenuOpen((o) => !o)}
            >
              <span class="server-avatar" aria-hidden="true">
                {initial()}
                <Show when={offline()}>
                  <span
                    class="server-dot is-offline"
                    title={t("home.serverUnreachable")}
                  />
                </Show>
              </span>
              <span class="server-switch-copy zs-full-only">
                <span class="server-switch-name">{props.activeServer.name}</span>
                <span class="server-switch-sub">
                  {offline() ? t("sidebar.offline") : props.activeServer.username}
                </span>
              </span>
              <ChevronDownIcon size={13} class="server-switch-chevron zs-full-only" />
            </button>

            <Show when={menuOpen()}>
              <div class="menu-scrim" onClick={() => setMenuOpen(false)} />
              <div
                class="server-popover"
                role="menu"
                aria-label={t("sidebar.menuAria")}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.stopPropagation();
                    setMenuOpen(false);
                  }
                }}
              >
                <div class="popover-section-label">{t("sidebar.servers")}</div>
                <div class="server-list">
                  <For each={props.servers}>
                    {(srv) => {
                      const isCurrent = () => srv.id === props.activeServer.id;
                      return (
                        <div class="server-option">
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
                                <span class="popover-item-sub">
                                  {srv.username} · {formatHostLabel(srv.serverUrl)}
                                </span>
                              </div>
                            </div>
                            <Show when={isCurrent()}>
                              <CheckIcon size={14} />
                            </Show>
                          </button>
                          <button
                            type="button" role="menuitem"
                            class="server-edit"
                            title={t("login.editServer", { name: srv.name })}
                            aria-label={t("login.editServer", { name: srv.name })}
                            onClick={() => {
                              setMenuOpen(false);
                              props.onEditServer(srv);
                            }}
                          >
                            <EditIcon size={15} />
                          </button>
                        </div>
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
                    <span>{t("sidebar.addServer")}</span>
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
                    <span>{t("sidebar.refreshLibrary")}</span>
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
                    <span>{t("sidebar.autoPlayNext")}</span>
                  </span>
                  <span class="toggle-chip" classList={{ "is-on": props.preferences.autoPlayNext }}>
                    {props.preferences.autoPlayNext ? t("sidebar.on") : t("sidebar.off")}
                  </span>
                </button>

                <button
                  type="button"
                  class="popover-item"
                  role="menuitem"
                  onClick={() =>
                    props.onChangePlayMethod(
                      props.preferences.playMethod === "direct" ? "transcode" : "direct",
                    )
                  }
                >
                  <span class="popover-item-main">
                    <span>{t("sidebar.streamMode")}</span>
                  </span>
                  <span
                    class="toggle-chip"
                    classList={{ "is-on": props.preferences.playMethod === "transcode" }}
                  >
                    {props.preferences.playMethod === "transcode"
                      ? t("sidebar.streamHls")
                      : t("sidebar.streamDirect")}
                  </span>
                </button>

                <Show when={props.preferences.playMethod === "transcode"}>
                  <div class="popover-bitrate-row">
                    <span class="popover-bitrate-label">{t("sidebar.maxBitrate")}</span>
                    <div class="popover-bitrate-pills">
                      <For each={BITRATE_OPTIONS}>
                        {(opt) => (
                          <button
                            type="button"
                            class="bitrate-chip tabular-nums"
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

                <div class="popover-divider" />

                <button
                  type="button"
                  class="popover-item popover-item-danger"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    props.onSignOut();
                  }}
                >
                  <span class="popover-item-main">
                    <LogOutIcon size={14} />
                    <span>{t("sidebar.signOutUser", { username: props.activeServer.username })}</span>
                  </span>
                </button>
              </div>
            </Show>
          </div>

          <button
            type="button"
            class="zs-icon-btn"
            title={rail() ? t("sidebar.showShortcut") : t("sidebar.hideShortcut")}
            aria-label={rail() ? t("sidebar.show") : t("sidebar.hide")}
            onClick={props.onToggleSidebar}
          >
            {rail() ? <SidebarExpandIcon /> : <SidebarCollapseIcon />}
          </button>
        </div>
      </div>

      <div class="zs-sidebar-body" onKeyDown={(e) => handleSidebarKeyDown(e, e.currentTarget)}>
        <nav class="zs-section" aria-label={t("nav.browse")}>
          <SidebarItem
            label={t("nav.home")}
            icon={<HomeIcon />}
            selected={props.section.kind === "home"}
            rail={rail()}
            onSelect={props.onSelectHome}
          />
          <SidebarItem
            label={t("nav.favorites")}
            icon={<HeartIcon size={16} />}
            selected={props.section.kind === "favorites"}
            rail={rail()}
            onSelect={props.onSelectFavorites}
          />
          <Show when={props.hasLibraries}>
            <SidebarItem
              label={t("nav.media")}
              icon={<MediaLibraryIcon size={16} />}
              selected={props.section.kind === "library"}
              rail={rail()}
              onSelect={props.onSelectMedia}
            />
          </Show>
        </nav>
      </div>

      <Show when={!rail()}>
        <div
          class="zs-resize-handle"
          role="separator"
          aria-orientation="vertical"
          aria-label={t("sidebar.resizeAria")}
          aria-valuemin={SIDEBAR_MIN_WIDTH}
          aria-valuemax={SIDEBAR_MAX_WIDTH}
          aria-valuenow={props.width}
          tabIndex={0}
          title={t("sidebar.resizeTitle")}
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
