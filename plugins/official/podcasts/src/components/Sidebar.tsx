import { handleSidebarKeyDown, type SidebarMode } from "@zoet/plugin-sdk/sidebar";
import { For, type JSX, Show } from "solid-js";
import type { PodcastShow } from "../types.ts";
import { Artwork } from "./Artwork.tsx";
import { CompassIcon, GridIcon, OpmlIcon, QueueIcon, RefreshIcon, SidebarIcon } from "./Icons.tsx";

export type PodSection = "queue" | "library" | "discover";

interface SidebarProps {
  mode: SidebarMode;
  /** Selected top-level entry; `null` while a show page is open. */
  section: PodSection | null;
  /** Feed URL of the open show page, if any. */
  activeFeedUrl: string | null;
  shows: PodcastShow[];
  queueCount: number;
  unplayedCounts: Record<string, number>;
  refreshing: boolean;
  onToggleSidebar: () => void;
  onSelectSection: (section: PodSection) => void;
  onOpenShow: (feedUrl: string) => void;
  onRefreshAll: () => void;
  onOpenOpml: () => void;
}

function formatCount(n: number): string {
  return n > 99 ? "99+" : String(n);
}

function SidebarItem(props: {
  label: string;
  icon: JSX.Element;
  selected?: boolean;
  badge?: number;
  rail: boolean;
  disabled?: boolean;
  title?: string;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      class="zs-item"
      classList={{ "is-selected": Boolean(props.selected) }}
      data-sidebar-item
      aria-current={props.selected ? "page" : undefined}
      title={props.title ?? (props.rail ? props.label : undefined)}
      disabled={props.disabled}
      onClick={props.onSelect}
    >
      {props.icon}
      <span class="zs-item-label">{props.label}</span>
      <Show when={(props.badge ?? 0) > 0}>
        <span class="zs-item-badge">{formatCount(props.badge ?? 0)}</span>
      </Show>
    </button>
  );
}

export function Sidebar(props: SidebarProps) {
  const rail = () => props.mode === "rail";
  const icon = (el: JSX.Element) => <span class="zs-item-icon">{el}</span>;

  return (
    <aside
      class="zs-sidebar"
      aria-label="Podcasts navigation"
      onKeyDown={(e) => handleSidebarKeyDown(e, e.currentTarget)}
    >
      <div class="zs-sidebar-header">
        <div class="zs-header-row">
          <span class="zs-brand zs-full-only">Podcasts</span>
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
      </div>

      <div class="zs-sidebar-body">
        <nav class="zs-section" aria-label="Browse">
          <SidebarItem
            label="Up Next"
            icon={icon(<QueueIcon />)}
            selected={props.section === "queue"}
            badge={props.queueCount}
            rail={rail()}
            onSelect={() => props.onSelectSection("queue")}
          />
          <SidebarItem
            label="Library"
            icon={icon(<GridIcon />)}
            selected={props.section === "library"}
            rail={rail()}
            onSelect={() => props.onSelectSection("library")}
          />
          <SidebarItem
            label="Discover"
            icon={icon(<CompassIcon />)}
            selected={props.section === "discover"}
            rail={rail()}
            onSelect={() => props.onSelectSection("discover")}
          />
        </nav>

        <Show when={props.shows.length > 0}>
          <nav class="zs-section" aria-label="Shows">
            <div class="zs-section-label">Shows</div>
            <For each={props.shows}>
              {(show) => (
                <SidebarItem
                  label={show.title}
                  icon={<Artwork src={show.artworkUrl} alt={show.title} class="zs-item-art" />}
                  selected={props.activeFeedUrl === show.feedUrl}
                  badge={props.unplayedCounts[show.feedUrl] ?? 0}
                  rail={rail()}
                  onSelect={() => props.onOpenShow(show.feedUrl)}
                />
              )}
            </For>
          </nav>
        </Show>
      </div>

      <div class="zs-sidebar-footer">
        <SidebarItem
          label={props.refreshing ? "Refreshing…" : "Refresh All"}
          icon={icon(<RefreshIcon size={16} class={props.refreshing ? "is-spinning" : ""} />)}
          rail={rail()}
          title="Refresh all podcast feeds"
          disabled={props.refreshing || props.shows.length === 0}
          onSelect={props.onRefreshAll}
        />
        <SidebarItem
          label="Import / Export OPML"
          icon={icon(<OpmlIcon size={16} />)}
          rail={rail()}
          title="Import or export OPML"
          onSelect={props.onOpenOpml}
        />
      </div>
    </aside>
  );
}
