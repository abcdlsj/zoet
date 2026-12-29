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

export type UpscaleBypassKind =
  | { kind: "nativeHighRes"; sourceHeight: number }
  | { kind: "meetsViewport"; sourceHeight: number }
  | { kind: "external"; reason: string };

export interface UpscaleStatus {
  selectedPreset: UpscalePreset;
  effectivePreset: UpscalePreset;
  autoBypassed: boolean;
  bypassReason: string | null;
  bypassKind?: UpscaleBypassKind | null;
  splitCompare: boolean;
  overloadAlert: UpscaleOverloadAlert | null;
}

export const INITIAL_UPSCALE_STATUS: UpscaleStatus = {
  selectedPreset: "off",
  effectivePreset: "off",
  autoBypassed: false,
  bypassReason: null,
  bypassKind: null,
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

export interface PluginLoadError {
  dir: string;
  source: PluginSource;
  error: string;
}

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
  buffering?: boolean;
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
      buffering?: boolean;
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
      kind: "playbackReady";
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
  buffering: false,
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
  videoCodec: string | null;
  videoProfile: string | null;
  sourceWidth: number | null;
  sourceHeight: number | null;
  displayWidth: number | null;
  displayHeight: number | null;
  containerFps: number | null;
  estimatedFps: number | null;
  videoBitrate: number | null;
  audioBitrate: number | null;
  /** Active hardware decoder; `null` means software decoding. */
  hwdec: string | null;
  /** `pq` / `hlg` when the source is HDR, otherwise `null`. */
  hdrTransfer: string | null;
  cacheDuration: number | null;
  /** Demuxer input speed (bytes/s): network speed for streams, read speed for files. */
  inputSpeed: number | null;
  viaNetwork: boolean;
  droppedFrames: number | null;
  decoderDroppedFrames: number | null;
  delayedFrames: number | null;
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

export type UpdatePhase =
  | "idle"
  | "checking"
  | "available"
  | "downloading"
  | "verifying"
  | "ready_to_restart"
  | "flushing"
  | "installing"
  | "error";

export interface UpdateStatus {
  current: string;
  latest?: string;
  available: boolean;
  state: UpdatePhase;
  progress: number;
  can_apply: boolean;
  release_url?: string;
  notes?: string;
  error?: string;
}

export interface WindowGeometry {
  visible: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
  maximized: boolean;
  fullscreen: boolean;
}

export interface UpdateHandoffPayload {
  schema_version: number;
  from_version: string;
  to_version: string;
  created_at_ms: number;
  ttl_ms: number;
  window?: WindowGeometry;
  app_state: Record<string, unknown>;
}

export interface ZoetHandoffState {
  mode: WindowMode;
  activeTab: string;
  mediaPath: string | null;
  mediaTitle: string | null;
  timePos: number;
  paused: boolean;
  volume: number;
  muted: boolean;
  speed: number;
  upscalePreset: UpscalePreset;
  splitCompare: boolean;
  pinned: boolean;
  pluginSession?: ActivePluginSession | null;
}

export const INITIAL_UPDATE_STATUS: UpdateStatus = {
  current: "0.0.0",
  available: false,
  state: "idle",
  progress: 0,
  can_apply: false,
};

export interface AccountUser {
  id: string;
  email: string;
  handle: string;
  displayName: string;
  plan: string;
  isOwner: boolean;
  status: string;
}

export interface AccountSession {
  id: string;
  appId: string;
  deviceId: string;
  deviceName: string;
  platform: string;
  appVersion: string;
  createdAt: string;
  lastSeenAt: string;
  current: boolean;
}

export interface PendingDeviceFlow {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  verificationUriComplete: string;
  qrSvg: string;
  expiresIn: number;
  interval: number;
  expiresAt: number;
}

export interface AccountStatus {
  configured: boolean;
  serverUrl: string;
  appId: string;
  namespace: string;
  signedIn: boolean;
  vaultUnlocked: boolean;
  vaultInitialized: boolean;
  syncPaused: boolean;
  includeSecrets: boolean;
  syncing: boolean;
  pendingSync: boolean;
  revision: number;
  lastSyncAt: string;
  lastError: string;
  deviceId: string;
  deviceName: string;
  user: AccountUser | null;
  pendingDevice: PendingDeviceFlow | null;
  sessions: AccountSession[];
}

export interface SyncedRecentItem {
  fileName: string;
  title: string;
  lastPosition: number;
  duration: number;
  updatedAt: number;
  removedAt?: number;
}

export interface ZoetSyncPayload {
  settings?: Record<string, unknown> | null;
  settingsUpdatedAt: number;
  recentMedia: SyncedRecentItem[];
}

export const INITIAL_ACCOUNT_STATUS: AccountStatus = {
  configured: false,
  serverUrl: "",
  appId: "zoet",
  namespace: "default",
  signedIn: false,
  vaultUnlocked: false,
  vaultInitialized: false,
  syncPaused: false,
  includeSecrets: false,
  syncing: false,
  pendingSync: false,
  revision: 0,
  lastSyncAt: "",
  lastError: "",
  deviceId: "",
  deviceName: "",
  user: null,
  pendingDevice: null,
  sessions: [],
};
