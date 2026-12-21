import { useCallback, useEffect, useState } from "react";
import { ChevronRight, Cpu } from "lucide-react";
import { lastAiAnswer, type LastAnswer } from "./liveAiStatus";
import { creditsAllowanceFor, formatCredits, useScholarCredits } from "./liveCredits";
import { modelShortLabel } from "./aiRunState";
import { activeConnection } from "./modelChoices";
import type { KeyringEntry } from "./keyring";

/**
 * The AI answering this workspace in real time, and the way to manage it.
 *
 * - For Free/Premium server-side Scholar AI users (no personal BYOK key), displays
 *   `Scholar AI · <live credits left>` without exposing underlying server providers/models.
 * - For users who configured their own BYOK/local key, displays their chosen model.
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
  const credits = useScholarCredits();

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

  const usingScholarAi = !active && Boolean(credits && credits.poolAvailable !== false);
  const scholarActive = Boolean(usingScholarAi && credits && credits.status === "active" && credits.creditsBalance > 0);
  const scholarAllowance = credits ? creditsAllowanceFor(credits) : 100_000;
  const scholarLow = Boolean(scholarActive && credits && credits.creditsBalance / scholarAllowance < 0.1);

  const isConnected = Boolean(active) || scholarActive || Boolean(connectedOverride) || Boolean(answer?.label);
  const provider = active?.via ?? active?.provider;
  const needsAttention = !isConnected || Boolean(usingScholarAi && !scholarActive) || scholarLow;
  const runningOnBackup = Boolean(!usingScholarAi && answer?.switched && answer?.lane !== "platform");

  const modelName = (e: { model: string; via?: string; provider: string }) => {
    if (answer?.lane === "platform") {
      return credits ? `Scholar AI \u00b7 ${formatCredits(credits.creditsBalance)} credits left` : "Scholar AI";
    }
    if (e.model === "auto") {
      return answer?.label ? `Auto \u00b7 ${modelShortLabel(answer.label)}` : fallbackLabel || "Chosen per task";
    }
    if (answer?.label) {
      return modelShortLabel(answer.label);
    }
    return e.model;
  };

  let label: string;
  if (active) {
    label = modelName(active);
  } else if (usingScholarAi && credits) {
    if (credits.status === "queued") {
      label = `Scholar AI \u00b7 Queued #${credits.queuePosition ?? 1}`;
    } else if (credits.status === "exhausted" || credits.creditsBalance <= 0) {
      label = "Scholar AI \u00b7 0 credits left";
    } else {
      label = `Scholar AI \u00b7 ${formatCredits(credits.creditsBalance)} credits left`;
    }
  } else if (answer?.label) {
    label = answer.lane === "platform" ? "Scholar AI" : modelShortLabel(answer.label);
  } else {
    label = fallbackLabel || "No AI connected";
  }

  const tooltip = active
    ? `Active model: ${modelName(active)} (${active.via ?? active.provider})${answer && answer.lane !== "platform" ? ` · ${answer.switched ? "Backup answered" : "Answered by"} ${answer.label}` : ""} · Change in AI Access`
    : usingScholarAi && credits
      ? `Scholar AI (${credits.tier === "premium" ? "Premium" : "Free Demo"}) · ${formatCredits(credits.creditsBalance)} / ${formatCredits(scholarAllowance)} credits left · Manage in AI Access`
      : `${isConnected ? `Active AI: ${label}` : "Connect an AI in AI Access"}${answer && answer.lane !== "platform" ? ` · ${answer.switched ? "Backup answered" : "Answered by"} ${answer.label}` : ""} · Change in AI Access`;

  const dotClass = needsAttention
    ? "bg-[color:var(--state-warning)]"
    : scholarActive
      ? "bg-[color:var(--state-success)]"
      : "bg-[color:var(--text-primary)]";

  return (
    <>
      <button
        type="button"
        data-testid={testId}
        onClick={() => onChangeModel?.(provider)}
        aria-label={usingScholarAi ? `${label}. Manage in AI Access.` : `AI model: ${label}. Change it in AI Access.`}
        data-compact="true"
        title={tooltip}
        className={`inline-flex items-center justify-center gap-1.5 h-8 min-w-0 max-w-full px-3 py-1 rounded-full text-xs font-medium border-0 bg-[color:var(--surface-raised)] shadow-[var(--shadow-sm)] text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)] cursor-pointer transition-colors ${className}`}
      >
        {(needsAttention || runningOnBackup || scholarActive) && (
          <span
            data-testid="ai-model-state-dot"
            aria-hidden="true"
            className={`w-1.5 h-1.5 shrink-0 rounded-full ${dotClass}`}
          />
        )}
        <Cpu className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span className="max-w-[210px] sm:max-w-none truncate whitespace-nowrap" data-testid="ai-model-short-name">
          {label}
        </span>
        <ChevronRight className="w-3 h-3 shrink-0" aria-hidden="true" />
      </button>
      {answer && (
        <span role="status" className="sr-only">
          {answer.lane === "platform"
            ? "Answered by Scholar AI"
            : answer.switched
              ? `Backup answered: ${modelShortLabel(answer.label)}`
              : `Answered by ${modelShortLabel(answer.label)}`}
        </span>
      )}
    </>
  );
}
