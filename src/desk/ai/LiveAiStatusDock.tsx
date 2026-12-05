import { useEffect, useState } from "react";
import { BarChart3, X } from "lucide-react";
import { AiRunStatus } from "./AiRunStatus";
import { liveAiStatus } from "./liveAiStatus";
import type { AiRunState } from "./aiRunState";

const HIDE_AFTER_MS = 6000;
const GHOST = "inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] text-[color:var(--text-muted)] shadow-lg transition-colors hover:text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)] focus-visible:outline-2 focus-visible:outline-[color:var(--focus-ring)]";

/**
 * One status pill for whichever workspace AI step is running: the model answering, its phase,
 * live speed and Stop. A finished step clears itself after a few seconds; a failed one stays
 * until dismissed. Usage is one icon away, so the pill carries nothing else.
 */
export function LiveAiStatusDock() {
  const [state, setState] = useState<AiRunState>(liveAiStatus.get());
  useEffect(() => liveAiStatus.subscribe(setState), []);

  useEffect(() => {
    if (state.phase !== "done" && state.phase !== "cancelled") return;
    const t = setTimeout(() => liveAiStatus.dismiss(), HIDE_AFTER_MS);
    return () => clearTimeout(t);
  }, [state.phase]);

  if (state.phase === "idle") return null;
  const working = ["connecting", "streaming", "retrying", "switching", "handoff"].includes(state.phase);

  return (
    <div
      className="fixed bottom-[calc(env(safe-area-inset-bottom)+5rem)] left-4 z-40 flex items-start gap-1.5"
      aria-label="AI step status"
    >
      <AiRunStatus state={state} onCancel={working ? () => liveAiStatus.cancel() : undefined} />
      {!working && (
        <button type="button" onClick={() => liveAiStatus.dismiss()} aria-label="Dismiss AI status" title="Dismiss" className={GHOST}>
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      )}
      <button
        type="button"
        onClick={() => window.location.assign("/ai-access/usage")}
        aria-label="AI usage"
        title="AI usage"
        className={GHOST}
      >
        <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}
