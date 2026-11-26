import { createEffect, createMemo, createSignal, Show } from "solid-js";
import type { ImageRef } from "../api/types.ts";
import { blurHashToDataUrl } from "../lib/blurhash.ts";
import type { ProxiedImageCache } from "../lib/imageLoader.ts";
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

  const blurUrl = createMemo(() => {
    const hash = props.image?.blurHash;
    if (!hash) return null;
    const isPortrait = props.aspect === "poster";
    return blurHashToDataUrl(hash, isPortrait ? 16 : 24, isPortrait ? 24 : 16);
  });

  createEffect(() => {
    const url = props.image?.url;
    setFailed(false);

    if (!url) {
      setLoaded(false);
      setResolvedSrc(undefined);
      setFailed(true);
      return;
    }

    if (props.useProxy && props.proxyCache) {
      setLoaded(false);
      setResolvedSrc(undefined);
      let cancelled = false;
      void props.proxyCache.resolve(url, props.proxyHeaders).then((blobUrl) => {
        if (cancelled) return;
        if (blobUrl) {
          setResolvedSrc(blobUrl);
        } else {
          setFailed(true);
        }
      });
      return () => {
        cancelled = true;
      };
    }

    setLoaded(loadedImageUrls.has(url));
    setResolvedSrc(url);
  });

  const handleError = () => {
    // If direct HTTPS image load failed and proxy cache is available, try proxied load once.
    const url = props.image?.url;
    if (!props.useProxy && props.proxyCache && url && url.startsWith("https://") && resolvedSrc() === url) {
      void props.proxyCache.resolve(url, props.proxyHeaders).then((blobUrl) => {
        if (blobUrl) {
          setResolvedSrc(blobUrl);
          setFailed(false);
        } else {
          setFailed(true);
        }
      });
      return;
    }
    setFailed(true);
  };

  return (
    <div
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
