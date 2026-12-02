import { useEffect, useRef, useState } from "react";
import { ChevronDown, RefreshCw } from "lucide-react";
import { lastAiAnswer, type LastAnswer } from "./liveAiStatus";
import { activeConnection, clearModelCache, fetchLiveModels, recommendFor, selectModel, type ProviderModels, type WorkspaceId } from "./modelChoices";
import type { KeyringEntry } from "./keyring";

/**
 * Switch the AI model without leaving the workspace. The choice is the one
 * central AI Access setting, so it applies to all five workspaces. Models come
 * live from each connected provider; the recommended one is marked for this workspace.
 */
export function AiModelSwitcher({
  workspace,
  className = "",
  compact = false,
  direction = "down",
  onOpenAiAccess,
  testId,
  fallbackLabel,
  connectedOverride,
}: {
  workspace: WorkspaceId;
  className?: string;
  /** Dot and chevron only, with no model name or "answered by" text, for headers with no room. */
  compact?: boolean;
  direction?: "up" | "down";
  onOpenAiAccess?: () => void;
  testId?: string;
  fallbackLabel?: string;
  connectedOverride?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState<KeyringEntry | undefined>();
  const [providers, setProviders] = useState<ProviderModels[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [answer, setAnswer] = useState<LastAnswer | null>(lastAiAnswer.get());
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => lastAiAnswer.subscribe(setAnswer), []);

  useEffect(() => {
    activeConnection().then(setActive).catch(() => setActive(undefined));
  }, []);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  async function load(force: boolean) {
    setLoading(true);
    setError(null);
    try {
      if (force) clearModelCache();
      setProviders(await fetchLiveModels(force));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load models.");
    } finally {
      setLoading(false);
    }
  }

  async function choose(provider: string, model: string) {
    const r = await selectModel(provider, model);
    if (!r.ok) { setError(r.error ?? "Could not save your choice."); return; }
    setActive(await activeConnection());
    setOpen(false);
  }

  const isConnected = Boolean(active) || Boolean(connectedOverride);
  const modelName = (e: { model: string; via?: string; provider: string }) =>
    e.model === "auto"
      ? answer?.label
        ? `Auto · ${answer.label}`
        : fallbackLabel || "Chosen per task"
      : e.model;
  const label = active ? modelName(active) : fallbackLabel || "No AI connected";

  return (
    <div className={`relative ${className}`} ref={ref}>
      <button
        type="button"
        data-testid={testId}
        onClick={() => { setOpen((o) => !o); if (!providers) void load(false); }}
        aria-expanded={open}
        aria-label={`AI model: ${label}`}
        data-compact="true"
        title={`${active ? `Active model: ${modelName(active)} (${active.via ?? active.provider})` : isConnected ? `Active AI: ${label}` : "Connect an AI in AI Access"}${answer ? ` · ${answer.switched ? "Backup answered" : "Answered by"} ${answer.label}` : ""}`}
        className="inline-flex items-center justify-center gap-1.5 h-8 min-w-8 px-2 py-1 rounded-lg text-xs font-medium border border-[color:var(--border-subtle)] bg-[color:var(--surface-canvas)] text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)] cursor-pointer"
      >
        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${answer?.switched ? "bg-amber-500" : isConnected ? "bg-emerald-500" : "bg-amber-500"}`} aria-hidden="true" />
        {compact ? (
          <span className="hidden 2xl:inline max-w-[90px] truncate" data-testid="ai-model-short-name">{label}</span>
        ) : workspace === "ask-scholar" ? (
          <span className="max-w-[140px] sm:max-w-[180px] truncate">{label}</span>
        ) : (
          <span className="hidden xl:inline max-w-[180px] 2xl:max-w-[220px] truncate">{label}</span>
        )}
        <ChevronDown className="w-3 h-3" aria-hidden="true" />
      </button>
      {answer && !compact && (answer.switched || active?.model !== "auto") && (
        <span
          role="status"
          className={`ml-1.5 ${answer.switched ? "hidden xl:inline-block" : "hidden 2xl:inline-block"} max-w-[180px] truncate align-middle text-xs ${
            answer.switched ? "text-[color:var(--state-warning)] font-medium" : "text-[color:var(--text-muted)]"
          }`}
          title="Which model answered your last AI step"
        >
          {answer.switched ? "Backup · " : "Answered by "}
          {answer.label}
        </span>
      )}
      {open && (
        <div
          className={`absolute right-0 ${
            direction === "up" ? "bottom-full mb-2" : "top-full mt-2"
          } w-80 max-w-[calc(100vw-2rem)] max-h-96 overflow-y-auto p-3 rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] shadow-xl z-50 space-y-3`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-[color:var(--text-muted)]">AI model</span>
            <button type="button" onClick={() => void load(true)} disabled={loading} aria-label="Refresh models" className="p-1 rounded hover:bg-[color:var(--surface-hover)] disabled:opacity-50">
              <RefreshCw className={`w-3 h-3 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
            </button>
          </div>
          {error && <p role="alert" className="text-xs text-[color:var(--state-danger)]">{error}</p>}
          {loading && !providers && <p className="text-xs text-[color:var(--text-muted)]" role="status">Loading the models your providers offer…</p>}
          {providers && providers.length === 0 && <p className="text-xs text-[color:var(--text-muted)]">No cloud provider is connected. Local models are chosen in AI Access.</p>}
          {providers?.map((p) => {
            const { recommended, why, ranked } = recommendFor(workspace, p.models);
            return (
              <div key={p.provider}>
                <p className="text-xs font-semibold text-[color:var(--text-primary)] capitalize">{p.provider}</p>
                {p.error && <p className="text-xs text-[color:var(--state-danger)]">{p.error}</p>}
                <ul className="mt-1 space-y-0.5">
                  <li>
                    <button
                      type="button"
                      onClick={() => void choose(p.provider, "")}
                      aria-current={(active?.via ?? active?.provider) === p.provider && active?.model === "auto"}
                      className={`w-full text-left px-2 py-1.5 rounded-lg text-xs hover:bg-[color:var(--surface-hover)] ${(active?.via ?? active?.provider) === p.provider && active?.model === "auto" ? "bg-[color:var(--surface-hover)] font-semibold" : ""}`}
                    >
                      Let Scholar choose for each task
                      <span className="block text-[color:var(--text-muted)] font-normal">Fast models for quick answers, stronger ones for drafting and research</span>
                    </button>
                  </li>
                  {ranked.map((m) => {
                    const isActive = (active?.via ?? active?.provider) === p.provider && active?.model === m.id;
                    return (
                      <li key={m.id}>
                        <button
                          type="button"
                          onClick={() => void choose(p.provider, m.id)}
                          aria-current={isActive}
                          className={`w-full text-left px-2 py-1.5 rounded-lg text-xs hover:bg-[color:var(--surface-hover)] ${isActive ? "bg-[color:var(--surface-hover)] font-semibold" : ""}`}
                        >
                          <span>{m.displayName ?? m.id}</span>
                          {recommended?.id === m.id && (
                            <span className="ml-1.5 rounded bg-emerald-500/15 px-1 py-0.5 text-xs text-emerald-800 dark:text-emerald-300" title={`Suits ${why}`}>Recommended here</span>
                          )}
                          {m.badges.map((b) => <span key={b.id} title={b.evidence} className="ml-1 text-xs text-[color:var(--text-muted)]">{b.label}</span>)}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
          {onOpenAiAccess && (
            <div className="border-t border-[color:var(--border-subtle)] pt-2">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onOpenAiAccess();
                }}
                className="w-full text-left px-2 py-1.5 rounded-lg text-xs font-medium text-[color:var(--accent)] hover:bg-[color:var(--surface-hover)] cursor-pointer"
              >
                Manage AI Access &amp; backup keys →
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
