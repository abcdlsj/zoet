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

function isInteractive(node: ContextMenuNode): boolean {
  return node.kind !== "separator" && !node.disabled;
}

function nextInteractiveId(
  nodes: readonly ContextMenuNode[],
  currentId: string | null,
  direction: 1 | -1,
): string | null {
  const candidates = nodes.filter(isInteractive);
  if (candidates.length === 0) return null;
  if (!currentId) {
    return direction === 1 ? candidates[0].id : candidates[candidates.length - 1].id;
  }
  const idx = candidates.findIndex((n) => n.id === currentId);
  if (idx === -1) return candidates[0].id;
  return candidates[(idx + direction + candidates.length) % candidates.length].id;
}

/**
 * Translucent dark frosted-glass context menu for Play Mode, matching the floating OSC
 * and quick popovers so right-clicking feels native to the player surface.
 * Supports full keyboard navigation (↑/↓/→/←/Enter/Escape).
 */
export function PlayerContextMenu(props: PlayerContextMenuProps) {
  let rootEl: HTMLDivElement | undefined;
  const [openSubId, setOpenSubId] = createSignal<string | null>(null);
  const [focusedRootId, setFocusedRootId] = createSignal<string | null>(null);
  const [focusedSubId, setFocusedSubId] = createSignal<string | null>(null);
  const [measured, setMeasured] = createSignal({ w: ESTIMATED_ROOT_W, h: 310 });

  // Key nodes by `id` via Solid store reconciliation so reactive state updates patch
  // attributes in place without tearing down DOM buttons or flickering `:hover`.
  const [menuStore, setMenuStore] = createStore<{ nodes: ContextMenuNode[] }>({ nodes: [] });
  createRenderEffect(() => {
    setMenuStore("nodes", reconcile(props.nodes, { key: "id" }));
  });

  function trigger(node: Extract<ContextMenuNode, { kind: "action" }>) {
    if (node.disabled || !node.action) return;
    const act = { ...node.action } as PlayerMenuAction;
    props.onClose();
    props.onAction(act);
  }

  onMount(() => {
    if (rootEl) {
      const rect = rootEl.getBoundingClientRect();
      setMeasured({ w: Math.ceil(rect.width), h: Math.ceil(rect.height) });
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (openSubId()) {
          setOpenSubId(null);
          setFocusedSubId(null);
        } else {
          props.onClose();
        }
        return;
      }

      const subId = openSubId();
      const openSubNode = subId
        ? menuStore.nodes.find((n) => n.kind === "submenu" && n.id === subId)
        : undefined;

      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        const dir: 1 | -1 = e.key === "ArrowDown" ? 1 : -1;
        if (openSubNode && openSubNode.kind === "submenu") {
          setFocusedSubId((cur) => nextInteractiveId(openSubNode.children, cur, dir));
        } else {
          setFocusedRootId((cur) => nextInteractiveId(menuStore.nodes, cur, dir));
        }
        return;
      }

      if (e.key === "ArrowRight") {
        e.preventDefault();
        e.stopPropagation();
        const activeRoot = menuStore.nodes.find((n) => n.id === focusedRootId());
        if (activeRoot && activeRoot.kind === "submenu" && !activeRoot.disabled) {
          setOpenSubId(activeRoot.id);
          setFocusedSubId(nextInteractiveId(activeRoot.children, null, 1));
        }
        return;
      }

      if (e.key === "ArrowLeft") {
        e.preventDefault();
        e.stopPropagation();
        if (openSubId()) {
          setOpenSubId(null);
          setFocusedSubId(null);
        }
        return;
      }

      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        e.stopPropagation();
        if (openSubNode && openSubNode.kind === "submenu") {
          const child = openSubNode.children.find((c) => c.id === focusedSubId());
          if (child?.kind === "action") trigger(child);
        } else {
          const item = menuStore.nodes.find((n) => n.id === focusedRootId());
          if (item?.kind === "action") {
            trigger(item);
          } else if (item?.kind === "submenu" && !item.disabled) {
            setOpenSubId(item.id);
            setFocusedSubId(nextInteractiveId(item.children, null, 1));
          }
        }
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    onCleanup(() => {
      window.removeEventListener("keydown", onKeyDown, true);
    });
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
                classList={{
                  "is-checked": Boolean(node.checked),
                  "is-focused": focusedRootId() === node.id && !openSubId(),
                }}
                role={node.checked !== undefined ? "menuitemcheckbox" : "menuitem"}
                aria-checked={node.checked !== undefined ? node.checked : undefined}
                disabled={node.disabled}
                onMouseEnter={() => {
                  setOpenSubId(null);
                  setFocusedSubId(null);
                  setFocusedRootId(node.id);
                }}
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
                if (!node.disabled) {
                  setFocusedRootId(node.id);
                  setOpenSubId(node.id);
                  setFocusedSubId(null);
                }
              }}
            >
              <button
                type="button"
                class="ctx-item ctx-submenu-trigger"
                classList={{
                  "is-open": isOpen(),
                  "is-focused": focusedRootId() === node.id,
                }}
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
                            classList={{
                              "is-checked": Boolean(child.checked),
                              "is-focused": focusedSubId() === child.id,
                            }}
                            role={child.checked !== undefined ? "menuitemcheckbox" : "menuitem"}
                            aria-checked={child.checked !== undefined ? child.checked : undefined}
                            disabled={child.disabled}
                            onMouseEnter={() => setFocusedSubId(child.id)}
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
