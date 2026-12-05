import { useEffect, useState } from "react";
import { PlugZap, RefreshCw } from "lucide-react";
import type { AiUnavailableNotice } from "./aiUnavailableNotice";
import { summariseAiFailure } from "./aiFailureSummary";
import { getRecoveryResume, runRecoveryResume } from "./recoveryResume";
import { aiRequestParts, requestNextModelOnce } from "./keyring";
import { authHeaders } from "../api/authHeaders";

interface ConnectionStatus {
  id: string;
  label: string;
  tier?: string;
  state: "closed" | "open" | "half_open";
  retryInMs: number;
  reason?: string;
}

const REASON_LABEL: Record<string, string> = {
  quota: "out of quota",
  auth: "key rejected",
  rate_limit: "rate limited",
  timeout_first_token: "timed out",
  timeout_idle: "timed out",
  server: "provider error",
  overloaded: "overloaded",
  network: "unreachable",
  model_unavailable: "model unavailable",
};

const reasonLabel = (reason?: string) => (reason && REASON_LABEL[reason]) || reason || "paused";

function useCountdown(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);
  return now;
}

const fmtCountdown = (ms: number): string => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}m ${s % 60}s` : `${Math.floor(m / 60)}h ${m % 60}m`;
};

interface RecoveryPanelProps {
  notice: AiUnavailableNotice;
  onClose: () => void;
  onOpenAiAccess: () => void;
  title: string;
  explanation: string;
}

/**
 * The hard-stop recovery panel (same host as the old exhausted modal): the exact
 * failure point, every connection's pause with a live countdown, and one-click
 * recovery — retry now (lifts the pauses, re-dispatches the failed step), add a
 * key or connect a local model, or dismiss. Nothing here is silent: the failure
 * that opened the panel is always stated.
 */
export default function RecoveryPanel({ notice, onClose, onOpenAiAccess, title, explanation }: RecoveryPanelProps) {
  const [connections, setConnections] = useState<ConnectionStatus[] | null>(null);
  const [fetchedAt, setFetchedAt] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const [resumeAvailable] = useState(() => getRecoveryResume() !== null);
  const now = useCountdown();

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const parts = await aiRequestParts().catch(() => undefined);
        const res = await fetch("/api/ai/connections", { headers: { ...(await authHeaders()), ...(parts?.headers ?? {}) } });
        if (!alive || !res.ok) return;
        const body = (await res.json()) as { connections?: ConnectionStatus[] };
        if (alive) {
          setConnections(Array.isArray(body.connections) ? body.connections : []);
          setFetchedAt(Date.now());
        }
      } catch {
        if (alive) setConnections([]);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const failure = summariseAiFailure(notice.message);

  const retryNow = async (withAnotherModel = false) => {
    setRetrying(true);
    try {
      // "Retry" alone repeats the same order, which is what just failed. Asking for a
      // different model puts the next configured connection first for this one request.
      if (withAnotherModel) requestNextModelOnce();
      const parts = await aiRequestParts().catch(() => undefined);
      await fetch("/api/ai/retry", {
        method: "POST",
        headers: { ...(await authHeaders()), ...(parts?.headers ?? {}) },
      }).catch(() => undefined);
      await runRecoveryResume();
    } finally {
      setRetrying(false);
      onClose();
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="ai-exhausted-title"
      data-testid="ai-unavailable-dialog"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fade-in"
    >
      <div className="bg-[color:var(--surface-raised)] text-left border border-[color:var(--border-default)] rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-5 animate-scale-in">
        <div className="flex items-start gap-4">
          <div className="w-10 h-10 rounded-xl bg-[color:var(--surface-inset)] text-[color:var(--text-secondary)] flex items-center justify-center shrink-0" aria-hidden="true">
            <PlugZap className="w-5 h-5" />
          </div>
          <div>
            <h3 id="ai-exhausted-title" className="text-base font-bold text-[color:var(--text-primary)]">
              {title}
            </h3>
            <p className="text-xs text-[color:var(--text-secondary)] mt-1">
              Your work is saved.
            </p>
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-[color:var(--surface-sunken)] border border-[color:var(--border-subtle)] text-xs text-[color:var(--text-primary)] leading-relaxed space-y-2">
          <p>{explanation}</p>
          <p data-testid="ai-recovery-failure-point" className="text-xs text-[color:var(--text-secondary)] border-t border-[color:var(--border-subtle)] pt-2">
            {failure.message}
          </p>
        </div>

        {connections && connections.length > 0 && (
          <ul className="space-y-1" aria-label="Connection status" data-testid="ai-recovery-connections">
            {connections.map((c) => {
              const remaining = c.state === "closed" ? 0 : Math.max(0, c.retryInMs - (now - fetchedAt));
              return (
              <li key={c.id} className="flex items-center justify-between gap-2 rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--surface-inset)] px-3 py-2 text-xs">
                <span className="font-medium text-[color:var(--text-primary)] truncate">
                  {c.label}
                  {c.tier && <span className="ml-2 text-[11px] font-normal text-[color:var(--text-muted)]">{c.tier}</span>}
                </span>
                <span className={c.state === "closed" ? "text-[color:var(--text-muted)]" : "text-[color:var(--state-warning)] tabular-nums"}>
                  {c.state === "closed" ? "ready" : `${reasonLabel(c.reason)} · ${fmtCountdown(remaining)} left`}
                </span>
              </li>
              );
            })}
          </ul>
        )}
        {connections && connections.length === 0 && (
          <p className="text-xs text-[color:var(--text-muted)]">No AI connection is currently configured.</p>
        )}

        <div className="flex flex-col sm:flex-row items-center justify-end gap-3 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-[color:var(--surface-sunken)] hover:bg-[color:var(--surface-hover)] text-[color:var(--text-secondary)] text-xs font-semibold border border-[color:var(--border-subtle)] transition-colors cursor-pointer"
          >
            Not now
          </button>

          {resumeAvailable && connections !== null && connections.length > 1 && (
            <button
              type="button"
              disabled={retrying}
              onClick={() => void retryNow(true)}
              className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-[color:var(--surface-sunken)] hover:bg-[color:var(--surface-hover)] text-[color:var(--text-primary)] text-xs font-semibold border border-[color:var(--border-subtle)] transition-colors cursor-pointer disabled:opacity-50 flex items-center justify-center gap-2"
            >
              Try another model
            </button>
          )}

          {resumeAvailable && (
            <button
              type="button"
              disabled={retrying}
              onClick={() => void retryNow()}
              className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-[color:var(--surface-sunken)] hover:bg-[color:var(--surface-hover)] text-[color:var(--text-primary)] text-xs font-semibold border border-[color:var(--border-subtle)] transition-colors cursor-pointer disabled:opacity-50 flex items-center justify-center gap-2"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${retrying ? "animate-spin" : ""}`} aria-hidden="true" />
              {retrying ? "Retrying…" : "Retry now"}
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenAiAccess();
            }}
            className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-[color:var(--accent)] hover:bg-[color:var(--accent-hover)] text-[color:var(--text-inverse)] text-xs font-bold shadow-md transition-all cursor-pointer flex items-center justify-center gap-2"
          >
            Open AI Access
          </button>
        </div>
      </div>
    </div>
  );
}
