import { Channel, invoke } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { open } from "@tauri-apps/plugin-dialog";
import type {
  HudEvent,
  PlatformInfo,
  PlaybackSnapshot,
  ViewportRect,
  WindowMode,
} from "./types";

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

export async function getPlatformInfo(): Promise<PlatformInfo> {
  if (!isTauriRuntime()) {
    return { os: "macos", arch: "arm64", libmpvApi: "2.6", startupFile: null };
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

export async function setWindowAlwaysOnTop(pinned: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  await getCurrentWebviewWindow().setAlwaysOnTop(pinned);
}

export async function minimizeWindow(): Promise<void> {
  if (!isTauriRuntime()) return;
  await getCurrentWebviewWindow().minimize();
}

export async function toggleMaximizeWindow(): Promise<void> {
  if (!isTauriRuntime()) return;
  await getCurrentWebviewWindow().toggleMaximize();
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
