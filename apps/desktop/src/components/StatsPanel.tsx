import { createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { t, type MessageKey } from "../lib/i18n";
import * as ipc from "../lib/ipc";
import {
  buildStatsRows,
  dropBarsGeometry,
  emptyStatsHistory,
  pushStatsSample,
  sparklineGeometry,
  STATS_GRAPH_KIND,
  STATS_POLL_MS,
  statsToText,
  type StatsSeriesKey,
} from "../lib/statsFormat";
import type { PlaybackStats, PlaybackStatsReport } from "../lib/types";
import { CheckIcon, CloseIcon, CopyIcon } from "./Icons";

interface StatsPanelProps {
  title: string;
  /** Test/preview hook; defaults to the `get_playback_stats` IPC command. */
  fetchStats?: () => Promise<PlaybackStatsReport | null>;
  onClose: () => void;
  onHoverChange: (hovering: boolean) => void;
}

const GRAPH_W = 84;
const GRAPH_H = 14;

function Sparkline(props: { values: number[]; kind: "line" | "bars"; series: StatsSeriesKey }) {
  const geometry = createMemo(() =>
    props.kind === "line" ? sparklineGeometry(props.values, GRAPH_W, GRAPH_H) : null,
  );
  const bars = createMemo(() =>
    props.kind === "bars" ? dropBarsGeometry(props.values, GRAPH_W, GRAPH_H) : [],
  );
  return (
    <svg
      class={`stats-graph stats-series-${props.series}`}
      classList={{ "is-bars": props.kind === "bars" }}
      width={GRAPH_W}
      height={GRAPH_H}
      viewBox={`0 0 ${GRAPH_W} ${GRAPH_H}`}
      aria-hidden="true"
    >
      <rect class="stats-graph-bg" x="0" y="0" width={GRAPH_W} height={GRAPH_H} rx="2" />
      <Show when={geometry()}>
        {(g) => (
          <>
            <Show when={props.values.length > 1}>
              <path class="stats-graph-area" d={g().area} />
              <polyline class="stats-graph-line" points={g().line} />
            </Show>
            <circle
              class="stats-graph-dot"
              cx={Math.min(GRAPH_W - 1.5, g().lastX).toFixed(1)}
              cy={g().lastY.toFixed(1)}
              r="1.4"
            />
          </>
        )}
      </Show>
      <For each={bars()}>
        {(b) => (
          <rect
            class="stats-graph-bar"
            classList={{ "is-hot": b.hot }}
            x={b.x.toFixed(1)}
            y={b.y.toFixed(1)}
            width={b.width.toFixed(1)}
            height={b.height.toFixed(1)}
          />
        )}
      </For>
    </svg>
  );
}

/**
 * Compact "Stats for nerds" overlay modelled on YouTube's: core label/value rows with live
 * sparklines for bitrate, buffer health, input speed and dropped frames. Polls engine
 * diagnostics at ~1 Hz only while mounted; history is kept only while the panel is open.
 */
export function StatsPanel(props: StatsPanelProps) {
  const [report, setReport] = createSignal<PlaybackStatsReport | null>(null);
  const [history, setHistory] = createSignal(emptyStatsHistory());
  const [error, setError] = createSignal<string | null>(null);
  const [copied, setCopied] = createSignal(false);
  const rows = createMemo(() => {
    const r = report();
    return r ? buildStatsRows(r) : [];
  });

  let timer: ReturnType<typeof setInterval> | undefined;
  let copiedTimer: ReturnType<typeof setTimeout> | undefined;
  let inFlight = false;
  let disposed = false;
  let prevStats: PlaybackStats | null = null;

  async function refresh() {
    if (inFlight || disposed) return;
    inFlight = true;
    try {
      const next = await (props.fetchStats ?? ipc.getPlaybackStats)();
      if (disposed) return;
      if (next) {
        setHistory((h) => pushStatsSample(h, prevStats, next.stats));
        prevStats = next.stats;
        setReport(next);
      }
      setError(null);
    } catch (err) {
      if (!disposed) setError(String(err));
    } finally {
      inFlight = false;
    }
  }

  async function copy() {
    try {
      await ipc.copyText(statsToText(rows(), props.title || undefined));
      if (disposed) return;
      setCopied(true);
      if (copiedTimer) clearTimeout(copiedTimer);
      copiedTimer = setTimeout(() => setCopied(false), 1500);
    } catch (err) {
      if (!disposed) setError(`Copy failed: ${String(err)}`);
    }
  }

  onMount(() => {
    void refresh();
    timer = setInterval(() => void refresh(), STATS_POLL_MS);
  });
  onCleanup(() => {
    disposed = true;
    if (timer) clearInterval(timer);
    if (copiedTimer) clearTimeout(copiedTimer);
    // Closing the panel while hovered bypasses mouseleave; release the HUD lock explicitly.
    props.onHoverChange(false);
  });

const STATS_LABEL_KEYS: Record<string, MessageKey> = {
  Video: "stats.rowVideo",
  Resolution: "stats.rowResolution",
  HDR: "stats.rowHdr",
  "Video bitrate": "stats.rowVideoBitrate",
  "Audio bitrate": "stats.rowAudioBitrate",
  Decoder: "stats.rowDecoder",
  "Buffer health": "stats.rowBuffer",
  Network: "stats.rowNetwork",
  "Read speed": "stats.rowReadSpeed",
  Dropped: "stats.rowDropped",
  Upscale: "stats.rowUpscale",
};

function localizeStatsLabel(label: string): string {
  const key = STATS_LABEL_KEYS[label];
  return key ? t(key) : label;
}

  const series = (key: StatsSeriesKey) => history()[key];

  return (
    <section
      class="stats-panel tabular-nums"
      aria-label={t("stats.title")}
      onMouseEnter={() => props.onHoverChange(true)}
      onMouseLeave={() => props.onHoverChange(false)}
      onDblClick={(e) => e.stopPropagation()}
    >
      <header class="stats-header">
        <span class="stats-title">{t("stats.title")}</span>
        <div class="stats-actions">
          <button
            type="button"
            class="stats-btn"
            title={copied() ? t("stats.copiedTip") : t("stats.copyTip")}
            aria-label={copied() ? t("stats.copiedTip") : t("stats.copyTip")}
            onClick={() => void copy()}
          >
            <Show when={copied()} fallback={<CopyIcon size={13} />}>
              <CheckIcon size={13} />
            </Show>
          </button>
          <button
            type="button"
            class="stats-btn"
            title={t("stats.closeTip")}
            aria-label={t("stats.closeTip")}
            onClick={() => props.onClose()}
          >
            <CloseIcon size={13} />
          </button>
        </div>
      </header>
      <Show
        when={rows().length > 0}
        fallback={
          <Show
            when={error()}
            fallback={
              <div class="stats-loading-wrap">
                <div class="stats-loading-bar" aria-hidden="true">
                  <div class="play-loading-shimmer" />
                </div>
                <div class="stats-empty">{t("stats.waiting")}</div>
              </div>
            }
          >
            {(err) => <div class="stats-error">{err()}</div>}
          </Show>
        }
      >
        <dl class="stats-grid">
          <For each={rows()}>
            {(row) => (
              <>
                <dt>{localizeStatsLabel(row.label)}</dt>
                <dd classList={{ "has-graph": Boolean(row.graph) }}>
                  <Show when={row.graph}>
                    {(key) => (
                      <Sparkline
                        values={series(key())}
                        kind={STATS_GRAPH_KIND[key()]}
                        series={key()}
                      />
                    )}
                  </Show>
                  <span class="stats-value">{row.value}</span>
                </dd>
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
