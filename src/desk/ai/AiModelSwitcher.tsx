import { useEffect, useState } from "react";
import { ChevronRight, Cpu } from "lucide-react";
import { lastAiAnswer, type LastAnswer } from "./liveAiStatus";
import { modelShortLabel } from "./aiRunState";
import { activeConnection } from "./modelChoices";
import type { KeyringEntry } from "./keyring";

/**
 * The model answering this workspace, and the way to change it.
 *
 * Changing the model is one account-wide setting, so the picker itself lives in AI
 * Access: this pill says what is running (including a backup) and links there, one
 * click from the model list. Four copies of a picker made every workspace header
 * look like it had its own model, which it never did.
 */
export function AiModelSwitcher({
  className = "",
  compact = false,
  onChangeModel,
  testId,
  fallbackLabel,
  connectedOverride,
}: {
  className?: string;
  /** Icon and state only, with no model name, for headers with no room. */
  compact?: boolean;
  /** Opens AI Access at this model. Receives the connection id, so the page can expand it. */
  onChangeModel?: (providerId?: string) => void;
  testId?: string;
  fallbackLabel?: string;
  connectedOverride?: boolean;
}) {
  const [active, setActive] = useState<KeyringEntry | undefined>();
  const [answer, setAnswer] = useState<LastAnswer | null>(lastAiAnswer.get());

  useEffect(() => lastAiAnswer.subscribe(setAnswer), []);

  useEffect(() => {
    activeConnection().then(setActive).catch(() => setActive(undefined));
  }, []);

  const isConnected = Boolean(active) || Boolean(connectedOverride);
  const provider = active?.via ?? active?.provider;
  const needsAttention = !isConnected;
  const runningOnBackup = Boolean(answer?.switched);
  const modelName = (e: { model: string; via?: string; provider: string }) =>
    e.model === "auto"
      ? answer?.label
        ? `Auto \u00b7 ${modelShortLabel(answer.label)}`
        : fallbackLabel || "Chosen per task"
      : e.model;
  const label = active ? modelName(active) : fallbackLabel || "No AI connected";

  return (
    <>
      <button
        type="button"
        data-testid={testId}
        onClick={() => onChangeModel?.(provider)}
        aria-label={`AI model: ${label}. Change it in AI Access.`}
        data-compact="true"
        title={`${active ? `Active model: ${modelName(active)} (${active.via ?? active.provider})` : isConnected ? `Active AI: ${label}` : "Connect an AI in AI Access"}${answer ? ` · ${answer.switched ? "Backup answered" : "Answered by"} ${answer.label}` : ""} · Change in AI Access`}
        className={`inline-flex items-center justify-center gap-1.5 h-8 min-w-8 px-2.5 py-1 rounded-full text-xs font-medium border border-[color:var(--border-subtle)] bg-[color:var(--surface-canvas)] text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)] cursor-pointer transition-colors ${className}`}
      >
        {/* Charcoal, like the rest of the pill: the icon names the engine (a cloud key, a
            runner on this device, or the server later), and one pip carries the state —
            amber when nothing is connected, ink when a backup had to answer. */}
        {(needsAttention || runningOnBackup) && (
          <span
            data-testid="ai-model-state-dot"
            aria-hidden="true"
            className={`w-1.5 h-1.5 shrink-0 rounded-full ${needsAttention ? "bg-[color:var(--state-warning)]" : "bg-[color:var(--text-primary)]"}`}
          />
        )}
        <Cpu className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        {!compact && (
          <span className="max-w-[140px] truncate sm:max-w-[180px]" data-testid="ai-model-short-name">
            {label}
          </span>
        )}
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
