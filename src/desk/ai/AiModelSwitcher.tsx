import { useCallback, useEffect, useState } from "react";
import { ChevronRight, Cpu } from "lucide-react";
import { lastAiAnswer, type LastAnswer } from "./liveAiStatus";
import { modelShortLabel } from "./aiRunState";
import { activeConnection } from "./modelChoices";
import type { KeyringEntry } from "./keyring";

/**
 * The model answering this workspace in real time, and the way to change it.
 *
 * Always displays the full active AI model name on both mobile and desktop so
 * users can see which model is serving requests at a glance, with a 1-tap link
 * to AI Access.
 */
export function AiModelSwitcher({
  className = "",
  onChangeModel,
  testId,
  fallbackLabel,
  connectedOverride,
}: {
  className?: string;
  /** Retained for backwards prop compatibility; model name is always rendered in full on mobile and desktop. */
  compact?: boolean;
  /** Opens AI Access at this model. Receives the connection id, so the page can expand it. */
  onChangeModel?: (providerId?: string) => void;
  testId?: string;
  fallbackLabel?: string;
  connectedOverride?: boolean;
}) {
  const [active, setActive] = useState<KeyringEntry | undefined>();
  const [answer, setAnswer] = useState<LastAnswer | null>(lastAiAnswer.get());

  const refreshConnection = useCallback(() => {
    activeConnection().then(setActive).catch(() => setActive(undefined));
  }, []);

  useEffect(() => lastAiAnswer.subscribe(setAnswer), []);

  useEffect(() => {
    refreshConnection();
  }, [refreshConnection, answer]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onSync = () => refreshConnection();
    window.addEventListener("storage", onSync);
    window.addEventListener("focus", onSync);
    return () => {
      window.removeEventListener("storage", onSync);
      window.removeEventListener("focus", onSync);
    };
  }, [refreshConnection]);

  const isConnected = Boolean(active) || Boolean(connectedOverride) || Boolean(answer?.label);
  const provider = active?.via ?? active?.provider;
  const needsAttention = !isConnected;
  const runningOnBackup = Boolean(answer?.switched);
  const modelName = (e: { model: string; via?: string; provider: string }) => {
    if (e.model === "auto") {
      return answer?.label ? `Auto \u00b7 ${modelShortLabel(answer.label)}` : fallbackLabel || "Chosen per task";
    }
    if (answer?.label) {
      return modelShortLabel(answer.label);
    }
    return e.model;
  };
  const label = active
    ? modelName(active)
    : answer?.label
    ? modelShortLabel(answer.label)
    : fallbackLabel || "No AI connected";

  return (
    <>
      <button
        type="button"
        data-testid={testId}
        onClick={() => onChangeModel?.(provider)}
        aria-label={`AI model: ${label}. Change it in AI Access.`}
        data-compact="true"
        title={`${active ? `Active model: ${modelName(active)} (${active.via ?? active.provider})` : isConnected ? `Active AI: ${label}` : "Connect an AI in AI Access"}${answer ? ` · ${answer.switched ? "Backup answered" : "Answered by"} ${answer.label}` : ""} · Change in AI Access`}
        className={`inline-flex items-center justify-center gap-1.5 h-8 min-w-0 max-w-full px-3 py-1 rounded-full text-xs font-medium border-0 bg-[color:var(--surface-raised)] shadow-[var(--shadow-sm)] text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)] cursor-pointer transition-colors ${className}`}
      >
        {(needsAttention || runningOnBackup) && (
          <span
            data-testid="ai-model-state-dot"
            aria-hidden="true"
            className={`w-1.5 h-1.5 shrink-0 rounded-full ${needsAttention ? "bg-[color:var(--state-warning)]" : "bg-[color:var(--text-primary)]"}`}
          />
        )}
        <Cpu className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span className="max-w-[190px] sm:max-w-none truncate whitespace-nowrap" data-testid="ai-model-short-name">
          {label}
        </span>
        <ChevronRight className="w-3 h-3 shrink-0" aria-hidden="true" />
      </button>
      {answer && (
        <span role="status" className="sr-only">
          {answer.switched ? `Backup answered: ${modelShortLabel(answer.label)}` : `Answered by ${modelShortLabel(answer.label)}`}
        </span>
      )}
    </>
  );
}
