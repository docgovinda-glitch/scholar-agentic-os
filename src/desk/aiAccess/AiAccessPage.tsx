import { Globe } from "lucide-react";
import { useMemo, useState, useEffect } from "react";
import { isUndersizedForProse } from "../../platform/router/taskAffinity";
import { routeDecision } from "./aiAccessApi";
import { LiveRouting, QuickStart, providerLabel } from "./AiAccessExtras";
import { getCloudProvider, providerAccessFacts, CLOUD_PROVIDERS } from "../../config/providerCatalog";
import { getLocalRunner, LOCAL_RUNNERS } from "../../config/localRunnerCatalog";
import {
  detectHardwareProfile,
  loadHardwareProfile,
  recommendLocalModel,
  saveHardwareProfile,
  type HardwareProfile,
} from "../../services/hardwareProfiler";
import ProviderDetail, { Chip } from "./ProviderDetail";
import { ConfidentialExclusions, FreeTierRecipes, GrantsPanel } from "./AiAccessGuides";
import { CONFIDENTIAL_PREF, privateTierPref, ROUTING_PREF } from "../../platform/router/privacyPolicy";
import LocalRunnerDetail from "./LocalRunnerDetail";
import ManualHardwareForm from "./ManualHardwareForm";
import { fetchLocalRunner } from "../../services/localNetworkFetch";
import { DEFAULT_OLLAMA_ENDPOINT, FALLBACK_OLLAMA_ENDPOINT } from "../../services/ollamaService";
import { canProbeUnprompted, setRunnerReach, useRunnerReach, type RunnerReach } from "../../services/localRunnerReachability";
import { useAiAccess } from "./useAiAccess";
import OnboardingProgress from "../setup/OnboardingProgress";
import {
} from "./aiAccessApi";
import CredentialResetNotice from "../security/CredentialResetNotice";

/**
 * AI Access — the single source of truth for a user's AI provider and model configuration.
 *
 * Modernized 4-tab architecture:
 * 1. Overview
 * 2. Providers (Merges Local, Free, and Pro)
 * 3. Premium (coming soon)
 * 4. Preferences (Merges Models and Settings)
 */

export type SectionId = "overview" | "providers" | "subscription" | "preferences";

export type AnySectionId = SectionId | "local" | "free" | "byok" | "premium" | "models" | "settings";

export function normalizeSectionId(sec?: string): SectionId {
  if (!sec) return "overview";
  if (sec === "overview") return "overview";
  if (sec === "providers" || sec === "local" || sec === "free" || sec === "byok") return "providers";
  if (sec === "subscription" || sec === "premium") return "subscription";
  if (sec === "preferences" || sec === "models" || sec === "settings") return "preferences";
  return "overview";
}

const SECTIONS: Array<{ id: SectionId; label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "providers", label: "Providers" },
  { id: "subscription", label: "Premium" },
  { id: "preferences", label: "Preferences" },
];

export default function AiAccessPage({
  onClose,
  mode = "manage",
  onContinue,
  onSkip,
  initialSection = "overview",
  section: controlledSection,
  onSectionChange,
}: {
  onClose?: () => void;
  mode?: "onboarding" | "manage";
  onContinue?: () => void;
  onSkip?: () => void;
  initialSection?: SectionId | AnySectionId;
  section?: SectionId | AnySectionId;
  onSectionChange?: (section: SectionId) => void;
}) {
  const access = useAiAccess();
  const headerConnected = access.connected.length;
  const [internalSection, setInternalSection] = useState<SectionId>(normalizeSectionId(initialSection));
  const activeSection = normalizeSectionId(controlledSection ?? internalSection);

  /** Name of the default model when it is too small for long-form synthesis, else null. */
  const [undersizedDefault, setUndersizedDefault] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    try {
      routeDecision("reasoning")
        .then((d) => {
          if (active) setUndersizedDefault(d.ok && d.choice.modelId && isUndersizedForProse(d.choice.modelId) ? d.choice.modelId : null);
        })
        .catch(() => {});
    } catch {
      /* routing preview unavailable; no warning */
    }
    return () => {
      active = false;
    };
  }, [access]);

  /** Provider id whose detail pane is open, or null for the section's list. */
  const [openProvider, setOpenProvider] = useState<string | null>(null);

  function go(next: SectionId) {
    if (onSectionChange) onSectionChange(next);
    else setInternalSection(next);
    setOpenProvider(null);
  }

  // Handle ESC key to close modal
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && openProvider && !e.defaultPrevented) {
        setOpenProvider(null);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [openProvider]);

  return (
    <div className="min-h-screen bg-[color:var(--surface-canvas)]">
      <header className="border-b border-[color:var(--border-subtle)]">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-5 py-4">
          <h1 className="text-base font-semibold tracking-tight text-[color:var(--text-primary)]">AI Access</h1>
          {mode === "onboarding" ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onSkip}
                className="rounded-[var(--radius-sm)] px-2.5 py-1.5 text-sm text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)] hover:text-[color:var(--text-primary)]"
              >
                Skip for now
              </button>
              {/* Continue stays available (every stage is skippable) but is the main, filled
                  action only once an AI is connected; before that it is a plain button. */}
              <button
                type="button"
                onClick={onContinue}
                className={
                  headerConnected > 0
                    ? "rounded-[var(--radius-md)] bg-[color:var(--accent-solid)] px-4 py-2 text-sm font-semibold text-[color:var(--text-inverse)] hover:bg-[color:var(--accent-hover)]"
                    : "rounded-[var(--radius-md)] border border-[color:var(--border-control)] px-4 py-2 text-sm font-medium text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)]"
                }
              >
                Continue
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="rounded-[var(--radius-sm)] px-2.5 py-1.5 text-sm text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)] hover:text-[color:var(--text-primary)]"
            >
              Close
            </button>
          )}
        </div>
        {mode === "onboarding" && (
          <div className="mx-auto max-w-5xl px-5 pb-3">
            <OnboardingProgress current="ai-setup" />
          </div>
        )}
      </header>

      {undersizedDefault && (
        <div role="alert" data-testid="undersized-default-warning" className="mx-auto mt-4 max-w-5xl rounded-[var(--radius-md)] border border-[color:var(--state-warning)] bg-[color:var(--state-warning-subtle)] px-4 py-3 text-xs text-[color:var(--text-primary)]">
          Your default model <strong>{undersizedDefault}</strong> is small or code-only. It can time out or stop mid-sentence on Deep Research, slide outlines and manuscript drafting. Connect a cloud key or a 7B+ model for those tasks.
        </div>
      )}

      <div className="mx-auto grid max-w-5xl grid-cols-[minmax(0,1fr)] gap-6 px-5 py-6 md:grid-cols-[13rem_minmax(0,1fr)]">
        {/* Decluttered sidebar: No subtitle text, 4 primary tabs, font-semibold & tracking-tight on active */}
        <nav aria-label="AI Access sections" className="md:sticky md:top-6 md:self-start">
          <ul className="flex gap-1 overflow-x-auto md:flex-col md:overflow-visible">
            {SECTIONS.map((s) => {
              const active = activeSection === s.id;
              return (
                <li key={s.id} className="shrink-0 md:shrink">
                  <button
                    type="button"
                    onClick={() => go(s.id)}
                    aria-current={active ? "page" : undefined}
                    aria-label={s.label}
                    className={`w-full whitespace-nowrap rounded-[var(--radius-sm)] px-3.5 py-2 text-left text-sm transition-colors md:whitespace-normal font-sans ${
                      active
                        ? "bg-[color:var(--accent-subtle)] font-semibold tracking-tight text-[color:var(--text-primary)]"
                        : "text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)] hover:text-[color:var(--text-primary)]"
                    }`}
                  >
                    {s.label}
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="min-w-0">
          <CredentialResetNotice className="mb-4" />
          {access.error && (
            <div
              role="alert"
              className="mb-4 flex items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[color:var(--state-warning)] bg-[color:var(--state-warning-subtle)] px-3 py-2 text-sm text-[color:var(--state-warning)]"
            >
              <span>
                Live status is unavailable ({access.error}). You can still browse providers; connecting needs the server.
              </span>
              <button
                type="button"
                onClick={() => void access.refresh()}
                disabled={access.loading}
                className="shrink-0 rounded-[var(--radius-sm)] border border-[color:var(--state-warning)] px-2.5 py-1 text-xs font-medium hover:bg-[color:var(--state-warning)] hover:text-white transition-colors cursor-pointer disabled:opacity-50"
              >
                {access.loading ? "Checking..." : "Retry"}
              </button>
            </div>
          )}

          {/* Unified slide-over modal for provider connection workflow */}
          {openProvider && (
            <div
              className="fixed inset-0 z-50 flex justify-end overflow-hidden bg-black/40 backdrop-blur-xs transition-opacity"
              role="dialog"
              aria-modal="true"
              aria-label="Provider setup"
              onClick={() => setOpenProvider(null)}
            >
              <div
                className="relative h-full w-full min-w-0 max-w-full sm:max-w-2xl overflow-y-auto overflow-x-hidden overscroll-contain border-l border-[color:var(--border-subtle)] bg-[color:var(--surface-canvas)] p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:p-6 shadow-2xl break-words"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center justify-between pb-3 mb-4 border-b border-[color:var(--border-subtle)]">
                  <button
                    type="button"
                    onClick={() => setOpenProvider(null)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] cursor-pointer"
                  >
                    ← Back to providers
                  </button>
                  <button
                    type="button"
                    onClick={() => setOpenProvider(null)}
                    className="rounded-full p-1.5 text-sm text-[color:var(--text-muted)] hover:bg-[color:var(--surface-hover)] hover:text-[color:var(--text-primary)] focus:outline-none cursor-pointer"
                    aria-label="Close setup modal"
                  >
                    ✕
                  </button>
                </div>
                <DetailPane access={access} providerId={openProvider} />
              </div>
            </div>
          )}

          <SectionPane access={access} section={activeSection} onOpen={setOpenProvider} onGo={go} />
        </div>
      </div>
    </div>
  );
}

/* ── Detail Pane (Unified Configuration Surface) ─────────────────────────── */

function DetailPane({
  access,
  providerId,
}: {
  access: ReturnType<typeof useAiAccess>;
  providerId: string;
}) {
  const runner = getLocalRunner(providerId);
  const spec = getCloudProvider(providerId);
  const view = [...access.local, ...access.cloud].find((p) => p.id === providerId) ?? null;

  if (!view) return <p className="text-sm text-[color:var(--text-secondary)]">That provider is no longer available.</p>;

  if (runner) {
    return (
      <LocalRunnerDetail
        view={view}
        runner={runner}
        savedEndpoint={access.settings.preferences[`${providerId}Endpoint`] ?? null}
        onConnect={(endpoint, model, count, makeDefault) =>
          access.connectLocal(providerId, endpoint, model, count, makeDefault)
        }
        onDisconnect={() => access.disconnect(providerId)}
        onSetModel={(m) => access.setModelFor(providerId, m)}
        onMakeDefault={() => access.setDefaultProvider(providerId)}
      />
    );
  }

  if (spec) {
    return (
      <ProviderDetail
        view={view}
        spec={spec}
        onConnect={({ apiKey, model, baseUrl, makeDefault, tier }) =>
          access.connectCloud({ providerId, apiKey, tier: tier ?? "byok", model, baseUrl, makeDefault })
        }
        onDisconnect={() => access.disconnect(providerId)}
        onSetModel={(m) => access.setModelFor(providerId, m)}
        onMakeDefault={() => access.setDefaultProvider(providerId)}
        privateTier={access.settings.preferences[privateTierPref(providerId)] === "true"}
        onPrivateTierChange={(v) => void access.setPreference(privateTierPref(providerId), v ? "true" : "false")}
      />
    );
  }

  return <p className="text-sm text-[color:var(--text-secondary)]">Unknown provider.</p>;
}

/* ── Section Switcher ────────────────────────────────────────────────────── */

function SectionPane({
  access,
  section,
  onOpen,
  onGo,
}: {
  access: ReturnType<typeof useAiAccess>;
  section: SectionId;
  onOpen: (id: string) => void;
  onGo: (s: SectionId) => void;
}) {
  switch (section) {
    case "overview":
      return <OverviewSection access={access} onGo={onGo} onOpen={onOpen} />;
    case "providers":
      return <ProvidersSection access={access} onOpen={onOpen} />;
    case "subscription":
      return <SubscriptionSection />;
    case "preferences":
      return <PreferencesSection access={access} onOpen={onOpen} />;
  }
}

/**
 * What a saved connection really is. A cloud key works from the server; a local runner is only a preference until
 * this browser has actually reached it, and the server can never reach it.
 */
function ConnectionBadge({ kind, reach }: { kind: "cloud" | "local"; reach: RunnerReach }) {
  const ok = kind === "cloud" || reach === "reachable";
  const label = kind === "cloud" ? "Connected" : reach === "reachable" ? "On this device" : reach === "unreachable" ? "Not reachable" : "Not checked";
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-semibold border whitespace-nowrap ${
        ok
          ? "border-[color:var(--state-success)] bg-[color:var(--state-success-subtle)] text-[color:var(--state-success)]"
          : "border-[color:var(--state-warning)] bg-[color:var(--state-warning-subtle)] text-[color:var(--state-warning)]"
      }`}
    >
      {label}
    </span>
  );
}

function SectionHeading({ title, blurb }: { title: string; blurb: string }) {
  return (
    <div className="mb-5 text-left">
      <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">{title}</h2>
      <p className="mt-1 text-xs text-slate-500 dark:text-neutral-400 max-w-2xl leading-relaxed">{blurb}</p>
    </div>
  );
}

/* ── 1. Overview Section ─────────────────────────────────────────────────── */

function OverviewSection({
  access,
  onGo,
  onOpen,
}: {
  access: ReturnType<typeof useAiAccess>;
  onGo: (s: SectionId) => void;
  onOpen: (id: string) => void;
}) {
  const runnerReach = useRunnerReach();
  const totalConnected = access.connected.length;
  const counts = useMemo(
    () => ({
      local: access.local.filter((p) => p.connected).length,
      byok: access.cloud.filter((p) => p.connected && p.tier === "byok").length,
    }),
    [access.cloud, access.local]
  );

  return (
    <div className="space-y-6 text-left">
      <SectionHeading
        title="Overview"
        blurb="Scholar picks the best available AI for each task from whatever you have connected — you never choose per request."
      />

      <div className="grid gap-3.5 sm:grid-cols-3">
        <button
          type="button"
          onClick={() => onGo("providers")}
          className="group rounded-2xl border border-slate-200/90 dark:border-neutral-800 bg-white dark:bg-neutral-900/90 p-4 sm:p-5 text-left transition-all hover:border-slate-300 dark:hover:border-neutral-700 hover:shadow-xs flex flex-col justify-between gap-3 shadow-2xs cursor-pointer h-full"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-bold text-slate-900 dark:text-white group-hover:text-slate-700 dark:group-hover:text-slate-200 transition-colors">
              Providers
            </span>
            <span
              className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 border ${
                totalConnected > 0
                  ? "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-400 border-emerald-200/80 dark:border-emerald-800/60"
                  : "bg-slate-100 dark:bg-neutral-800 text-slate-600 dark:text-neutral-400 border-slate-200 dark:border-neutral-700"
              }`}
            >
              {totalConnected > 0 ? `${totalConnected} connected` : "None yet"}
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-neutral-400 leading-normal">
            {counts.local} local, {counts.byok} cloud accounts
          </p>
        </button>

        <button
          type="button"
          onClick={() => onGo("subscription")}
          className="group rounded-2xl border border-slate-200/90 dark:border-neutral-800 bg-white dark:bg-neutral-900/90 p-4 sm:p-5 text-left transition-all hover:border-slate-300 dark:hover:border-neutral-700 hover:shadow-xs flex flex-col justify-between gap-3 shadow-2xs cursor-pointer h-full"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-bold text-slate-900 dark:text-white group-hover:text-slate-700 dark:group-hover:text-slate-200 transition-colors">
              Premium
            </span>
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 border bg-slate-100 dark:bg-neutral-800 text-slate-600 dark:text-neutral-400 border-slate-200 dark:border-neutral-700">
              Coming soon
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-neutral-400 leading-normal">
            Platform-managed AI
          </p>
        </button>

        <button
          type="button"
          onClick={() => onGo("preferences")}
          className="group rounded-2xl border border-slate-200/90 dark:border-neutral-800 bg-white dark:bg-neutral-900/90 p-4 sm:p-5 text-left transition-all hover:border-slate-300 dark:hover:border-neutral-700 hover:shadow-xs flex flex-col justify-between gap-3 shadow-2xs cursor-pointer h-full"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-bold text-slate-900 dark:text-white group-hover:text-slate-700 dark:group-hover:text-slate-200 transition-colors">
              Preferences
            </span>
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-100 dark:bg-neutral-800 text-slate-600 dark:text-neutral-400 border border-slate-200 dark:border-neutral-700 whitespace-nowrap shrink-0 capitalize">
              {access.connected.some((p) => p.id === access.settings.provider) ? providerLabel(access.settings.provider) : "Not set"}
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-neutral-400 leading-normal">
            {access.connected.some((p) => p.id === access.settings.provider) ? "Preferred AI, models & privacy" : "Connect an AI to choose a preferred one"}
          </p>
        </button>
      </div>

      {access.connected.length > 0 ? (
        <section className="pt-2">
          <div className="mb-3.5 flex items-center justify-between">
            <h3 className="text-sm font-bold tracking-tight text-slate-900 dark:text-white">
              Your connections
            </h3>
            <button
              type="button"
              onClick={() => onGo("providers")}
              className="text-xs font-semibold text-slate-600 dark:text-neutral-400 hover:text-slate-900 dark:hover:text-white flex items-center gap-1 transition-colors cursor-pointer group"
            >
              <span>Browse all providers</span>
              <span aria-hidden className="transition-transform group-hover:translate-x-0.5">→</span>
            </button>
          </div>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))] gap-3.5">
            {access.connected.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => onOpen(p.id)}
                className="group flex flex-wrap items-center justify-between gap-x-3.5 gap-y-2 rounded-2xl border border-slate-200/90 dark:border-neutral-800 bg-white dark:bg-neutral-900/90 p-3.5 sm:p-4 text-left transition-all hover:border-slate-300 dark:hover:border-neutral-700 hover:shadow-xs focus:outline-hidden cursor-pointer shadow-2xs"
              >
                <div className="flex items-center gap-3.5 min-w-0 flex-1">
                  <div
                    aria-hidden
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-100/90 dark:bg-neutral-800 border border-slate-200/70 dark:border-neutral-700/70 text-lg shadow-2xs transition-transform group-hover:scale-105"
                    style={p.spec?.color ? { color: p.spec.color } : undefined}
                  >
                    {p.icon}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="break-words text-sm font-bold text-slate-900 dark:text-white group-hover:text-slate-700 dark:group-hover:text-slate-200 transition-colors">
                        {p.name}
                      </span>
                      {p.isDefault && (
                        <span className="inline-flex items-center rounded-md px-1.5 py-0.25 text-xs font-bold uppercase tracking-wider bg-slate-100 dark:bg-neutral-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-neutral-700 shrink-0">
                          Default
                        </span>
                      )}
                    </div>
                    <span className="block truncate text-xs text-slate-500 dark:text-neutral-400 mt-0.5">
                      {p.selectedModel ? p.selectedModel : p.kind === "local" ? "Local Runner" : "Default model"}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0 ml-auto">
                  <ConnectionBadge kind={p.kind} reach={runnerReach(p.id)} />
                </div>
              </button>
            ))}
          </div>
          <div className="mt-5">
            <LiveRouting refreshKey={access.connected.map((p) => p.id).join(",")} privacy={access.settings.preferences.privacyPreference === "no-cloud" ? "no-cloud" : "any"} />
          </div>
        </section>
      ) : (
        access.loading ? (
          <p className="text-xs text-slate-500 dark:text-neutral-400" role="status">Checking your connections…</p>
        ) : (
        <>
          <QuickStart onOpen={onOpen} />
          <p className="text-xs text-slate-500 dark:text-neutral-400">
            <button type="button" onClick={() => onGo("providers")} className="underline cursor-pointer">
              Browse all providers
            </button>
            .
          </p>
        </>
        )
      )}

      <FreeTierRecipes onOpen={onOpen} />
      <GrantsPanel />
    </div>
  );
}

/* ── 2. Providers Section (Grid Component & Filter) ───────────────────────── */

function ProvidersSection({
  access,
  onOpen,
}: {
  access: ReturnType<typeof useAiAccess>;
  onOpen: (id: string) => void;
}) {
  const runnerReach = useRunnerReach();
  const [filter, setFilter] = useState<"all" | "free" | "local" | "cloud" | "connected">("all");
  const [query, setQuery] = useState("");

  const localItems = useMemo(() => {
    return LOCAL_RUNNERS.map((r) => {
      const isConnected = access.local.find((p) => p.id === r.id)?.connected ?? false;
      return {
        id: r.id,
        name: r.name,
        icon: r.icon,
        color: undefined,
        kind: "local" as const,
        connected: isConnected,
        tierBadge: "Local",
      };
    });
  }, [access.local]);

  const cloudItems = useMemo(() => {
    return CLOUD_PROVIDERS.map((s) => {
      const view = access.cloud.find((p) => p.id === s.id);
      const isConnected = view?.connected ?? false;
      const facts = providerAccessFacts(s);
      return {
        id: s.id,
        name: s.name,
        icon: s.icon,
        color: s.color,
        kind: "cloud" as const,
        connected: isConnected,
        tierBadge: facts.usableWithoutPaying ? "Free" : "Pro",
      };
    });
  }, [access.cloud]);

  const allItems = useMemo(() => {
    return [...localItems, ...cloudItems];
  }, [localItems, cloudItems]);

  const displayedItems = useMemo(() => {
    let items =
      filter === "local"
        ? localItems
        : filter === "cloud"
        ? cloudItems
        : filter === "free"
        ? [...cloudItems.filter((p) => p.tierBadge === "Free"), ...localItems]
        : filter === "connected"
        ? allItems.filter((p) => p.connected)
        : allItems;
    if (query.trim()) {
      const q = query.trim().toLowerCase();
      items = items.filter((p) => p.name.toLowerCase().includes(q));
    }
    return items;
  }, [filter, localItems, cloudItems, allItems, query]);

  // Hardware Profiler for Local Runners
  const [hardware, setHardware] = useState<HardwareProfile | null>(null);
  const [detecting, setDetecting] = useState(false);
  const [localDetected, setLocalDetected] = useState<{ runnerId: string; name: string; modelCount: number } | null>(null);

  useEffect(() => {
    void loadHardwareProfile().then(setHardware);
    let cancelled = false;
    async function checkLocal() {
      // Never probe on page load unless it should succeed: a blocked loopback request fills the console
      // with CORS errors nobody asked for. "Test connection" on the runner is the person's way in.
      if (!(await canProbeUnprompted("ollama"))) return;
      // The same loopback candidates and LNA fallback the Ollama diagnosis uses, so the
      // banner and "Test connection" never disagree about whether Ollama is there.
      for (const endpoint of [FALLBACK_OLLAMA_ENDPOINT, DEFAULT_OLLAMA_ENDPOINT]) {
        try {
          const res = await fetchLocalRunner(`${endpoint}/api/tags`, {}, 1500);
          if (!res.ok) continue;
          const data = await res.json();
          const count = Array.isArray(data?.models) ? data.models.length : 0;
          setRunnerReach("ollama", "reachable");
          if (!cancelled) setLocalDetected({ runnerId: "ollama", name: "Ollama", modelCount: count });
          return;
        } catch {
          /* Not active locally or CORS-restricted; try the next address. */
        }
      }
      setRunnerReach("ollama", "unreachable");
    }
    void checkLocal();
    return () => {
      cancelled = true;
    };
  }, []);

  async function detect() {
    setDetecting(true);
    try {
      const profile = await detectHardwareProfile();
      setHardware(profile);
      await saveHardwareProfile(profile);
    } finally {
      setDetecting(false);
    }
  }

  return (
    <div className="space-y-5">
      <SectionHeading
        title="Providers"
        blurb="Connect an AI that runs on your computer or a cloud provider you have a key for."
      />

      {/* Auto-detected Local Runner Banner */}
      {localDetected && (
        <button
          type="button"
          onClick={() => onOpen(localDetected.runnerId)}
          aria-label={`${localDetected.name} is running on this device. Configure local AI`}
          className="group w-full text-left flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/15 p-3.5 text-xs text-emerald-800 dark:text-emerald-300 shadow-sm cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-emerald-600"
        >
          <span className="flex items-center gap-2.5 min-w-0 flex-1">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse shrink-0" aria-hidden="true" />
            <span className="min-w-0">
              <span className="font-bold">{localDetected.name} is running on this device!</span>
              <span className="ml-1.5 opacity-80">({localDetected.modelCount} local model{localDetected.modelCount === 1 ? "" : "s"} ready)</span>
            </span>
          </span>
          <span
            aria-hidden="true"
            className="px-3 py-1.5 rounded-[var(--radius-sm)] bg-emerald-600 group-hover:bg-emerald-700 text-white font-semibold transition-colors shrink-0"
          >
            Configure Local AI →
          </span>
        </button>
      )}

      {/* Filter and Search Bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        {/* Segmented Pill Filter */}
        <div className="flex items-center gap-1 rounded-[var(--radius-md)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-inset)] p-1">
          <button
            type="button"
            onClick={() => setFilter("all")}
            className={`rounded-[var(--radius-sm)] px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
              filter === "all"
                ? "bg-[color:var(--surface-raised)] text-[color:var(--text-primary)] shadow-xs font-semibold"
                : "text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)]"
            }`}
          >
            All
          </button>
          <button
            type="button"
            onClick={() => setFilter("local")}
            className={`rounded-[var(--radius-sm)] px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
              filter === "local"
                ? "bg-[color:var(--surface-raised)] text-[color:var(--text-primary)] shadow-xs font-semibold"
                : "text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)]"
            }`}
          >
            Local Runners
          </button>
          <button
            type="button"
            onClick={() => setFilter("cloud")}
            className={`rounded-[var(--radius-sm)] px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
              filter === "cloud"
                ? "bg-[color:var(--surface-raised)] text-[color:var(--text-primary)] shadow-xs font-semibold"
                : "text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)]"
            }`}
          >
            Cloud Providers
          </button>
          {(["free", "connected"] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              title={f === "free" ? "Cloud providers with a free tier, plus local runners (always free)" : "Providers you have connected"}
              className={`rounded-[var(--radius-sm)] px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                filter === f
                  ? "bg-[color:var(--surface-raised)] text-[color:var(--text-primary)] shadow-xs font-semibold"
                  : "text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)]"
              }`}
            >
              {f === "free" ? "Free to start" : (access.loading ? "Connected" : `Connected (${allItems.filter((p) => p.connected).length})`)}
            </button>
          ))}
        </div>

        {/* Search input */}
        <div className="sm:w-64">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search ${allItems.length} providers…`}
            aria-label="Search providers"
            className="w-full rounded-[var(--radius-sm)] border border-[color:var(--border-control)] bg-[color:var(--surface-inset)] px-3 py-1.5 text-xs text-[color:var(--text-primary)] placeholder-[color:var(--text-muted)]"
          />
        </div>
      </div>

      {/* Responsive 3-column CSS Grid: ONLY Logo, Name, Tier Badge. No sentences! */}
      {displayedItems.length === 0 ? (
        <p className="text-sm text-[color:var(--text-muted)] py-6 text-center">
          No providers found matching “{query}”.
        </p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {displayedItems.map((provider) => {
            const isDefault = access.settings.provider === provider.id;
            return (
              <button
                key={provider.id}
                type="button"
                onClick={() => onOpen(provider.id)}
                className="group flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-[var(--radius-md)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] p-3.5 text-left transition-all hover:border-[color:var(--border-strong)] hover:shadow-2xs focus:outline-none focus:ring-2 focus:ring-[color:var(--accent-solid)] cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <span
                    aria-hidden
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--radius-sm)] bg-[color:var(--surface-canvas)] text-lg shadow-2xs"
                    style={provider.color ? { color: provider.color } : undefined}
                  >
                    {provider.icon}
                  </span>
                  <span className="min-w-0 break-words text-sm font-medium text-[color:var(--text-primary)] group-hover:text-[color:var(--accent-solid)] transition-colors">
                    {provider.name}
                  </span>
                </div>
                <div className="shrink-0 ml-auto flex items-center gap-1.5">
                  {isDefault && provider.connected && (provider.kind === "cloud" || runnerReach(provider.id) === "reachable") && (
                    <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold border border-amber-400/40 bg-amber-500/10 text-amber-600 dark:text-amber-400 shadow-2xs">
                      ★ Primary
                    </span>
                  )}
                  {provider.connected ? (
                    <ConnectionBadge kind={provider.kind} reach={runnerReach(provider.id)} />
                  ) : (
                    <span
                      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium border ${
                        provider.tierBadge === "Free"
                          ? "border-[color:var(--border-subtle)] bg-[color:var(--surface-inset)] text-[color:var(--text-secondary)]"
                          : provider.tierBadge === "Local"
                          ? "border-[color:var(--border-subtle)] bg-[color:var(--surface-inset)] text-[color:var(--text-secondary)]"
                          : "border-[color:var(--state-warning)] bg-[color:var(--state-warning-subtle)] text-[color:var(--state-warning)]"
                      }`}
                    >
                      {provider.tierBadge}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Hardware Profile & Manual Entry for Local Runners */}
      {(filter === "local" || filter === "all") && (
        <div className="mt-8 pt-6 border-t border-[color:var(--border-subtle)] space-y-4">
          <div className="rounded-[var(--radius-md)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] p-4">
            <h3 className="text-sm font-semibold text-[color:var(--text-primary)]">Your hardware</h3>
            <p className="mt-1 text-xs text-[color:var(--text-muted)]">
              Estimated from what your browser reports — not a guaranteed measurement.
            </p>
            {hardware ? (
              <div className="mt-3 space-y-2">
                <p className="text-xs text-[color:var(--text-secondary)]">
                  {hardware.os ?? "Unknown OS"} · {hardware.cpuCores ?? "?"} cores · {hardware.ramGb ?? "?"} GB RAM (
                  {hardware.detectionMethod === "manual" ? "your entry" : "browser estimate"})
                </p>
                {(() => {
                  const rec = recommendLocalModel(hardware);
                  return (
                    <div className="rounded-[var(--radius-sm)] bg-[color:var(--surface-canvas)] p-3 text-xs text-[color:var(--text-secondary)]">
                      <p className="font-medium text-[color:var(--text-primary)]">Recommended: {rec.sizeClass}</p>
                      <p className="mt-1">{rec.reasoning}</p>
                      {rec.warnings.map((w, i) => (
                        <p key={i} className="mt-1 text-[color:var(--state-warning)]">
                          {w}
                        </p>
                      ))}
                    </div>
                  );
                })()}
              </div>
            ) : (
              <p className="mt-2 text-sm text-[color:var(--text-muted)]">Not detected yet.</p>
            )}
            <button
              type="button"
              onClick={() => void detect()}
              disabled={detecting}
              className="mt-3 rounded-[var(--radius-sm)] border border-[color:var(--border-subtle)] px-3 py-1.5 text-xs font-medium text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)] disabled:opacity-60 cursor-pointer"
            >
              {detecting ? "Detecting…" : "Detect my hardware"}
            </button>
          </div>

          <ManualHardwareForm onSaved={() => void loadHardwareProfile().then(setHardware)} />
        </div>
      )}
    </div>
  );
}

/* ── 3. Premium (coming soon) ────────────────────────────────────────────── */

function SubscriptionSection() {
  return (
    <div className="space-y-4 text-left">
      <SectionHeading title="Premium" blurb="A platform-managed AI service is planned." />
      <section className="rounded-[var(--radius-md)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] p-5">
        <span className="inline-flex items-center rounded-full border border-[color:var(--border-subtle)] px-2.5 py-0.5 text-xs font-semibold text-[color:var(--text-secondary)]">
          Coming soon
        </span>
        <p className="mt-3 text-sm text-[color:var(--text-secondary)]">
          Premium is not available yet. Everything in Scholar Core works today with your own AI: connect a local model or your own API key in Providers.
        </p>
      </section>
    </div>
  );
}

/* ── 4. Preferences Section (Routing, Active Models, Privacy & Security) ── */

function PreferencesSection({
  access,
  onOpen,
}: {
  access: ReturnType<typeof useAiAccess>;
  onOpen: (id: string) => void;
}) {
  const connected = access.connected;
  const fallback = access.settings.preferences.fallbackProvider ?? "";
  const privacy = access.settings.preferences.privacyPreference ?? "any";
  const [showPrivacyTooltip, setShowPrivacyTooltip] = useState(false);

  return (
    <div className="space-y-6">
      <SectionHeading
        title="Preferences"
        blurb="Configure routing rules, active model choices, and privacy controls across your connected AI sources."
      />

      {/* 1. Routing Section */}
      <section className="rounded-[var(--radius-md)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] p-5 space-y-4">
        <div>
          <h3 className="text-sm font-semibold tracking-tight text-[color:var(--text-primary)]">Routing</h3>
          <p className="mt-0.5 text-xs text-[color:var(--text-muted)]">
            Define which connected provider Scholar prioritizes and which it falls back to when limits are reached.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="default-provider" className="block text-xs font-medium text-[color:var(--text-primary)] mb-1.5">
              Default provider
            </label>
            <select
              id="default-provider"
              value={access.settings.provider}
              onChange={(e) => void access.setDefaultProvider(e.target.value)}
              className="w-full rounded-[var(--radius-sm)] border border-[color:var(--border-control)] bg-[color:var(--surface-inset)] px-3 py-2 text-sm text-[color:var(--text-primary)]"
            >
              {connected.length === 0 && <option value={access.settings.provider}>Nothing connected yet</option>}
              {connected.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="fallback-provider" className="block text-xs font-medium text-[color:var(--text-primary)] mb-1.5">
              Fallback provider
            </label>
            <select
              id="fallback-provider"
              value={fallback}
              onChange={(e) => void access.setPreference("fallbackProvider", e.target.value)}
              className="w-full rounded-[var(--radius-sm)] border border-[color:var(--border-control)] bg-[color:var(--surface-inset)] px-3 py-2 text-sm text-[color:var(--text-primary)]"
            >
              <option value="">Let Scholar Core decide</option>
              {connected.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <label className="flex items-start gap-2 text-sm text-[color:var(--text-secondary)] cursor-pointer">
          <input
            type="checkbox"
            checked={access.settings.preferences[ROUTING_PREF] === "manual"}
            onChange={(e) => void access.setPreference(ROUTING_PREF, e.target.checked ? "manual" : "auto")}
            className="mt-0.5 rounded border-[color:var(--border-control)]"
          />
          <span>
            <span className="font-medium text-[color:var(--text-primary)]">Use my order exactly</span>
            <span className="mt-0.5 block text-xs text-[color:var(--text-muted)]">
              By default, quick tasks (chat, extraction, summaries) try your free high-allowance providers first, such as Groq, Z.ai, Cloudflare and OVHcloud, so your scarcer reasoning quota is kept for drafting and review.
              Turn this on to use your connections in the order you set for every task.
            </span>
          </span>
        </label>
      </section>

      {/* 2. Active Models Section */}
      <section className="rounded-[var(--radius-md)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] p-5 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold tracking-tight text-[color:var(--text-primary)]">Active Models</h3>
            <p className="mt-0.5 text-xs text-[color:var(--text-muted)]">
              Map specific models to each connected provider.
            </p>
          </div>
          {connected.some((p) => p.selectedModel && p.selectedModel !== "auto") && (
            <button
              type="button"
              onClick={() => void access.clearAllModels()}
              className="rounded-[var(--radius-sm)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-canvas)] px-2.5 py-1 text-xs font-medium text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)] cursor-pointer"
            >
              Let Scholar choose for all
            </button>
          )}
        </div>

        {connected.length === 0 ? (
          <p className="text-xs text-[color:var(--text-muted)] py-2">
            No providers connected yet. Connect a provider in the Providers tab to customize model mappings.
          </p>
        ) : (
          <ul className="space-y-2">
            {connected.map((p) => (
              <li
                key={p.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-sm)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-canvas)] p-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium text-[color:var(--text-primary)]">{p.name}</span>
                    {p.isDefault && <Chip tone="good">Default</Chip>}
                  </div>
                  <p className="mt-0.5 text-xs text-[color:var(--text-muted)]">
                    {p.selectedModel && p.selectedModel !== "auto" ? `Model: ${p.selectedModel} (used for every task)` : "Model: chosen for each task"}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {!p.isDefault && (
                    <button
                      type="button"
                      onClick={() => void access.setDefaultProvider(p.id)}
                      className="rounded-[var(--radius-sm)] border border-[color:var(--border-subtle)] px-2.5 py-1 text-xs font-medium text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)] cursor-pointer"
                    >
                      Make default
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onOpen(p.id)}
                    className="rounded-[var(--radius-sm)] border border-[color:var(--border-subtle)] px-2.5 py-1 text-xs font-medium text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)] cursor-pointer"
                  >
                    Change model
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Live routing: the router's actual choice per kind of task, not a fixed table */}
      <LiveRouting refreshKey={`${access.connected.map((p) => p.id).join(",")}|${access.settings.provider}|${fallback}`} privacy={privacy === "no-cloud" ? "no-cloud" : "any"} />

      {/* 3. Privacy & Security Section with Tooltip */}
      <section className="rounded-[var(--radius-md)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] p-5 space-y-3">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-semibold tracking-tight text-[color:var(--text-primary)]">Privacy & Security</h3>
          <div className="relative inline-block">
            <button
              type="button"
              className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-[color:var(--border-control)] bg-[color:var(--surface-inset)] text-xs font-bold text-[color:var(--text-muted)] hover:border-[color:var(--accent-solid)] hover:text-[color:var(--text-primary)] focus:outline-none cursor-help"
              aria-label="Learn more about encryption and privacy"
              onClick={() => setShowPrivacyTooltip((v) => !v)}
              onMouseEnter={() => setShowPrivacyTooltip(true)}
              onMouseLeave={() => setShowPrivacyTooltip(false)}
            >
              ?
            </button>
            {showPrivacyTooltip && (
              <div
                role="tooltip"
                className="absolute bottom-full left-0 mb-2 w-80 rounded-[var(--radius-md)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] p-3 text-xs text-[color:var(--text-secondary)] shadow-lg z-30 space-y-1.5"
              >
                <p className="font-semibold text-[color:var(--text-primary)]">Data Privacy & Key Encryption</p>
                <ul className="space-y-1 text-xs text-[color:var(--text-muted)] list-disc pl-3">
                  <li>Your API keys are saved to your account, each encrypted with its own key that is wrapped by a server-held master key, so they work on every device you sign in on. Each device keeps an encrypted copy in its browser storage. Removing a provider deletes its key from your account and, at their next sign-in, from your other devices.</li>
                  <li>When an AI step runs on Scholar Core&apos;s server (project agents, drafting, Ask Scholar and Deep Research), your key is sent over HTTPS in a request header for that request only, used in memory, and never logged or stored. Other requests never include it.</li>
                  <li>Local runners receive your text directly from this device; it never reaches Scholar Core&apos;s servers.</li>
                </ul>
              </div>
            )}
          </div>
        </div>

        <label className="flex items-start gap-2 text-sm text-[color:var(--text-secondary)] cursor-pointer">
          <input
            type="checkbox"
            checked={privacy === "no-cloud"}
            onChange={(e) => void access.setPreference("privacyPreference", e.target.checked ? "no-cloud" : "any")}
            className="mt-0.5 rounded border-[color:var(--border-control)]"
          />
          <span>
            <span className="font-medium text-[color:var(--text-primary)]">Local AI only</span> — Never send my writing to a cloud provider.
            <span className="mt-0.5 block text-xs text-[color:var(--text-muted)]">
              With this on, tasks that cannot run locally are refused rather than forwarded to cloud providers.
            </span>
          </span>
        </label>

        <label className="flex items-start gap-2 text-sm text-[color:var(--text-secondary)] cursor-pointer">
          <input
            type="checkbox"
            checked={access.settings.preferences[CONFIDENTIAL_PREF] === "true"}
            onChange={(e) => void access.setPreference(CONFIDENTIAL_PREF, e.target.checked ? "true" : "false")}
            className="mt-0.5 rounded border-[color:var(--border-control)]"
          />
          <span>
            <span className="font-medium text-[color:var(--text-primary)]">Confidential mode</span> — For unpublished thesis and manuscript text.
            <span className="mt-0.5 block text-xs text-[color:var(--text-muted)]">
              Only sends your writing to providers that do not train on prompts (or to keys you mark as paid / zero-retention), and to your own local or tunnelled runners.
              Free tiers that may train on prompts, such as Google AI Studio&apos;s free tier, Mistral Free and OpenAI&apos;s complimentary tokens, are skipped.
            </span>
          </span>
        </label>
        {access.settings.preferences[CONFIDENTIAL_PREF] === "true" && (
          <ConfidentialExclusions connectedIds={connected.map((p) => p.id)} preferences={access.settings.preferences} />
        )}
      </section>

      {/* 4. Live Web & Scholarly Search Grounding Section */}
      <section className="rounded-[var(--radius-md)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold tracking-tight text-[color:var(--text-primary)]">
              <Globe className="inline-block w-3.5 h-3.5 mr-1 align-[-2px]" aria-hidden="true" />Live Web Search Grounding
            </h3>
            <p className="mt-0.5 text-xs text-[color:var(--text-muted)]">
              Answers in Ask Scholar are based on the latest search results.
            </p>
          </div>
          <span className="text-xs font-mono text-sky-600 dark:text-sky-400 border border-sky-300 dark:border-sky-800/60 px-2 py-0.5 rounded-full bg-sky-50 dark:bg-sky-950/40">
            Always on
          </span>
        </div>

        <p className="text-xs text-[color:var(--text-secondary)] leading-relaxed" data-testid="live-grounding-always-on">
          Always on for Ask Scholar and the workspace chats: each answer starts from a fresh search of OpenAlex, Crossref and the web, and
          lists the sources it used. Drafting and other structured AI steps use your own sources instead.
        </p>
      </section>
    </div>
  );
}
