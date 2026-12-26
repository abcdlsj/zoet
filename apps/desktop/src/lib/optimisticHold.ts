/**
 * Holds optimistic UI values until the player confirms them.
 *
 * Clicking play/pause (or mute, a track, ...) updates the snapshot at once,
 * but progress samples coalesced before mpv applied the change can still
 * arrive afterwards with the old value. Applying them as-is flips the icon
 * back for a frame and then forward again. `reconcile` keeps the held value
 * until an incoming event agrees with it, or until the hold expires so a
 * command the player rejected cannot pin the UI forever.
 */
export const DEFAULT_HOLD_MS = 800;

type Held<T> = { [K in keyof T]?: { value: T[K]; until: number } };

export interface OptimisticHold<T> {
  /** Records the values the UI just applied optimistically. */
  hold(patch: Partial<T>, now?: number): void;
  /** Returns `incoming` with any still-unconfirmed held fields kept at their held value. */
  reconcile<P extends Partial<T>>(incoming: P, now?: number): P;
  /** Drops every hold, e.g. when a new file loads. */
  clear(): void;
}

export function createOptimisticHold<T extends object>(holdMs = DEFAULT_HOLD_MS): OptimisticHold<T> {
  let held: Held<T> = {};
  return {
    hold(patch, now = Date.now()) {
      for (const key of Object.keys(patch) as (keyof T)[]) {
        held[key] = { value: patch[key] as T[keyof T], until: now + holdMs };
      }
    },
    reconcile(incoming, now = Date.now()) {
      let out = incoming;
      for (const key of Object.keys(held) as (keyof T)[]) {
        const entry = held[key];
        if (!entry || !(key in incoming)) continue;
        const value = (incoming as Partial<T>)[key];
        if (Object.is(value, entry.value) || now >= entry.until) {
          delete held[key];
        } else {
          if (out === incoming) out = { ...incoming };
          (out as Partial<T>)[key] = entry.value;
        }
      }
      return out;
    },
    clear() {
      held = {};
    },
  };
}
