import type { HostBridge } from "@zoet/plugin-sdk";
import { EmbyApiClient, normalizeServerUrl } from "../api/client.ts";
import type { PluginPreferences, ServerProfile } from "../api/types.ts";
import { formatHostLabel } from "../lib/format.ts";
import { t } from "../lib/i18n.ts";

const STORAGE_SERVERS_KEY = "emby.servers.v2";
const STORAGE_ACTIVE_ID_KEY = "emby.activeServerId.v2";
const STORAGE_DEVICE_ID_KEY = "emby.deviceId.v1";
const STORAGE_PREFS_KEY = "emby.preferences.v1";
const STORAGE_RECENT_SEARCHES_KEY = "emby.recentSearches.v1";
const MAX_RECENT_SEARCHES = 6;

// Legacy v0.1 single-server storage keys for seamless migration.
const LEGACY_CONFIG_KEY = "emby.serverConfig";
const LEGACY_TOKEN_KEY = "emby.accessToken";

export function tokenSecretKey(serverId: string): string {
  return `emby.token.${serverId}`;
}

function secretFor(profile: ServerProfile): string {
  return tokenSecretKey(profile.credentialId ?? profile.id);
}

function generateId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export interface ActiveSession {
  profile: ServerProfile;
  token: string;
}

export interface SignInParams {
  serverUrl: string;
  username: string;
  password: string;
  trustSelfSigned?: boolean;
  customName?: string;
}

export class EmbySessionStore {
  private readonly host: HostBridge;
  private deviceId = "zoet-emby-desktop";
  private servers: ServerProfile[] = [];
  private activeSession: ActiveSession | null = null;
  private editing = false;
  private preferences: PluginPreferences = {
    autoPlayNext: true,
    playMethod: "direct",
    transcodeMaxBitrate: 8_000_000,
  };
  private recentSearches: string[] = [];

  constructor(host: HostBridge) {
    this.host = host;
  }

  getRecentSearches(): string[] {
    return [...this.recentSearches];
  }

  async addRecentSearch(term: string): Promise<string[]> {
    const clean = term.trim();
    if (!clean) return this.getRecentSearches();
    this.recentSearches = [
      clean,
      ...this.recentSearches.filter((q) => q.toLowerCase() !== clean.toLowerCase()),
    ].slice(0, MAX_RECENT_SEARCHES);
    await this.host.storage.set(STORAGE_RECENT_SEARCHES_KEY, this.recentSearches);
    return this.getRecentSearches();
  }

  async clearRecentSearches(): Promise<void> {
    this.recentSearches = [];
    await this.host.storage.delete(STORAGE_RECENT_SEARCHES_KEY);
  }

  getDeviceId(): string {
    return this.deviceId;
  }

  getServers(): ServerProfile[] {
    return [...this.servers].sort((a, b) => b.lastUsedAt - a.lastUsedAt);
  }

  getActiveSession(): ActiveSession | null {
    return this.activeSession;
  }

  getPreferences(): PluginPreferences {
    return { ...this.preferences };
  }

  async setPreferences(patch: Partial<PluginPreferences>): Promise<PluginPreferences> {
    this.preferences = { ...this.preferences, ...patch };
    await this.host.storage.set(STORAGE_PREFS_KEY, this.preferences);
    return this.getPreferences();
  }

  async restore(): Promise<ActiveSession | null> {
    const [storedDeviceId, storedServers, storedActiveId, storedPrefs, storedSearches] =
      await Promise.all([
        this.host.storage.get<string>(STORAGE_DEVICE_ID_KEY),
        this.host.storage.get<ServerProfile[]>(STORAGE_SERVERS_KEY),
        this.host.storage.get<string>(STORAGE_ACTIVE_ID_KEY),
        this.host.storage.get<Partial<PluginPreferences>>(STORAGE_PREFS_KEY),
        this.host.storage.get<string[]>(STORAGE_RECENT_SEARCHES_KEY),
      ]);

    if (storedDeviceId) {
      this.deviceId = storedDeviceId;
    } else {
      this.deviceId = generateId("zoet-emby");
      await this.host.storage.set(STORAGE_DEVICE_ID_KEY, this.deviceId);
    }

    if (storedPrefs) {
      this.preferences = {
        autoPlayNext:
          typeof storedPrefs.autoPlayNext === "boolean" ? storedPrefs.autoPlayNext : true,
        playMethod: storedPrefs.playMethod === "transcode" ? "transcode" : "direct",
        transcodeMaxBitrate:
          typeof storedPrefs.transcodeMaxBitrate === "number" &&
          storedPrefs.transcodeMaxBitrate >= 0
            ? storedPrefs.transcodeMaxBitrate
            : 8_000_000,
      };
    }

    if (Array.isArray(storedSearches)) {
      this.recentSearches = storedSearches.filter((s) => typeof s === "string" && s.trim()).slice(0, MAX_RECENT_SEARCHES);
    }

    if (Array.isArray(storedServers) && storedServers.length > 0) {
      this.servers = storedServers;
    } else {
      await this.migrateLegacyV1();
    }

    if (this.servers.length === 0) {
      this.activeSession = null;
      return null;
    }

    const target =
      this.servers.find((s) => s.id === storedActiveId) ??
      this.getServers()[0];

    return this.activateProfile(target);
  }

  private async migrateLegacyV1(): Promise<void> {
    const [legacyCfg, legacyToken] = await Promise.all([
      this.host.storage.get<{
        serverUrl?: string;
        userId?: string;
        username?: string;
        trustSelfSigned?: boolean;
      }>(LEGACY_CONFIG_KEY),
      this.host.secrets.get(LEGACY_TOKEN_KEY),
    ]);

    if (!legacyCfg?.serverUrl || !legacyCfg.userId || !legacyToken) return;

    const cleanUrl = normalizeServerUrl(legacyCfg.serverUrl);
    const id = generateId("srv");
    const profile: ServerProfile = {
      id,
      name: formatHostLabel(cleanUrl),
      serverUrl: cleanUrl,
      userId: legacyCfg.userId,
      username: legacyCfg.username || "user",
      trustSelfSigned: Boolean(legacyCfg.trustSelfSigned),
      lastUsedAt: Date.now(),
    };

    this.servers = [profile];
    await Promise.all([
      this.host.storage.set(STORAGE_SERVERS_KEY, this.servers),
      this.host.storage.set(STORAGE_ACTIVE_ID_KEY, profile.id),
      this.host.secrets.set(tokenSecretKey(profile.id), legacyToken),
    ]);
  }

  private async ensureTrustedOrigin(serverUrl: string, trustSelfSigned: boolean): Promise<void> {
    if (!trustSelfSigned) return;
    const parsed = new URL(serverUrl);
    if (parsed.protocol === "https:") {
      await this.host.http.setTrustedOrigin(parsed.origin, true);
    }
  }

  private async activateProfile(profile: ServerProfile): Promise<ActiveSession | null> {
    const token = await this.host.secrets.get(secretFor(profile));
    if (!token) {
      this.activeSession = null;
      return null;
    }
    await this.ensureTrustedOrigin(profile.serverUrl, profile.trustSelfSigned);
    this.activeSession = { profile, token };
    return this.activeSession;
  }

  private validate(params: SignInParams) {
    const cleanUrl = normalizeServerUrl(params.serverUrl);
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(params.serverUrl.trim()) &&
        !/^https?:\/\//i.test(params.serverUrl.trim())) {
      throw new Error(t("auth.errUrlProtocol"));
    }
    if (!cleanUrl) {
      throw new Error(t("auth.errUrlRequired"));
    }
    let parsed: URL;
    try {
      parsed = new URL(cleanUrl);
    } catch {
      throw new Error(t("auth.errUrlInvalid"));
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error(t("auth.errUrlProtocol"));
    }

    const username = params.username.trim();
    if (!username) {
      throw new Error(t("auth.errUsernameRequired"));
    }

    if (parsed.username || parsed.password || parsed.search || parsed.hash) {
      throw new Error(t("auth.errUrlInvalid"));
    }
    return { cleanUrl, username, trustSelfSigned: Boolean(params.trustSelfSigned) && parsed.protocol === "https:" };
  }

  private async authenticate(cleanUrl: string, username: string, password: string) {
    const api = new EmbyApiClient(this.host, {
      serverUrl: cleanUrl,
      deviceId: this.deviceId,
    });

    const [publicInfo, auth] = await Promise.all([
      api.getPublicSystemInfo(),
      api.authenticateByName(username, password),
    ]);
    return { publicInfo, auth };
  }

  /** Commit the profile and its new secret together without ever sending the old
   * token to an edited URL. A rename stays local, including on an offline server. */
  async editServer(id: string, params: SignInParams): Promise<void> {
    const snapshot = this.servers;
    const previous = snapshot.find((server) => server.id === id);
    if (!previous || this.editing) throw new Error(t("login.changed"));
    const { cleanUrl, username, trustSelfSigned } = this.validate(params);
    const reauthenticate = cleanUrl !== previous.serverUrl || username !== previous.username ||
      params.password !== "";
    const oldOrigin = new URL(previous.serverUrl).origin;
    const newOrigin = new URL(cleanUrl).origin;
    const changedTrust: Array<[string, boolean]> = [];
    let pendingKey: string | undefined;
    this.editing = true;
    try {
      const profile: ServerProfile = {
        ...previous,
        serverUrl: cleanUrl,
        username,
        trustSelfSigned,
        name: params.customName?.trim() || formatHostLabel(cleanUrl),
      };
      const next = this.servers.map((server) => server.id === id ? profile : server);
      // Trust is per origin, so retain it if another saved account still needs it.
      if (previous.trustSelfSigned !== trustSelfSigned ||
          (oldOrigin !== newOrigin && (previous.trustSelfSigned || trustSelfSigned))) {
        const trusted = new Set(await this.host.http.listTrustedOrigins());
        const origins = new Set<string>();
        if (previous.trustSelfSigned) origins.add(oldOrigin);
        if (trustSelfSigned) origins.add(newOrigin);
        for (const origin of origins) {
          const wanted = next.some((s) => s.trustSelfSigned && new URL(s.serverUrl).origin === origin);
          if (wanted === trusted.has(origin)) continue;
          await this.host.http.setTrustedOrigin(origin, wanted);
          changedTrust.push([origin, !wanted]);
        }
      }

      let token: string | undefined;
      if (reauthenticate) {
        const { publicInfo, auth } = await this.authenticate(cleanUrl, username, params.password);
        if (this.servers.some((s) => s.id !== id && s.serverUrl === cleanUrl && s.userId === auth.userId)) {
          throw new Error(t("login.duplicate"));
        }
        profile.userId = auth.userId;
        profile.username = auth.username;
        profile.serverVersion = publicInfo?.version;
        if (!params.customName?.trim() && publicInfo?.name) profile.name = publicInfo.name;
        // One storage write switches the URL and secret reference as a unit.
        profile.credentialId = generateId("credential");
        pendingKey = secretFor(profile);
        token = auth.accessToken;
        await this.host.secrets.set(pendingKey, token);
      }
      if (this.servers !== snapshot) throw new Error(t("login.changed"));
      await this.host.storage.set(STORAGE_SERVERS_KEY, next);
      this.servers = next;
      if (this.activeSession?.profile.id === id) {
        this.activeSession = { profile, token: token ?? this.activeSession.token };
      }
      if (pendingKey) await this.host.secrets.delete(secretFor(previous)).catch(() => {});
    } catch (err) {
      if (pendingKey) await this.host.secrets.delete(pendingKey).catch(() => {});
      for (const [origin, oldValue] of changedTrust) {
        await this.host.http.setTrustedOrigin(origin, oldValue).catch(() => {});
      }
      throw err;
    } finally {
      this.editing = false;
    }
  }

  async signIn(params: SignInParams): Promise<ActiveSession> {
    if (this.editing) throw new Error(t("login.changed"));
    const { cleanUrl, username, trustSelfSigned } = this.validate(params);
    await this.ensureTrustedOrigin(cleanUrl, trustSelfSigned);
    const { publicInfo, auth } = await this.authenticate(cleanUrl, username, params.password);

    const existing = this.servers.find(
      (s) => s.serverUrl === cleanUrl && s.userId === auth.userId,
    );
    const id = existing?.id ?? generateId("srv");
    const displayName =
      params.customName?.trim() ||
      publicInfo?.name?.trim() ||
      existing?.name ||
      formatHostLabel(cleanUrl);

    const profile: ServerProfile = {
      id,
      name: displayName,
      serverUrl: cleanUrl,
      userId: auth.userId,
      username: auth.username,
      trustSelfSigned,
      serverVersion: publicInfo?.version ?? existing?.serverVersion,
      credentialId: existing?.credentialId,
      lastUsedAt: Date.now(),
    };

    this.servers = [...this.servers.filter((s) => s.id !== id), profile];
    this.activeSession = { profile, token: auth.accessToken };

    await Promise.all([
      this.host.storage.set(STORAGE_SERVERS_KEY, this.servers),
      this.host.storage.set(STORAGE_ACTIVE_ID_KEY, profile.id),
      this.host.secrets.set(secretFor(profile), auth.accessToken),
    ]);

    return this.activeSession;
  }

  async switchServer(serverId: string): Promise<ActiveSession | null> {
    if (this.editing) return this.activeSession;
    const profile = this.servers.find((s) => s.id === serverId);
    if (!profile) return null;

    const updated: ServerProfile = { ...profile, lastUsedAt: Date.now() };
    this.servers = this.servers.map((s) => (s.id === serverId ? updated : s));
    await Promise.all([
      this.host.storage.set(STORAGE_SERVERS_KEY, this.servers),
      this.host.storage.set(STORAGE_ACTIVE_ID_KEY, serverId),
    ]);
    return this.activateProfile(updated);
  }

  async signOut(serverId?: string): Promise<ActiveSession | null> {
    if (this.editing) return this.activeSession;
    const targetId = serverId ?? this.activeSession?.profile.id;
    if (!targetId) return null;

    const target = this.servers.find((s) => s.id === targetId);
    if (!target) return this.activeSession;
    const token =
      this.activeSession?.profile.id === targetId
        ? this.activeSession.token
        : await this.host.secrets.get(secretFor(target));

    if (target && token) {
      const api = new EmbyApiClient(this.host, {
        serverUrl: target.serverUrl,
        userId: target.userId,
        token,
        deviceId: this.deviceId,
      });
      await api.logout();
    }

    this.servers = this.servers.filter((s) => s.id !== targetId);
    await this.host.secrets.delete(secretFor(target));

    const nextProfile = this.getServers()[0] ?? null;
    await Promise.all([
      this.host.storage.set(STORAGE_SERVERS_KEY, this.servers),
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
}
