import type { PlaySessionPayload } from "@zoet/plugin-sdk";

export type PlaybackState =
  | "idle"
  | "loading"
  | "playing"
  | "paused"
  | "ended"
  | "error";

export type WindowMode = "browse" | "play" | "miniPlayer";

export type TrackType = "video" | "audio" | "sub";

export type UpscalePreset = "off" | "animeClean" | "animeDenoise" | "cinemaSharp";

export interface UpscaleOverloadAlert {
  dropRatePercent: number;
  suggestedPreset: UpscalePreset;
}

export interface UpscaleStatus {
  selectedPreset: UpscalePreset;
  effectivePreset: UpscalePreset;
  autoBypassed: boolean;
  bypassReason: string | null;
  splitCompare: boolean;
  overloadAlert: UpscaleOverloadAlert | null;
}

export const INITIAL_UPSCALE_STATUS: UpscaleStatus = {
  selectedPreset: "off",
  effectivePreset: "off",
  autoBypassed: false,
  bypassReason: null,
  splitCompare: false,
  overloadAlert: null,
};

export interface PluginPermissions {
  network: string[];
  allowSelfSignedTls: boolean;
  storage: boolean;
  player: boolean;
  overlay: boolean;
}

export interface PluginDescriptor {
  id: string;
  name: string;
  version: string;
  description: string | null;
  entryUrl: string;
  sidebarLabel: string;
  sidebarIconSvg: string | null;
  permissions: PluginPermissions;
  source: PluginSource;
  enabled: boolean;
}

export type PluginSource = "official" | "local";

export interface ActivePluginSession {
  pluginId: string;
  payload: PlaySessionPayload;
}

export interface PluginProgressSnapshot {
  position: number;
  duration: number;
  paused: boolean;
  eofReached: boolean;
  volume: number;
  activeAudioId: number | null;
  activeSubId: number | null;
}

export interface VideoDimensions {
  width: number;
  height: number;
}

export interface ViewportRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MediaTrack {
  id: number;
  trackType: TrackType;
  title?: string | null;
  lang?: string | null;
  codec?: string | null;
  selected: boolean;
  default: boolean;
  external: boolean;
}

export interface PlaybackSnapshot {
  state: PlaybackState;
  path: string | null;
  title: string;
  position: number;
  duration: number;
  cacheTime: number;
  paused: boolean;
  eofReached: boolean;
  volume: number;
  muted: boolean;
  speed: number;
  subVisible: boolean;
  subDelay: number;
  audioDelay: number;
  fps?: number | null;
  dimensions: VideoDimensions | null;
  tracks: MediaTrack[];
  activeAudioId: number | null;
  activeSubId: number | null;
}

export type EndFileReason =
  | "eof"
  | "stop"
  | "quit"
  | "error"
  | "redirect"
  | "unknown";

export type HudEvent =
  | {
      kind: "progress";
      position: number;
      duration: number;
      cacheTime: number;
      paused: boolean;
    }
  | {
      kind: "stateChanged";
      snapshot: PlaybackSnapshot;
    }
  | {
      kind: "videoDimensionsChanged";
      dimensions: VideoDimensions;
    }
  | {
      kind: "fileLoaded";
      path: string;
      title: string;
    }
  | {
      kind: "endFile";
      reason: EndFileReason;
      error: string | null;
    }
  | {
      kind: "seekCompleted";
      position: number;
    }
  | {
      kind: "upscaleStatusChanged";
      status: UpscaleStatus;
    };

export type GlassMaterial = "liquidGlass" | "vibrancy" | "css";

export interface HudGlassSurface {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  cornerRadius: number;
  opacity: number;
}

export interface PlatformInfo {
  os: string;
  arch: string;
  libmpvApi: string;
  glassMaterial: GlassMaterial;
  startupFile: string | null;
  startupUpscale: UpscalePreset | null;
  startupSplitCompare: boolean;
}

export interface RecentMediaItem {
  path: string;
  title: string;
  lastPosition: number;
  duration: number;
  updatedAt: number;
}

export const INITIAL_SNAPSHOT: PlaybackSnapshot = {
  state: "idle",
  path: null,
  title: "",
  position: 0,
  duration: 0,
  cacheTime: 0,
  paused: false,
  eofReached: false,
  volume: 100,
  muted: false,
  speed: 1,
  subVisible: true,
  subDelay: 0,
  audioDelay: 0,
  fps: null,
  dimensions: null,
  tracks: [],
  activeAudioId: null,
  activeSubId: null,
};

/** Engine diagnostics for the stats overlay (`zoet_player_core::PlaybackStats`). */
export interface PlaybackStats {
  fileFormat: string | null;
  fileSize: number | null;
  videoOut: string | null;
  videoCodec: string | null;
  videoCodecDesc: string | null;
  videoProfile: string | null;
  sourceWidth: number | null;
  sourceHeight: number | null;
  displayWidth: number | null;
  displayHeight: number | null;
  containerFps: number | null;
  estimatedFps: number | null;
  displayFps: number | null;
  videoBitrate: number | null;
  hwdec: string | null;
  pixelFormat: string | null;
  hwPixelFormat: string | null;
  colorMatrix: string | null;
  colorLevels: string | null;
  primaries: string | null;
  transfer: string | null;
  sigPeak: number | null;
  hdr: boolean;
  audioCodec: string | null;
  audioCodecDesc: string | null;
  audioProfile: string | null;
  audioChannels: string | null;
  audioChannelCount: number | null;
  audioSampleRate: number | null;
  audioFormat: string | null;
  audioBitrate: number | null;
  cacheDuration: number | null;
  cacheForwardBytes: number | null;
  cacheTotalBytes: number | null;
  cacheSpeed: number | null;
  rawInputRate: number | null;
  viaNetwork: boolean;
  droppedFrames: number | null;
  decoderDroppedFrames: number | null;
  delayedFrames: number | null;
  mistimedFrames: number | null;
  avsync: number | null;
  shaders: string[];
}

export interface PlaybackStatsReport {
  stats: PlaybackStats;
  upscale: UpscaleStatus;
}

/** Frontend-only state the native context menu needs for its checkmarks. */
export interface PlayerMenuUiState {
  fullscreen: boolean;
  pinned: boolean;
  statsVisible: boolean;
}
