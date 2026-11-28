import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { filterCommands, type CommandCategory, type CommandItem } from "../lib/commandPalette";
import { t } from "../lib/i18n";
import { CheckIcon, CloseIcon, SearchIcon } from "./Icons";

interface CommandPaletteProps {
  commands: CommandItem[];
  inPlayMode: boolean;
  onClose: () => void;
  onHoverChange?: (hovering: boolean) => void;
}

function categoryLabel(cat: CommandCategory): string {
  switch (cat) {
    case "Playback":
      return t("palette.catPlayback");
    case "Tracks":
      return t("palette.catTracks");
    case "Super-Resolution":
      return t("palette.catSuperResolution");
    case "Window":
      return t("palette.catWindow");
    case "Navigation":
      return t("palette.catNavigation");
    case "Recent":
      return t("palette.catRecent");
  }
}

/**
 * Centered monochrome frosted-glass Command Palette (`Cmd/Ctrl + K`, docs/DESIGN.md §6.4).
 * Provides instant fuzzy access to playback, tracks, super-resolution, plugins, and recent media.
 */
export function CommandPalette(props: CommandPaletteProps) {
  const [query, setQuery] = createSignal("");
  const [selectedIdx, setSelectedIdx] = createSignal(0);
  let inputEl: HTMLInputElement | undefined;
  let listEl: HTMLDivElement | undefined;

  const results = createMemo(() => filterCommands(props.commands, query()));

  createEffect(() => {
    const len = results().length;
    setSelectedIdx((idx) => (len === 0 ? 0 : Math.min(idx, len - 1)));
  });

  createEffect(() => {
    void query();
    setSelectedIdx(0);
  });

  createEffect(() => {
    const idx = selectedIdx();
    if (!listEl) return;
    const active = listEl.querySelector<HTMLElement>(`[data-cmd-index="${idx}"]`);
    active?.scrollIntoView({ block: "nearest" });
  });

  onMount(() => {
    requestAnimationFrame(() => inputEl?.focus());
  });

  onCleanup(() => {
    props.onHoverChange?.(false);
  });

  function runCommand(cmd: CommandItem | undefined) {
    if (!cmd || cmd.disabled) return;
    props.onClose();
    void cmd.run();
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      props.onClose();
      return;
    }
    const list = results();
    if (e.key === "ArrowDown" || (e.ctrlKey && e.key.toLowerCase() === "n")) {
      e.preventDefault();
      e.stopPropagation();
      if (list.length > 0) setSelectedIdx((i) => (i + 1) % list.length);
      return;
    }
    if (e.key === "ArrowUp" || (e.ctrlKey && e.key.toLowerCase() === "p")) {
      e.preventDefault();
      e.stopPropagation();
      if (list.length > 0) setSelectedIdx((i) => (i - 1 + list.length) % list.length);
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      runCommand(list[selectedIdx()]);
    }
  }

  return (
    <div
      class="command-palette-backdrop"
      classList={{ "is-play": props.inPlayMode }}
      onPointerDown={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) {
          props.onClose();
        }
      }}
      onDblClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div
        class="command-palette glass-surface"
        classList={{ "is-browse-surface": !props.inPlayMode }}
        data-glass-id={props.inPlayMode ? "command-palette" : undefined}
        role="dialog"
        aria-modal="true"
        aria-label={t("browse.hintCommandPalette")}
        onMouseEnter={() => props.onHoverChange?.(true)}
        onMouseLeave={() => props.onHoverChange?.(false)}
        onKeyDown={handleKeyDown}
      >
        <div class="command-palette-input-row">
          <SearchIcon size={15} class="command-palette-search-icon" />
          <input
            ref={inputEl}
            type="text"
            class="command-palette-input"
            value={query()}
            placeholder={
              props.inPlayMode ? t("palette.placeholderPlay") : t("palette.placeholderBrowse")
            }
            aria-label={t("browse.hintCommandPalette")}
            spellcheck={false}
            autocomplete="off"
            onInput={(e) => setQuery(e.currentTarget.value)}
          />
          <Show when={query().length > 0}>
            <button
              type="button"
              class="command-palette-clear"
              title={t("palette.clearSearch")}
              aria-label={t("palette.clearSearch")}
              onClick={() => {
                setQuery("");
                inputEl?.focus();
              }}
            >
              <CloseIcon size={12} />
            </button>
          </Show>
          <kbd class="command-palette-esc">Esc</kbd>
        </div>

        <div ref={listEl} class="command-palette-list" role="listbox">
          <Show
            when={results().length > 0}
            fallback={
              <div class="command-palette-empty">
                {t("palette.empty", { query: query().trim() })}
              </div>
            }
          >
            <For each={results()}>
              {(cmd, idx) => {
                const showCategory = () => {
                  if (query().trim().length > 0) return false;
                  const i = idx();
                  return i === 0 || results()[i - 1]?.category !== cmd.category;
                };
                return (
                  <>
                    <Show when={showCategory()}>
                      <div class="command-palette-section">{categoryLabel(cmd.category)}</div>
                    </Show>
                    <button
                      type="button"
                      role="option"
                      data-cmd-index={idx()}
                      aria-selected={selectedIdx() === idx()}
                      class="command-palette-item"
                      classList={{
                        "is-selected": selectedIdx() === idx(),
                        "is-active": Boolean(cmd.active),
                      }}
                      onMouseEnter={() => setSelectedIdx(idx())}
                      onClick={() => runCommand(cmd)}
                    >
                      <span class="command-palette-check" aria-hidden="true">
                        <Show when={cmd.active}>
                          <CheckIcon size={12} />
                        </Show>
                      </span>
                      <span class="command-palette-copy">
                        <span class="command-palette-label">{cmd.label}</span>
                        <Show when={cmd.subtitle}>
                          {(sub) => <span class="command-palette-sub">{sub()}</span>}
                        </Show>
                      </span>
                      <Show when={query().trim().length > 0}>
                        <span class="command-palette-cat-pill">{categoryLabel(cmd.category)}</span>
                      </Show>
                      <Show when={cmd.shortcut}>
                        {(key) => (
                          <kbd class="command-palette-shortcut tabular-nums">{key()}</kbd>
                        )}
                      </Show>
                    </button>
                  </>
                );
              }}
            </For>
          </Show>
        </div>

        <div class="command-palette-footer">
          <span>{t("palette.navHint")}</span>
          <span>{t("palette.runHint")}</span>
          <span>{t("palette.closeHint")}</span>
        </div>
      </div>
    </div>
  );
}
