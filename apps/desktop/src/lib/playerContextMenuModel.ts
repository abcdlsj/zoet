import { formatSpeed } from "./format";
import { formatMessage, type Locale } from "./i18n";
import type { PlayerMenuAction } from "./playerMenu";
import { formatUpscaleBypassReason, isUpscaleUnavailable } from "./upscaleBadge";
import type { MediaTrack, PlaybackSnapshot, UpscalePreset, UpscaleStatus } from "./types";

export type ContextMenuNode =
  | {
      kind: "action";
      id: string;
      label: string;
      shortcut?: string;
      checked?: boolean;
      disabled?: boolean;
      action?: PlayerMenuAction;
    }
  | {
      kind: "submenu";
      id: string;
      label: string;
      disabled?: boolean;
      children: ContextMenuNode[];
    }
  | { kind: "separator"; id: string };

export interface PlayerContextMenuInput {
  snapshot: PlaybackSnapshot;
  upscale: UpscaleStatus;
  fullscreen: boolean;
  pinned: boolean;
  statsVisible: boolean;
  aspectOverride: string | null;
  seekStepSeconds: number;
  os: string;
  locale?: Locale;
}

const SPEED_PRESETS = [0.25, 0.5, 0.75, 1.0, 1.25, 1.5, 2.0];
const ASPECT_PRESETS = ["4:3", "16:9", "16:10", "1.85:1", "2.35:1"];
const UPSCALE_OPTIONS: Array<{
  preset: UpscalePreset;
  key: "common.off" | "menu.upscaleClean" | "menu.upscaleDenoise" | "menu.upscaleCinema";
}> = [
  { preset: "off", key: "common.off" },
  { preset: "animeClean", key: "menu.upscaleClean" },
  { preset: "animeDenoise", key: "menu.upscaleDenoise" },
  { preset: "cinemaSharp", key: "menu.upscaleCinema" },
];

function formatDelayMs(seconds: number): string {
  const ms = Math.round(seconds * 1000);
  if (ms === 0) return "0 ms";
  return `${ms > 0 ? "+" : ""}${ms} ms`;
}

function formatTrackLabel(track: MediaTrack): string {
  const parts: string[] = [];
  if (track.title) parts.push(track.title);
  if (track.lang && !parts.some((p) => p.toLowerCase() === track.lang?.toLowerCase())) {
    parts.push(track.lang.toUpperCase());
  }
  if (track.codec) parts.push(track.codec);
  if (track.external) parts.push("external");
  return parts.length > 0 ? `#${track.id} ${parts.join(" · ")}` : `Track ${track.id}`;
}

function isLocalPath(path: string | null): boolean {
  return Boolean(path && !path.includes("://"));
}

/** Builds the Play Mode translucent context menu tree from live player state. */
export function buildPlayerContextMenu(input: PlayerContextMenuInput): ContextMenuNode[] {
  const { snapshot: snap, upscale } = input;
  const loc: Locale = input.locale ?? "en";
  const m = (key: Parameters<typeof formatMessage>[1], params?: Record<string, string | number>) =>
    formatMessage(loc, key, params);
  const hasMedia = Boolean(snap.path);
  const isMac = input.os === "macos";
  const mod = isMac ? "⌘" : "Ctrl+";
  const shift = isMac ? "⇧" : "Shift+";
  const backspace = isMac ? "⌫" : "Backspace";
  const step = input.seekStepSeconds;

  const audioTracks = snap.tracks.filter((t) => t.trackType === "audio");
  const subTracks = snap.tracks.filter((t) => t.trackType === "sub");

  const nodes: ContextMenuNode[] = [
    {
      kind: "action",
      id: "togglePause",
      label: snap.paused || snap.eofReached ? m("common.play") : m("common.pause"),
      shortcut: "Space",
      disabled: !hasMedia,
      action: { type: "togglePause" },
    },
    {
      kind: "action",
      id: "stop",
      label: m("menu.stopAndClose"),
      action: { type: "stop" },
    },
    { kind: "separator", id: "sep-1" },
    {
      kind: "submenu",
      id: "seek",
      label: m("menu.seek"),
      disabled: !hasMedia,
      children: [
        {
          kind: "action",
          id: `seek:+${step}`,
          label: m("menu.forwardStep", { sec: step }),
          shortcut: "→",
          action: { type: "seek", delta: step },
        },
        {
          kind: "action",
          id: `seek:-${step}`,
          label: m("menu.backStep", { sec: step }),
          shortcut: "←",
          action: { type: "seek", delta: -step },
        },
        {
          kind: "action",
          id: "seek:+1",
          label: m("menu.forwardStep", { sec: 1 }),
          shortcut: `${shift}→`,
          action: { type: "seek", delta: 1 },
        },
        {
          kind: "action",
          id: "seek:-1",
          label: m("menu.backStep", { sec: 1 }),
          shortcut: `${shift}←`,
          action: { type: "seek", delta: -1 },
        },
        { kind: "separator", id: "sep-seek" },
        {
          kind: "action",
          id: "frameStep",
          label: m("menu.nextFrame"),
          shortcut: ".",
          action: { type: "frameStep" },
        },
        {
          kind: "action",
          id: "frameBackStep",
          label: m("menu.prevFrame"),
          shortcut: ",",
          action: { type: "frameBackStep" },
        },
      ],
    },
    {
      kind: "submenu",
      id: "speed",
      label: m("menu.speed", { speed: formatSpeed(snap.speed) }),
      disabled: !hasMedia,
      children: [
        ...SPEED_PRESETS.map<ContextMenuNode>((preset) => ({
          kind: "action",
          id: `speed:${preset}`,
          label: formatSpeed(preset),
          checked: Math.abs(snap.speed - preset) < 0.01,
          action: { type: "speed", speed: preset },
        })),
        { kind: "separator", id: "sep-speed" },
        {
          kind: "action",
          id: "speedDelta:+",
          label: m("menu.faster"),
          shortcut: "]",
          action: { type: "speedDelta", delta: 0.25 },
        },
        {
          kind: "action",
          id: "speedDelta:-",
          label: m("menu.slower"),
          shortcut: "[",
          action: { type: "speedDelta", delta: -0.25 },
        },
        {
          kind: "action",
          id: "resetSpeed",
          label: m("menu.resetSpeed"),
          shortcut: backspace,
          action: { type: "resetSpeed" },
        },
      ],
    },
    { kind: "separator", id: "sep-2" },
    {
      kind: "submenu",
      id: "audio",
      label: m("menu.audio"),
      disabled: !hasMedia,
      children: [
        {
          kind: "action",
          id: "audio:off",
          label: m("common.off"),
          checked: snap.activeAudioId === null,
          action: { type: "audioTrack", id: null },
        },
        ...audioTracks.map<ContextMenuNode>((t) => ({
          kind: "action",
          id: `audio:${t.id}`,
          label: formatTrackLabel(t),
          checked: snap.activeAudioId === t.id,
          action: { type: "audioTrack", id: t.id },
        })),
        { kind: "separator", id: "sep-audio-1" },
        {
          kind: "action",
          id: "cycleAudio",
          label: m("menu.nextAudio"),
          shortcut: "A",
          action: { type: "cycleAudio" },
        },
        {
          kind: "action",
          id: "mute",
          label: m("common.mute"),
          shortcut: "M",
          checked: snap.muted,
          action: { type: "mute" },
        },
        {
          kind: "action",
          id: "vol:+",
          label: m("menu.volumeUp"),
          shortcut: "↑",
          action: { type: "volume", delta: 5 },
        },
        {
          kind: "action",
          id: "vol:-",
          label: m("menu.volumeDown"),
          shortcut: "↓",
          action: { type: "volume", delta: -5 },
        },
        { kind: "separator", id: "sep-audio-2" },
        {
          kind: "action",
          id: "audioDelayInfo",
          label: m("menu.delayValue", { value: formatDelayMs(snap.audioDelay) }),
          disabled: true,
        },
        {
          kind: "action",
          id: "audioDelay:+",
          label: m("menu.audioDelayPlus"),
          action: { type: "audioDelay", delta: 0.1 },
        },
        {
          kind: "action",
          id: "audioDelay:-",
          label: m("menu.audioDelayMinus"),
          action: { type: "audioDelay", delta: -0.1 },
        },
        {
          kind: "action",
          id: "audioDelayReset",
          label: m("menu.audioDelayReset"),
          action: { type: "audioDelayReset" },
        },
      ],
    },
    {
      kind: "submenu",
      id: "subtitles",
      label: m("menu.subtitles"),
      disabled: !hasMedia,
      children: [
        {
          kind: "action",
          id: "sub:off",
          label: m("common.off"),
          checked: snap.activeSubId === null,
          action: { type: "subTrack", id: null },
        },
        ...subTracks.map<ContextMenuNode>((t) => ({
          kind: "action",
          id: `sub:${t.id}`,
          label: formatTrackLabel(t),
          checked: snap.activeSubId === t.id,
          action: { type: "subTrack", id: t.id },
        })),
        { kind: "separator", id: "sep-sub-1" },
        {
          kind: "action",
          id: "subVisibility",
          label: m("menu.showSubtitles"),
          shortcut: "V",
          checked: snap.subVisible,
          action: { type: "subVisibility" },
        },
        {
          kind: "action",
          id: "cycleSub",
          label: m("menu.nextSub"),
          shortcut: "J",
          action: { type: "cycleSub" },
        },
        {
          kind: "action",
          id: "subLoad",
          label: m("menu.loadExternalSub"),
          action: { type: "subLoad" },
        },
        { kind: "separator", id: "sep-sub-2" },
        {
          kind: "action",
          id: "subDelayInfo",
          label: m("menu.delayValue", { value: formatDelayMs(snap.subDelay) }),
          disabled: true,
        },
        {
          kind: "action",
          id: "subDelay:+",
          label: m("menu.subDelayPlus"),
          shortcut: "X",
          action: { type: "subDelay", delta: 0.1 },
        },
        {
          kind: "action",
          id: "subDelay:-",
          label: m("menu.subDelayMinus"),
          shortcut: "Z",
          action: { type: "subDelay", delta: -0.1 },
        },
        {
          kind: "action",
          id: "subDelayReset",
          label: m("menu.subDelayReset"),
          action: { type: "subDelayReset" },
        },
      ],
    },
    {
      kind: "submenu",
      id: "video",
      label: m("menu.video"),
      disabled: !hasMedia,
      children: [
        {
          kind: "action",
          id: "aspect:auto",
          label: m("menu.aspectDefault"),
          checked: input.aspectOverride === null,
          action: { type: "aspect", aspect: null },
        },
        ...ASPECT_PRESETS.map<ContextMenuNode>((ratio) => ({
          kind: "action",
          id: `aspect:${ratio}`,
          label: m("menu.aspectValue", { ratio }),
          checked: input.aspectOverride === ratio,
          action: { type: "aspect", aspect: ratio },
        })),
        { kind: "separator", id: "sep-video-1" },
        {
          kind: "action",
          id: "scale:0.5",
          label: m("menu.halfSize"),
          shortcut: `${mod}1`,
          action: { type: "scale", multiplier: 0.5 },
        },
        {
          kind: "action",
          id: "scale:1",
          label: m("menu.originalSize"),
          shortcut: `${mod}2`,
          action: { type: "scale", multiplier: 1.0 },
        },
        {
          kind: "action",
          id: "scale:2",
          label: m("menu.doubleSize"),
          shortcut: `${mod}3`,
          action: { type: "scale", multiplier: 2.0 },
        },
        { kind: "separator", id: "sep-video-2" },
        {
          kind: "action",
          id: "screenshot",
          label: m("menu.screenshot"),
          shortcut: "S",
          action: { type: "screenshot" },
        },
      ],
    },
    {
      kind: "submenu",
      id: "upscale",
      label: upscale.autoBypassed ? m("menu.upscaleBypassed") : m("menu.upscale"),
      disabled: !hasMedia,
      children: (() => {
        const unavailable = isUpscaleUnavailable(upscale);
        const bypassNote = formatUpscaleBypassReason(upscale, loc);
        const items: ContextMenuNode[] = [];
        if (bypassNote) {
          items.push(
            {
              kind: "action",
              id: "upscaleInfo",
              label: bypassNote,
              disabled: true,
            },
            { kind: "separator", id: "sep-upscale-info" },
          );
        }
        for (const opt of UPSCALE_OPTIONS) {
          items.push({
            kind: "action",
            id: `upscale:${opt.preset}`,
            label: m(opt.key),
            checked: upscale.selectedPreset === opt.preset,
            disabled: opt.preset !== "off" && unavailable,
            action: { type: "upscale", preset: opt.preset },
          });
        }
        items.push(
          { kind: "separator", id: "sep-upscale" },
          {
            kind: "action",
            id: "splitCompare",
            label: m("osc.splitCompare"),
            checked: upscale.splitCompare,
            disabled: upscale.effectivePreset === "off",
            action: { type: "splitCompare" },
          },
        );
        return items;
      })(),
    },
    { kind: "separator", id: "sep-3" },
    {
      kind: "submenu",
      id: "window",
      label: m("menu.window"),
      children: [
        {
          kind: "action",
          id: "fullscreen",
          label: m("menu.fullscreen"),
          shortcut: "F",
          checked: input.fullscreen,
          action: { type: "fullscreen" },
        },
        {
          kind: "action",
          id: "pin",
          label: m("menu.floatOnTop"),
          shortcut: `${mod}${shift}P`,
          checked: input.pinned,
          action: { type: "pin" },
        },
        {
          kind: "action",
          id: "miniPlayer",
          label: m("menu.miniPlayer"),
          disabled: !hasMedia,
          action: { type: "miniPlayer" },
        },
      ],
    },
    {
      kind: "action",
      id: "stats",
      label: m("menu.stats"),
      shortcut: "I",
      checked: input.statsVisible,
      action: { type: "stats" },
    },
    { kind: "separator", id: "sep-4" },
    {
      kind: "action",
      id: "copyTimestamp",
      label: m("menu.copyTimestamp"),
      disabled: !hasMedia,
      action: { type: "copyTimestamp" },
    },
  ];

  if (isLocalPath(snap.path)) {
    nodes.push({
      kind: "action",
      id: "copyPath",
      label: m("menu.copyFilePath"),
      action: { type: "copyPath" },
    });
  }

  return nodes;
}

const MENU_EDGE_MARGIN = 10;

/** Clamps a floating context menu coordinate inside the viewport with margin. */
export function clampMenuPosition(
  x: number,
  y: number,
  menuW: number,
  menuH: number,
  viewW: number,
  viewH: number,
): { x: number; y: number } {
  const maxX = Math.max(MENU_EDGE_MARGIN, viewW - menuW - MENU_EDGE_MARGIN);
  const maxY = Math.max(MENU_EDGE_MARGIN, viewH - menuH - MENU_EDGE_MARGIN);
  return {
    x: Math.min(maxX, Math.max(MENU_EDGE_MARGIN, x)),
    y: Math.min(maxY, Math.max(MENU_EDGE_MARGIN, y)),
  };
}

/** Chooses whether a cascading submenu opens to the right or flips left to stay on screen. */
export function computeSubmenuSide(
  parentRight: number,
  submenuW: number,
  viewW: number,
): "right" | "left" {
  return parentRight + submenuW + MENU_EDGE_MARGIN <= viewW ? "right" : "left";
}

function menuActionsEqual(a?: PlayerMenuAction, b?: PlayerMenuAction): boolean {
  if (a === b) return true;
  if (!a || !b || a.type !== b.type) return false;
  const aRec = a as Record<string, unknown>;
  const bRec = b as Record<string, unknown>;
  const keys = Object.keys(aRec);
  if (keys.length !== Object.keys(bRec).length) return false;
  return keys.every((k) => aRec[k] === bRec[k]);
}

/** Structural equality check so 12 Hz playback progress ticks never rebuild or flicker the menu. */
export function contextMenuNodesEqual(a: ContextMenuNode[], b: ContextMenuNode[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const na = a[i];
    const nb = b[i];
    if (na.kind !== nb.kind || na.id !== nb.id) return false;
    if (na.kind === "action" && nb.kind === "action") {
      if (
        na.label !== nb.label ||
        na.shortcut !== nb.shortcut ||
        na.checked !== nb.checked ||
        na.disabled !== nb.disabled ||
        !menuActionsEqual(na.action, nb.action)
      ) {
        return false;
      }
    } else if (na.kind === "submenu" && nb.kind === "submenu") {
      if (
        na.label !== nb.label ||
        na.disabled !== nb.disabled ||
        !contextMenuNodesEqual(na.children, nb.children)
      ) {
        return false;
      }
    }
  }
  return true;
}
