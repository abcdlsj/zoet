import { createSignal, onCleanup, onMount, Show } from "solid-js";
import { normalizeStreamUrl } from "../lib/dropClassifier";
import { t } from "../lib/i18n";
import { LinkIcon } from "./Icons";

interface OpenUrlModalProps {
  inPlayMode: boolean;
  onSubmit: (url: string) => void;
  onClose: () => void;
  onHoverChange?: (hovering: boolean) => void;
}

/**
 * Minimal frosted-glass dialog for opening direct HTTP(S) / HLS / RTSP video streams (`Cmd/Ctrl+U`).
 */
export function OpenUrlModal(props: OpenUrlModalProps) {
  const [value, setValue] = createSignal("");
  const [error, setError] = createSignal<string | null>(null);
  let inputEl: HTMLInputElement | undefined;

  onMount(() => {
    requestAnimationFrame(() => inputEl?.focus());
  });

  onCleanup(() => {
    props.onHoverChange?.(false);
  });

  function handleSubmit(e: Event) {
    e.preventDefault();
    const normalized = normalizeStreamUrl(value());
    if (!normalized) {
      setError(t("urlModal.invalid"));
      return;
    }
    props.onClose();
    props.onSubmit(normalized);
  }

  return (
    <div
      class="url-modal-backdrop"
      classList={{ "is-play": props.inPlayMode }}
      onPointerDown={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) props.onClose();
      }}
      onDblClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      <form
        class="url-modal glass-surface"
        classList={{ "is-browse-surface": !props.inPlayMode }}
        data-glass-id={props.inPlayMode ? "url-modal" : undefined}
        role="dialog"
        aria-modal="true"
        aria-label={t("urlModal.title")}
        onMouseEnter={() => props.onHoverChange?.(true)}
        onMouseLeave={() => props.onHoverChange?.(false)}
        onSubmit={handleSubmit}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            props.onClose();
          }
        }}
      >
        <div class="url-modal-header">
          <LinkIcon size={15} />
          <span class="url-modal-title">{t("urlModal.title")}</span>
        </div>
        <p class="url-modal-hint">{t("urlModal.hint")}</p>
        <input
          ref={inputEl}
          type="url"
          inputmode="url"
          enterkeyhint="go"
          class="url-modal-input"
          value={value()}
          placeholder="https://example.com/stream.m3u8"
          aria-label={t("urlModal.title")}
          autocapitalize="off"
          autocorrect="off"
          spellcheck={false}
          autocomplete="off"
          onInput={(e) => {
            setValue(e.currentTarget.value);
            if (error()) setError(null);
          }}
        />
        <Show when={error()}>
          {(msg) => <div class="url-modal-error">{msg()}</div>}
        </Show>
        <div class="url-modal-actions">
          <button type="button" class="url-modal-btn" onClick={props.onClose}>
            {t("common.cancel")}
          </button>
          <button
            type="submit"
            class="url-modal-btn is-primary"
            disabled={!value().trim()}
          >
            {t("urlModal.play")}
          </button>
        </div>
      </form>
    </div>
  );
}
