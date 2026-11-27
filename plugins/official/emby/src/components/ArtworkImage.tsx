import { createEffect, createMemo, createSignal, onCleanup, onMount, Show } from "solid-js";
import type { ImageRef } from "../api/types.ts";
import { blurHashToDataUrl } from "../lib/blurhash.ts";
import {
  markOriginNeedsProxy,
  originNeedsProxy,
  type ProxiedImageCache,
} from "../lib/imageLoader.ts";
import { FilmIcon } from "./Icons.tsx";

interface ArtworkImageProps {
  image?: ImageRef;
  alt: string;
  class?: string;
  aspect?: "poster" | "landscape" | "square" | "backdrop";
  proxyCache?: ProxiedImageCache | null;
  proxyHeaders?: Record<string, string>;
  useProxy?: boolean;
  eager?: boolean;
  fallbackLabel?: string;
}

const loadedImageUrls = new Set<string>();

function rememberLoadedUrl(url: string) {
  if (loadedImageUrls.size > 600) {
    const first = loadedImageUrls.values().next().value;
    if (first) loadedImageUrls.delete(first);
  }
  loadedImageUrls.add(url);
}

export function ArtworkImage(props: ArtworkImageProps) {
  const [loaded, setLoaded] = createSignal(Boolean(props.image?.url && loadedImageUrls.has(props.image.url)));
  const [failed, setFailed] = createSignal(false);
  const [resolvedSrc, setResolvedSrc] = createSignal<string | undefined>(undefined);
  const [nearViewport, setNearViewport] = createSignal(Boolean(props.eager));
  let frameEl: HTMLDivElement | undefined;
  let cancelProxy: (() => void) | undefined;

  const blurUrl = createMemo(() => {
    const hash = props.image?.blurHash;
    if (!hash) return null;
    const isPortrait = props.aspect === "poster";
    return blurHashToDataUrl(hash, isPortrait ? 16 : 24, isPortrait ? 24 : 16);
  });

  // Proxied downloads bypass the browser's native `loading="lazy"`, so start them
  // only once the card is close to the viewport.
  onMount(() => {
    if (nearViewport() || !frameEl || typeof IntersectionObserver === "undefined") {
      setNearViewport(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setNearViewport(true);
          observer.disconnect();
        }
      },
      { rootMargin: "600px" },
    );
    observer.observe(frameEl);
    onCleanup(() => observer.disconnect());
  });

  const canProxy = () => Boolean(props.useProxy && props.proxyCache);

  const loadViaProxy = (url: string) => {
    const cache = props.proxyCache;
    if (!cache) {
      setFailed(true);
      return;
    }
    const cached = cache.peek(url);
    if (cached) {
      setResolvedSrc(cached);
      return;
    }
    if (!nearViewport()) return; // Re-run by the effect once visible.
    let cancelled = false;
    cancelProxy?.();
    cancelProxy = () => {
      cancelled = true;
    };
    void cache.resolve(url, props.proxyHeaders).then((blobUrl) => {
      if (cancelled) return;
      if (blobUrl) setResolvedSrc(blobUrl);
      else setFailed(true);
    });
  };

  createEffect(() => {
    const url = props.image?.url;
    nearViewport();
    cancelProxy?.();
    cancelProxy = undefined;
    setFailed(false);

    if (!url) {
      setLoaded(false);
      setResolvedSrc(undefined);
      setFailed(true);
      return;
    }

    // Load directly by default: it is faster than the IPC proxy and the web view
    // caches the image on disk. Only origins that already failed go via the proxy.
    if (canProxy() && originNeedsProxy(url)) {
      setLoaded(false);
      setResolvedSrc(undefined);
      loadViaProxy(url);
      return;
    }

    setLoaded(loadedImageUrls.has(url));
    setResolvedSrc(url);
  });

  onCleanup(() => cancelProxy?.());

  const handleError = () => {
    const url = props.image?.url;
    // A direct load failed: when the user trusts this server's certificate, retry
    // through the host proxy and route later images from this origin there too.
    if (canProxy() && url && url.startsWith("https://") && resolvedSrc() === url) {
      markOriginNeedsProxy(url);
      setResolvedSrc(undefined);
      loadViaProxy(url);
      return;
    }
    setFailed(true);
  };

  return (
    <div
      ref={frameEl}
      class={`artwork-frame ${props.class ?? ""}`}
      classList={{
        "is-loading": !loaded() && !failed() && !blurUrl(),
        "is-loaded": loaded(),
      }}
    >
      <Show when={!loaded() ? blurUrl() : null}>
        {(src) => <img class="artwork-blur" src={src()} alt="" aria-hidden="true" />}
      </Show>

      <Show when={!failed() ? resolvedSrc() : undefined}>
        {(src) => (
          <img
            class="artwork-img"
            classList={{ "is-visible": loaded() }}
            src={src()}
            alt={props.alt}
            loading={props.eager ? "eager" : "lazy"}
            fetchpriority={props.eager ? "high" : "auto"}
            decoding="async"
            ref={(el) => {
              if (el.complete && el.naturalWidth > 0) {
                rememberLoadedUrl(src());
                setLoaded(true);
              }
            }}
            onLoad={() => {
              rememberLoadedUrl(src());
              setLoaded(true);
            }}
            onError={handleError}
          />
        )}
      </Show>

      <Show when={failed()}>
        <div class="artwork-fallback" aria-hidden="true">
          <Show when={props.fallbackLabel} fallback={<FilmIcon size={22} />}>
            <span class="artwork-monogram">{props.fallbackLabel}</span>
          </Show>
        </div>
      </Show>
    </div>
  );
}
