import { EmbyPluginController } from "./emby-client.mjs";
import { createZoetHost } from "./sdk-bridge.js";

const host = createZoetHost();
const emby = new EmbyPluginController(host);

const state = {
  view: "loading", // "loading" | "login" | "library" | "series"
  items: [],
  selectedSeries: null,
  episodes: [],
  error: "",
};

function fmtTime(secs) {
  const s = Math.max(0, Math.floor(secs));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") node.className = v;
    else if (k.startsWith("on") && typeof v === "function") {
      node.addEventListener(k.slice(2).toLowerCase(), v);
    } else if (v !== undefined && v !== null) {
      node.setAttribute(k, String(v));
    }
  }
  for (const child of Array.isArray(children) ? children : [children]) {
    if (child == null) continue;
    node.append(typeof child === "string" ? document.createTextNode(child) : child);
  }
  return node;
}

async function loadLibrary() {
  state.error = "";
  try {
    state.items = await emby.fetchPosterWall();
    state.view = "library";
  } catch (err) {
    state.error = err.message;
    state.view = "login";
  }
  render();
}

async function openSeries(series) {
  state.error = "";
  state.selectedSeries = series;
  try {
    state.episodes = await emby.fetchEpisodes(series.id);
    state.view = "series";
  } catch (err) {
    state.error = err.message;
  }
  render();
}

function renderLogin() {
  const urlInput = el("input", {
    type: "url",
    placeholder: "http://127.0.0.1:8096",
    value: emby.config?.serverUrl ?? "http://127.0.0.1:8096",
    required: "true",
  });
  const userInput = el("input", {
    type: "text",
    placeholder: "demo",
    value: emby.config?.username ?? "demo",
    required: "true",
  });
  const passInput = el("input", {
    type: "password",
    placeholder: "Password",
    value: "",
  });
  const tlsCheckbox = el("input", { type: "checkbox" });

  const form = el(
    "form",
    {
      class: "card login-form",
      onSubmit: async (e) => {
        e.preventDefault();
        state.error = "";
        render();
        try {
          await emby.signIn({
            serverUrl: urlInput.value,
            username: userInput.value,
            password: passInput.value,
            trustSelfSigned: tlsCheckbox.checked,
          });
          await loadLibrary();
        } catch (err) {
          state.error = err.message;
          render();
        }
      },
    },
    [
      el("h1", { class: "emby-title" }, "Connect to Emby"),
      el(
        "p",
        { class: "emby-sub" },
        "All API requests run through Zoet's CORS-free proxy and credentials stay in isolated plugin storage.",
      ),
      el("label", { class: "field" }, ["Server URL", urlInput]),
      el("label", { class: "field" }, ["Username", userInput]),
      el("label", { class: "field" }, ["Password", passInput]),
      el("label", { class: "checkbox-row" }, [
        tlsCheckbox,
        "Trust self-signed HTTPS certificate for this server",
      ]),
      state.error ? el("div", { class: "error-text" }, state.error) : null,
      el("button", { type: "submit", class: "btn btn-primary" }, "Sign In"),
    ],
  );

  return el("div", { class: "emby-shell" }, [form]);
}

function renderLibrary() {
  const header = el("header", { class: "emby-header" }, [
    el("div", {}, [
      el("h1", { class: "emby-title" }, "Emby Library"),
      el("p", { class: "emby-sub" }, `${emby.config.serverUrl} · ${emby.config.username}`),
    ]),
    el("div", { class: "episode-actions" }, [
      el("button", { type: "button", class: "btn", onClick: () => void loadLibrary() }, "Refresh"),
      el(
        "button",
        {
          type: "button",
          class: "btn",
          onClick: async () => {
            await emby.signOut();
            state.view = "login";
            render();
          },
        },
        "Sign Out",
      ),
    ]),
  ]);

  const cards = state.items.map((item) => {
    const pct =
      item.durationSeconds > 0
        ? Math.min(100, Math.round((item.resumeSeconds / item.durationSeconds) * 100))
        : 0;
    const progressBar =
      pct > 0
        ? el("div", { class: "progress-rail" }, [
            el("div", { class: "progress-fill", style: `width:${pct}%` }),
          ])
        : null;

    return el(
      "button",
      {
        type: "button",
        class: "poster-card",
        onClick: () => {
          if (item.type === "Series") {
            void openSeries(item);
          } else {
            void emby.playItem(item, [item], { resume: item.resumeSeconds > 0 });
          }
        },
      },
      [
        el("div", { class: "poster-art" }, [
          el("img", { src: item.posterUrl, alt: item.name }),
          progressBar,
        ]),
        el("div", { class: "poster-body" }, [
          el("div", { class: "poster-name" }, item.name),
          el(
            "div",
            { class: "poster-meta" },
            item.resumeSeconds > 0
              ? `Resume ${fmtTime(item.resumeSeconds)}`
              : item.type,
          ),
        ]),
      ],
    );
  });

  return el("div", { class: "emby-shell" }, [
    header,
    state.error ? el("div", { class: "error-text" }, state.error) : null,
    el("div", { class: "poster-grid" }, cards),
  ]);
}

function renderSeries() {
  const header = el("header", { class: "emby-header" }, [
    el("div", {}, [
      el("h1", { class: "emby-title" }, state.selectedSeries?.name ?? "Series"),
      el("p", { class: "emby-sub" }, state.selectedSeries?.overview ?? ""),
    ]),
    el(
      "button",
      {
        type: "button",
        class: "btn",
        onClick: () => {
          state.view = "library";
          render();
        },
      },
      "Back to Library",
    ),
  ]);

  const rows = state.episodes.map((ep) => {
    const hasIntro = ep.markers.some((m) => m.kind === "intro");
    return el("div", { class: "episode-row" }, [
      el("div", { class: "episode-info" }, [
        el("div", { class: "poster-name" }, emby.formatEpisodeCode(ep)),
        el("div", { class: "poster-meta" }, ep.overview || "Episode"),
        hasIntro ? el("span", { class: "badge" }, "Intro Skip Available") : null,
      ]),
      el("div", { class: "episode-actions" }, [
        ep.resumeSeconds > 0
          ? el(
              "button",
              {
                type: "button",
                class: "btn btn-primary",
                onClick: () => void emby.playItem(ep, state.episodes, { resume: true }),
              },
              `Resume ${fmtTime(ep.resumeSeconds)}`,
            )
          : null,
        el(
          "button",
          {
            type: "button",
            class: ep.resumeSeconds > 0 ? "btn" : "btn btn-primary",
            onClick: () => void emby.playItem(ep, state.episodes, { resume: false }),
          },
          ep.resumeSeconds > 0 ? "Play from Start" : "Play",
        ),
      ]),
    ]);
  });

  return el("div", { class: "emby-shell" }, [
    header,
    el("div", { class: "episode-list" }, rows),
  ]);
}

function render() {
  const root = document.getElementById("app");
  if (!root) return;
  root.replaceChildren();
  if (state.view === "login") root.append(renderLogin());
  else if (state.view === "library") root.append(renderLibrary());
  else if (state.view === "series") root.append(renderSeries());
  else root.append(el("div", { class: "emby-shell" }, "Loading Emby..."));
}

emby.attachLifecycleHandlers(() => {
  // Refresh poster/episode progress silently when playback stops.
  if (state.view === "series" && state.selectedSeries) {
    void openSeries(state.selectedSeries);
  }
});

void (async () => {
  const restored = await emby.restoreSession();
  if (restored) {
    await loadLibrary();
  } else {
    state.view = "login";
    render();
  }
})();
