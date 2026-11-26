import { For, Show } from "solid-js";
import { formatTimecode } from "../lib/format";
import type { PlaybackSnapshot, RecentMediaItem, ViewportRect } from "../lib/types";
import {
  CloseIcon,
  ExpandIcon,
  FolderOpenIcon,
  PauseIcon,
  PlayIcon,
} from "./Icons";

interface BrowseViewProps {
  os: string;
  recentItems: RecentMediaItem[];
  dragOver: boolean;
  miniActive: boolean;
  miniRect: ViewportRect;
  snapshot: PlaybackSnapshot;
  onOpenDialog: () => void;
  onOpenRecent: (item: RecentMediaItem) => void;
  onExpandMini: () => void;
  onToggleMiniPause: () => void;
  onCloseMini: () => void;
  onStartDrag: () => void;
}

/**
 * Minimalist Browse / Welcome view (docs/DESIGN.md section 6.3).
 * In Phase 1 (zero third-party plugins), degrades gracefully without the 56px sidebar rail
 * while preserving a clean layout hook for Phase 2 media-source plugins.
 */
export function BrowseView(props: BrowseViewProps) {
  return (
    <div class="browse-root" classList={{ "is-drag-over": props.dragOver }}>
      <div
        class="browse-drag-strip"
        classList={{ "is-macos": props.os === "macos" }}
        onMouseDown={(e) => {
          if ((e.target as HTMLElement).closest("button")) return;
          props.onStartDrag();
        }}
      >
        <span class="browse-brand">Zoet</span>
      </div>

      <main class="browse-stage">
        <section class="welcome-card">
          <div class="welcome-copy">
            <h1 class="welcome-title">Drop a video to play</h1>
            <p class="welcome-subtitle">
              Hardware-accelerated playback via libmpv (`vo=gpu-next`). Drag any local file here or
              open one from disk.
            </p>
          </div>
          <div class="welcome-actions">
            <button type="button" class="primary-btn" onClick={props.onOpenDialog}>
              <FolderOpenIcon size={16} />
              <span>Open Video</span>
              <kbd class="kbd-hint">{props.os === "macos" ? "⌘O" : "Ctrl+O"}</kbd>
            </button>
          </div>
        </section>

        <Show when={props.recentItems.length > 0}>
          <section class="recent-section">
            <h2 class="section-heading">Recently Played</h2>
            <div class="recent-grid">
              <For each={props.recentItems}>
                {(item) => {
                  const pct =
                    item.duration > 0
                      ? Math.min(100, Math.max(0, (item.lastPosition / item.duration) * 100))
                      : 0;
                  return (
                    <button
                      type="button"
                      class="recent-card"
                      onClick={() => props.onOpenRecent(item)}
                      title={item.path}
                    >
                      <div class="recent-thumb">
                        <PlayIcon size={22} class="recent-play-glyph" />
                        <div class="recent-progress-rail">
                          <div class="recent-progress-fill" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                      <div class="recent-meta">
                        <span class="recent-title">{item.title}</span>
                        <span class="recent-time tabular-nums">
                          {item.duration > 0
                            ? `${formatTimecode(item.lastPosition)} / ${formatTimecode(item.duration)}`
                            : "Local file"}
                        </span>
                      </div>
                    </button>
                  );
                }}
              </For>
            </div>
          </section>
        </Show>
      </main>

      {/* Transparent cutout frame aligned with the native Mini-Player viewport rect */}
      <Show when={props.miniActive}>
        <div
          class="mini-player-frame"
          style={{
            left: `${props.miniRect.x}px`,
            top: `${props.miniRect.y}px`,
            width: `${props.miniRect.width}px`,
            height: `${props.miniRect.height}px`,
          }}
        >
          <div class="mini-player-overlay">
            <button
              type="button"
              class="icon-btn"
              title="Play / Pause"
              aria-label="Toggle pause"
              onClick={props.onToggleMiniPause}
            >
              {props.snapshot.paused ? <PlayIcon size={16} /> : <PauseIcon size={16} />}
            </button>
            <button
              type="button"
              class="icon-btn"
              title="Return to Full Window"
              aria-label="Expand mini-player"
              onClick={props.onExpandMini}
            >
              <ExpandIcon size={15} />
            </button>
            <button
              type="button"
              class="icon-btn"
              title="Stop & Close"
              aria-label="Close mini-player"
              onClick={props.onCloseMini}
            >
              <CloseIcon size={15} />
            </button>
          </div>
        </div>
      </Show>
    </div>
  );
}
