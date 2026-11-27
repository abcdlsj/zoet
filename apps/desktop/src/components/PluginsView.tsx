import { createSignal, For, onCleanup, Show } from "solid-js";
import { describePermissions } from "../lib/pluginPermissions";
import type { PluginDescriptor } from "../lib/types";
import { ChevronRightIcon, PluginsIcon } from "./Icons";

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
          Each plugin runs in an isolated sandbox. Click an enabled plugin to open it, or toggle it
          off to prevent it from loading.
        </p>
      </header>

      <Show
        when={props.plugins.length > 0}
        fallback={
          <div class="plugins-empty">
            <PluginsIcon size={22} />
            <span class="plugins-empty-title">No plugins installed</span>
            <span class="plugins-empty-desc">
              Place plugin bundles in your Zoet plugins folder to load them here.
            </span>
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
                    title={plugin.enabled ? `Open ${plugin.name}` : `Enable ${plugin.name} to open`}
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
                        <span class="plugin-row-version tabular-nums">v{plugin.version}</span>
                        <span
                          class="plugin-badge"
                          classList={{ "is-official": plugin.source === "official" }}
                        >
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
                    <Show when={plugin.enabled}>
                      <ChevronRightIcon size={14} class="plugin-row-chevron" />
                    </Show>
                  </button>

                  <div class="plugin-row-actions">
                    <button
                      type="button"
                      class="ghost-btn"
                      classList={{ "is-danger": armedClearId() === plugin.id }}
                      title={
                        armedClearId() === plugin.id
                          ? `Click again to wipe saved data for ${plugin.name}`
                          : `Clear saved settings, credentials, and cache for ${plugin.name}`
                      }
                      disabled={busy()}
                      onClick={() => handleClear(plugin.id)}
                    >
                      {armedClearId() === plugin.id ? "Click again to clear" : "Clear Data"}
                    </button>
                    <button
                      type="button"
                      class="switch"
                      classList={{ "is-on": plugin.enabled }}
                      role="switch"
                      aria-checked={plugin.enabled}
                      aria-label={`${plugin.enabled ? "Disable" : "Enable"} ${plugin.name}`}
                      title={plugin.enabled ? `Disable ${plugin.name}` : `Enable ${plugin.name}`}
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
