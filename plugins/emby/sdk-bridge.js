/**
 * Lightweight zero-dependency browser client for Zoet's `zoet.plugin.rpc.v1`
 * postMessage RPC protocol (mirrors `@zoet/plugin-sdk`).
 */

export const ZOET_RPC_NAMESPACE = "zoet.plugin.rpc.v1";

export function createZoetHost(options = {}) {
  const parentWin = options.parentWindow ?? window.parent;
  const selfWin = options.selfWindow ?? window;
  const timeoutMs = options.timeoutMs ?? 30_000;

  let nextId = 1;
  const pending = new Map();
  const listeners = new Map();

  const handleMessage = (event) => {
    const msg = event.data;
    if (!msg || msg.ns !== ZOET_RPC_NAMESPACE) return;

    if (msg.kind === "response" && typeof msg.id === "number") {
      const entry = pending.get(msg.id);
      if (!entry) return;
      pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.ok) entry.resolve(msg.result);
      else entry.reject(new Error(msg.error ?? "Zoet host RPC failed"));
      return;
    }

    if (msg.kind === "event" && typeof msg.event === "string") {
      if (msg.event === "theme:update" && msg.payload && typeof document !== "undefined") {
        for (const [k, v] of Object.entries(msg.payload)) {
          if (k.startsWith("--")) document.documentElement.style.setProperty(k, v);
        }
      }
      const handlers = listeners.get(msg.event);
      if (handlers) {
        for (const fn of handlers) fn(msg.payload);
      }
    }
  };

  selfWin.addEventListener("message", handleMessage);

  function call(method, params) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Zoet host RPC timed out (${method})`));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      parentWin.postMessage({ ns: ZOET_RPC_NAMESPACE, kind: "request", id, method, params }, "*");
    });
  }

  function subscribe(event, handler) {
    let set = listeners.get(event);
    if (!set) {
      set = new Set();
      listeners.set(event, set);
    }
    set.add(handler);
    return () => set.delete(handler);
  }

  return {
    player: {
      play: (payload) => call("player.play", payload),
      on: (event, handler) => subscribe(event, handler),
    },
    http: {
      fetch: (request) => call("http.fetch", request),
      setTrustedOrigin: (origin, trusted) => call("http.setTrustedOrigin", { origin, trusted }),
      listTrustedOrigins: () => call("http.listTrustedOrigins"),
    },
    storage: {
      get: (key) => call("storage.get", { key }),
      set: (key, value) => call("storage.set", { key, value }),
      delete: (key) => call("storage.delete", { key }),
    },
    secrets: {
      get: (key) => call("secrets.get", { key }),
      set: (key, value) => call("secrets.set", { key, value }),
      delete: (key) => call("secrets.delete", { key }),
    },
    dispose: () => {
      selfWin.removeEventListener("message", handleMessage);
      for (const [, entry] of pending) {
        clearTimeout(entry.timer);
        entry.reject(new Error("Disposed"));
      }
      pending.clear();
      listeners.clear();
    },
  };
}
