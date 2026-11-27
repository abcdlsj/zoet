import { UPSCALE_BADGE_NAMES } from "./upscaleBadge";
import type { PlaybackStats, PlaybackStatsReport, UpscaleStatus } from "./types";

/** Interval for stats polling while the overlay is open. */
export const STATS_POLL_MS = 1000;
/** Rolling graph window: one sample per poll, so ~60 s of history. */
export const STATS_HISTORY_SAMPLES = 60;

export type StatsGraphKind = "line" | "bars";

export interface StatsRow {
  label: string;
  value: string;
  /** Key into {@link StatsHistory} when the row shows a live graph. */
  graph?: StatsSeriesKey;
}

export type StatsSeriesKey = "bitrate" | "buffer" | "speed" | "drops";

export const STATS_GRAPH_KIND: Record<StatsSeriesKey, StatsGraphKind> = {
  bitrate: "line",
  buffer: "line",
  speed: "line",
  drops: "bars",
};

export type StatsHistory = Record<StatsSeriesKey, number[]>;

export function emptyStatsHistory(): StatsHistory {
  return { bitrate: [], buffer: [], speed: [], drops: [] };
}

function totalDrops(s: PlaybackStats): number | null {
  if (s.droppedFrames == null && s.delayedFrames == null && s.decoderDroppedFrames == null) {
    return null;
  }
  return (s.droppedFrames ?? 0) + (s.decoderDroppedFrames ?? 0) + (s.delayedFrames ?? 0);
}

/**
 * Appends one poll to the rolling graph history. Drops are stored as per-sample deltas
 * (frames lost since the previous poll); counter resets (new file) count as zero.
 */
export function pushStatsSample(
  history: StatsHistory,
  prev: PlaybackStats | null,
  next: PlaybackStats,
  limit = STATS_HISTORY_SAMPLES,
): StatsHistory {
  const append = (series: number[], value: number | null) => {
    const out = [...series, value != null && Number.isFinite(value) ? Math.max(0, value) : 0];
    return out.length > limit ? out.slice(out.length - limit) : out;
  };
  const nowDrops = totalDrops(next);
  const prevDrops = prev ? totalDrops(prev) : null;
  const dropDelta =
    nowDrops != null && prevDrops != null && nowDrops >= prevDrops ? nowDrops - prevDrops : 0;
  return {
    bitrate: append(history.bitrate, next.videoBitrate),
    buffer: append(history.buffer, next.cacheDuration),
    speed: append(history.speed, next.inputSpeed),
    drops: append(history.drops, dropDelta),
  };
}

export function formatBitrate(bitsPerSecond: number | null | undefined): string | null {
  if (bitsPerSecond == null || !Number.isFinite(bitsPerSecond) || bitsPerSecond <= 0) return null;
  if (bitsPerSecond >= 1_000_000) return `${(bitsPerSecond / 1_000_000).toFixed(2)} Mbps`;
  return `${Math.round(bitsPerSecond / 1000)} kbps`;
}

/** Bytes/s shown as bits/s, like YouTube's "Connection Speed". */
export function formatSpeed(bytesPerSecond: number | null | undefined): string | null {
  if (bytesPerSecond == null || !Number.isFinite(bytesPerSecond) || bytesPerSecond < 0) return null;
  return formatBitrate(bytesPerSecond * 8) ?? "0 kbps";
}

function size(w: number | null, h: number | null): string | null {
  return w && h ? `${w}×${h}` : null;
}

function join(parts: Array<string | null | undefined | false>, sep = " · "): string {
  return parts.filter((p): p is string => typeof p === "string" && p.length > 0).join(sep);
}

export function describeUpscale(status: UpscaleStatus): string {
  if (status.selectedPreset === "off") return "Off";
  const name = UPSCALE_BADGE_NAMES[status.selectedPreset];
  if (status.overloadAlert) {
    return `${name} · GPU overload (${status.overloadAlert.dropRatePercent.toFixed(1)}%)`;
  }
  if (status.autoBypassed) return `${name} · Bypassed`;
  return join([name, status.splitCompare && "A/B"]);
}

/** Core display rows for the stats overlay; rows without data are omitted. */
export function buildStatsRows(report: PlaybackStatsReport): StatsRow[] {
  const s = report.stats;
  const rows: StatsRow[] = [];
  const push = (label: string, value: string | null, graph?: StatsSeriesKey) => {
    if (value) rows.push(graph ? { label, value, graph } : { label, value });
  };

  const fps = s.containerFps ?? s.estimatedFps;
  push(
    "Video",
    join([
      s.videoCodec && (s.videoProfile ? `${s.videoCodec} ${s.videoProfile}` : s.videoCodec),
      fps ? `${fps.toFixed(3).replace(/\.?0+$/, "")} fps` : null,
    ]),
  );
  const src = size(s.sourceWidth, s.sourceHeight);
  const dst = size(s.displayWidth, s.displayHeight);
  push("Resolution", src && dst ? `${src} → ${dst}` : src ?? dst);
  if (s.hdrTransfer) push("HDR", s.hdrTransfer.toUpperCase());

  const vbr = formatBitrate(s.videoBitrate);
  const abr = formatBitrate(s.audioBitrate);
  push("Video bitrate", vbr, "bitrate");
  push("Audio bitrate", abr);
  push("Decoder", s.videoCodec || s.hwdec ? (s.hwdec ? `hw (${s.hwdec})` : "sw") : null);
  push("Buffer health", s.cacheDuration != null ? `${s.cacheDuration.toFixed(1)} s` : null, "buffer");
  push(s.viaNetwork ? "Network" : "Read speed", formatSpeed(s.inputSpeed), "speed");

  const drops = totalDrops(s);
  push(
    "Dropped",
    drops != null
      ? join([
          `${(s.droppedFrames ?? 0) + (s.decoderDroppedFrames ?? 0)} frames`,
          s.delayedFrames ? `${s.delayedFrames} late` : null,
        ])
      : null,
    "drops",
  );
  push("Upscale", describeUpscale(report.upscale));
  return rows;
}

/** Plain-text export for the copy button. */
export function statsToText(rows: StatsRow[], title?: string): string {
  const width = rows.reduce((w, r) => Math.max(w, r.label.length), 0);
  const lines = rows.map((r) => `${r.label.padEnd(width)}  ${r.value}`);
  return title ? [title, ...lines].join("\n") : lines.join("\n");
}

export interface SparklineGeometry {
  line: string;
  area: string;
  lastX: number;
  lastY: number;
}

/**
 * SVG geometry for a sparkline: `line` is a polyline `points` string, `area` a closed path
 * for the fill. Values are scaled to `[0, max]` with a little headroom; the series is
 * right-aligned so the newest sample sits at the right edge, like YouTube's graphs.
 */
export function sparklineGeometry(
  values: number[],
  width: number,
  height: number,
  capacity = STATS_HISTORY_SAMPLES,
): SparklineGeometry | null {
  if (values.length === 0) return null;
  const clean = values.map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
  const max = Math.max(...clean, 0) * 1.15 || 1;
  const step = width / Math.max(1, capacity - 1);
  const x0 = width - (clean.length - 1) * step;
  const coords = clean.map((v, i) => ({
    x: x0 + i * step,
    y: height - (v / max) * (height - 2) - 1,
  }));
  const pts = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`);
  const last = coords[coords.length - 1];
  const line = pts.join(" ");
  const area = `M${x0.toFixed(1)},${height} L${pts.join(" L")} L${width},${height} Z`;
  return { line, area, lastX: last.x, lastY: last.y };
}

export interface DropBar {
  x: number;
  y: number;
  width: number;
  height: number;
  hot: boolean;
}

/** Right-aligned bar geometry for per-sample frame drop counts. */
export function dropBarsGeometry(
  values: number[],
  width: number,
  height: number,
  capacity = STATS_HISTORY_SAMPLES,
): DropBar[] {
  if (values.length === 0) return [];
  const step = width / Math.max(1, capacity);
  const offset = width - values.length * step;
  const barWidth = Math.max(0.8, step - 0.4);
  return values.map((raw, i) => {
    const v = Number.isFinite(raw) && raw > 0 ? raw : 0;
    const h = v > 0 ? Math.min(height, 4 + Math.log2(v + 1) * 3) : 1.5;
    return {
      x: offset + i * step,
      y: height - h,
      width: barWidth,
      height: h,
      hot: v > 0,
    };
  });
}
