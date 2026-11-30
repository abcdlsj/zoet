import { createSignal, For, onMount, Show } from "solid-js";
import type { ServerProfile } from "../api/types.ts";
import { formatHostLabel } from "../lib/format.ts";
import { t } from "../lib/i18n.ts";
import type { SignInParams } from "../state/sessionStore.ts";
import { EmbyDiamondIcon, ServerIcon } from "../components/Icons.tsx";

interface LoginViewProps {
  initialServerUrl?: string;
  initialUsername?: string;
  initialTrustSelfSigned?: boolean;
  savedServers: ServerProfile[];
  canCancel: boolean;
  compact?: boolean;
  notice?: string;
  onSignIn: (params: SignInParams) => Promise<void>;
  onSelectSavedServer?: (serverId: string) => void;
  onCancel?: () => void;
}

export function LoginView(props: LoginViewProps) {
  const [serverUrl, setServerUrl] = createSignal(props.initialServerUrl ?? "");
  const [username, setUsername] = createSignal(props.initialUsername ?? "");
  const [password, setPassword] = createSignal("");
  const [customName, setCustomName] = createSignal("");
  let serverUrlEl: HTMLInputElement | undefined;
  let usernameEl: HTMLInputElement | undefined;
  let passwordEl: HTMLInputElement | undefined;

  // Start typing in the first field that still needs a value on desktop; skip auto-focus on mobile.
  onMount(() => {
    if (props.compact) return;
    const target = !serverUrl() ? serverUrlEl : !username() ? usernameEl : passwordEl;
    target?.focus({ preventScroll: true });
  });
  const [trustSelfSigned, setTrustSelfSigned] = createSignal(
    props.initialTrustSelfSigned ?? false,
  );
  const [submitting, setSubmitting] = createSignal(false);
  const [error, setError] = createSignal("");

  const handleSubmit = async (e: Event) => {
    e.preventDefault();
    if (submitting()) return;
    setError("");
    setSubmitting(true);
    try {
      await props.onSignIn({
        serverUrl: serverUrl(),
        username: username(),
        password: password(),
        trustSelfSigned: trustSelfSigned(),
        customName: customName() || undefined,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div class="login-stage">
      <div class="login-card">
        <div class="login-brand">
          <div class="login-emblem">
            <EmbyDiamondIcon size={22} />
          </div>
          <div>
            <h1 class="login-title">
              {props.canCancel ? t("login.addServerTitle") : t("login.connectTitle")}
            </h1>
            <p class="login-subtitle">{t("login.subtitle")}</p>
          </div>
        </div>

        <Show when={props.notice}>
          <div class="notice-banner">{props.notice}</div>
        </Show>

        <form class="login-form" onSubmit={(e) => void handleSubmit(e)}>
          <label class="field">
            <span class="field-label">{t("login.serverUrlLabel")}</span>
            <input
              ref={serverUrlEl}
              type="url"
              inputmode="url"
              class="input"
              placeholder={t("login.serverUrlPlaceholder")}
              value={serverUrl()}
              onInput={(e) => setServerUrl(e.currentTarget.value)}
              autocomplete="url"
              autocapitalize="off"
              autocorrect="off"
              spellcheck={false}
              required
            />
          </label>

          <div class="field-row">
            <label class="field">
              <span class="field-label">{t("login.usernameLabel")}</span>
              <input
                ref={usernameEl}
                type="text"
                class="input"
                placeholder={t("login.usernamePlaceholder")}
                value={username()}
                onInput={(e) => setUsername(e.currentTarget.value)}
                autocomplete="username"
                autocapitalize="off"
                autocorrect="off"
                spellcheck={false}
                required
              />
            </label>

            <label class="field">
              <span class="field-label">{t("login.passwordLabel")}</span>
              <input
                ref={passwordEl}
                type="password"
                class="input"
                placeholder={t("login.passwordPlaceholder")}
                value={password()}
                onInput={(e) => setPassword(e.currentTarget.value)}
                autocomplete="current-password"
              />
            </label>
          </div>

          <label class="field">
            <span class="field-label">{t("login.displayNameLabel")}</span>
            <input
              type="text"
              class="input"
              placeholder={t("login.displayNamePlaceholder")}
              value={customName()}
              onInput={(e) => setCustomName(e.currentTarget.value)}
            />
          </label>

          <label class="checkbox-field">
            <input
              type="checkbox"
              checked={trustSelfSigned()}
              onChange={(e) => setTrustSelfSigned(e.currentTarget.checked)}
            />
            <span>{t("login.trustSelfSigned")}</span>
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
                {t("login.cancel")}
              </button>
            </Show>
            <button type="submit" class="btn btn-primary login-submit" disabled={submitting()}>
              {submitting() ? t("login.connecting") : t("login.signIn")}
            </button>
          </div>
        </form>

        <Show when={!props.canCancel && props.savedServers.length > 0 && props.onSelectSavedServer}>
          <div class="saved-servers">
            <div class="saved-servers-heading">{t("login.savedServers")}</div>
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
                        {srv.username} · {formatHostLabel(srv.serverUrl)}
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
