import { createEffect, createSignal, createUniqueId, onCleanup, onMount, Show } from "solid-js";
import { t } from "../lib/i18n.ts";
import { ChevronDownIcon } from "./Icons.tsx";

interface OverviewProps {
  text: string;
  class: string;
  lines: number;
  initialExpanded?: boolean;
}

/** Measure the rendered lines, including after font load, window resize or sidebar changes. */
export function Overview(props: OverviewProps) {
  const id = createUniqueId();
  const [expanded, setExpanded] = createSignal(Boolean(props.initialExpanded));
  const [overflow, setOverflow] = createSignal(false);
  let paragraph!: HTMLParagraphElement;
  let frame = 0;
  const measure = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      if (!paragraph.clientWidth) return;
      const lineHeight = parseFloat(getComputedStyle(paragraph).lineHeight);
      const clipped = paragraph.scrollHeight > Math.ceil(lineHeight * props.lines);
      setOverflow(clipped);
      if (!clipped) setExpanded(false);
    });
  };
  let previousText = props.text;
  createEffect(() => {
    if (previousText !== props.text) setExpanded(false);
    previousText = props.text;
    measure();
  });
  onMount(() => {
    const observer = new ResizeObserver(measure);
    observer.observe(paragraph);
    document.fonts?.addEventListener("loadingdone", measure);
    onCleanup(() => {
      observer.disconnect();
      document.fonts?.removeEventListener("loadingdone", measure);
      cancelAnimationFrame(frame);
    });
  });

  return (
    <div class="overview-block">
      <p
        ref={paragraph}
        id={id}
        class={props.class}
        classList={{ "is-expanded": expanded() }}
        style={{ "--overview-lines": String(props.lines) }}
      >{props.text}</p>
      <Show when={overflow()}>
        <button
          type="button"
          class="overview-toggle"
          aria-expanded={expanded()}
          aria-controls={id}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded() ? t("detail.less") : t("detail.more")}
          <ChevronDownIcon size={13} />
        </button>
      </Show>
    </div>
  );
}
