/**
 * Zero-dependency TypeScript contracts for Zoet sandboxed plugins.
 * Matches the host/plugin RPC specification in docs/DESIGN.md section 5.3.
 * Runtime postMessage RPC transport will be implemented in Phase 2.
 */

export interface MediaSource {
  url: string;
  headers?: Record<string, string>;
}

export interface MediaMetadata {
  title: string;
  subtitle?: string;
  posterUrl?: string;
}

export interface ExternalSubtitle {
  title: string;
  language: string;
  url: string;
}

export interface TimelineMarker {
  kind: "intro" | "outro" | "chapter";
  label?: string;
  startSeconds: number;
  endSeconds: number;
}

export interface PlaybackCapabilities {
  canNext?: boolean;
  canPrev?: boolean;
}

export interface PlaySessionPayload {
  sessionId: string;
  source: MediaSource;
  metadata: MediaMetadata;
  startPosition?: number;
  externalSubtitles?: ExternalSubtitle[];
  markers?: TimelineMarker[];
  capabilities?: PlaybackCapabilities;
}

export interface PlaybackProgressEvent {
  sessionId: string;
  positionSeconds: number;
  durationSeconds: number;
  paused: boolean;
  volume: number;
  audioTrackId?: number;
  subtitleTrackId?: number;
}

export interface PlaybackStoppedEvent {
  sessionId: string;
  reason: "user" | "eof";
  positionSeconds: number;
}

export interface PlaybackErrorEvent {
  sessionId: string;
  code: string;
  message: string;
}

export interface PlaybackEventMap {
  "playback:started": { sessionId: string };
  "playback:progress": PlaybackProgressEvent;
  "playback:next": { sessionId: string };
  "playback:prev": { sessionId: string };
  "playback:stopped": PlaybackStoppedEvent;
  "playback:error": PlaybackErrorEvent;
}

export interface HostPlayerApi {
  play(payload: PlaySessionPayload): Promise<void>;
  on<K extends keyof PlaybackEventMap>(
    event: K,
    handler: (payload: PlaybackEventMap[K]) => void,
  ): () => void;
}

export interface HostHttpRequest {
  url: string;
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  headers?: Record<string, string>;
  body?: string;
}

export interface HostHttpResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

export interface HostBridge {
  player: HostPlayerApi;
  http: {
    fetch(request: HostHttpRequest): Promise<HostHttpResponse>;
  };
  storage: {
    get<T = unknown>(key: string): Promise<T | null>;
    set(key: string, value: unknown): Promise<void>;
    delete(key: string): Promise<void>;
  };
  secrets: {
    get(key: string): Promise<string | null>;
    set(key: string, value: string): Promise<void>;
    delete(key: string): Promise<void>;
  };
}
