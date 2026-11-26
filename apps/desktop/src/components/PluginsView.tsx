import { createSignal, For, onCleanup, Show } from "solid-js";
import { describePermissions } from "../lib/pluginPermissions";
import type { PluginDescriptor } from "../lib/types";
import { PluginsIcon } from "./Icons";

interface PluginsViewProps {
  plugins: PluginDescriptor[];
  busyPluginId: string | null;
  onOpen: (pluginId: string) => void;
  onToggleEnabled: (pluginId: string, enabled: boolean) => void;
  onClearData: (pluginId: string) => void;
}

const CLEAR_CONFIRM_WINDOW_MS = 3000;

/**
 * Plugins area: Zoet-owned management surface listing every discovered plugin.
 * Plugins never render here; they only take over the window after the user opens one.
 */
export function PluginsView(props: PluginsViewProps) {
  // Two-step destructive action: first click arms, second click (within 3s) clears.
  const [armedClearId, setArmedClearId] = createSignal<string | null>(null);
  let disarmTimer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(disarmTimer));

  function handleClear(pluginId: string) {
    clearTimeout(disarmTimer);
    if (armedClearId() === pluginId) {
      setArmedClearId(null);
      props.onClearData(pluginId);
      return;
    }
    setArmedClearId(pluginId);
    disarmTimer = setTimeout(() => setArmedClearId(null), CLEAR_CONFIRM_WINDOW_MS);
  }

  return (
    <main class="plugins-stage">
      <header class="plugins-header">
        <h1 class="plugins-title">Plugins</h1>
        <p class="plugins-subtitle">
          Plugins run in their own sandboxed space. Open one to use it, or turn it off to stop it
          from loading.
        </p>
      </header>

      <Show
        when={props.plugins.length > 0}
        fallback={
          <div class="plugins-empty">
            <PluginsIcon size={22} />
            <span>No plugins installed.</span>
          </div>
        }
      >
        <ul class="plugin-list">
          <For each={props.plugins}>
            {(plugin) => {
              const busy = () => props.busyPluginId === plugin.id;
              return (
                <li class="plugin-row" classList={{ "is-disabled": !plugin.enabled }}>
                  <button
                    type="button"
                    class="plugin-row-main"
                    disabled={!plugin.enabled}
                    title={plugin.enabled ? `Open ${plugin.name}` : `${plugin.name} is turned off`}
                    onClick={() => props.onOpen(plugin.id)}
                  >
                    <span class="plugin-row-icon" aria-hidden="true">
                      <Show
                        when={plugin.sidebarIconSvg}
                        fallback={<span class="plugin-row-monogram">{plugin.name[0]}</span>}
                      >
                        {(svg) => <span class="plugin-row-svg" innerHTML={svg()} />}
                      </Show>
                    </span>
                    <span class="plugin-row-copy">
                      <span class="plugin-row-heading">
                        <span class="plugin-row-name">{plugin.name}</span>
                        <span class="plugin-row-version tabular-nums">{plugin.version}</span>
                        <span class="plugin-badge" classList={{ "is-official": plugin.source === "official" }}>
                          {plugin.source === "official" ? "Official" : "Local"}
                        </span>
                      </span>
                      <Show when={plugin.description}>
                        {(desc) => <span class="plugin-row-desc">{desc()}</span>}
                      </Show>
                      <span class="plugin-row-perms">
                        <For each={describePermissions(plugin.permissions)}>
                          {(chip) => <span class="plugin-perm">{chip}</span>}
                        </For>
                      </span>
                    </span>
                  </button>

                  <div class="plugin-row-actions">
                    <button
                      type="button"
                      class="ghost-btn"
                      classList={{ "is-danger": armedClearId() === plugin.id }}
                      disabled={busy()}
                      onClick={() => handleClear(plugin.id)}
                    >
                      {armedClearId() === plugin.id ? "Click again to clear" : "Clear data"}
                    </button>
                    <button
                      type="button"
                      class="switch"
                      classList={{ "is-on": plugin.enabled }}
                      role="switch"
                      aria-checked={plugin.enabled}
                      aria-label={`${plugin.enabled ? "Turn off" : "Turn on"} ${plugin.name}`}
                      disabled={busy()}
                      onClick={() => props.onToggleEnabled(plugin.id, !plugin.enabled)}
                    >
                      <span class="switch-thumb" />
                    </button>
                  </div>
                </li>
              );
            }}
          </For>
        </ul>
      </Show>
    </main>
  );
}
