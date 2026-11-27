import { createSignal, onMount, Show } from "solid-js";
import type { OpmlImportSummary } from "../state/podcastStore.ts";
import { CloseIcon } from "./Icons.tsx";

interface OpmlModalProps {
  showCount: number;
  exportXml: () => string;
  onImport: (xml: string) => Promise<OpmlImportSummary>;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

export function OpmlModal(props: OpmlModalProps) {
  const [xmlInput, setXmlInput] = createSignal("");
  let textareaEl: HTMLTextAreaElement | undefined;
  onMount(() => textareaEl?.focus({ preventScroll: true }));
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
      setError("Paste OPML XML or choose an .opml file first.");
      return;
    }
    setBusy(true);
    setError("");
    setSummary(null);
    try {
      const res = await props.onImport(text);
      setSummary(res);
      props.onNotify(
        `OPML imported: ${res.added} added, ${res.skipped} existing${res.failed > 0 ? `, ${res.failed} failed` : ""}`,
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
    props.onNotify("Exported OPML file");
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(props.exportXml());
      props.onNotify("OPML copied to clipboard");
    } catch {
      setXmlInput(props.exportXml());
      props.onNotify("OPML placed in text area for copying");
    }
  };

  return (
    <div class="modal-backdrop" onClick={props.onClose}>
      <div
        class="modal-card"
        role="dialog"
        aria-modal="true"
        aria-label="OPML Import and Export"
        onClick={(e) => e.stopPropagation()}
      >
        <div class="modal-header">
          <h2 class="modal-title">OPML Import &amp; Export</h2>
          <button type="button" class="icon-btn" aria-label="Close" onClick={props.onClose}>
            <CloseIcon size={15} />
          </button>
        </div>

        <section class="modal-section">
          <h3 class="modal-section-title">Export Subscriptions</h3>
          <p class="modal-copy">
            Back up your {props.showCount} subscribed{" "}
            {props.showCount === 1 ? "podcast" : "podcasts"} in standard OPML 2.0 format.
          </p>
          <div class="modal-btn-row">
            <button
              type="button"
              class="btn"
              disabled={props.showCount === 0}
              onClick={handleDownload}
            >
              Download .opml
            </button>
            <button
              type="button"
              class="btn"
              disabled={props.showCount === 0}
              onClick={() => void handleCopy()}
            >
              Copy XML
            </button>
          </div>
        </section>

        <div class="popover-divider" />

        <section class="modal-section">
          <h3 class="modal-section-title">Import OPML</h3>
          <p class="modal-copy">
            Choose an <code>.opml</code> or <code>.xml</code> file from Apple Podcasts, Overcast,
            Pocket Casts, or AntennaPod, or paste OPML XML directly.
          </p>
          <label class="file-pick-label">
            <span>Choose OPML File…</span>
            <input type="file" accept=".opml,.xml,text/xml" onChange={(e) => void handleFileChange(e)} />
          </label>
          <textarea
            ref={textareaEl}
            class="opml-textarea"
            rows={6}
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
                Imported {s().added} new · {s().skipped} skipped · {s().failed} failed
              </div>
            )}
          </Show>
          <div class="modal-btn-row">
            <button
              type="button"
              class="btn btn-primary"
              disabled={busy()}
              onClick={() => void handleImport()}
            >
              {busy() ? "Importing…" : "Import Feeds"}
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
