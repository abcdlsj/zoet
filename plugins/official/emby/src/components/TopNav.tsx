import { createSignal, For, Show } from "solid-js";
import type { MediaLibrary, PluginPreferences, ServerProfile } from "../api/types.ts";
import { formatHostLabel } from "../lib/format.ts";
import type { Route } from "../state/router.ts";
import {
  ArrowLeftIcon,
  CheckIcon,
  ChevronDownIcon,
  CloseIcon,
  LogOutIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  ServerIcon,
} from "./Icons.tsx";

interface TopNavProps {
  route: Route;
  canGoBack: boolean;
  libraries: MediaLibrary[];
  activeServer: ServerProfile;
  servers: ServerProfile[];
  connectionStatus: "online" | "offline";
  preferences: PluginPreferences;
  searchQuery: string;
  searchInputRef?: (el: HTMLInputElement) => void;
  onBack: () => void;
  onSelectHome: () => void;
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

export function TopNav(props: TopNavProps) {
  const [menuOpen, setMenuOpen] = createSignal(false);

  return (
    <header class="top-nav">
      <div class="top-nav-left">
        <Show when={props.canGoBack}>
          <button
            type="button"
            class="icon-btn back-btn"
            title="Back (Esc)"
            aria-label="Go back"
            onClick={props.onBack}
          >
            <ArrowLeftIcon size={17} />
          </button>
        </Show>

        <nav class="nav-pills" aria-label="Emby Libraries">
          <button
            type="button"
            class="nav-pill"
            classList={{ "is-active": props.route.kind === "home" }}
            onClick={props.onSelectHome}
          >
            Home
          </button>
          <For each={props.libraries}>
            {(lib) => (
              <button
                type="button"
                class="nav-pill"
                classList={{
                  "is-active": props.route.kind === "library" && props.route.libraryId === lib.id,
                }}
                onClick={() => props.onSelectLibrary(lib)}
              >
                {lib.name}
              </button>
            )}
          </For>
        </nav>
      </div>

      <div class="top-nav-right">
        <div class="search-field">
          <SearchIcon size={14} class="search-field-icon" />
          <input
            ref={props.searchInputRef}
            type="text"
            class="search-input"
            placeholder="Search library…"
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
        </div>

        <div class="server-menu-wrap">
          <button
            type="button"
            class="server-pill"
            classList={{ "is-active": menuOpen() }}
            aria-expanded={menuOpen()}
            aria-label="Server menu"
            onClick={() => setMenuOpen((o) => !o)}
          >
            <span
              class="server-dot"
              classList={{ "is-offline": props.connectionStatus === "offline" }}
              title={props.connectionStatus === "offline" ? "Server unreachable" : "Connected"}
            />
            <span class="server-pill-name">{props.activeServer.name}</span>
            <Show when={props.connectionStatus === "offline"}>
              <span class="offline-chip">Offline</span>
            </Show>
            <ChevronDownIcon size={13} />
          </button>

          <Show when={menuOpen()}>
            <div class="menu-scrim" onClick={() => setMenuOpen(false)} />
            <div class="server-popover" role="menu" aria-label="Servers and session">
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
      </div>
    </header>
  );
}
