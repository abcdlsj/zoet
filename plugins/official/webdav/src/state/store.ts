import type { HostBridge } from "@zoet/plugin-sdk";
import { WebDavClient } from "../api/client.ts";
import type { Messages } from "../lib/i18n.ts";
import {
  formatHostLabel,
  getDirPath,
  normalizeBaseUrl,
  normalizeDavPath,
} from "../lib/url.ts";
import {
  type ActiveWebDavSession,
  DEFAULT_PREFERENCES,
  type WatchProgressRecord,
  type WebDavEntry,
  type WebDavPreferences,
  type WebDavServerInput,
  type WebDavServerProfile,
} from "../types.ts";

const STORAGE_SERVERS_KEY = "webdav.servers.v1";
const STORAGE_ACTIVE_ID_KEY = "webdav.activeServerId.v1";
const STORAGE_PREFS_KEY = "webdav.preferences.v1";
const STORAGE_HISTORY_KEY = "webdav.history.v1";
const MAX_HISTORY_ITEMS = 60;
const COMPLETED_RATIO = 0.94;
const MIN_RESUME_SECONDS = 3;

export function passwordSecretKey(serverId: string): string {
  return `webdav.password.${serverId}`;
}

export function historyRecordKey(serverId: string, logicalPath: string): string {
  return `${serverId}::${normalizeDavPath(logicalPath)}`;
}

function generateId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export class WebDavStore {
  private readonly host: HostBridge;
  private servers: WebDavServerProfile[] = [];
  private activeSession: ActiveWebDavSession | null = null;
  private preferences: WebDavPreferences = { ...DEFAULT_PREFERENCES };
  private history: WatchProgressRecord[] = [];

  constructor(host: HostBridge) {
    this.host = host;
  }

  getServers(): WebDavServerProfile[] {
    return [...this.servers].sort((a, b) => b.lastUsedAt - a.lastUsedAt);
  }

  getActiveSession(): ActiveWebDavSession | null {
    return this.activeSession;
  }

  getPreferences(): WebDavPreferences {
    return { ...this.preferences };
  }

  getHistory(): WatchProgressRecord[] {
    return [...this.history].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  getContinueWatching(serverId?: string): WatchProgressRecord[] {
    return this.getHistory().filter(
      (item) =>
        !item.completed &&
        item.positionSeconds >= MIN_RESUME_SECONDS &&
        (serverId ? item.serverId === serverId : true),
    );
  }

  getProgress(serverId: string, logicalPath: string): WatchProgressRecord | undefined {
    const key = historyRecordKey(serverId, logicalPath);
    return this.history.find((item) => item.key === key);
  }

  async setPreferences(patch: Partial<WebDavPreferences>): Promise<WebDavPreferences> {
    this.preferences = { ...this.preferences, ...patch };
    await this.host.storage.set(STORAGE_PREFS_KEY, this.preferences);
    return this.getPreferences();
  }

  async restore(): Promise<ActiveWebDavSession | null> {
    const [storedServers, storedActiveId, storedPrefs, storedHistory] = await Promise.all([
      this.host.storage.get<WebDavServerProfile[]>(STORAGE_SERVERS_KEY),
      this.host.storage.get<string>(STORAGE_ACTIVE_ID_KEY),
      this.host.storage.get<Partial<WebDavPreferences>>(STORAGE_PREFS_KEY),
      this.host.storage.get<WatchProgressRecord[]>(STORAGE_HISTORY_KEY),
    ]);

    if (storedPrefs) {
      this.preferences = {
        autoPlayNext:
          typeof storedPrefs.autoPlayNext === "boolean"
            ? storedPrefs.autoPlayNext
            : DEFAULT_PREFERENCES.autoPlayNext,
        sortMode:
          storedPrefs.sortMode === "modified" || storedPrefs.sortMode === "size"
            ? storedPrefs.sortMode
            : "name",
      };
    }

    if (Array.isArray(storedHistory)) {
      this.history = storedHistory
        .filter((h) => h && typeof h.key === "string" && typeof h.path === "string")
        .slice(0, MAX_HISTORY_ITEMS);
    }

    if (Array.isArray(storedServers)) {
      this.servers = storedServers.filter(
        (s) => s && typeof s.id === "string" && typeof s.baseUrl === "string",
      );
    }

    if (this.servers.length === 0) {
      this.activeSession = null;
      return null;
    }

    const target =
      this.servers.find((s) => s.id === storedActiveId) ?? this.getServers()[0];
    return this.activateProfile(target);
  }

  private async ensureTrustedOrigin(baseUrl: string, trustSelfSigned: boolean): Promise<void> {
    if (!trustSelfSigned) return;
    const parsed = new URL(baseUrl);
    if (parsed.protocol === "https:") {
      await this.host.http.setTrustedOrigin(parsed.origin, true);
    }
  }

  private async activateProfile(profile: WebDavServerProfile): Promise<ActiveWebDavSession> {
    await this.ensureTrustedOrigin(profile.baseUrl, profile.trustSelfSigned);
    const password = profile.hasPassword
      ? ((await this.host.secrets.get(passwordSecretKey(profile.id))) ?? "")
      : "";
    this.activeSession = { profile, password };
    return this.activeSession;
  }

  async saveServer(
    input: WebDavServerInput,
    messages: Messages,
  ): Promise<ActiveWebDavSession> {
    const rawUrl = input.baseUrl.trim();
    if (!rawUrl) {
      throw new Error(messages.errUrlRequired);
    }
    const cleanBaseUrl = normalizeBaseUrl(rawUrl);
    if (!cleanBaseUrl) {
      throw new Error(messages.errUrlInvalid);
    }

    const rootPath = normalizeDavPath(input.rootPath ?? "/");
    const username = (input.username ?? "").trim();
    const trustSelfSigned = Boolean(input.trustSelfSigned);
    const existing = input.id ? this.servers.find((s) => s.id === input.id) : undefined;

    let effectivePassword: string;
    if (input.password !== undefined) {
      effectivePassword = input.password;
    } else if (existing?.hasPassword) {
      effectivePassword = (await this.host.secrets.get(passwordSecretKey(existing.id))) ?? "";
    } else {
      effectivePassword = "";
    }

    await this.ensureTrustedOrigin(cleanBaseUrl, trustSelfSigned);

    const client = new WebDavClient(this.host, {
      baseUrl: cleanBaseUrl,
      username,
      password: effectivePassword,
      trustSelfSigned,
    });
    await client.testConnection(rootPath, messages);

    const id = existing?.id ?? generateId("dav");
    const name = input.name?.trim() || formatHostLabel(cleanBaseUrl);
    const profile: WebDavServerProfile = {
      id,
      name,
      baseUrl: cleanBaseUrl,
      rootPath,
      username,
      hasPassword: effectivePassword.length > 0,
      trustSelfSigned,
      lastUsedAt: Date.now(),
    };

    this.servers = [...this.servers.filter((s) => s.id !== id), profile];
    this.activeSession = { profile, password: effectivePassword };

    await Promise.all([
      this.host.storage.set(STORAGE_SERVERS_KEY, this.servers),
      this.host.storage.set(STORAGE_ACTIVE_ID_KEY, profile.id),
      effectivePassword.length > 0
        ? this.host.secrets.set(passwordSecretKey(profile.id), effectivePassword)
        : this.host.secrets.delete(passwordSecretKey(profile.id)),
    ]);

    return this.activeSession;
  }

  async switchServer(serverId: string): Promise<ActiveWebDavSession | null> {
    const profile = this.servers.find((s) => s.id === serverId);
    if (!profile) return null;

    const updated: WebDavServerProfile = { ...profile, lastUsedAt: Date.now() };
    this.servers = this.servers.map((s) => (s.id === serverId ? updated : s));
    await Promise.all([
      this.host.storage.set(STORAGE_SERVERS_KEY, this.servers),
      this.host.storage.set(STORAGE_ACTIVE_ID_KEY, serverId),
    ]);
    return this.activateProfile(updated);
  }

  async removeServer(serverId: string): Promise<ActiveWebDavSession | null> {
    this.servers = this.servers.filter((s) => s.id !== serverId);
    this.history = this.history.filter((h) => h.serverId !== serverId);

    const nextProfile = this.getServers()[0] ?? null;
    await Promise.all([
      this.host.secrets.delete(passwordSecretKey(serverId)),
      this.host.storage.set(STORAGE_SERVERS_KEY, this.servers),
      this.host.storage.set(STORAGE_HISTORY_KEY, this.history),
      nextProfile
        ? this.host.storage.set(STORAGE_ACTIVE_ID_KEY, nextProfile.id)
        : this.host.storage.delete(STORAGE_ACTIVE_ID_KEY),
    ]);

    if (!nextProfile) {
      this.activeSession = null;
      return null;
    }
    return this.activateProfile(nextProfile);
  }

  async updateWatchProgress(params: {
    server: WebDavServerProfile;
    entry: Pick<WebDavEntry, "path" | "name" | "ext" | "sizeBytes">;
    positionSeconds: number;
    durationSeconds: number;
    markCompleted?: boolean;
  }): Promise<WatchProgressRecord[]> {
    const normPath = normalizeDavPath(params.entry.path);
    const key = historyRecordKey(params.server.id, normPath);
    const pos = Math.max(0, Math.floor(params.positionSeconds));
    const dur = Math.max(0, Math.floor(params.durationSeconds));
    const completed =
      Boolean(params.markCompleted) || (dur > 0 && pos / dur >= COMPLETED_RATIO);

    const record: WatchProgressRecord = {
      key,
      serverId: params.server.id,
      serverName: params.server.name,
      path: normPath,
      dirPath: getDirPath(normPath),
      name: params.entry.name,
      ext: params.entry.ext,
      sizeBytes: params.entry.sizeBytes,
      positionSeconds: completed ? 0 : pos,
      durationSeconds: dur,
      updatedAt: Date.now(),
      completed,
    };

    this.history = [record, ...this.history.filter((h) => h.key !== key)].slice(
      0,
      MAX_HISTORY_ITEMS,
    );
    await this.host.storage.set(STORAGE_HISTORY_KEY, this.history);
    return this.getHistory();
  }

  async removeWatchProgress(key: string): Promise<WatchProgressRecord[]> {
    this.history = this.history.filter((h) => h.key !== key);
    await this.host.storage.set(STORAGE_HISTORY_KEY, this.history);
    return this.getHistory();
  }
}
