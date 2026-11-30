import { createSignal, For, onMount, Show } from "solid-js";
import { ServerIcon } from "../components/Icons.tsx";
import type { Messages } from "../lib/i18n.ts";
import { formatHostLabel } from "../lib/url.ts";
import type { WebDavServerInput, WebDavServerProfile } from "../types.ts";

interface ServerFormViewProps {
  editingServer?: WebDavServerProfile | null;
  savedServers: WebDavServerProfile[];
  canCancel: boolean;
  compact?: boolean;
  messages: Messages;
  onSave: (input: WebDavServerInput) => Promise<void>;
  onSelectSavedServer?: (serverId: string) => void;
  onCancel?: () => void;
}

export function ServerFormView(props: ServerFormViewProps) {
  const editing = () => props.editingServer ?? null;

  const [baseUrl, setBaseUrl] = createSignal(editing()?.baseUrl ?? "");
  const [username, setUsername] = createSignal(editing()?.username ?? "");
  const [password, setPassword] = createSignal("");
  const [passwordTouched, setPasswordTouched] = createSignal(false);
  const [rootPath, setRootPath] = createSignal(editing()?.rootPath ?? "/");
  const [name, setName] = createSignal(editing()?.name ?? "");
  const [trustSelfSigned, setTrustSelfSigned] = createSignal(editing()?.trustSelfSigned ?? false);
  const [submitting, setSubmitting] = createSignal(false);
  const [error, setError] = createSignal("");

  let urlEl: HTMLInputElement | undefined;

  onMount(() => {
    if (!props.compact) {
      urlEl?.focus({ preventScroll: true });
    }
  });

  const handleSubmit = async (e: Event) => {
    e.preventDefault();
    if (submitting()) return;
    setError("");
    setSubmitting(true);
    try {
      const edit = editing();
      await props.onSave({
        id: edit?.id,
        name: name() || undefined,
        baseUrl: baseUrl(),
        rootPath: rootPath() || "/",
        username: username(),
        // Preserve stored password when editing unless the user explicitly typed in the field.
        password: edit && !passwordTouched() ? undefined : password(),
        trustSelfSigned: trustSelfSigned(),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const title = () => {
    if (editing()) return props.messages.editServerTitle;
    return props.canCancel ? props.messages.addServerTitle : props.messages.connectTitle;
  };

  return (
    <div class="login-stage">
      <div class="login-card">
        <div class="login-brand">
          <div class="login-emblem">
            <ServerIcon size={20} />
          </div>
          <div>
            <h1 class="login-title">{title()}</h1>
            <p class="login-subtitle">{props.messages.connectSubtitle}</p>
          </div>
        </div>

        <form class="login-form" onSubmit={(e) => void handleSubmit(e)}>
          <label class="field">
            <span class="field-label">{props.messages.serverUrlLabel}</span>
            <input
              ref={urlEl}
              type="url"
              inputmode="url"
              class="input"
              placeholder={props.messages.serverUrlPlaceholder}
              value={baseUrl()}
              onInput={(e) => setBaseUrl(e.currentTarget.value)}
              autocomplete="url"
              autocapitalize="off"
              autocorrect="off"
              spellcheck={false}
              required
            />
          </label>

          <div class="field-row">
            <label class="field">
              <span class="field-label">{props.messages.usernameLabel}</span>
              <input
                type="text"
                class="input"
                placeholder={props.messages.usernamePlaceholder}
                value={username()}
                onInput={(e) => setUsername(e.currentTarget.value)}
                autocomplete="username"
                autocapitalize="off"
                autocorrect="off"
                spellcheck={false}
              />
            </label>

            <label class="field">
              <span class="field-label">{props.messages.passwordLabel}</span>
              <input
                type="password"
                class="input"
                placeholder={
                  editing()?.hasPassword
                    ? props.messages.passwordKeepPlaceholder
                    : props.messages.passwordPlaceholder
                }
                value={password()}
                onInput={(e) => {
                  setPasswordTouched(true);
                  setPassword(e.currentTarget.value);
                }}
                autocomplete="current-password"
              />
            </label>
          </div>

          <div class="field-row">
            <label class="field">
              <span class="field-label">{props.messages.rootPathLabel}</span>
              <input
                type="text"
                class="input"
                placeholder={props.messages.rootPathPlaceholder}
                value={rootPath()}
                onInput={(e) => setRootPath(e.currentTarget.value)}
                autocapitalize="off"
                autocorrect="off"
                spellcheck={false}
              />
            </label>

            <label class="field">
              <span class="field-label">{props.messages.displayNameLabel}</span>
              <input
                type="text"
                class="input"
                placeholder={props.messages.displayNamePlaceholder}
                value={name()}
                onInput={(e) => setName(e.currentTarget.value)}
              />
            </label>
          </div>

          <label class="checkbox-field">
            <input
              type="checkbox"
              checked={trustSelfSigned()}
              onChange={(e) => setTrustSelfSigned(e.currentTarget.checked)}
            />
            <span>{props.messages.trustSelfSignedLabel}</span>
          </label>

          <Show when={error()}>
            <div class="error-banner" role="alert">
              {error()}
            </div>
          </Show>

          <div class="login-actions">
            <Show when={props.canCancel && props.onCancel}>
              <button
                type="button"
                class="btn"
                disabled={submitting()}
                onClick={props.onCancel}
              >
                {props.messages.cancel}
              </button>
            </Show>
            <button type="submit" class="btn btn-primary login-submit" disabled={submitting()}>
              {submitting()
                ? props.messages.connecting
                : editing()
                  ? props.messages.saveAction
                  : props.messages.connectAction}
            </button>
          </div>
        </form>

        <Show
          when={
            !props.canCancel &&
            !editing() &&
            props.savedServers.length > 0 &&
            props.onSelectSavedServer
          }
        >
          <div class="saved-servers">
            <div class="saved-servers-heading">{props.messages.savedServers}</div>
            <div class="saved-servers-list">
              <For each={props.savedServers}>
                {(srv) => (
                  <button
                    type="button"
                    class="saved-server-row"
                    onClick={() => props.onSelectSavedServer?.(srv.id)}
                  >
                    <ServerIcon size={15} />
                    <div class="saved-server-copy">
                      <span class="saved-server-name">{srv.name}</span>
                      <span class="saved-server-sub">
                        {(srv.username || props.messages.anonymous)} · {formatHostLabel(srv.baseUrl)}
                      </span>
                    </div>
                  </button>
                )}
              </For>
            </div>
          </div>
        </Show>
      </div>
    </div>
  );
}
