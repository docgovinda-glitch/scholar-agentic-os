import { useEffect, useState } from "react";
import { AlertTriangle, ArrowRightLeft, Check, Loader2, Square, Timer } from "lucide-react";
import { modelShortLabel, type AiRunState } from "./aiRunState";

function useCountdown(until?: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!until) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [until]);
  return until ? Math.max(0, Math.ceil((until - now) / 1000)) : 0;
}

/**
 * One compact pill for the AI step running now: the model that is answering, its phase in a
 * word or two, live speed, and Stop. Whose connection it is and every switch or skip stay in
 * the tooltip and in the one routing line under the pill, so the row reads at a glance.
 */
export function AiRunStatus({ state, onCancel }: { state: AiRunState; onCancel?: () => void }) {
  const seconds = useCountdown(state.phase === "retrying" ? state.retryUntil : undefined);
  if (state.phase === "idle") return null;

  const isPlatform = state.model?.lane === "platform";
  const model = isPlatform ? "Scholar AI" : modelShortLabel(state.model?.label);
  const working = ["connecting", "streaming", "retrying", "switching", "handoff"].includes(state.phase);
  const speed = !isPlatform && state.metrics && (state.phase === "streaming" || state.phase === "done")
    ? Math.round(state.metrics.tokensPerSecond)
    : 0;
  const latest = state.notices.at(-1);

  const Icon =
    state.phase === "error" ? AlertTriangle
      : state.phase === "done" ? Check
        : state.phase === "retrying" ? Timer
          : state.phase === "switching" || state.phase === "handoff" ? ArrowRightLeft
            : state.phase === "cancelled" ? Square
              : Loader2;

  const phrase =
    state.phase === "connecting" ? (model ? `Asking ${model}` : "Connecting…")
      : state.phase === "streaming" ? model || "Writing…"
        : state.phase === "retrying" ? `Retrying in ${seconds}s`
          : state.phase === "switching" ? "Switching model…"
            : state.phase === "handoff" ? "Finishing…"
              : state.phase === "done" ? model || "Done"
                : state.phase === "cancelled" ? "Stopped"
                  : "Couldn't finish";

  const srVerb = model && state.phase === "streaming" ? "Writing with " : model && state.phase === "done" ? "Answered by " : "";

  const iconTone =
    state.phase === "error" ? "text-[color:var(--state-warning)]"
      : state.phase === "done" ? "text-emerald-500"
        : "text-[color:var(--text-muted)]";

  const pillTitle =
    state.phase === "error" ? state.error
      : state.phase === "done" && state.model ? `Answered by ${state.model.label}`
        : state.model?.label;

  return (
    <div className="flex min-w-0 flex-col gap-1" data-testid="ai-run-status">
      <div
        role="status"
        aria-live="polite"
        title={pillTitle}
        className="flex h-8 max-w-[min(24rem,calc(100vw-4rem))] items-center gap-2 rounded-full border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] px-3 text-xs shadow-lg"
      >
        <Icon
          className={`h-3.5 w-3.5 shrink-0 ${iconTone} ${working && state.phase !== "retrying" && state.phase !== "switching" && state.phase !== "handoff" ? "animate-spin" : ""}`}
          aria-hidden="true"
        />
        <span className="min-w-0 truncate font-medium text-[color:var(--text-primary)]">
          {srVerb && <span className="sr-only">{srVerb}</span>}
          {phrase}
        </span>
        {speed > 0 && (
          <span className="shrink-0 tabular-nums text-[color:var(--text-muted)]" title="Generation speed">
            {speed} tok/s
          </span>
        )}
        {working && onCancel && (
          <button
            type="button"
            onClick={onCancel}
            aria-label="Stop"
            title="Stop"
            className="-mr-1.5 ml-auto inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-[color:var(--text-secondary)] transition-colors hover:bg-[color:var(--surface-hover)] hover:text-[color:var(--text-primary)] focus-visible:outline-2 focus-visible:outline-[color:var(--focus-ring)]"
          >
            <Square className="h-3 w-3" aria-hidden="true" />
          </button>
        )}
      </div>

      {state.phase === "error" && state.error && (
        <p role="alert" className="flex max-w-[min(24rem,calc(100vw-4rem))] items-start gap-1.5 px-1 text-[11px] text-[color:var(--text-primary)]">
          <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-[color:var(--state-warning)]" aria-hidden="true" />
          {state.error}
        </p>
      )}

      {latest && state.phase !== "error" && (
        <p
          className="max-w-[min(24rem,calc(100vw-4rem))] truncate px-1 text-[11px] text-[color:var(--text-muted)]"
          title={latest.text}
        >
          {latest.text}
        </p>
      )}
    </div>
  );
}
