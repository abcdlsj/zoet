import {
  createMemo,
  createRenderEffect,
  createSignal,
  For,
  onCleanup,
  onMount,
  Show,
} from "solid-js";
import { createStore, reconcile } from "solid-js/store";
import {
  clampMenuPosition,
  computeSubmenuSide,
  type ContextMenuNode,
} from "../lib/playerContextMenuModel";
import type { PlayerMenuAction } from "../lib/playerMenu";
import { CheckIcon, ChevronRightIcon } from "./Icons";

interface PlayerContextMenuProps {
  x: number;
  y: number;
  viewportWidth: number;
  viewportHeight: number;
  nodes: ContextMenuNode[];
  onAction: (action: PlayerMenuAction) => void;
  onClose: () => void;
  onHoverChange: (hovering: boolean) => void;
}

const ESTIMATED_ROOT_W = 212;
const ESTIMATED_SUB_W = 216;

/**
 * Translucent dark frosted-glass context menu for Play Mode, matching the floating OSC
 * and quick popovers so right-clicking feels native to the player surface.
 */
export function PlayerContextMenu(props: PlayerContextMenuProps) {
  let rootEl: HTMLDivElement | undefined;
  const [openSubId, setOpenSubId] = createSignal<string | null>(null);
  const [measured, setMeasured] = createSignal({ w: ESTIMATED_ROOT_W, h: 310 });

  // Key nodes by `id` via Solid store reconciliation so reactive state updates patch
  // attributes in place without tearing down DOM buttons or flickering `:hover`.
  const [menuStore, setMenuStore] = createStore<{ nodes: ContextMenuNode[] }>({ nodes: [] });
  createRenderEffect(() => {
    setMenuStore("nodes", reconcile(props.nodes, { key: "id" }));
  });

  onMount(() => {
    if (rootEl) {
      const rect = rootEl.getBoundingClientRect();
      setMeasured({ w: Math.ceil(rect.width), h: Math.ceil(rect.height) });
    }
  });

  onCleanup(() => {
    props.onHoverChange(false);
  });

  const pos = createMemo(() =>
    clampMenuPosition(
      props.x,
      props.y,
      measured().w,
      measured().h,
      props.viewportWidth,
      props.viewportHeight,
    ),
  );

  const subSide = createMemo(() =>
    computeSubmenuSide(pos().x + measured().w, ESTIMATED_SUB_W, props.viewportWidth),
  );

  const rootHasChecks = createMemo(() =>
    menuStore.nodes.some((n) => n.kind === "action" && n.checked !== undefined),
  );

  function trigger(node: Extract<ContextMenuNode, { kind: "action" }>) {
    if (node.disabled || !node.action) return;
    const act = { ...node.action } as PlayerMenuAction;
    props.onClose();
    props.onAction(act);
  }

  return (
    <div
      ref={rootEl}
      class="player-context-menu glass-surface"
      classList={{ "has-checks": rootHasChecks() }}
      data-glass-id="context-menu"
      role="menu"
      aria-label="Player menu"
      style={{
        left: `${pos().x}px`,
        top: `${pos().y}px`,
      }}
      onMouseEnter={() => props.onHoverChange(true)}
      onMouseLeave={() => props.onHoverChange(false)}
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
      onDblClick={(e) => e.stopPropagation()}
    >
      <For each={menuStore.nodes}>
        {(node) => {
          if (node.kind === "separator") {
            return <div class="ctx-separator" role="separator" />;
          }
          if (node.kind === "action") {
            return (
              <button
                type="button"
                class="ctx-item"
                classList={{ "is-checked": Boolean(node.checked) }}
                role={node.checked !== undefined ? "menuitemcheckbox" : "menuitem"}
                aria-checked={node.checked !== undefined ? node.checked : undefined}
                disabled={node.disabled}
                onMouseEnter={() => setOpenSubId(null)}
                onClick={() => trigger(node)}
              >
                <Show when={rootHasChecks()}>
                  <span class="ctx-check" aria-hidden="true">
                    <Show when={node.checked}>
                      <CheckIcon size={12} />
                    </Show>
                  </span>
                </Show>
                <span class="ctx-label">{node.label}</span>
                <Show when={node.shortcut}>
                  {(key) => <span class="ctx-shortcut tabular-nums">{key()}</span>}
                </Show>
              </button>
            );
          }

          const isOpen = () => openSubId() === node.id && !node.disabled;
          const subHasChecks = () =>
            node.children.some((c) => c.kind === "action" && c.checked !== undefined);
          return (
            <div
              class="ctx-submenu-wrap"
              onMouseEnter={() => {
                if (!node.disabled) setOpenSubId(node.id);
              }}
            >
              <button
                type="button"
                class="ctx-item ctx-submenu-trigger"
                classList={{ "is-open": isOpen() }}
                role="menuitem"
                aria-haspopup="menu"
                aria-expanded={isOpen()}
                disabled={node.disabled}
                onClick={() => {
                  if (!node.disabled) {
                    setOpenSubId((cur) => (cur === node.id ? null : node.id));
                  }
                }}
              >
                <Show when={rootHasChecks()}>
                  <span class="ctx-check" aria-hidden="true" />
                </Show>
                <span class="ctx-label">{node.label}</span>
                <ChevronRightIcon size={12} class="ctx-chevron" />
              </button>

              <Show when={isOpen()}>
                <div
                  class="player-context-menu ctx-submenu glass-surface"
                  classList={{ "is-left": subSide() === "left", "has-checks": subHasChecks() }}
                  role="menu"
                  aria-label={node.label}
                >
                  <For each={node.children}>
                    {(child) => {
                      if (child.kind === "separator") {
                        return <div class="ctx-separator" role="separator" />;
                      }
                      if (child.kind === "action") {
                        return (
                          <button
                            type="button"
                            class="ctx-item"
                            classList={{ "is-checked": Boolean(child.checked) }}
                            role={child.checked !== undefined ? "menuitemcheckbox" : "menuitem"}
                            aria-checked={child.checked !== undefined ? child.checked : undefined}
                            disabled={child.disabled}
                            onClick={() => trigger(child)}
                          >
                            <Show when={subHasChecks()}>
                              <span class="ctx-check" aria-hidden="true">
                                <Show when={child.checked}>
                                  <CheckIcon size={12} />
                                </Show>
                              </span>
                            </Show>
                            <span class="ctx-label">{child.label}</span>
                            <Show when={child.shortcut}>
                              {(key) => <span class="ctx-shortcut tabular-nums">{key()}</span>}
                            </Show>
                          </button>
                        );
                      }
                      return null;
                    }}
                  </For>
                </div>
              </Show>
            </div>
          );
        }}
      </For>
    </div>
  );
}
