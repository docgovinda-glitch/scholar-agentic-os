import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Cpu, RefreshCw } from "lucide-react";
import { lastAiAnswer, type LastAnswer } from "./liveAiStatus";
import { modelShortLabel } from "./aiRunState";
import { activeConnection, clearModelCache, fetchAllModelsFor, fetchLiveModels, recommendFor, selectModel, type ProviderModels, type WorkspaceId } from "./modelChoices";
import type { CuratedModel } from "../../platform/router/modelCuration";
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
  const [allModels, setAllModels] = useState<Record<string, CuratedModel[] | undefined>>({});
  const [allLoading, setAllLoading] = useState<Record<string, boolean>>({});
  const [answer, setAnswer] = useState<LastAnswer | null>(lastAiAnswer.get());
  const ref = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  // On small screens the workspace header clips absolutely-positioned children (overflow-hidden),
  // so the menu is positioned fixed within the viewport instead.
  const [menuPos, setMenuPos] = useState<{ left: number; top?: number; bottom?: number; width: number } | null>(null);

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next && window.innerWidth < 640 && btnRef.current) {
      const rect = btnRef.current.getBoundingClientRect();
      const vw = window.innerWidth;
      const width = Math.min(320, vw - 16);
      const left = Math.max(8, Math.min(rect.right - width, vw - width - 8));
      setMenuPos(direction === "up" ? { left, bottom: window.innerHeight - rect.top + 8, width } : { left, top: rect.bottom + 8, width });
    } else {
      setMenuPos(null);
    }
    if (!providers) void load(false);
  };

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

  /** "Show all N models": the connection's full verified list, beyond the curated picks. */
  async function loadAll(provider: string) {
    setAllLoading((s) => ({ ...s, [provider]: true }));
    try {
      const models = await fetchAllModelsFor(provider);
      setAllModels((s) => ({ ...s, [provider]: models }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load models.");
    } finally {
      setAllLoading((s) => ({ ...s, [provider]: false }));
    }
  }

  async function choose(provider: string, model: string) {
    const r = await selectModel(provider, model);
    if (!r.ok) { setError(r.error ?? "Could not save your choice."); return; }
    setActive(await activeConnection());
    setOpen(false);
  }

  const isConnected = Boolean(active) || Boolean(connectedOverride);
  const needsAttention = !isConnected;
  const runningOnBackup = Boolean(answer?.switched);
  const modelName = (e: { model: string; via?: string; provider: string }) =>
    e.model === "auto"
      ? answer?.label
        ? `Auto · ${modelShortLabel(answer.label)}`
        : fallbackLabel || "Chosen per task"
      : e.model;
  const label = active ? modelName(active) : fallbackLabel || "No AI connected";

  return (
    <div className={`relative ${className}`} ref={ref}>
      <button
        type="button"
        data-testid={testId}
        onClick={toggle}
        ref={btnRef}
        aria-expanded={open}
        aria-label={`AI model: ${label}`}
        data-compact="true"
        title={`${active ? `Active model: ${modelName(active)} (${active.via ?? active.provider})` : isConnected ? `Active AI: ${label}` : "Connect an AI in AI Access"}${answer ? ` · ${answer.switched ? "Backup answered" : "Answered by"} ${answer.label}` : ""}`}
        className="inline-flex items-center justify-center gap-1.5 h-8 min-w-8 px-2.5 py-1 rounded-full text-xs font-medium border border-[color:var(--border-subtle)] bg-[color:var(--surface-canvas)] text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)] cursor-pointer transition-colors"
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
        {compact ? (
          <span className="hidden 2xl:inline max-w-[90px] truncate" data-testid="ai-model-short-name">{label}</span>
        ) : workspace === "ask-scholar" ? (
          <span className="max-w-[140px] sm:max-w-[180px] truncate">{label}</span>
        ) : (
          <span className="hidden xl:inline max-w-[180px] 2xl:max-w-[220px] truncate">{label}</span>
        )}
        <ChevronDown className="w-3 h-3" aria-hidden="true" />
      </button>
      {answer && (
        <span role="status" className="sr-only">
          {answer.switched ? `Backup answered: ${modelShortLabel(answer.label)}` : `Answered by ${modelShortLabel(answer.label)}`}
        </span>
      )}
      {open && (
        <div
          style={menuPos ? { position: "fixed", left: menuPos.left, top: menuPos.top, bottom: menuPos.bottom, width: menuPos.width, maxHeight: "50vh" } : undefined}
          className={`${menuPos ? "" : "absolute right-0 "}${
            direction === "up" ? "bottom-full mb-2" : "top-full mt-2"
          } w-80 max-w-[calc(100vw-2rem)] max-h-[26rem] overflow-hidden flex flex-col rounded-2xl border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] shadow-xl z-[70]`}
        >
          <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-[color:var(--border-subtle)] shrink-0">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[color:var(--text-muted)]">AI Model</span>
            <button
              type="button"
              onClick={() => void load(true)}
              disabled={loading}
              aria-label="Refresh models"
              className="p-1 rounded-md text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)] disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto px-2.5 py-2 space-y-3 scholar-scrollbar">
            {error && <p role="alert" className="px-2 text-xs text-[color:var(--state-danger)]">{error}</p>}
            {loading && !providers && (
              <p className="px-2 py-2 text-xs text-[color:var(--text-muted)]" role="status">
                Loading the models your providers offer…
              </p>
            )}
            {providers && providers.length === 0 && (
              <p className="px-2 py-2 text-xs text-[color:var(--text-muted)]">
                No cloud provider is connected. Local models are chosen in AI Access.
              </p>
            )}
            {providers?.map((p) => {
              const { recommended, why } = recommendFor(workspace, p.models);
              const isAutoActive = (active?.via ?? active?.provider) === p.provider && active?.model === "auto";
              const fullList = allModels[p.provider];
              const freeList = fullList ?? (p.paid?.length ? (p.free ?? p.models.filter((m) => !p.paid!.some((q) => q.id === m.id))) : p.models);
              const paidList = fullList ? [] : (p.paid ?? []);
              const sections: Array<{ label: string | undefined; models: CuratedModel[] }> = paidList.length
                ? [{ label: "Free tier", models: freeList }, { label: "Pay-as-you-go", models: paidList }]
                : [{ label: undefined, models: freeList }];
              const shownCount = fullList?.length ?? (p.models?.length ?? 0);
              return (
                <div key={p.provider} className="space-y-1">
                  <p className="px-2 text-[11px] font-semibold uppercase tracking-wider text-[color:var(--text-muted)]">
                    {p.provider}
                  </p>
                  {p.error && <p className="px-2 text-xs text-[color:var(--state-danger)]">{p.error}</p>}
                  {sections.map((s, si) => (
                  <div key={s.label ?? "all"} className="space-y-0.5">
                    {s.label && (
                      <p className="px-2 pt-1.5 text-[10px] uppercase tracking-wider text-[color:var(--text-muted)]">{s.label}</p>
                    )}
                  <ul className="space-y-0.5">
                    {si === 0 && (
                    <li>
                      <button
                        type="button"
                        onClick={() => void choose(p.provider, "")}
                        aria-current={isAutoActive}
                        className={`w-full flex items-center justify-between gap-2 text-left px-2 py-1.5 rounded-lg text-xs hover:bg-[color:var(--surface-hover)] cursor-pointer transition-colors ${
                          isAutoActive ? "bg-[color:var(--surface-hover)] font-semibold text-[color:var(--text-primary)]" : "text-[color:var(--text-secondary)]"
                        }`}
                      >
                        <span className="truncate">Auto · Best for each task</span>
                        <span
                          className="whitespace-nowrap shrink-0 rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800 dark:text-emerald-300"
                          title="Auto maximises token availability and mission continuity: each task picks the model with the most remaining quota in your highest-priority tier."
                        >
                          Recommended
                        </span>
                        {!isAutoActive && <span className="text-[10px] text-[color:var(--text-muted)]">Auto is recommended</span>}
                        {isAutoActive && <Check className="w-3.5 h-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />}
                      </button>
                    </li>
                    )}
                    {s.models.map((m) => {
                      const isActive = (active?.via ?? active?.provider) === p.provider && active?.model === m.id;
                      return (
                        <li key={m.id}>
                          <button
                            type="button"
                            onClick={() => void choose(p.provider, m.id)}
                            aria-current={isActive}
                            className={`w-full flex items-center justify-between gap-2 text-left px-2 py-1.5 rounded-lg text-xs hover:bg-[color:var(--surface-hover)] cursor-pointer transition-colors ${
                              isActive ? "bg-[color:var(--surface-hover)] font-semibold text-[color:var(--text-primary)]" : "text-[color:var(--text-primary)]"
                            }`}
                          >
                            <span className="min-w-0 flex-1">
                              <span className="flex items-center gap-1.5">
                                <span className="truncate">{m.displayName ?? m.id}</span>
                                {recommended?.id === m.id && (
                                  <span className="whitespace-nowrap shrink-0 rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800 dark:text-emerald-300">
                                    Recommended
                                  </span>
                                )}
                                {m.badges[0] && (
                                  <span
                                    title={m.badges[0].evidence}
                                    className="whitespace-nowrap shrink-0 text-[10px] text-[color:var(--text-muted)]"
                                  >
                                    {m.badges[0].label}
                                  </span>
                                )}
                              </span>
                              {/* Why this model is the one for this workspace, said where the choice is
                                  made (a hover title alone is invisible on a phone). */}
                              {recommended?.id === m.id && why && (
                                <span className="mt-0.5 block text-[10px] leading-snug text-[color:var(--text-muted)]">
                                  Best for {why}
                                </span>
                              )}
                            </span>
                            {isActive && <Check className="w-3.5 h-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                  </div>
                  ))}
                  {!fullList && (p.totalListed ?? 0) > shownCount && (
                    <button
                      type="button"
                      onClick={() => void loadAll(p.provider)}
                      className="px-2 py-1 text-[11px] font-medium text-[color:var(--accent)] hover:underline cursor-pointer"
                    >
                      {allLoading[p.provider] ? "Loading…" : `Show all ${p.totalListed} models`}
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {onOpenAiAccess && (
            <div className="border-t border-[color:var(--border-subtle)] p-2 shrink-0 bg-[color:var(--surface-raised)]">
              <button
                type="button"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={() => {
                  setOpen(false);
                  onOpenAiAccess();
                }}
                className="w-full text-left px-2 py-1.5 rounded-lg text-xs font-medium text-[color:var(--accent)] hover:bg-[color:var(--surface-hover)] cursor-pointer transition-colors"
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
