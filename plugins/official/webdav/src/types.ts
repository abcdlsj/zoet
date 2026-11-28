export type WebDavEntryKind = "dir" | "video" | "subtitle" | "other";

export type SortMode = "name" | "modified" | "size";

export interface WebDavServerProfile {
  id: string;
  name: string;
  baseUrl: string;
  rootPath: string;
  username: string;
  hasPassword: boolean;
  trustSelfSigned: boolean;
  lastUsedAt: number;
}

export interface WebDavServerInput {
  id?: string;
  name?: string;
  baseUrl: string;
  rootPath?: string;
  username?: string;
  /** Undefined when editing means "keep existing stored secret". Empty string clears it. */
  password?: string;
  trustSelfSigned?: boolean;
}

export interface ActiveWebDavSession {
  profile: WebDavServerProfile;
  password: string;
}

export interface WebDavEntry {
  /** Logical decoded path relative to server baseUrl (starts with `/`, no trailing `/` except `/`). */
  path: string;
  /** Parent directory logical path. */
  dirPath: string;
  /** Decoded filename or folder name. */
  name: string;
  /** Full percent-encoded URL ready for HTTP streaming / PROPFIND. */
  url: string;
  kind: WebDavEntryKind;
  isDir: boolean;
  /** Lowercase file extension without dot (e.g. `mkv`, `srt`). Empty for folders. */
  ext: string;
  sizeBytes: number;
  modifiedAt: number;
  contentType?: string;
}

export interface WatchProgressRecord {
  /** `${serverId}::${path}` */
  key: string;
  serverId: string;
  serverName: string;
  path: string;
  dirPath: string;
  name: string;
  ext: string;
  sizeBytes: number;
  positionSeconds: number;
  durationSeconds: number;
  updatedAt: number;
  completed: boolean;
}

export interface WebDavPreferences {
  autoPlayNext: boolean;
  sortMode: SortMode;
}

export const DEFAULT_PREFERENCES: WebDavPreferences = {
  autoPlayNext: true,
  sortMode: "name",
};
