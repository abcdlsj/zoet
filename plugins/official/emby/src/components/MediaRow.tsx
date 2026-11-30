import { createSignal, For, onMount, Show } from "solid-js";
import type { MediaItem } from "../api/types.ts";
import { t } from "../lib/i18n.ts";
import type { ProxiedImageCache } from "../lib/imageLoader.ts";
import { ChevronLeftIcon, ChevronRightIcon } from "./Icons.tsx";
import { MediaCard } from "./MediaCard.tsx";

interface MediaRowProps {
  title: string;
  items: MediaItem[];
  variant: "poster" | "landscape";
  onOpenItem: (item: MediaItem) => void;
  onQuickPlay?: (item: MediaItem) => void;
  onMarkPlayed?: (item: MediaItem) => void;
  onViewAll?: () => void;
  proxyCache?: ProxiedImageCache | null;
  proxyHeaders?: Record<string, string>;
  useProxy?: boolean;
}

export function MediaRow(props: MediaRowProps) {
  let trackEl: HTMLDivElement | undefined;
  const [canLeft, setCanLeft] = createSignal(false);
  const [canRight, setCanRight] = createSignal(false);

  const updateScrollEdges = () => {
    if (!trackEl) return;
    setCanLeft(trackEl.scrollLeft > 4);
    setCanRight(trackEl.scrollLeft + trackEl.clientWidth < trackEl.scrollWidth - 4);
  };

  onMount(() => {
    updateScrollEdges();
    const ro = new ResizeObserver(updateScrollEdges);
    if (trackEl) ro.observe(trackEl);
    return () => ro.disconnect();
  });

  const scrollByPage = (direction: -1 | 1) => {
    if (!trackEl) return;
    const distance = Math.max(240, Math.floor(trackEl.clientWidth * 0.78));
    trackEl.scrollBy({ left: direction * distance, behavior: "smooth" });
  };

  return (
    <section class="media-row">
      <div class="media-row-header">
        <h2 class="section-title">{props.title}</h2>
        <div class="media-row-controls">
          <Show when={props.onViewAll}>
            <button type="button" class="text-link-btn" onClick={props.onViewAll}>
              <span>{t("row.viewAll")}</span>
              <ChevronRightIcon size={13} />
            </button>
          </Show>
          <Show when={canLeft() || canRight()}>
            <div class="row-scroll-btns">
              <button
                type="button"
                class="icon-btn icon-btn-sm"
                disabled={!canLeft()}
                aria-label={t("row.scrollLeft", { title: props.title })}
                onClick={() => scrollByPage(-1)}
              >
                <ChevronLeftIcon size={15} />
              </button>
              <button
                type="button"
                class="icon-btn icon-btn-sm"
                disabled={!canRight()}
                aria-label={t("row.scrollRight", { title: props.title })}
                onClick={() => scrollByPage(1)}
              >
                <ChevronRightIcon size={15} />
              </button>
            </div>
          </Show>
        </div>
      </div>

      <div
        ref={trackEl}
        class="media-row-track"
        classList={{
          "media-row-track-landscape": props.variant === "landscape",
        }}
        onScroll={updateScrollEdges}
      >
        <For each={props.items}>
          {(item) => (
            <MediaCard
              item={item}
              variant={props.variant}
              onOpen={props.onOpenItem}
              onQuickPlay={props.onQuickPlay}
              onMarkPlayed={props.onMarkPlayed}
              proxyCache={props.proxyCache}
              proxyHeaders={props.proxyHeaders}
              useProxy={props.useProxy}
            />
          )}
        </For>
      </div>
    </section>
  );
}
