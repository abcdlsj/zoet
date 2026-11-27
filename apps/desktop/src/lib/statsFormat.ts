import { UPSCALE_BADGE_NAMES } from "./upscaleBadge";
import type { PlaybackStatsReport, UpscaleStatus } from "./types";

export interface StatsRow {
  label: string;
  value: string;
}

/** Interval for stats polling while the overlay is open. */
export const STATS_POLL_MS = 1000;

export function formatBitrate(bitsPerSecond: number | null | undefined): string | null {
  if (bitsPerSecond == null || !Number.isFinite(bitsPerSecond) || bitsPerSecond <= 0) return null;
  if (bitsPerSecond >= 1_000_000) return `${(bitsPerSecond / 1_000_000).toFixed(2)} Mbps`;
  return `${Math.round(bitsPerSecond / 1000)} kbps`;
}

export function formatBytes(bytes: number | null | undefined): string | null {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return null;
  const units = ["B", "KiB", "MiB", "GiB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return unit === 0 ? `${value} B` : `${value.toFixed(value >= 100 ? 0 : 1)} ${units[unit]}`;
}

function fps(value: number | null): string | null {
  return value && value > 0 ? value.toFixed(3) : null;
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
    return `${name} · GPU overload (${status.overloadAlert.dropRatePercent.toFixed(1)}% drops)`;
  }
  if (status.autoBypassed) {
    return `${name} · ${status.bypassReason ?? "Bypassed"}`;
  }
  return join([name, status.splitCompare && "A/B split"]);
}

/** Display rows for the stats overlay; rows without data are omitted. */
export function buildStatsRows(report: PlaybackStatsReport): StatsRow[] {
  const s = report.stats;
  const rows: StatsRow[] = [];
  const push = (label: string, value: string | null) => {
    if (value) rows.push({ label, value });
  };

  push(
    "Video",
    join([s.videoCodec && (s.videoProfile ? `${s.videoCodec} (${s.videoProfile})` : s.videoCodec)]),
  );
  const src = size(s.sourceWidth, s.sourceHeight);
  const dst = size(s.displayWidth, s.displayHeight);
  push("Resolution", src && dst ? `${src} → ${dst}` : src ?? dst);
  push(
    "Frame rate",
    join([
      fps(s.containerFps) && `${fps(s.containerFps)} container`,
      fps(s.estimatedFps) && `${fps(s.estimatedFps)} est.`,
      fps(s.displayFps) && `${fps(s.displayFps)} display`,
    ]),
  );
  push("Video bitrate", formatBitrate(s.videoBitrate));
  push(
    "Decoder",
    s.hwdec && s.hwdec !== "no"
      ? join([`hw: ${s.hwdec}`, s.hwPixelFormat])
      : s.videoCodec
        ? "software"
        : null,
  );
  push("Pixel format", s.pixelFormat);
  push(
    "Color",
    join([
      s.colorMatrix && `matrix ${s.colorMatrix}`,
      s.primaries && `prim ${s.primaries}`,
      s.transfer && `trc ${s.transfer}`,
      s.colorLevels,
    ]),
  );
  if (s.transfer) {
    push(
      "HDR",
      s.hdr
        ? join([s.transfer.toUpperCase(), s.sigPeak ? `peak ${s.sigPeak.toFixed(2)}` : null])
        : "SDR",
    );
  }

  push(
    "Audio",
    join([
      s.audioCodec && (s.audioProfile ? `${s.audioCodec} (${s.audioProfile})` : s.audioCodec),
      s.audioChannels ??
        (s.audioChannelCount ? `${s.audioChannelCount} ch` : null),
      s.audioSampleRate ? `${(s.audioSampleRate / 1000).toFixed(1)} kHz` : null,
      s.audioFormat,
    ]),
  );
  push("Audio bitrate", formatBitrate(s.audioBitrate));

  push(
    "Buffer",
    join([
      s.cacheDuration != null ? `${s.cacheDuration.toFixed(1)} s` : null,
      formatBytes(s.cacheForwardBytes),
    ]),
  );
  const speed = s.cacheSpeed ?? s.rawInputRate;
  push(s.viaNetwork ? "Network" : "Read speed", speed && speed > 0 ? `${formatBytes(speed)}/s` : null);

  const frames = join([
    s.droppedFrames != null ? `${s.droppedFrames} dropped` : null,
    s.decoderDroppedFrames ? `${s.decoderDroppedFrames} decoder` : null,
    s.delayedFrames != null ? `${s.delayedFrames} delayed` : null,
    s.mistimedFrames ? `${s.mistimedFrames} mistimed` : null,
  ]);
  push("Frames", frames);
  push("A/V sync", s.avsync != null ? `${(s.avsync * 1000).toFixed(1)} ms` : null);

  push("Upscale", describeUpscale(report.upscale));
  push("Shaders", s.shaders.length > 0 ? s.shaders.map((n) => n.replace(/\.glsl$/i, "")).join(" → ") : "none");
  push("Output", join([s.videoOut, s.fileFormat, formatBytes(s.fileSize)]));
  return rows;
}

/** Plain-text export for the copy button. */
export function statsToText(rows: StatsRow[], title?: string): string {
  const width = rows.reduce((w, r) => Math.max(w, r.label.length), 0);
  const lines = rows.map((r) => `${r.label.padEnd(width)}  ${r.value}`);
  return title ? [title, ...lines].join("\n") : lines.join("\n");
}
