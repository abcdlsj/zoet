import { For, Show } from "solid-js";
import type { MediaItem, MediaLibrary } from "../api/types.ts";
import { t } from "../lib/i18n.ts";
import type { ProxiedImageCache } from "../lib/imageLoader.ts";
import { RefreshIcon } from "../components/Icons.tsx";
import { MediaRow } from "../components/MediaRow.tsx";

export interface LatestRowData {
  library: MediaLibrary;
  items: MediaItem[];
}

export interface HomeData {
  resume: MediaItem[];
  nextUp: MediaItem[];
  latestRows: LatestRowData[];
}

interface HomeViewProps {
  data: HomeData | null;
  loading: boolean;
  error: string;
  offline: boolean;
  onOpenItem: (item: MediaItem) => void;
  onQuickPlay: (item: MediaItem) => void;
  onMarkPlayed: (item: MediaItem) => void;
  onOpenLibrary: (lib: MediaLibrary) => void;
  onRefresh: () => void;
  onSwitchServerAction: () => void;
  proxyCache?: ProxiedImageCache | null;
  proxyHeaders?: Record<string, string>;
  useProxy?: boolean;
}

export function HomeView(props: HomeViewProps) {
  const hasAnyContent = () => {
    const d = props.data;
    if (!d) return false;
    return (
      d.resume.length > 0 ||
      d.nextUp.length > 0 ||
      d.latestRows.some((r) => r.items.length > 0)
    );
  };

  return (
    <div class="view-stage home-stage">
      <Show when={props.error}>
        <div class="inline-error-bar" classList={{ "is-offline": props.offline }}>
          <div class="inline-error-copy">
            <strong>
              {props.offline ? t("home.serverUnreachable") : t("home.loadFailed")}
            </strong>
            <span>{props.error}</span>
          </div>
          <div class="inline-error-actions">
            <Show when={props.offline}>
              <button type="button" class="btn btn-sm" onClick={props.onSwitchServerAction}>
                {t("home.switchServer")}
              </button>
            </Show>
            <button type="button" class="btn btn-sm" onClick={props.onRefresh}>
              <RefreshIcon size={13} />
              <span>{t("common.retry")}</span>
            </button>
          </div>
        </div>
      </Show>

      <Show
        when={!props.loading || props.data}
        fallback={
          <div class="skeleton-stack">
            <div class="skeleton-row">
              <div class="skeleton-heading" />
              <div class="skeleton-cards-landscape">
                <For each={[1, 2, 3, 4]}>{() => <div class="skeleton-card-landscape" />}</For>
              </div>
            </div>
            <div class="skeleton-row">
              <div class="skeleton-heading" />
              <div class="skeleton-cards-poster">
                <For each={[1, 2, 3, 4, 5, 6]}>{() => <div class="skeleton-card-poster" />}</For>
              </div>
            </div>
          </div>
        }
      >
        <Show
          when={hasAnyContent()}
          fallback={
            <div class="empty-state">
              <h2 class="empty-title">{t("home.emptyTitle")}</h2>
              <p class="empty-copy">{t("home.emptyCopy")}</p>
              <button type="button" class="btn" onClick={props.onRefresh}>
                <RefreshIcon size={14} />
                <span>{t("common.refresh")}</span>
              </button>
            </div>
          }
        >
          <Show when={(props.data?.resume.length ?? 0) > 0}>
            <MediaRow
              title={t("home.continueWatching")}
              items={props.data!.resume}
              variant="landscape"
              onOpenItem={props.onOpenItem}
              onQuickPlay={props.onQuickPlay}
              onMarkPlayed={props.onMarkPlayed}
              proxyCache={props.proxyCache}
              proxyHeaders={props.proxyHeaders}
              useProxy={props.useProxy}
            />
          </Show>

          <Show when={(props.data?.nextUp.length ?? 0) > 0}>
            <MediaRow
              title={t("home.nextUp")}
              items={props.data!.nextUp}
              variant="landscape"
              onOpenItem={props.onOpenItem}
              onQuickPlay={props.onQuickPlay}
              onMarkPlayed={props.onMarkPlayed}
              proxyCache={props.proxyCache}
              proxyHeaders={props.proxyHeaders}
              useProxy={props.useProxy}
            />
          </Show>

          <For each={props.data?.latestRows ?? []}>
            {(row) => (
              <Show when={row.items.length > 0}>
                <MediaRow
                  title={t("home.latestIn", { name: row.library.name })}
                  items={row.items}
                  variant="poster"
                  onOpenItem={props.onOpenItem}
                  onQuickPlay={props.onQuickPlay}
                  onViewAll={() => props.onOpenLibrary(row.library)}
                  proxyCache={props.proxyCache}
                  proxyHeaders={props.proxyHeaders}
                  useProxy={props.useProxy}
                />
              </Show>
            )}
          </For>
        </Show>
      </Show>
    </div>
  );
}
