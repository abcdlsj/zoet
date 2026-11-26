export type PlaybackState =
  | "idle"
  | "loading"
  | "playing"
  | "paused"
  | "ended"
  | "error";

export type WindowMode = "browse" | "play" | "miniPlayer";

export type TrackType = "video" | "audio" | "sub";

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
    };

export interface PlatformInfo {
  os: string;
  arch: string;
  libmpvApi: string;
  startupFile: string | null;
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
  dimensions: null,
  tracks: [],
  activeAudioId: null,
  activeSubId: null,
};
