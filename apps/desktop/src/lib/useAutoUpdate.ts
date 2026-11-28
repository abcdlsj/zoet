import { createMemo, createSignal, onCleanup, onMount } from "solid-js";
import * as ipc from "./ipc";
import { INITIAL_UPDATE_STATUS, type UpdateStatus } from "./types";

export const SMART_AUTO_RESTART_WINDOW_MS = 8_000;
export const RECENT_INPUT_GUARD_MS = 2_000;

export interface SmartRestartGateInput {
  clickedAt: number | null;
  lastInputAt: number;
  now: number;
  activelyPlaying: boolean;
}

/**
 * Smart Restart Gate: auto-restarts only when the user recently clicked update
 * (within 8s), is not actively watching video, and has not typed in the last 2s.
 * Otherwise pauses calmly at `ready_to_restart` (`↻ vX.Y.Z`) so playback is never interrupted.
 */
export function shouldAutoCommitRestart(input: SmartRestartGateInput): boolean {
  if (input.activelyPlaying) return false;
  if (input.clickedAt === null) return false;
  if (input.now - input.clickedAt > SMART_AUTO_RESTART_WINDOW_MS) return false;
  if (input.now - input.lastInputAt < RECENT_INPUT_GUARD_MS) return false;
  return true;
}

export interface UseAutoUpdateOptions {
  /** Returns true when video/media is actively playing so download completion never interrupts watching. */
  isActivelyPlaying: () => boolean;
  /** Flushes any pending state (e.g. recent media history) prior to atomic restart. */
  flushBeforeRestart?: () => void | Promise<void>;
  /** Captures full application + playback handoff snapshot before restart. */
  captureHandoffState: () => Record<string, unknown>;
  /** Optional non-intrusive feedback toast callback. */
  onToast?: (message: string) => void;
}

export function useAutoUpdate(options: UseAutoUpdateOptions) {
  const [rawStatus, setRawStatus] = createSignal<UpdateStatus>(INITIAL_UPDATE_STATUS);
  const [flushing, setFlushing] = createSignal(false);

  let clickedAt: number | null = null;
  let lastInputAt = 0;
  let committing = false;
  let lastError: string | undefined;

  async function commitRestart() {
    if (committing) return;
    committing = true;
    setFlushing(true);
    try {
      await options.flushBeforeRestart?.();
      const snapshot = options.captureHandoffState();
      await ipc.updaterCommitRestart(snapshot);
    } catch (err) {
      committing = false;
      setFlushing(false);
      options.onToast?.(`Update paused: ${String(err)}`);
    }
  }

  function handleStatus(next: UpdateStatus) {
    setRawStatus(next);

    if (next.state === "error" && next.error && next.error !== lastError) {
      lastError = next.error;
      options.onToast?.(`Update failed: ${next.error}`);
    } else if (next.state !== "error") {
      lastError = undefined;
    }

    if (next.state === "ready_to_restart" && !committing) {
      if (
        shouldAutoCommitRestart({
          clickedAt,
          lastInputAt,
          now: Date.now(),
          activelyPlaying: options.isActivelyPlaying(),
        })
      ) {
        clickedAt = null;
        void commitRestart();
      }
    }
  }

  onMount(() => {
    let active = true;
    let unlistenStatus: (() => void) | undefined;
    let unlistenRestartReq: (() => void) | undefined;

    const markInput = () => {
      lastInputAt = Date.now();
    };
    window.addEventListener("keydown", markInput, true);

    void ipc
      .updaterGetStatus()
      .then((s) => {
        if (active) handleStatus(s);
      })
      .catch(() => {});

    void ipc
      .listenUpdaterStatus((s) => {
        if (active) handleStatus(s);
      })
      .then((fn) => {
        if (active) unlistenStatus = fn;
        else fn();
      })
      .catch(() => {});

    void ipc
      .listenUpdaterRestartRequest(() => {
        if (!active) return;
        if (rawStatus().state === "ready_to_restart") {
          void commitRestart();
        }
      })
      .then((fn) => {
        if (active) unlistenRestartReq = fn;
        else fn();
      })
      .catch(() => {});

    onCleanup(() => {
      active = false;
      window.removeEventListener("keydown", markInput, true);
      unlistenStatus?.();
      unlistenRestartReq?.();
    });
  });

  async function triggerUpdate() {
    const cur = rawStatus();
    if (
      flushing() ||
      cur.state === "downloading" ||
      cur.state === "verifying" ||
      cur.state === "installing"
    ) {
      return;
    }

    if (cur.state === "ready_to_restart") {
      await commitRestart();
      return;
    }

    if (!cur.available) return;

    if (!cur.can_apply) {
      if (cur.release_url) {
        void ipc.openExternalUrl(cur.release_url);
      }
      return;
    }

    clickedAt = Date.now();
    try {
      const next = await ipc.updaterDownloadUpdate();
      handleStatus(next);
    } catch (err) {
      clickedAt = null;
      options.onToast?.(`Update failed: ${String(err)}`);
    }
  }

  async function checkNow() {
    try {
      const next = await ipc.updaterCheckNow();
      handleStatus(next);
    } catch (err) {
      options.onToast?.(`Couldn't check for updates: ${String(err)}`);
    }
  }

  const status = createMemo<UpdateStatus>(() =>
    flushing() ? { ...rawStatus(), state: "flushing" } : rawStatus(),
  );

  return {
    status,
    triggerUpdate,
    commitRestart,
    checkNow,
  };
}
