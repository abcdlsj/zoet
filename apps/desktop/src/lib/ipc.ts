import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { open } from "@tauri-apps/plugin-dialog";
import type {
  ExternalSubtitle,
  HostHttpRequest,
  HostHttpResponse,
  PluginHubSummary,
} from "@zoet/plugin-sdk";
import type {
  AccountStatus,
  HudEvent,
  HudGlassSurface,
  PendingDeviceFlow,
  PlatformInfo,
  PlaybackSnapshot,
  PlaybackStatsReport,
  PlayerMenuUiState,
  PluginDescriptor,
  PluginLoadError,
  PluginProgressSnapshot,
  SyncedRecentItem,
  UpdateHandoffPayload,
  UpdateStatus,
  UpscalePreset,
  UpscaleStatus,
  ViewportRect,
  WindowMode,
  ZoetSyncPayload,
} from "./types";
import type { AppSettings } from "./settingsStore";
import { INITIAL_ACCOUNT_STATUS, INITIAL_UPDATE_STATUS, INITIAL_UPSCALE_STATUS } from "./types";

export const VIDEO_EXTENSIONS = [
  "mp4",
  "mkv",
  "mov",
  "webm",
  "avi",
  "m4v",
  "ts",
  "m2ts",
  "flv",
  "wmv",
  "ogv",
  "mpg",
  "mpeg",
];

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export interface DefaultMediaHandlerStatus {
  supported: boolean;
  isDefault: boolean;
  opensSystemSettings: boolean;
  reason: string | null;
}

export async function revealMainWindow(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("reveal_main_window");
}

export async function getDefaultMediaHandlerStatus(): Promise<DefaultMediaHandlerStatus> {
  if (!isTauriRuntime()) {
    return { supported: false, isDefault: false, opensSystemSettings: false, reason: null };
  }
  return invoke<DefaultMediaHandlerStatus>("get_default_media_handler_status");
}

export async function setAsDefaultMediaPlayer(): Promise<DefaultMediaHandlerStatus> {
  if (!isTauriRuntime()) {
    return { supported: false, isDefault: false, opensSystemSettings: false, reason: null };
  }
  return invoke<DefaultMediaHandlerStatus>("set_as_default_media_player");
}

export async function listenOpenFile(onOpen: (path: string) => void): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  return listen<string>("zoet://open-file", (ev) => {
    if (ev.payload) onOpen(ev.payload);
  });
}

export async function getPlatformInfo(): Promise<PlatformInfo> {
  if (!isTauriRuntime()) {
    return {
      os: "macos",
      arch: "arm64",
      libmpvApi: "2.6",
      glassMaterial: "css",
      startupFile: null,
      startupUpscale: null,
      startupSplitCompare: false,
    };
  }
  return invoke<PlatformInfo>("get_platform_info");
}

export async function subscribePlayerEvents(
  onEvent: (event: HudEvent) => void,
): Promise<PlaybackSnapshot | null> {
  if (!isTauriRuntime()) return null;
  const channel = new Channel<HudEvent>();
  channel.onmessage = onEvent;
  return invoke<PlaybackSnapshot>("subscribe_player_events", { channel });
}

export async function listenPluginProgress(
  onProgress: (progress: PluginProgressSnapshot) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  return listen<PluginProgressSnapshot>("zoet://plugin-progress", (ev) => {
    onProgress(ev.payload);
  });
}

export async function listenUpscaleStatus(
  onStatus: (status: UpscaleStatus) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  return listen<UpscaleStatus>("zoet://upscale-status", (ev) => {
    onStatus(ev.payload);
  });
}

export async function pickVideoFile(): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  const selected = await open({
    multiple: false,
    directory: false,
    title: "Open Video",
    filters: [{ name: "Video Files", extensions: VIDEO_EXTENSIONS }],
  });
  return typeof selected === "string" ? selected : null;
}

export async function openMedia(
  path: string,
  options?: { startPosition?: number; title?: string },
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("open_media", { path, options: options ?? null });
}

export async function stopPlayback(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("stop_playback");
}

export async function togglePause(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("toggle_pause");
}

export async function setPaused(paused: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_paused", { paused });
}

export async function seekAbsolute(seconds: number): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("seek_absolute", { seconds });
}

export async function seekRelative(delta: number): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("seek_relative", { delta });
}

export async function frameStep(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("frame_step");
}

export async function frameBackStep(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("frame_back_step");
}

export async function setVolume(volume: number): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_volume", { volume });
}

export async function addVolume(delta: number): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("add_volume", { delta });
}

export async function toggleMute(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("toggle_mute");
}

export async function setSpeed(speed: number): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_speed", { speed });
}

export async function toggleSubVisibility(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("toggle_sub_visibility");
}

export async function setSubTrack(id: number | null): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_sub_track", { id });
}

export async function cycleSubTrack(forward: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("cycle_sub_track", { forward });
}

export async function addSubDelay(delta: number): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("add_sub_delay", { delta });
}

export async function setAudioTrack(id: number | null): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_audio_track", { id });
}

export async function cycleAudioTrack(forward: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("cycle_audio_track", { forward });
}

export async function setWindowMode(
  mode: WindowMode,
  miniRect?: ViewportRect | null,
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_window_mode", { mode, miniRect: miniRect ?? null });
}

export async function scaleWindowToVideo(multiplier: number): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("scale_window_to_video", { multiplier });
}

export async function setHudChromeVisible(visible: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_hud_chrome_visible", { visible });
}

export async function syncHudGlassSurfaces(surfaces: HudGlassSurface[]): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("sync_hud_glass_surfaces", { surfaces });
}

export async function openSettingsWindow(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("open_settings_window");
}

export async function revealSettingsWindow(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("reveal_settings_window");
}

export async function listenSettingsShown(onShown: () => void): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  return listen<void>("zoet://settings-shown", () => {
    onShown();
  });
}

export async function listenWindowHidden(onHidden: () => void): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  return listen<void>("zoet://window-hidden", () => {
    onHidden();
  });
}

export async function setAutoFitWindow(enabled: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_auto_fit_window", { enabled });
}

export async function broadcastSettings(settings: AppSettings): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("broadcast_app_settings", { settings });
}

export async function listenSettingsChanged(
  onChanged: (settings: AppSettings) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  return listen<AppSettings>("zoet://settings-changed", (ev) => {
    onChanged(ev.payload);
  });
}

export async function getMediaThumbnail(path: string): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  return invoke<string | null>("get_media_thumbnail", { path });
}

// ---------- GPU Super-Resolution ----------

export async function getUpscaleStatus(): Promise<UpscaleStatus> {
  if (!isTauriRuntime()) return INITIAL_UPSCALE_STATUS;
  return invoke<UpscaleStatus>("get_upscale_status");
}

export async function setUpscalePreset(preset: UpscalePreset): Promise<UpscaleStatus> {
  if (!isTauriRuntime()) return { ...INITIAL_UPSCALE_STATUS, selectedPreset: preset };
  return invoke<UpscaleStatus>("set_upscale_preset", { preset });
}

export async function setUpscaleSplitCompare(enabled: boolean): Promise<UpscaleStatus> {
  if (!isTauriRuntime()) return { ...INITIAL_UPSCALE_STATUS, splitCompare: enabled };
  return invoke<UpscaleStatus>("set_upscale_split_compare", { enabled });
}

export async function downgradeUpscale(): Promise<UpscaleStatus> {
  if (!isTauriRuntime()) return INITIAL_UPSCALE_STATUS;
  return invoke<UpscaleStatus>("downgrade_upscale");
}

export async function dismissUpscaleOverload(): Promise<UpscaleStatus> {
  if (!isTauriRuntime()) return INITIAL_UPSCALE_STATUS;
  return invoke<UpscaleStatus>("dismiss_upscale_overload");
}

// ---------- Player Context Menu, Stats & Tools ----------

export const SUBTITLE_EXTENSIONS = ["srt", "ass", "ssa", "vtt", "sub", "sup", "idx", "smi", "lrc"];

/** Pops up the native context menu at the cursor; resolves when the menu closes. */
export async function showPlayerContextMenu(ui: PlayerMenuUiState): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("show_player_context_menu", { ui });
}

/** Native context-menu selections (action ids such as `seek:5`, `upscale:animeClean`). */
export async function listenPlayerMenuActions(
  onAction: (actionId: string) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  return listen<string>("zoet://player-menu-action", (ev) => onAction(ev.payload));
}

export async function getPlaybackStats(): Promise<PlaybackStatsReport | null> {
  if (!isTauriRuntime()) return null;
  return invoke<PlaybackStatsReport>("get_playback_stats");
}

/** Saves the current frame as PNG and returns the written path. */
export async function takeScreenshot(): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  return invoke<string>("take_screenshot");
}

export async function pickSubtitleFile(): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  const selected = await open({
    multiple: false,
    directory: false,
    title: "Load Subtitle",
    filters: [{ name: "Subtitle Files", extensions: SUBTITLE_EXTENSIONS }],
  });
  return typeof selected === "string" ? selected : null;
}

export async function addSubtitleFile(path: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("add_subtitle_file", { path });
}

export async function setSubDelay(seconds: number): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_sub_delay", { seconds });
}

export async function setAudioDelay(seconds: number): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_audio_delay", { seconds });
}

export async function addAudioDelay(delta: number): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("add_audio_delay", { delta });
}

/** `null` restores the stream aspect ratio. */
export async function setAspectOverride(aspect: string | null): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_aspect_override", { aspect });
}

/** Copies text via the native pasteboard, falling back to `navigator.clipboard`. */
export async function copyText(text: string): Promise<void> {
  if (isTauriRuntime()) {
    try {
      await invoke("copy_text_to_clipboard", { text });
      return;
    } catch {
      // Fall through to the web clipboard on platforms without a native writer.
    }
  }
  await navigator.clipboard.writeText(text);
}

// ---------- Source-Agnostic Plugin Runtime ----------

export async function listPlugins(): Promise<PluginDescriptor[]> {
  if (!isTauriRuntime()) return [];
  return invoke<PluginDescriptor[]>("list_plugins");
}

export async function listPluginLoadErrors(): Promise<PluginLoadError[]> {
  if (!isTauriRuntime()) return [];
  return invoke<PluginLoadError[]>("list_plugin_load_errors");
}

/** Persists a plugin's enabled flag and returns the refreshed catalog. */
export async function setPluginEnabled(
  pluginId: string,
  enabled: boolean,
): Promise<PluginDescriptor[]> {
  if (!isTauriRuntime()) return [];
  return invoke<PluginDescriptor[]>("set_plugin_enabled", { pluginId, enabled });
}

/** Wipes a plugin's isolated KV entries, secrets, and trusted origins. */
export async function clearPluginData(pluginId: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("clear_plugin_data", { pluginId });
}

export async function pluginHttpFetch(
  pluginId: string,
  request: HostHttpRequest,
): Promise<HostHttpResponse> {
  return invoke<HostHttpResponse>("plugin_http_fetch", { pluginId, request });
}

export async function pluginSetTrustedOrigin(
  pluginId: string,
  origin: string,
  trusted: boolean,
): Promise<void> {
  await invoke("plugin_set_trusted_origin", { pluginId, origin, trusted });
}

export async function pluginListTrustedOrigins(pluginId: string): Promise<string[]> {
  return invoke<string[]>("plugin_list_trusted_origins", { pluginId });
}

export async function pluginStorageGet<T = unknown>(
  pluginId: string,
  key: string,
): Promise<T | null> {
  return invoke<T | null>("plugin_storage_get", { pluginId, key });
}

export async function pluginStorageSet(
  pluginId: string,
  key: string,
  value: unknown,
): Promise<void> {
  await invoke("plugin_storage_set", { pluginId, key, value });
}

export async function pluginStorageDelete(pluginId: string, key: string): Promise<void> {
  await invoke("plugin_storage_delete", { pluginId, key });
}

export async function pluginSecretGet(pluginId: string, key: string): Promise<string | null> {
  return invoke<string | null>("plugin_secret_get", { pluginId, key });
}

export async function pluginSecretSet(
  pluginId: string,
  key: string,
  value: string,
): Promise<void> {
  await invoke("plugin_secret_set", { pluginId, key, value });
}

export async function pluginSecretDelete(pluginId: string, key: string): Promise<void> {
  await invoke("plugin_secret_delete", { pluginId, key });
}

export async function pluginPlayMedia(
  pluginId: string,
  request: {
    url: string;
    headers?: Record<string, string>;
    title?: string;
    subtitle?: string;
    posterUrl?: string;
    startPosition?: number;
    speed?: number;
    audioOnly?: boolean;
    audioTrackId?: number;
    subtitleTrackId?: number;
    externalSubtitles?: ExternalSubtitle[];
  },
): Promise<void> {
  await invoke("plugin_play_media", { pluginId, request });
}

export async function pluginHubSetSummary(
  pluginId: string,
  summary: PluginHubSummary,
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("plugin_hub_set_summary", { pluginId, summary });
}

export async function listPluginHubSummaries(): Promise<Record<string, PluginHubSummary>> {
  if (!isTauriRuntime()) return {};
  return invoke<Record<string, PluginHubSummary>>("list_plugin_hub_summaries");
}

export async function listenHubSummaryUpdated(
  onUpdate: (pluginId: string, summary: PluginHubSummary) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  return listen<{ pluginId: string; summary: PluginHubSummary }>(
    "zoet://hub-summary-updated",
    (ev) => {
      onUpdate(ev.payload.pluginId, ev.payload.summary);
    },
  );
}

export async function listenPluginsChanged(
  onChange: (plugins: PluginDescriptor[]) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  return listen<PluginDescriptor[]>("zoet://plugins-changed", (ev) => {
    onChange(ev.payload);
  });
}

export async function listenPluginDataCleared(
  onCleared: (pluginId: string) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  return listen<string>("zoet://plugin-data-cleared", (ev) => {
    onCleared(ev.payload);
  });
}

// ---------- iOS Native Controls & Events ----------

export async function iosStartPip(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("ios_start_pip");
}

export async function iosShowAirplay(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("ios_show_airplay");
}

export async function iosSetOrientation(
  mode: "auto" | "portrait" | "landscape",
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("ios_set_orientation", { mode });
}

export async function iosSetBrightness(value: number): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("ios_set_brightness", { value });
}

export async function iosGetBrightness(): Promise<number> {
  if (!isTauriRuntime()) return 0.5;
  return invoke<number>("ios_get_brightness");
}

export async function iosSetVideoGravity(mode: "fit" | "fill"): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("ios_set_video_gravity", { mode });
}

export async function iosHaptic(style: "light" | "medium" | "selection" = "light"): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("ios_haptic", { style });
}

export async function iosSetNowPlayingMeta(
  title: string,
  subtitle?: string,
  artworkUrl?: string,
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("ios_set_now_playing_meta", {
    title,
    subtitle: subtitle ?? null,
    artworkUrl: artworkUrl ?? null,
  });
}

export async function listenIosRemoteCommand(
  onCommand: (command: string) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  return listen<string>("zoet://ios-remote-command", (ev) => onCommand(ev.payload));
}

export async function listenIosPipChanged(
  onPipChanged: (active: boolean) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  return listen<boolean>("zoet://ios-pip-changed", (ev) => onPipChanged(ev.payload));
}

// ---------- Native Window Helpers ----------

export async function startWindowDragging(): Promise<void> {
  if (!isTauriRuntime()) return;
  await getCurrentWebviewWindow().startDragging();
}

export async function toggleWindowFullscreen(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  const win = getCurrentWebviewWindow();
  const next = !(await win.isFullscreen());
  await win.setFullscreen(next);
  return next;
}

export async function setWindowFullscreen(fullscreen: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  await getCurrentWebviewWindow().setFullscreen(fullscreen);
}

export async function isWindowFullscreen(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return getCurrentWebviewWindow().isFullscreen();
}

export async function setWindowAlwaysOnTop(pinned: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  await getCurrentWebviewWindow().setAlwaysOnTop(pinned);
}

export async function minimizeWindow(): Promise<void> {
  if (!isTauriRuntime()) return;
  await getCurrentWebviewWindow().minimize();
}

export async function isWindowMaximized(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return getCurrentWebviewWindow().isMaximized();
}

export async function toggleMaximizeWindow(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  const win = getCurrentWebviewWindow();
  await win.toggleMaximize();
  return win.isMaximized();
}

export async function closeWindow(): Promise<void> {
  if (!isTauriRuntime()) return;
  await getCurrentWebviewWindow().close();
}

export async function listenFileDrop(
  onHover: (hovering: boolean) => void,
  onDrop: (paths: string[]) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const win = getCurrentWebviewWindow();
  return win.onDragDropEvent((event) => {
    const payload = event.payload;
    if (payload.type === "over" || payload.type === "enter") {
      onHover(true);
    } else if (payload.type === "leave") {
      onHover(false);
    } else if (payload.type === "drop") {
      onHover(false);
      if (payload.paths.length > 0) {
        onDrop(payload.paths);
      }
    }
  });
}

// ---------- Seamless Auto-Update ----------

export async function updaterGetStatus(): Promise<UpdateStatus> {
  if (!isTauriRuntime()) return INITIAL_UPDATE_STATUS;
  return invoke<UpdateStatus>("updater_get_status");
}

export async function updaterCheckNow(): Promise<UpdateStatus> {
  if (!isTauriRuntime()) return INITIAL_UPDATE_STATUS;
  return invoke<UpdateStatus>("updater_check_now");
}

export async function updaterDownloadUpdate(): Promise<UpdateStatus> {
  if (!isTauriRuntime()) return INITIAL_UPDATE_STATUS;
  return invoke<UpdateStatus>("updater_download_update");
}

export async function updaterCommitRestart(appState: Record<string, unknown>): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("updater_commit_restart", { appState });
}

export async function updaterTakeHandoff(): Promise<UpdateHandoffPayload | null> {
  if (!isTauriRuntime()) return null;
  return invoke<UpdateHandoffPayload | null>("updater_take_handoff");
}

export async function updaterRequestRestart(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("updater_request_restart");
}

export async function listenUpdaterStatus(
  onStatus: (status: UpdateStatus) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  return listen<UpdateStatus>("updater-status", (ev) => {
    onStatus(ev.payload);
  });
}

export async function listenUpdaterRestartRequest(onRequest: () => void): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  return listen<void>("zoet://updater-request-restart", () => {
    onRequest();
  });
}

export async function openExternalUrl(url: string): Promise<void> {
  if (!isTauriRuntime()) {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  await invoke("open_external_url", { url });
}

// ---------- Encrypted Account & Sync ----------

export async function accountGetStatus(): Promise<AccountStatus> {
  if (!isTauriRuntime()) return INITIAL_ACCOUNT_STATUS;
  return invoke<AccountStatus>("account_get_status");
}

export async function accountGetLocalState(): Promise<ZoetSyncPayload> {
  if (!isTauriRuntime()) return { settingsUpdatedAt: 0, recentMedia: [] };
  return invoke<ZoetSyncPayload>("account_get_local_state");
}

export async function accountConnectServer(serverUrl: string): Promise<AccountStatus> {
  if (!isTauriRuntime()) return INITIAL_ACCOUNT_STATUS;
  return invoke<AccountStatus>("account_connect_server", { serverUrl });
}

export async function accountDisconnectServer(): Promise<AccountStatus> {
  if (!isTauriRuntime()) return INITIAL_ACCOUNT_STATUS;
  return invoke<AccountStatus>("account_disconnect_server");
}

export async function accountSignOut(): Promise<AccountStatus> {
  if (!isTauriRuntime()) return INITIAL_ACCOUNT_STATUS;
  return invoke<AccountStatus>("account_sign_out");
}

export async function accountStartBrowserSignIn(): Promise<string> {
  if (!isTauriRuntime()) return "";
  return invoke<string>("account_start_browser_sign_in");
}

export async function accountStartDeviceSignIn(): Promise<PendingDeviceFlow> {
  if (!isTauriRuntime()) {
    throw new Error("Account sign-in is only available in the desktop runtime.");
  }
  return invoke<PendingDeviceFlow>("account_start_device_sign_in");
}

export async function accountCancelDeviceSignIn(): Promise<AccountStatus> {
  if (!isTauriRuntime()) return INITIAL_ACCOUNT_STATUS;
  return invoke<AccountStatus>("account_cancel_device_sign_in");
}

export async function accountLoginWithRecoveryKey(
  handle: string,
  recoveryKey: string,
): Promise<AccountStatus> {
  if (!isTauriRuntime()) return INITIAL_ACCOUNT_STATUS;
  return invoke<AccountStatus>("account_login_with_recovery_key", { handle, recoveryKey });
}

export async function accountUnlockWithRecoveryKey(recoveryKey: string): Promise<AccountStatus> {
  if (!isTauriRuntime()) return INITIAL_ACCOUNT_STATUS;
  return invoke<AccountStatus>("account_unlock_with_recovery_key", { recoveryKey });
}

export async function accountRefreshStatus(): Promise<AccountStatus> {
  if (!isTauriRuntime()) return INITIAL_ACCOUNT_STATUS;
  return invoke<AccountStatus>("account_refresh_status");
}

export async function accountRevokeSession(sessionId: string): Promise<AccountStatus> {
  if (!isTauriRuntime()) return INITIAL_ACCOUNT_STATUS;
  return invoke<AccountStatus>("account_revoke_session", { sessionId });
}

export async function accountSetSyncPaused(paused: boolean): Promise<AccountStatus> {
  if (!isTauriRuntime()) return INITIAL_ACCOUNT_STATUS;
  return invoke<AccountStatus>("account_set_sync_paused", { paused });
}

export async function accountSyncNow(): Promise<AccountStatus> {
  if (!isTauriRuntime()) return INITIAL_ACCOUNT_STATUS;
  return invoke<AccountStatus>("account_sync_now");
}

export async function accountUpdateLocalState(
  settings: AppSettings | null,
  settingsUpdatedAt: number,
  recentMedia: SyncedRecentItem[],
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("account_update_local_state", {
    settings,
    settingsUpdatedAt,
    recentMedia,
  });
}

export async function listenAccountStatus(
  onStatus: (status: AccountStatus) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  return listen<AccountStatus>("zoet://account-status", (ev) => {
    onStatus(ev.payload);
  });
}

export async function listenAccountSyncApplied(
  onApplied: (payload: ZoetSyncPayload) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  return listen<ZoetSyncPayload>("zoet://account-sync-applied", (ev) => {
    onApplied(ev.payload);
  });
}
