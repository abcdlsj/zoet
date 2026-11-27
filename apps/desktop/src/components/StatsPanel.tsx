import { createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import * as ipc from "../lib/ipc";
import { buildStatsRows, STATS_POLL_MS, statsToText } from "../lib/statsFormat";
import type { PlaybackStatsReport } from "../lib/types";
import { CheckIcon, CloseIcon, CopyIcon } from "./Icons";

interface StatsPanelProps {
  title: string;
  /** Test/preview hook; defaults to the `get_playback_stats` IPC command. */
  fetchStats?: () => Promise<PlaybackStatsReport | null>;
  onClose: () => void;
  onHoverChange: (hovering: boolean) => void;
}

/**
 * "Stats for nerds" overlay. Polls engine diagnostics at ~1 Hz only while mounted, so
 * closing the panel stops all property reads.
 */
export function StatsPanel(props: StatsPanelProps) {
  const [report, setReport] = createSignal<PlaybackStatsReport | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const [copied, setCopied] = createSignal(false);
  const rows = createMemo(() => {
    const r = report();
    return r ? buildStatsRows(r) : [];
  });

  let timer: ReturnType<typeof setInterval> | undefined;
  let copiedTimer: ReturnType<typeof setTimeout> | undefined;
  let inFlight = false;

  async function refresh() {
    if (inFlight) return;
    inFlight = true;
    try {
      const next = await (props.fetchStats ?? ipc.getPlaybackStats)();
      if (next) setReport(next);
      setError(null);
    } catch (err) {
      setError(String(err));
    } finally {
      inFlight = false;
    }
  }

  async function copy() {
    try {
      await ipc.copyText(statsToText(rows(), props.title || undefined));
      setCopied(true);
      if (copiedTimer) clearTimeout(copiedTimer);
      copiedTimer = setTimeout(() => setCopied(false), 1500);
    } catch (err) {
      setError(`Copy failed: ${String(err)}`);
    }
  }

  onMount(() => {
    void refresh();
    timer = setInterval(() => void refresh(), STATS_POLL_MS);
  });
  onCleanup(() => {
    if (timer) clearInterval(timer);
    if (copiedTimer) clearTimeout(copiedTimer);
  });

  return (
    <section
      class="stats-panel tabular-nums"
      aria-label="Stats for nerds"
      onMouseEnter={() => props.onHoverChange(true)}
      onMouseLeave={() => props.onHoverChange(false)}
    >
      <header class="stats-header">
        <span class="stats-title">Stats for nerds</span>
        <div class="stats-actions">
          <button
            type="button"
            class="stats-btn"
            title="Copy to clipboard"
            aria-label="Copy stats to clipboard"
            onClick={() => void copy()}
          >
            <Show when={copied()} fallback={<CopyIcon size={14} />}>
              <CheckIcon size={14} />
            </Show>
          </button>
          <button
            type="button"
            class="stats-btn"
            title="Close (I)"
            aria-label="Close stats"
            onClick={() => props.onClose()}
          >
            <CloseIcon size={14} />
          </button>
        </div>
      </header>
      <Show when={rows().length > 0} fallback={<div class="stats-empty">{error() ?? "Waiting for playback…"}</div>}>
        <dl class="stats-grid">
          <For each={rows()}>
            {(row) => (
              <>
                <dt>{row.label}</dt>
                <dd>{row.value}</dd>
              </>
            )}
          </For>
        </dl>
        <Show when={error()}>
          <div class="stats-error">{error()}</div>
        </Show>
      </Show>
    </section>
  );
}
