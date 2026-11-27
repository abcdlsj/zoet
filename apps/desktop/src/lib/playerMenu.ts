import type { UpscalePreset } from "./types";

/**
 * Actions emitted by the native Play Mode context menu (`player_menu.rs`).
 * Ids arrive without the `player:` prefix, e.g. `seek:-5`, `audio:off`, `aspect:16:9`.
 */
export type PlayerMenuAction =
  | { type: "togglePause" }
  | { type: "stop" }
  | { type: "seek"; delta: number }
  | { type: "frameStep" }
  | { type: "frameBackStep" }
  | { type: "speed"; speed: number }
  | { type: "speedDelta"; delta: number }
  | { type: "resetSpeed" }
  | { type: "audioTrack"; id: number | null }
  | { type: "cycleAudio" }
  | { type: "mute" }
  | { type: "volume"; delta: number }
  | { type: "audioDelay"; delta: number }
  | { type: "audioDelayReset" }
  | { type: "subTrack"; id: number | null }
  | { type: "subVisibility" }
  | { type: "cycleSub" }
  | { type: "subLoad" }
  | { type: "subDelay"; delta: number }
  | { type: "subDelayReset" }
  | { type: "aspect"; aspect: string | null }
  | { type: "scale"; multiplier: number }
  | { type: "screenshot" }
  | { type: "upscale"; preset: UpscalePreset }
  | { type: "splitCompare" }
  | { type: "fullscreen" }
  | { type: "pin" }
  | { type: "miniPlayer" }
  | { type: "stats" }
  | { type: "copyTimestamp" }
  | { type: "copyPath" };

const UPSCALE_IDS: readonly UpscalePreset[] = ["off", "animeClean", "animeDenoise", "cinemaSharp"];

const SIMPLE: Record<string, PlayerMenuAction> = {
  togglePause: { type: "togglePause" },
  stop: { type: "stop" },
  frameStep: { type: "frameStep" },
  frameBackStep: { type: "frameBackStep" },
  resetSpeed: { type: "resetSpeed" },
  cycleAudio: { type: "cycleAudio" },
  mute: { type: "mute" },
  audioDelayReset: { type: "audioDelayReset" },
  subVisibility: { type: "subVisibility" },
  cycleSub: { type: "cycleSub" },
  subLoad: { type: "subLoad" },
  subDelayReset: { type: "subDelayReset" },
  screenshot: { type: "screenshot" },
  splitCompare: { type: "splitCompare" },
  fullscreen: { type: "fullscreen" },
  pin: { type: "pin" },
  miniPlayer: { type: "miniPlayer" },
  stats: { type: "stats" },
  copyTimestamp: { type: "copyTimestamp" },
  copyPath: { type: "copyPath" },
};

function finite(raw: string): number | null {
  if (raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function trackId(raw: string): number | null | undefined {
  if (raw === "off") return null;
  const n = finite(raw);
  return n !== null && Number.isInteger(n) && n > 0 ? n : undefined;
}

export function parsePlayerMenuAction(id: string): PlayerMenuAction | null {
  const simple = SIMPLE[id];
  if (simple) return simple;

  const sep = id.indexOf(":");
  if (sep <= 0) return null;
  const kind = id.slice(0, sep);
  const arg = id.slice(sep + 1);
  const num = finite(arg);

  switch (kind) {
    case "seek":
      return num === null ? null : { type: "seek", delta: num };
    case "speed":
      return num === null || num <= 0 ? null : { type: "speed", speed: num };
    case "speedDelta":
      return num === null ? null : { type: "speedDelta", delta: num };
    case "volume":
      return num === null ? null : { type: "volume", delta: num };
    case "audioDelay":
      return num === null ? null : { type: "audioDelay", delta: num };
    case "subDelay":
      return num === null ? null : { type: "subDelay", delta: num };
    case "scale":
      return num === null || num <= 0 ? null : { type: "scale", multiplier: num };
    case "audio": {
      const t = trackId(arg);
      return t === undefined ? null : { type: "audioTrack", id: t };
    }
    case "sub": {
      const t = trackId(arg);
      return t === undefined ? null : { type: "subTrack", id: t };
    }
    case "aspect":
      return { type: "aspect", aspect: arg === "auto" ? null : arg };
    case "upscale":
      return (UPSCALE_IDS as readonly string[]).includes(arg)
        ? { type: "upscale", preset: arg as UpscalePreset }
        : null;
    default:
      return null;
  }
}
