import { createEffect, createSignal, Show } from "solid-js";
import { PodcastIcon } from "./Icons.tsx";

const loadedUrls = new Set<string>();

interface ArtworkProps {
  src?: string;
  alt: string;
  class?: string;
  eager?: boolean;
}

export function Artwork(props: ArtworkProps) {
  const [loaded, setLoaded] = createSignal(Boolean(props.src && loadedUrls.has(props.src)));
  const [failed, setFailed] = createSignal(!props.src);

  createEffect(() => {
    const url = props.src;
    if (!url) {
      setLoaded(false);
      setFailed(true);
      return;
    }
    setFailed(false);
    setLoaded(loadedUrls.has(url));
  });

  const monogram = () =>
    props.alt
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() ?? "")
      .join("");

  return (
    <div
      class={`pod-art ${props.class ?? ""}`}
      classList={{ "is-loading": !loaded() && !failed() }}
    >
      <Show when={!failed() && props.src}>
        {(url) => (
          <img
            class="pod-art-img"
            classList={{ "is-visible": loaded() }}
            src={url()}
            alt={props.alt}
            loading={props.eager ? "eager" : "lazy"}
            decoding="async"
            ref={(el) => {
              if (el.complete && el.naturalWidth > 0) {
                loadedUrls.add(url());
                setLoaded(true);
              }
            }}
            onLoad={() => {
              loadedUrls.add(url());
              setLoaded(true);
            }}
            onError={() => setFailed(true)}
          />
        )}
      </Show>
      <Show when={failed()}>
        <div class="pod-art-fallback" aria-hidden="true">
          <Show when={monogram()} fallback={<PodcastIcon size={22} />}>
            <span class="pod-art-monogram">{monogram()}</span>
          </Show>
        </div>
      </Show>
    </div>
  );
}
