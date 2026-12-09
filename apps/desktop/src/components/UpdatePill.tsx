import { Match, Show, Switch } from "solid-js";
import { t } from "../lib/i18n";
import type { UpdateStatus } from "../lib/types";
import { AlertCircleIcon, ArrowDownIcon, ArrowUpIcon, RefreshIcon } from "./Icons";

interface UpdatePillProps {
  status: UpdateStatus;
  onActivate: () => void;
  compact?: boolean;
}

/**
 * Ultra-minimal, zero-interruption update pill.
 * Completely hidden when idle or checking; shows compact progress while
 * downloading, a calm restart cue if deferred during playback,
 * or a one-click trigger when an update is available.
 */
export function UpdatePill(props: UpdatePillProps) {
  const visible = () => {
    const s = props.status;
    return (
      s.available ||
      s.state === "downloading" ||
      s.state === "verifying" ||
      s.state === "ready_to_restart" ||
      s.state === "flushing" ||
      s.state === "installing"
    );
  };

  const busy = () => {
    const st = props.status.state;
    return st === "downloading" || st === "verifying" || st === "flushing" || st === "installing";
  };

  const versionLabel = () => props.status.latest ?? "";

  const presentation = () => {
    const s = props.status;
    const ver = versionLabel();
    switch (s.state) {
      case "downloading": {
        const pct = Math.max(0, Math.min(99, s.progress || 0));
        return { icon: "down" as const, text: `${pct}%` };
      }
      case "verifying":
        return { icon: "down" as const, text: "99%" };
      case "ready_to_restart":
        return { icon: "refresh" as const, text: `v${ver}` };
      case "flushing":
      case "installing":
        return { icon: "spin" as const, text: "…" };
      case "error":
        return { icon: "error" as const, text: `v${ver}` };
      default:
        return { icon: "up" as const, text: `v${ver}` };
    }
  };

  const title = () => {
    const s = props.status;
    const ver = versionLabel();
    switch (s.state) {
      case "downloading": {
        const pct = Math.max(0, Math.min(99, s.progress || 0));
        return t("update.downloadingTip", { version: ver, progress: pct });
      }
      case "verifying":
        return t("update.verifyingTip", { version: ver });
      case "ready_to_restart":
        return t("update.readyTip", { version: ver });
      case "flushing":
      case "installing":
        return t("update.restartingTip", { version: ver });
      case "error":
        return s.error
          ? t("update.errorDetailTip", { error: s.error })
          : t("update.errorTip");
      default:
        return s.can_apply
          ? t("update.availableTip", { version: ver })
          : t("update.releasePageTip", { version: ver });
    }
  };

  return (
    <Show when={visible()}>
      <button
        type="button"
        class="update-pill tabular-nums"
        classList={{
          "update-pill--compact": Boolean(props.compact),
          "update-pill--busy": busy(),
          "update-pill--ready": props.status.state === "ready_to_restart",
          "update-pill--error": props.status.state === "error",
        }}
        disabled={busy()}
        aria-busy={busy() || undefined}
        aria-label={title()}
        title={title()}
        onClick={props.onActivate}
      >
        <Switch>
          <Match when={presentation().icon === "down"}>
            <ArrowDownIcon size={12} />
          </Match>
          <Match when={presentation().icon === "refresh"}>
            <RefreshIcon size={12} />
          </Match>
          <Match when={presentation().icon === "spin"}>
            <RefreshIcon size={12} class="update-pill-spin" />
          </Match>
          <Match when={presentation().icon === "error"}>
            <AlertCircleIcon size={12} />
          </Match>
          <Match when={presentation().icon === "up"}>
            <ArrowUpIcon size={12} />
          </Match>
        </Switch>
        <span>{presentation().text}</span>
      </button>
    </Show>
  );
}
