import { handleSidebarKeyDown, type SidebarMode } from "@zoet/plugin-sdk/sidebar";
import { createSignal, For, type JSX, Show } from "solid-js";
import type { LibraryCollectionType, MediaLibrary, PluginPreferences, ServerProfile } from "../api/types.ts";
import { formatHostLabel } from "../lib/format.ts";
import type { Route } from "../state/router.ts";
import {
  CheckIcon,
  ChevronDownIcon,
  CloseIcon,
  CollectionIcon,
  FilmIcon,
  FolderIcon,
  HeartIcon,
  HomeIcon,
  LogOutIcon,
  MusicIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  ServerIcon,
  SidebarIcon,
  TvIcon,
  VideoIcon,
} from "./Icons.tsx";

interface SidebarProps {
  mode: SidebarMode;
  /** The sidebar section of the current page (detail pages pass their parent). */
  section: Route;
  libraries: MediaLibrary[];
  activeServer: ServerProfile;
  servers: ServerProfile[];
  connectionStatus: "online" | "offline";
  preferences: PluginPreferences;
  searchQuery: string;
  searchInputRef?: (el: HTMLInputElement) => void;
  onToggleSidebar: () => void;
  onRevealSearch: () => void;
  onSelectHome: () => void;
  onSelectFavorites: () => void;
  onSelectLibrary: (lib: MediaLibrary) => void;
  onSearchChange: (value: string) => void;
  onClearSearch: () => void;
  onSwitchServer: (serverId: string) => void;
  onAddServer: () => void;
  onRefresh: () => void;
  onToggleAutoPlayNext: () => void;
  onChangePlayMethod: (method: "direct" | "transcode") => void;
  onChangeTranscodeBitrate: (bitrate: number) => void;
  onSignOut: () => void;
}

const BITRATE_OPTIONS = [
  { label: "Auto", value: 0 },
  { label: "12 Mbps", value: 12_000_000 },
  { label: "8 Mbps", value: 8_000_000 },
  { label: "4 Mbps", value: 4_000_000 },
];

export function libraryIcon(collectionType: LibraryCollectionType): JSX.Element {
  switch (String(collectionType ?? "").toLowerCase()) {
    case "movies":
      return <FilmIcon size={16} />;
    case "tvshows":
      return <TvIcon />;
    case "boxsets":
      return <CollectionIcon />;
    case "homevideos":
      return <VideoIcon />;
    case "musicvideos":
      return <MusicIcon />;
    default:
      return <FolderIcon />;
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

  const isLibrarySelected = (lib: MediaLibrary) =>
    props.section.kind === "library" && props.section.libraryId === lib.id;

  return (
    <aside class="zs-sidebar emby-sidebar" aria-label="Emby navigation">
      <div class="zs-sidebar-header">
        <div class="zs-header-row">
          <div class="server-menu-wrap">
            <button
              type="button"
              class="server-switch"
              classList={{ "is-active": menuOpen() }}
              aria-haspopup="menu"
              aria-expanded={menuOpen()}
              aria-label={`Server: ${props.activeServer.name}`}
              title={rail() ? `${props.activeServer.name} · ${props.activeServer.username}` : undefined}
              onClick={() => setMenuOpen((o) => !o)}
            >
              <span class="server-avatar" aria-hidden="true">
                {initial()}
                <span
                  class="server-dot"
                  classList={{ "is-offline": offline() }}
                  title={offline() ? "Server unreachable" : "Connected"}
                />
              </span>
              <span class="server-switch-copy zs-full-only">
                <span class="server-switch-name">{props.activeServer.name}</span>
                <span class="server-switch-sub">
                  {offline() ? "Offline" : props.activeServer.username}
                </span>
              </span>
              <ChevronDownIcon size={13} class="server-switch-chevron zs-full-only" />
            </button>

            <Show when={menuOpen()}>
              <div class="menu-scrim" onClick={() => setMenuOpen(false)} />
              <div
                class="server-popover"
                role="menu"
                aria-label="Servers and session"
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.stopPropagation();
                    setMenuOpen(false);
                  }
                }}
              >
                <div class="popover-section-label">Servers</div>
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
                              <span class="popover-item-sub">
                                {srv.username} · {formatHostLabel(srv.serverUrl)}
                              </span>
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
                    <span>Add Server…</span>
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
                    <span>Refresh Library</span>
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
                    <span>Auto-play Next Episode</span>
                  </span>
                  <span class="toggle-chip" classList={{ "is-on": props.preferences.autoPlayNext }}>
                    {props.preferences.autoPlayNext ? "On" : "Off"}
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
                    <span>Stream Mode</span>
                  </span>
                  <span
                    class="toggle-chip"
                    classList={{ "is-on": props.preferences.playMethod === "transcode" }}
                  >
                    {props.preferences.playMethod === "transcode" ? "HLS" : "Direct"}
                  </span>
                </button>

                <Show when={props.preferences.playMethod === "transcode"}>
                  <div class="popover-bitrate-row">
                    <span class="popover-bitrate-label">Max Bitrate</span>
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
                            {opt.label}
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
                    <span>Sign Out ({props.activeServer.username})</span>
                  </span>
                </button>
              </div>
            </Show>
          </div>

          <button
            type="button"
            class="zs-icon-btn"
            title={rail() ? "Show Sidebar (⌘\\)" : "Hide Sidebar (⌘\\)"}
            aria-label={rail() ? "Show sidebar" : "Hide sidebar"}
            onClick={props.onToggleSidebar}
          >
            <SidebarIcon />
          </button>
        </div>

        <div class="zs-search zs-full-only">
          <SearchIcon size={14} class="zs-search-icon" />
          <input
            ref={props.searchInputRef}
            type="text"
            class="zs-search-input"
            placeholder="Search"
            aria-label="Search Emby library"
            value={props.searchQuery}
            onInput={(e) => props.onSearchChange(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.currentTarget.blur();
                if (props.searchQuery) props.onClearSearch();
              }
            }}
          />
          <span class="zs-search-trailing">
            <Show when={props.searchQuery} fallback={<kbd class="search-kbd">/</kbd>}>
              <button
                type="button"
                class="search-clear-btn"
                aria-label="Clear search"
                onClick={props.onClearSearch}
              >
                <CloseIcon size={12} />
              </button>
            </Show>
          </span>
        </div>
      </div>

      <div class="zs-sidebar-body" onKeyDown={(e) => handleSidebarKeyDown(e, e.currentTarget)}>
        <nav class="zs-section" aria-label="Browse">
          <Show when={rail()}>
            <SidebarItem
              label="Search"
              icon={<SearchIcon size={16} />}
              selected={props.section.kind === "search"}
              rail
              onSelect={props.onRevealSearch}
            />
          </Show>
          <SidebarItem
            label="Home"
            icon={<HomeIcon />}
            selected={props.section.kind === "home"}
            rail={rail()}
            onSelect={props.onSelectHome}
          />
          <SidebarItem
            label="Favorites"
            icon={<HeartIcon size={16} />}
            selected={props.section.kind === "favorites"}
            rail={rail()}
            onSelect={props.onSelectFavorites}
          />
        </nav>

        <Show when={props.libraries.length > 0}>
          <nav class="zs-section" aria-label="Libraries">
            <div class="zs-section-label">Libraries</div>
            <For each={props.libraries}>
              {(lib) => (
                <SidebarItem
                  label={lib.name}
                  icon={libraryIcon(lib.collectionType)}
                  selected={isLibrarySelected(lib)}
                  rail={rail()}
                  onSelect={() => props.onSelectLibrary(lib)}
                />
              )}
            </For>
          </nav>
        </Show>
      </div>
    </aside>
  );
}
