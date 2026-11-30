import type { MediaItem, MediaSourceInfo } from "../api/types.ts";
import { t } from "./i18n.ts";

export function formatTimecode(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

export function formatRuntime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "";
  const totalMins = Math.max(1, Math.round(seconds / 60));
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hrs === 0) return t("media.runtimeMins", { mins });
  if (mins === 0) return t("media.runtimeHours", { hours: hrs });
  return t("media.runtimeHoursMins", { hours: hrs, mins });
}

export function formatRemaining(durationSeconds: number, resumeSeconds: number): string {
  const left = Math.max(0, durationSeconds - resumeSeconds);
  if (left <= 0) return "";
  return t("media.remaining", { time: formatRuntime(left) });
}

export function formatEpisodeCode(
  item: Pick<MediaItem, "seasonNumber" | "episodeNumber" | "name">,
  includeName = true,
): string {
  if (item.seasonNumber != null && item.episodeNumber != null) {
    const s = String(item.seasonNumber).padStart(2, "0");
    const e = String(item.episodeNumber).padStart(2, "0");
    return includeName ? `S${s}E${e} · ${item.name}` : `S${s}E${e}`;
  }
  if (item.episodeNumber != null) {
    const e = String(item.episodeNumber).padStart(2, "0");
    return includeName ? `E${e} · ${item.name}` : `E${e}`;
  }
  return item.name;
}

export function formatRating(rating: number | undefined): string {
  if (typeof rating !== "number" || !Number.isFinite(rating) || rating <= 0) return "";
  return rating.toFixed(1);
}

export function formatMediaBadges(source: MediaSourceInfo | undefined): string[] {
  if (!source) return [];
  const badges: string[] = [];
  const video = source.mediaStreams.find((s) => s.type === "Video");
  const audio =
    source.mediaStreams.find((s) => s.type === "Audio" && s.isDefault) ??
    source.mediaStreams.find((s) => s.type === "Audio");

  if (video?.height) {
    if (video.height >= 2000) badges.push("4K");
    else if (video.height >= 1000) badges.push("1080p");
    else if (video.height >= 700) badges.push("720p");
    else badges.push(`${video.height}p`);
  }
  if (video?.videoRange && !/sdr/i.test(video.videoRange)) {
    badges.push(video.videoRange.toUpperCase());
  }
  if (video?.codec) {
    badges.push(video.codec.toUpperCase());
  }
  if (audio?.codec) {
    const ch =
      audio.channels === 8
        ? " 7.1"
        : audio.channels === 6
          ? " 5.1"
          : audio.channels === 2
            ? " 2.0"
            : "";
    badges.push(`${audio.codec.toUpperCase()}${ch}`);
  }
  if (source.container && badges.length === 0) {
    badges.push(source.container.toUpperCase());
  }
  return badges;
}

export function formatHostLabel(serverUrl: string): string {
  try {
    const parsed = new URL(serverUrl);
    return parsed.host;
  } catch {
    return serverUrl;
  }
}
