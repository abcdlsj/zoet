import { createSignal, onMount, Show } from "solid-js";
import { t } from "../lib/i18n.ts";
import type { OpmlImportSummary } from "../state/podcastStore.ts";
import { CloseIcon } from "./Icons.tsx";

interface OpmlModalProps {
  showCount: number;
  compact?: boolean;
  exportXml: () => string;
  onImport: (xml: string) => Promise<OpmlImportSummary>;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

export function OpmlModal(props: OpmlModalProps) {
  const [xmlInput, setXmlInput] = createSignal("");
  let textareaEl: HTMLTextAreaElement | undefined;
  onMount(() => {
    if (!props.compact) {
      textareaEl?.focus({ preventScroll: true });
    }
  });
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");
  const [summary, setSummary] = createSignal<OpmlImportSummary | null>(null);

  const handleFileChange = async (e: Event) => {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    const text = await file.text();
    setXmlInput(text);
    setError("");
    setSummary(null);
  };

  const handleImport = async () => {
    const text = xmlInput().trim();
    if (!text) {
      setError(t("opml.emptyError"));
      return;
    }
    setBusy(true);
    setError("");
    setSummary(null);
    try {
      const res = await props.onImport(text);
      setSummary(res);
      props.onNotify(
        res.failed > 0
          ? t("opml.importToastWithFailed", {
              added: res.added,
              skipped: res.skipped,
              failed: res.failed,
            })
          : t("opml.importToast", {
              added: res.added,
              skipped: res.skipped,
            }),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDownload = () => {
    const xml = props.exportXml();
    const blob = new Blob([xml], { type: "text/x-opml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "zoet-podcasts.opml";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    props.onNotify(t("opml.exportedToast"));
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(props.exportXml());
      props.onNotify(t("opml.copiedToast"));
    } catch {
      setXmlInput(props.exportXml());
      props.onNotify(t("opml.copyFallbackToast"));
    }
  };

  return (
    <div class="modal-backdrop" onClick={props.onClose}>
      <div
        class="modal-card"
        role="dialog"
        aria-modal="true"
        aria-label={t("opml.title")}
        onClick={(e) => e.stopPropagation()}
      >
        <Show when={props.compact}>
          <div class="zs-sheet-handle" />
        </Show>
        <div class="modal-header">
          <h2 class="modal-title">{t("opml.title")}</h2>
          <button type="button" class="icon-btn" aria-label={t("common.close")} onClick={props.onClose}>
            <CloseIcon size={15} />
          </button>
        </div>

        <section class="modal-section">
          <h3 class="modal-section-title">{t("opml.exportTitle")}</h3>
          <p class="modal-copy">
            {t(props.showCount === 1 ? "opml.exportCopyOne" : "opml.exportCopy", {
              count: props.showCount,
            })}
          </p>
          <div class="modal-btn-row">
            <button
              type="button"
              class="btn"
              disabled={props.showCount === 0}
              onClick={handleDownload}
            >
              {t("opml.download")}
            </button>
            <button
              type="button"
              class="btn"
              disabled={props.showCount === 0}
              onClick={() => void handleCopy()}
            >
              {t("opml.copyXml")}
            </button>
          </div>
        </section>

        <div class="popover-divider" />

        <section class="modal-section">
          <h3 class="modal-section-title">{t("opml.importTitle")}</h3>
          <p class="modal-copy">{t("opml.importCopy")}</p>
          <textarea
            ref={textareaEl}
            class="opml-textarea"
            rows={6}
            autocapitalize="off"
            autocorrect="off"
            spellcheck={false}
            placeholder='<opml version="2.0"><body><outline type="rss" text="Show" xmlUrl="https://..." /></body></opml>'
            value={xmlInput()}
            onInput={(e) => setXmlInput(e.currentTarget.value)}
          />
          <Show when={error()}>
            <div class="form-error">{error()}</div>
          </Show>
          <Show when={summary()}>
            {(s) => (
              <div class="form-success tabular-nums">
                {t("opml.summary", {
                  added: s().added,
                  skipped: s().skipped,
                  failed: s().failed,
                })}
              </div>
            )}
          </Show>
          <div class="modal-btn-row">
            <label class="btn file-pick-label">
              <span>{t("opml.chooseFile")}</span>
              <input type="file" accept=".opml,.xml,text/xml" onChange={(e) => void handleFileChange(e)} />
            </label>
            <button
              type="button"
              class="btn btn-primary"
              disabled={busy()}
              onClick={() => void handleImport()}
            >
              {busy() ? t("opml.importing") : t("opml.importAction")}
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
