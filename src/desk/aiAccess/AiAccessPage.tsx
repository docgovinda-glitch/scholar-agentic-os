import { ArrowLeft, Check, ChevronRight, Copy, ExternalLink, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { isUndersizedForProse } from "@ai-router/taskAffinity";
import { claimReferralBonus, getMyCredits, requestPremiumUpgrade, routeDecision, type UserCreditsSummary } from "./aiAccessApi";
import { creditsAllowanceFor, formatCredits, liveCredits } from "../ai/liveCredits";
import { getSupabaseClient, isSupabaseConfigured } from "../../services/supabaseClient";
import { getCloudProvider } from "../../config/providerCatalog";
import { getLocalRunner } from "../../config/localRunnerCatalog";
import {
  detectHardwareProfile,
  loadHardwareProfile,
  recommendLocalModel,
  saveHardwareProfile,
  type HardwareProfile,
} from "../../services/hardwareProfiler";
import ProviderDetail, { Chip } from "./ProviderDetail";
import { ConfidentialExclusions } from "./AiAccessGuides";
import { CONFIDENTIAL_PREF, privateTierPref, ROUTING_PREF } from "@ai-router/privacyPolicy";
import { NEVER_SPEND_PREF, OFFLINE_SCAFFOLD_PREF } from "@ai-router/recoveryPrefs";
import { DEFAULT_TIER_ORDER, parseTierOrder, TIER_LABEL } from "@ai-router/tierCascade";
import LocalRunnerDetail from "./LocalRunnerDetail";
import ManualHardwareForm from "./ManualHardwareForm";
import { fetchLocalRunner } from "../../services/localNetworkFetch";
import { DEFAULT_OLLAMA_ENDPOINT, FALLBACK_OLLAMA_ENDPOINT } from "../../services/ollamaService";
import { canProbeUnprompted, setRunnerReach, useRunnerReach, type RunnerReach } from "../../services/localRunnerReachability";
import { useAiAccess } from "./useAiAccess";
import { UsageSection } from "./AiUsageSection";
import { OpenedWorkspaceProvider } from "./openedWorkspace";
import type { WorkspaceId } from "../ai/modelChoices";
import OnboardingProgress from "../setup/OnboardingProgress";
import CredentialResetNotice from "../security/CredentialResetNotice";

/**
 * AI Access — the single source of truth for a user's AI provider and model configuration.
 *
 * 3-tab architecture:
 * 1. Providers (Quick-Start + More Providers progressive disclosure)
 * 2. Premium (Credits & Khalti/eSewa upgrade requests)
 * 3. Preferences (Routing, Active Models, Privacy & Security)
 */

export type SectionId = "providers" | "subscription" | "preferences" | "usage";

export type AnySectionId = SectionId | "overview" | "local" | "free" | "byok" | "premium" | "models" | "settings";

export function normalizeSectionId(sec?: string): SectionId {
  if (!sec) return "providers";
  if (sec === "overview" || sec === "providers" || sec === "local" || sec === "free" || sec === "byok") return "providers";
  if (sec === "subscription" || sec === "premium") return "subscription";
  if (sec === "preferences" || sec === "models" || sec === "settings") return "preferences";
  if (sec === "usage") return "usage";
  return "providers";
}

const SECTIONS: Array<{ id: SectionId; label: string }> = [
  { id: "providers", label: "Providers" },
  { id: "subscription", label: "Premium" },
  { id: "preferences", label: "Preferences" },
  { id: "usage", label: "Usage" },
];

export default function AiAccessPage({
  onClose,
  mode = "manage",
  onContinue,
  onSkip,
  initialSection = "providers",
  section: controlledSection,
  onSectionChange,
  openedProvider,
  workspace,
  backLabel,
}: {
  onClose?: () => void;
  mode?: "onboarding" | "manage";
  onContinue?: () => void;
  onSkip?: () => void;
  initialSection?: SectionId | AnySectionId;
  section?: SectionId | AnySectionId;
  onSectionChange?: (section: SectionId) => void;
  /** Connection to expand on arrival, when a workspace header linked here for one model. */
  openedProvider?: string;
  /** The workspace that linked here, whose model recommendation is marked in the list. */
  workspace?: WorkspaceId;
  /** The workspace's own name: renders "Back to <name>" instead of a plain Close. */
  backLabel?: string;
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

  /** Provider id whose inline detail card is expanded, or null when collapsed. */
  const [openProvider, setOpenProvider] = useState<string | null>(openedProvider ?? null);

  function go(next: SectionId) {
    if (onSectionChange) onSectionChange(next);
    else setInternalSection(next);
    setOpenProvider(null);
  }

  function handleOpenProvider(id: string) {
    setOpenProvider(id);
    if (activeSection !== "providers") {
      if (onSectionChange) onSectionChange("providers");
      else setInternalSection("providers");
    }
  }

  function handleToggleProvider(id: string) {
    setOpenProvider((prev) => (prev === id ? null : id));
  }

  // Handle ESC key to collapse expanded provider card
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
    <OpenedWorkspaceProvider workspace={workspace}>
    <div className="min-h-screen bg-[color:var(--surface-canvas)]">
      <header className="bg-[color:var(--surface-canvas)]">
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
              {backLabel ? (
                <span className="inline-flex items-center gap-1">
                  <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                  Back to {backLabel}
                </span>
              ) : (
                "Close"
              )}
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
        <div role="alert" data-testid="undersized-default-warning" className="mx-auto mt-4 max-w-5xl rounded-[var(--radius-md)] border-0 bg-[color:var(--state-warning-subtle)] px-4 py-3 text-xs text-[color:var(--text-primary)]">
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
                        ? "bg-[color:var(--surface-raised)] shadow-[var(--shadow-sm)] font-semibold tracking-tight text-[color:var(--text-primary)]"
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
              className="mb-4 flex items-center justify-between gap-3 rounded-[var(--radius-md)] border-0 bg-[color:var(--state-warning-subtle)] px-3.5 py-2.5 text-sm text-[color:var(--state-warning)]"
            >
              <span>
                {access.error.toLowerCase().includes("fetch failed")
                  ? "Live status is currently unavailable. You can still browse providers; connecting requires the server."
                  : `Live status is unavailable (${access.error}). You can still browse providers; connecting needs the server.`}
              </span>
              <button
                type="button"
                onClick={() => void access.refresh()}
                disabled={access.loading}
                className="shrink-0 rounded-[var(--radius-sm)] border-0 bg-[color:var(--surface-raised)] px-2.5 py-1 text-xs font-medium text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)] transition-colors cursor-pointer disabled:opacity-50"
              >
                {access.loading ? "Checking..." : "Retry"}
              </button>
            </div>
          )}

          <SectionPane
            access={access}
            mode={mode}
            section={activeSection}
            expandedProviderId={openProvider}
            onOpen={handleOpenProvider}
            onToggleProvider={handleToggleProvider}
            onCloseProvider={() => setOpenProvider(null)}
          />
        </div>
      </div>
    </div>
    </OpenedWorkspaceProvider>
  );
}

/* ── Detail Pane (Unified Configuration Surface) ─────────────────────────── */

function DetailPane({
  access,
  providerId,
  onDone,
}: {
  access: ReturnType<typeof useAiAccess>;
  providerId: string;
  onDone?: () => void;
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
        onDone={onDone}
      />
    );
  }

  if (spec) {
    return (
      <ProviderDetail
        view={view}
        spec={spec}
        onConnect={async ({ apiKey, model, baseUrl, makeDefault, tier, cascadeTier }) => {
          const r = await access.connectCloud({ providerId, apiKey, tier: tier ?? "byok", model, baseUrl, makeDefault });
          // The tier chosen at key entry becomes the key's cascade tier (Preferences can change it later).
          if (r.ok && cascadeTier) await access.setPreference(`${providerId}Tier`, cascadeTier);
          return r;
        }}
        onDisconnect={() => access.disconnect(providerId)}
        onSetModel={(m) => access.setModelFor(providerId, m)}
        onMakeDefault={() => access.setDefaultProvider(providerId)}
        onDone={onDone}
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
  mode,
  section,
  expandedProviderId,
  onOpen,
  onToggleProvider,
  onCloseProvider,
}: {
  access: ReturnType<typeof useAiAccess>;
  mode: "onboarding" | "manage";
  section: SectionId;
  expandedProviderId: string | null;
  onOpen: (id: string) => void;
  onToggleProvider: (id: string) => void;
  onCloseProvider: () => void;
}) {
  switch (section) {
    case "providers":
      return (
        <ProvidersSection
          access={access}
          mode={mode}
          expandedProviderId={expandedProviderId}
          onOpen={onOpen}
          onToggleProvider={onToggleProvider}
          onCloseProvider={onCloseProvider}
        />
      );
    case "subscription":
      return <SubscriptionSection />;
    case "preferences":
      return <PreferencesSection access={access} />;
    case "usage":
      return <UsageSection />;
  }
}

function SectionHeading({ title, blurb }: { title: string; blurb: string }) {
  return (
    <div className="mb-5 text-left">
      <h2 className="text-xl font-semibold tracking-tight text-[color:var(--text-primary)]">{title}</h2>
      <p className="mt-1 text-xs text-[color:var(--text-secondary)] max-w-2xl leading-relaxed">{blurb}</p>
    </div>
  );
}

/* ── 1. Providers Section (Inline Progressive-Disclosure UI) ─────────────── */

interface CuratedProviderDef {
  id: string;
  kind: "cloud" | "local";
  subtitle?: string;
}

interface CuratedProviderItem {
  id: string;
  name: string;
  icon: string;
  color?: string;
  kind: "cloud" | "local";
  connected: boolean;
  subtitle: string;
}

const QUICK_START_PROVIDERS: readonly CuratedProviderDef[] = [
  { id: "gemini", kind: "cloud", subtitle: "Highest free quota • ~1,500 req/day & 1M context" },
  { id: "groq", kind: "cloud", subtitle: "200K free tokens/day • Ultra-fast LPU inference" },
  { id: "openai", kind: "cloud", subtitle: "GPT models • Strong reasoning & writing" },
  { id: "openrouter", kind: "cloud", subtitle: "25+ free models • 1 key for all" },
];

const MORE_PROVIDER_CATEGORIES: ReadonlyArray<{
  id: "more-free" | "paid-cloud" | "local-runners";
  label: string;
  preview: string;
  providers: readonly CuratedProviderDef[];
}> = [
  {
    id: "more-free",
    label: "More Free Prototyping Tiers",
    preview: "Cloudflare Workers AI, Hugging Face, NVIDIA NIM, Qwen",
    providers: [
      { id: "cloudflare", kind: "cloud", subtitle: "10,000 free Neurons/day • Open models" },
      { id: "huggingface", kind: "cloud" },
      { id: "nvidia", kind: "cloud" },
      { id: "qwen", kind: "cloud" },
    ],
  },
  {
    id: "paid-cloud",
    label: "High-Throughput Paid Cloud",
    preview: "Anthropic Claude, xAI (Grok), DeepSeek, Mistral AI & more",
    providers: [
      { id: "claude", kind: "cloud" },
      { id: "xai", kind: "cloud" },
      { id: "deepseek", kind: "cloud" },
      { id: "cerebras", kind: "cloud" },
      { id: "together", kind: "cloud" },
      { id: "fireworks", kind: "cloud" },
      { id: "deepinfra", kind: "cloud" },
      { id: "sambanova", kind: "cloud" },
      { id: "mistral", kind: "cloud" },
      { id: "moonshot", kind: "cloud" },
      { id: "perplexity", kind: "cloud" },
    ],
  },
  {
    id: "local-runners",
    label: "Local Model Runners",
    preview: "Ollama, LM Studio, llama.cpp server",
    providers: [
      { id: "ollama", kind: "local" },
      { id: "lmstudio", kind: "local" },
      { id: "llamacpp", kind: "local" },
    ],
  },
];

function resolveCuratedProvider(
  def: CuratedProviderDef,
  access: ReturnType<typeof useAiAccess>
): CuratedProviderItem | null {
  if (def.kind === "local") {
    const spec = getLocalRunner(def.id);
    if (!spec) return null;
    const connected = access.local.find((p) => p.id === spec.id)?.connected ?? false;
    return {
      id: spec.id,
      name: spec.name,
      icon: spec.icon,
      kind: "local",
      connected,
      subtitle: def.subtitle ?? spec.description,
    };
  }
  const spec = getCloudProvider(def.id);
  if (!spec) return null;
  const connected = access.cloud.find((p) => p.id === spec.id)?.connected ?? false;
  return {
    id: spec.id,
    name: spec.name,
    icon: spec.icon,
    color: spec.color,
    kind: "cloud",
    connected,
    subtitle: def.subtitle ?? spec.description,
  };
}

function ProviderStatusDot({
  item,
  reach,
}: {
  item: CuratedProviderItem;
  reach: RunnerReach;
}) {
  if (item.kind === "local") {
    if (reach === "reachable") {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[color:var(--state-success)] whitespace-nowrap">
          <span className="h-2 w-2 rounded-full bg-[color:var(--state-success)]" aria-hidden="true" />
          <span>{item.connected ? "Connected" : "Available"}</span>
        </span>
      );
    }
    if (reach === "unreachable") {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[color:var(--state-warning)] whitespace-nowrap">
          <span className="h-2 w-2 rounded-full bg-[color:var(--state-warning)]" aria-hidden="true" />
          <span>Not reachable</span>
        </span>
      );
    }
    if (item.connected) {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[color:var(--state-warning)] whitespace-nowrap">
          <span className="h-2 w-2 rounded-full bg-[color:var(--state-warning)]" aria-hidden="true" />
          <span>Not checked</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center" title="Not connected">
        <span className="h-2 w-2 rounded-full bg-[color:var(--border-strong)]" aria-hidden="true" />
        <span className="sr-only">Not connected</span>
      </span>
    );
  }

  if (item.connected) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[color:var(--state-success)] whitespace-nowrap">
        <span className="h-2 w-2 rounded-full bg-[color:var(--state-success)]" aria-hidden="true" />
        <span>Connected</span>
      </span>
    );
  }

  return (
    <span className="inline-flex items-center" title="Not connected">
      <span className="h-2 w-2 rounded-full bg-[color:var(--border-strong)]" aria-hidden="true" />
      <span className="sr-only">Not connected</span>
    </span>
  );
}

function ProviderCardGrid({
  items,
  access,
  expandedProviderId,
  runnerReach,
  onToggleProvider,
  onCloseProvider,
}: {
  items: CuratedProviderItem[];
  access: ReturnType<typeof useAiAccess>;
  expandedProviderId: string | null;
  runnerReach: (id: string) => RunnerReach;
  onToggleProvider: (id: string) => void;
  onCloseProvider: () => void;
}) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      {items.map((provider) => {
        const isExpanded = expandedProviderId === provider.id;
        if (isExpanded) {
          return (
            <div
              key={provider.id}
              data-testid={`expanded-provider-${provider.id}`}
              className="col-span-full rounded-[var(--radius-md)] border-0 bg-[color:var(--surface-raised)] p-5 shadow-[var(--shadow-md)] motion-safe:transition-all"
            >
              <DetailPane access={access} providerId={provider.id} onDone={onCloseProvider} />
            </div>
          );
        }

        return (
          <button
            key={provider.id}
            type="button"
            aria-expanded={false}
            onClick={() => onToggleProvider(provider.id)}
            className="group flex flex-col gap-2.5 rounded-[var(--radius-md)] border-0 bg-[color:var(--surface-raised)] shadow-[var(--shadow-sm)] p-4 text-left motion-safe:transition-all hover:bg-[color:var(--surface-hover)] hover:shadow-[var(--shadow-md)] focus:outline-none focus:ring-2 focus:ring-[color:var(--accent-solid)] cursor-pointer"
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <span
                  aria-hidden
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border-0 bg-[color:var(--surface-inset)] text-base leading-none"
                  style={provider.color ? { color: provider.color } : undefined}
                >
                  {provider.icon}
                </span>
                <span className="whitespace-nowrap text-sm font-semibold text-[color:var(--text-primary)] group-hover:text-[color:var(--accent-solid)] motion-safe:transition-colors">
                  {provider.name}
                </span>
              </div>
              <div className="shrink-0">
                <ProviderStatusDot item={provider} reach={runnerReach(provider.id)} />
              </div>
            </div>
            <p className="truncate text-xs text-[color:var(--text-secondary)]">
              {provider.subtitle}
            </p>
          </button>
        );
      })}
    </div>
  );
}

function FreeAiQuickStartWalkthrough({
  onOpen,
  connectedCount,
}: {
  onOpen: (id: string) => void;
  connectedCount: number;
}) {
  const gemini = getCloudProvider("gemini");
  const groq = getCloudProvider("groq");

  return (
    <section
      aria-label="Free AI in 60 seconds walkthrough"
      data-testid="free-ai-walkthrough"
      className="rounded-[var(--radius-md)] border-0 bg-[color:var(--surface-raised)] p-5 shadow-[var(--shadow-sm)] space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold tracking-tight text-[color:var(--text-primary)]">
            Free AI in 60 Seconds
          </h3>
          <p className="mt-0.5 text-xs text-[color:var(--text-secondary)]">
            Start with generous free cloud tiers — zero subscription markup, no credit card required.
          </p>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium ${
            connectedCount > 0
              ? "bg-[color:var(--state-success-subtle)] text-[color:var(--state-success)]"
              : "bg-[color:var(--accent-subtle)] text-[color:var(--accent)]"
          }`}
        >
          {connectedCount > 0 ? "AI connected — ready to continue" : "3-step quick start"}
        </span>
      </div>

      <ol className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <li className="rounded-[var(--radius-md)] border-0 bg-[color:var(--surface-inset)] p-3.5 space-y-2.5">
          <div className="flex items-center gap-2">
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[color:var(--accent-solid)] text-[11px] font-semibold text-[color:var(--text-inverse)]">
              1
            </span>
            <span className="text-xs font-semibold text-[color:var(--text-primary)]">
              Get a free API key
            </span>
          </div>
          <p className="text-xs leading-relaxed text-[color:var(--text-secondary)]">
            Google Gemini (~1,500 req/day) or Groq (200K tokens/day) both issue instant free keys.
          </p>
          <div className="flex flex-wrap gap-2 pt-0.5">
            {gemini && (
              <a
                href={gemini.getKeyUrl}
                target="_blank"
                rel="noreferrer noopener"
                className="inline-flex items-center gap-1 rounded-full bg-[color:var(--surface-raised)] px-2.5 py-1 text-[11px] font-semibold text-[color:var(--text-primary)] shadow-[var(--shadow-sm)] hover:bg-[color:var(--surface-hover)]"
              >
                <span>Gemini AI Studio</span>
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </a>
            )}
            {groq && (
              <a
                href={groq.getKeyUrl}
                target="_blank"
                rel="noreferrer noopener"
                className="inline-flex items-center gap-1 rounded-full bg-[color:var(--surface-raised)] px-2.5 py-1 text-[11px] font-semibold text-[color:var(--text-primary)] shadow-[var(--shadow-sm)] hover:bg-[color:var(--surface-hover)]"
              >
                <span>Groq Console</span>
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </a>
            )}
          </div>
        </li>

        <li className="rounded-[var(--radius-md)] border-0 bg-[color:var(--surface-inset)] p-3.5 space-y-2.5">
          <div className="flex items-center gap-2">
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[color:var(--accent-solid)] text-[11px] font-semibold text-[color:var(--text-inverse)]">
              2
            </span>
            <span className="text-xs font-semibold text-[color:var(--text-primary)]">
              Paste &amp; verify below
            </span>
          </div>
          <p className="text-xs leading-relaxed text-[color:var(--text-secondary)]">
            Open a provider card below, paste your key, and test it live in one click.
          </p>
          <div className="flex flex-wrap gap-2 pt-0.5">
            <button
              type="button"
              onClick={() => onOpen("gemini")}
              className="inline-flex items-center gap-1 rounded-full bg-[color:var(--accent-solid)] px-2.5 py-1 text-[11px] font-semibold text-[color:var(--text-inverse)] hover:bg-[color:var(--accent-hover)] cursor-pointer"
            >
              Connect Gemini
            </button>
            <button
              type="button"
              onClick={() => onOpen("groq")}
              className="inline-flex items-center gap-1 rounded-full bg-[color:var(--surface-raised)] px-2.5 py-1 text-[11px] font-semibold text-[color:var(--text-primary)] shadow-[var(--shadow-sm)] hover:bg-[color:var(--surface-hover)] cursor-pointer"
            >
              Connect Groq
            </button>
          </div>
        </li>

        <li className="rounded-[var(--radius-md)] border-0 bg-[color:var(--surface-inset)] p-3.5 space-y-2.5">
          <div className="flex items-center gap-2">
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[color:var(--accent-solid)] text-[11px] font-semibold text-[color:var(--text-inverse)]">
              3
            </span>
            <span className="text-xs font-semibold text-[color:var(--text-primary)]">
              Unlock your workspaces
            </span>
          </div>
          <p className="text-xs leading-relaxed text-[color:var(--text-secondary)]">
            Ask Scholar, Deep Research, Coursework, Journal Studio &amp; Gap Mapper unlock right away.
          </p>
        </li>
      </ol>
    </section>
  );
}

function ProvidersSection({
  access,
  mode,
  expandedProviderId,
  onOpen,
  onToggleProvider,
  onCloseProvider,
}: {
  access: ReturnType<typeof useAiAccess>;
  mode: "onboarding" | "manage";
  expandedProviderId: string | null;
  onOpen: (id: string) => void;
  onToggleProvider: (id: string) => void;
  onCloseProvider: () => void;
}) {
  const runnerReach = useRunnerReach();
  const [connectedOnly, setConnectedOnly] = useState(false);
  const [query, setQuery] = useState("");
  const [openCategories, setOpenCategories] = useState<Record<string, boolean>>({});
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    function handleShortcut(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === "/") {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    }
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, []);

  const quickStartItems = useMemo(
    () =>
      QUICK_START_PROVIDERS.map((d) => resolveCuratedProvider(d, access)).filter(
        (item): item is CuratedProviderItem => item !== null
      ),
    [access]
  );

  const categoryItems = useMemo(
    () =>
      MORE_PROVIDER_CATEGORIES.map((cat) => ({
        ...cat,
        items: cat.providers
          .map((d) => resolveCuratedProvider(d, access))
          .filter((item): item is CuratedProviderItem => item !== null),
      })),
    [access]
  );

  const allCuratedItems = useMemo(
    () => [...quickStartItems, ...categoryItems.flatMap((c) => c.items)],
    [quickStartItems, categoryItems]
  );

  const connectedCount = useMemo(
    () => allCuratedItems.filter((p) => p.connected).length,
    [allCuratedItems]
  );

  const normalizedQuery = query.trim().toLowerCase();
  const isSearching = normalizedQuery.length > 0;

  const filterItem = (item: CuratedProviderItem) => {
    if (connectedOnly && !item.connected) return false;
    if (isSearching) {
      return (
        item.name.toLowerCase().includes(normalizedQuery) ||
        item.subtitle.toLowerCase().includes(normalizedQuery) ||
        item.id.toLowerCase().includes(normalizedQuery)
      );
    }
    return true;
  };

  const visibleQuickStart = quickStartItems.filter(filterItem);
  const visibleCategories = categoryItems
    .map((cat) => ({
      ...cat,
      visibleItems: cat.items.filter(filterItem),
    }))
    .filter((cat) => (!isSearching && !connectedOnly) || cat.visibleItems.length > 0);

  const hasAnyVisible =
    visibleQuickStart.length > 0 || visibleCategories.some((c) => c.visibleItems.length > 0);

  function toggleCategory(id: string) {
    setOpenCategories((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  // Hardware Profiler for Local Runners
  const [hardware, setHardware] = useState<HardwareProfile | null>(null);
  const [detecting, setDetecting] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);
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
    <div className="space-y-6">
      <SectionHeading
        title="Providers"
        blurb="Connect an AI that runs on your computer or a cloud provider you have a key for."
      />

      {mode === "onboarding" && (
        <FreeAiQuickStartWalkthrough onOpen={onOpen} connectedCount={connectedCount} />
      )}

      {/* Auto-detected Local Runner Banner */}
      {localDetected && (
        <button
          type="button"
          onClick={() => onOpen(localDetected.runnerId)}
          aria-label={`${localDetected.name} is running on this device. Configure local AI`}
          className="group w-full text-left flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] hover:border-[color:var(--border-strong)] p-3.5 text-xs text-[color:var(--text-primary)] cursor-pointer transition-colors"
        >
          <span className="flex items-center gap-2.5 min-w-0 flex-1">
            <span className="w-2 h-2 rounded-full bg-[color:var(--state-success)] shrink-0" aria-hidden="true" />
            <span className="min-w-0">
              <span className="font-semibold">{localDetected.name} is running on this device</span>
              <span className="ml-1.5 text-[color:var(--text-secondary)]">({localDetected.modelCount} local model{localDetected.modelCount === 1 ? "" : "s"} ready)</span>
            </span>
          </span>
          <span
            aria-hidden="true"
            className="px-3 py-1.5 rounded-[var(--radius-sm)] bg-[color:var(--accent-solid)] group-hover:bg-[color:var(--accent-hover)] text-[color:var(--text-inverse)] font-semibold transition-colors shrink-0"
          >
            Configure Local AI →
          </span>
        </button>
      )}

      {/* Single Minimal Control Row: Search (left) + Connected Pill Toggle (right) */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 sm:max-w-md">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[color:var(--text-muted)]"
            aria-hidden="true"
          />
          <input
            ref={searchInputRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search 22 high-token providers..."
            aria-label="Search 22 high-token providers"
            className="w-full rounded-[var(--radius-md)] border border-[color:var(--border-control)] bg-[color:var(--surface-inset)] pl-9 pr-14 py-2 text-xs text-[color:var(--text-primary)] placeholder-[color:var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-[color:var(--accent-solid)]"
          />
          {!query && (
            <kbd
              aria-hidden="true"
              className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 rounded border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] px-1.5 py-0.5 font-sans text-[10px] font-medium text-[color:var(--text-muted)]"
            >
              ⌘ /
            </kbd>
          )}
        </div>

        <button
          type="button"
          aria-pressed={connectedOnly}
          onClick={() => setConnectedOnly((v) => !v)}
          className={`inline-flex items-center gap-2 self-start sm:self-auto rounded-full border px-3.5 py-1.5 text-xs font-medium motion-safe:transition-colors cursor-pointer whitespace-nowrap ${
            connectedOnly
              ? "border-[color:var(--state-success)] bg-[color:var(--state-success-subtle)] text-[color:var(--state-success)] font-semibold"
              : "border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] text-[color:var(--text-secondary)] hover:border-[color:var(--border-strong)] hover:text-[color:var(--text-primary)]"
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              connectedOnly || connectedCount > 0 ? "bg-[color:var(--state-success)]" : "bg-[color:var(--border-strong)]"
            }`}
            aria-hidden="true"
          />
          <span>{access.loading ? "Connected" : `Connected (${connectedCount})`}</span>
        </button>
      </div>

      {!hasAnyVisible ? (
        <div className="rounded-[var(--radius-md)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] py-10 px-4 text-center space-y-2">
          <p className="text-sm text-[color:var(--text-secondary)]">
            {isSearching
              ? `No providers found matching “${query}”.`
              : "No connected providers yet."}
          </p>
          <button
            type="button"
            onClick={() => {
              setQuery("");
              setConnectedOnly(false);
            }}
            className="text-xs font-medium text-[color:var(--accent-solid)] hover:underline cursor-pointer"
          >
            {isSearching && connectedOnly
              ? "Clear search & filter"
              : isSearching
              ? "Clear search"
              : "Show all 22 providers"}
          </button>
        </div>
      ) : (
        <>
          {/* Section 1: Quick-Start Free Cloud (Always Expanded — 2x2 Grid) */}
          {visibleQuickStart.length > 0 && (
            <section aria-labelledby="quick-start-heading">
              <h3
                id="quick-start-heading"
                className="mb-3 text-xs font-semibold uppercase tracking-wider text-[color:var(--text-muted)]"
              >
                Quick-Start Free Cloud
              </h3>
              <ProviderCardGrid
                items={visibleQuickStart}
                access={access}
                expandedProviderId={expandedProviderId}
                runnerReach={runnerReach}
                onToggleProvider={onToggleProvider}
                onCloseProvider={onCloseProvider}
              />
            </section>
          )}

          {/* Section 2: More Providers (Polished Progressive-Disclosure Accordion Card) */}
          {visibleCategories.length > 0 && (
            <section aria-labelledby="more-providers-heading" className="pt-2">
              <h3
                id="more-providers-heading"
                className="mb-3 text-xs font-semibold uppercase tracking-wider text-[color:var(--text-muted)]"
              >
                More Providers
              </h3>
              <div className="rounded-[var(--radius-md)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] divide-y divide-[color:var(--border-subtle)] overflow-hidden">
                {visibleCategories.map((cat) => {
                  const hasExpandedChild = cat.visibleItems.some((p) => p.id === expandedProviderId);
                  const isOpen =
                    isSearching ||
                    connectedOnly ||
                    hasExpandedChild ||
                    Boolean(openCategories[cat.id]);
                  const catConnected = cat.visibleItems.filter((p) => p.connected).length;

                  return (
                    <div key={cat.id}>
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() => toggleCategory(cat.id)}
                        className="w-full flex items-center justify-between gap-3 px-4 py-3.5 text-left hover:bg-[color:var(--surface-hover)]/60 motion-safe:transition-colors cursor-pointer"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-[color:var(--text-primary)]">
                              {cat.label}
                            </span>
                            <span className="inline-flex items-center rounded-full border border-[color:var(--border-subtle)] bg-[color:var(--surface-inset)] px-2 py-0.5 text-[11px] font-medium tabular-nums text-[color:var(--text-secondary)]">
                              {cat.visibleItems.length}
                            </span>
                            {catConnected > 0 && (
                              <span className="inline-flex items-center gap-1 rounded-full border border-[color:var(--state-success)] bg-[color:var(--state-success-subtle)] px-2 py-0.5 text-[11px] font-medium text-[color:var(--state-success)]">
                                <span className="h-1.5 w-1.5 rounded-full bg-[color:var(--state-success)]" aria-hidden="true" />
                                {catConnected} connected
                              </span>
                            )}
                          </div>
                          {!isOpen && (
                            <p className="mt-0.5 truncate text-xs text-[color:var(--text-muted)]">
                              {cat.preview}
                            </p>
                          )}
                        </div>
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[color:var(--text-muted)]">
                          <ChevronRight
                            className={`h-4 w-4 motion-safe:transition-transform ${
                              isOpen ? "rotate-90" : ""
                            }`}
                            aria-hidden="true"
                          />
                        </span>
                      </button>

                      {isOpen && (
                        <div className="border-t border-[color:var(--border-subtle)] bg-[color:var(--surface-canvas)]/60 p-4">
                          <ProviderCardGrid
                            items={cat.visibleItems}
                            access={access}
                            expandedProviderId={expandedProviderId}
                            runnerReach={runnerReach}
                            onToggleProvider={onToggleProvider}
                            onCloseProvider={onCloseProvider}
                          />

                          {/* Hardware Profile & Manual Entry inside Local Model Runners */}
                          {cat.id === "local-runners" && !isSearching && (
                            <div className="mt-5 pt-5 border-t border-[color:var(--border-subtle)] space-y-4">
                              <div className="rounded-[var(--radius-md)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] p-4">
                                <h4 className="text-sm font-semibold text-[color:var(--text-primary)]">Your hardware</h4>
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
                                      const models = rec.suggestedModels ?? [];
                                      return (
                                        <div className="rounded-[var(--radius-sm)] bg-[color:var(--surface-canvas)] p-3 text-xs text-[color:var(--text-secondary)] space-y-2.5">
                                          <div>
                                            <p className="font-medium text-[color:var(--text-primary)]">Recommended: {rec.sizeClass}</p>
                                            <p className="mt-1">{rec.reasoning}</p>
                                          </div>

                                          {models.length > 0 && (
                                            <div className="space-y-1.5 pt-1 border-t border-[color:var(--border-subtle)]">
                                              <p className="text-[11px] font-medium text-[color:var(--text-muted)]">
                                                Ready-to-run models for your RAM:
                                              </p>
                                              {models.map((m) => (
                                                <div
                                                  key={m.id}
                                                  className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] px-2.5 py-1.5"
                                                >
                                                  <div className="min-w-0">
                                                    <span className="font-medium text-[color:var(--text-primary)]">{m.label}</span>
                                                    <span className="ml-1.5 text-[11px] text-[color:var(--text-muted)]">({m.sizeHint})</span>
                                                  </div>
                                                  <div className="flex items-center gap-1.5">
                                                    <code className="rounded bg-[color:var(--surface-inset)] px-1.5 py-0.5 font-mono text-[11px] text-[color:var(--text-primary)]">
                                                      {m.command}
                                                    </code>
                                                    <button
                                                      type="button"
                                                      onClick={() => {
                                                        void navigator.clipboard?.writeText(m.command);
                                                        setCopiedCmd(m.command);
                                                        setTimeout(() => setCopiedCmd((prev) => (prev === m.command ? null : prev)), 2000);
                                                      }}
                                                      aria-label={`Copy ${m.command}`}
                                                      className="inline-flex items-center gap-1 rounded border border-[color:var(--border-subtle)] px-2 py-0.5 text-[11px] font-medium text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)] cursor-pointer"
                                                    >
                                                      {copiedCmd === m.command ? (
                                                        <>
                                                          <Check className="h-3 w-3 text-[color:var(--state-success)]" aria-hidden="true" />
                                                          <span>Copied</span>
                                                        </>
                                                      ) : (
                                                        <>
                                                          <Copy className="h-3 w-3" aria-hidden="true" />
                                                          <span>Copy</span>
                                                        </>
                                                      )}
                                                    </button>
                                                  </div>
                                                </div>
                                              ))}
                                            </div>
                                          )}

                                          {rec.warnings.map((w, i) => (
                                            <p key={i} className="text-[color:var(--state-warning)]">
                                              {w}
                                            </p>
                                          ))}

                                          {hardware.detectedRuntimes.length === 0 && (
                                            <div className="flex flex-wrap items-center gap-2 pt-0.5">
                                              <a
                                                href="https://ollama.com/download"
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="inline-flex items-center gap-1 rounded-[var(--radius-sm)] bg-[color:var(--accent-solid)] px-2.5 py-1 text-[11px] font-medium text-[color:var(--text-inverse)] hover:bg-[color:var(--accent-hover)]"
                                              >
                                                <span>Install Ollama</span>
                                                <ExternalLink className="h-3 w-3" aria-hidden="true" />
                                              </a>
                                              <button
                                                type="button"
                                                onClick={() => void detect()}
                                                disabled={detecting}
                                                className="rounded-[var(--radius-sm)] border border-[color:var(--border-subtle)] px-2.5 py-1 text-[11px] font-medium text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)] disabled:opacity-60 cursor-pointer"
                                              >
                                                {detecting ? "Checking…" : "Re-check"}
                                              </button>
                                            </div>
                                          )}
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
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}

/* ── 3. Credits & Premium ────────────────────────────────────────────────── */

function SubscriptionSection() {
  const [credits, setCredits] = useState<UserCreditsSummary | null>(null);
  const [userEmail, setUserEmail] = useState<string>("");
  const [paymentMethod, setPaymentMethod] = useState<"khalti" | "esewa">("khalti");
  const [channel, setChannel] = useState<"whatsapp" | "viber">("whatsapp");
  const [submitted, setSubmitted] = useState(false);
  const [copied, setCopied] = useState(false);
  const [inviteCopied, setInviteCopied] = useState(false);
  const [referralNotice, setReferralNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getMyCredits()
      .then((data) => {
        setCredits(data);
        liveCredits.set(data);
        try {
          const refBy = localStorage.getItem("scholar_ref_by");
          if (refBy && refBy !== data.referralCode) {
            localStorage.removeItem("scholar_ref_by");
            claimReferralBonus(refBy)
              .then((res) => {
                if (res.claimed) {
                  setReferralNotice(`Referral bonus applied: +${res.bonusCredits.toLocaleString()} Credits added to your account!`);
                  getMyCredits()
                    .then((updated) => {
                      setCredits(updated);
                      liveCredits.set(updated);
                    })
                    .catch(() => {});
                }
              })
              .catch(() => {});
          }
        } catch {
          // ignore storage errors
        }
      })
      .catch(() => {});
    if (isSupabaseConfigured()) {
      getSupabaseClient()
        .auth.getUser()
        .then(({ data }) => {
          if (data.user?.email) setUserEmail(data.user.email);
        })
        .catch(() => {});
    }
  }, []);

  const resetDate = credits?.nextPoolResetAt ? new Date(credits.nextPoolResetAt).toLocaleDateString() : "next month";
  const rawPhone =
    (channel === "whatsapp" ? credits?.contact?.whatsapp : credits?.contact?.viber) ?? "";
  const digits = rawPhone.replace(/\D/g, "");
  const messageText = `Hi, I want to upgrade to Scholar Premium ($1/week - 2,000,000 Credits/week). Account: ${userEmail || "my Scholar account"}. Payment method: ${paymentMethod === "khalti" ? "Khalti" : "eSewa"}. Please send me the QR code.`;

  function buildChatUrl(): string | null {
    if (!digits) return null;
    if (channel === "whatsapp") {
      return `https://wa.me/${digits}?text=${encodeURIComponent(messageText)}`;
    }
    return `viber://chat?number=%2B${digits}`;
  }

  async function handleRequestPremium() {
    setBusy(true);
    try {
      await requestPremiumUpgrade(paymentMethod, channel).catch(() => {});
      setSubmitted(true);
      const url = buildChatUrl();
      if (url) window.open(url, "_blank", "noopener,noreferrer");
    } finally {
      setBusy(false);
    }
  }

  function handleCopy() {
    navigator.clipboard.writeText(messageText).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }).catch(() => {});
  }

  return (
    <div className="space-y-4 text-left">
      <SectionHeading title="Credits & Premium" blurb="Use Scholar Credits out of the box, connect your own API key (BYOK) in Providers, or upgrade to Premium." />
      {credits && (() => {
        const allowance = creditsAllowanceFor(credits);
        const used = Math.max(0, allowance - credits.creditsBalance);
        const pctLeft = allowance > 0 ? Math.min(100, Math.max(0, Math.round((credits.creditsBalance / allowance) * 100))) : 0;
        const barTone =
          credits.status !== "active" || pctLeft < 10
            ? "bg-[color:var(--state-warning)]"
            : "bg-[color:var(--state-success)]";
        return (
          <section className="rounded-[var(--radius-md)] border-0 bg-[color:var(--surface-raised)] shadow-[var(--shadow-sm)] p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs uppercase tracking-wide text-[color:var(--text-muted)]">
                  Scholar AI · {credits.tier === "premium" ? "Premium Plan ($1/week)" : "Free Demo Plan"}
                </p>
                <p className="mt-1 text-2xl font-semibold text-[color:var(--text-primary)] tabular-nums">
                  {formatCredits(credits.creditsBalance)}{" "}
                  <span className="text-sm font-normal text-[color:var(--text-secondary)]">
                    / {formatCredits(allowance)} Credits left
                  </span>
                </p>
              </div>
              <span className="inline-flex items-center rounded-full border border-[color:var(--border-subtle)] px-2.5 py-0.5 text-xs font-semibold text-[color:var(--text-secondary)]">
                {credits.status === "queued" ? `Queued #${credits.queuePosition ?? 1}` : credits.status}
              </span>
            </div>

            <div className="space-y-1.5">
              <div className="h-2 w-full overflow-hidden rounded-full bg-[color:var(--surface-inset)]">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${barTone}`}
                  style={{ width: `${pctLeft}%` }}
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[color:var(--text-muted)] tabular-nums">
                <span>{formatCredits(used)} Credits used</span>
                <span>{pctLeft}% remaining</span>
              </div>
            </div>

            {credits.status === "queued" && (
              <p className="text-sm text-[color:var(--text-secondary)]">
                Free demo credits for this month are full. You are #{credits.queuePosition ?? 1} in the queue for the next reset on {resetDate} — or connect your own API key in Providers to start immediately.
              </p>
            )}
            {credits.tier === "premium" && (
              <p className="text-xs text-[color:var(--text-secondary)]">
                Weekly pass: {credits.weeklyCreditsLimit.toLocaleString()} Credits for 7 days.
                {credits.periodResetAt ? ` Auto-expires ${new Date(credits.periodResetAt).toLocaleDateString()}.` : ""}
              </p>
            )}
          </section>
        );
      })()}

      <section className="rounded-[var(--radius-md)] border-0 bg-[color:var(--surface-raised)] shadow-[var(--shadow-sm)] p-5 space-y-4">
        <div>
          <p className="text-sm font-semibold text-[color:var(--text-primary)]">Upgrade to Premium ($1/week — 2,000,000 Credits/week)</p>
          <p className="mt-1 text-xs text-[color:var(--text-secondary)]">
            Choose Khalti or eSewa and message us on WhatsApp or Viber. We will send you the QR code and activate Premium right after payment.
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <p className="text-xs font-medium text-[color:var(--text-secondary)]">1. Payment method</p>
            <div className="mt-1.5 flex gap-2">
              {(["khalti", "esewa"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setPaymentMethod(m)}
                  className={`flex-1 rounded-[var(--radius-sm)] border px-3 py-1.5 text-xs font-medium ${
                    paymentMethod === m
                      ? "border-[color:var(--accent)] bg-[color:var(--accent-subtle)] text-[color:var(--text-primary)]"
                      : "border-[color:var(--border-subtle)] text-[color:var(--text-secondary)]"
                  }`}
                >
                  {m === "khalti" ? "Khalti" : "eSewa"}
                </button>
              ))}
            </div>
          </div>

          <div>
            <p className="text-xs font-medium text-[color:var(--text-secondary)]">2. Receive QR via</p>
            <div className="mt-1.5 flex gap-2">
              {(["whatsapp", "viber"] as const).map((ch) => (
                <button
                  key={ch}
                  type="button"
                  onClick={() => setChannel(ch)}
                  className={`flex-1 rounded-[var(--radius-sm)] border px-3 py-1.5 text-xs font-medium ${
                    channel === ch
                      ? "border-[color:var(--accent)] bg-[color:var(--accent-subtle)] text-[color:var(--text-primary)]"
                      : "border-[color:var(--border-subtle)] text-[color:var(--text-secondary)]"
                  }`}
                >
                  {ch === "whatsapp" ? "WhatsApp" : "Viber"}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleRequestPremium}
            disabled={busy}
            className="rounded-[var(--radius-sm)] bg-[color:var(--accent-solid)] px-4 py-2 text-xs font-medium text-[color:var(--text-inverse)] disabled:opacity-50"
          >
            {busy ? "Opening…" : `Request QR via ${channel === "whatsapp" ? "WhatsApp" : "Viber"}`}
          </button>
          <button
            type="button"
            onClick={handleCopy}
            className="rounded-[var(--radius-sm)] border border-[color:var(--border-subtle)] px-3 py-2 text-xs font-medium text-[color:var(--text-secondary)]"
          >
            {copied ? "Copied message" : "Copy message"}
          </button>
        </div>

        {submitted && (
          <p role="status" className="text-xs text-[color:var(--text-secondary)]">
            Request logged! {digits ? `Send the message in ${channel === "whatsapp" ? "WhatsApp" : "Viber"} to receive your ${paymentMethod === "khalti" ? "Khalti" : "eSewa"} QR.` : "Admin contact number is not configured yet — copy the message above and send it to the admin."}
          </p>
        )}
      </section>

      {credits?.referralCode && (
        <section className="rounded-[var(--radius-md)] border-0 bg-[color:var(--surface-raised)] shadow-[var(--shadow-sm)] p-5 space-y-3">
          <div>
            <p className="text-sm font-semibold text-[color:var(--text-primary)]">Invite Classmates — Both Get +50,000 Bonus Credits</p>
            <p className="mt-1 text-xs text-[color:var(--text-secondary)]">
              Share your personal invite link. When a friend signs up and opens Credits &amp; Premium, both of you receive +50,000 Bonus Credits automatically.
            </p>
          </div>
          {referralNotice && (
            <p role="status" className="rounded-[var(--radius-sm)] bg-[color:var(--state-success-subtle)] px-3 py-2 text-xs font-medium text-[color:var(--state-success)]">
              {referralNotice}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const inviteUrl = `https://askscholar.net/?ref=${encodeURIComponent(credits.referralCode!)}`;
                navigator.clipboard
                  .writeText(inviteUrl)
                  .then(() => {
                    setInviteCopied(true);
                    setTimeout(() => setInviteCopied(false), 2000);
                  })
                  .catch(() => {});
              }}
              className="rounded-[var(--radius-sm)] border border-[color:var(--border-subtle)] px-3 py-2 text-xs font-medium text-[color:var(--text-primary)]"
            >
              {inviteCopied ? "Invite link copied!" : "Copy Invite Link"}
            </button>
            <a
              href={`https://wa.me/?text=${encodeURIComponent(
                `Check out Ask Scholar — AI academic research & verified citation checker (100,000 free credits + 50,000 bonus credits with my invite): https://askscholar.net/?ref=${credits.referralCode}`
              )}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center rounded-[var(--radius-sm)] bg-[color:var(--accent-solid)] px-3.5 py-2 text-xs font-medium text-[color:var(--text-inverse)]"
            >
              Share on WhatsApp
            </a>
          </div>
        </section>
      )}
    </div>
  );
}

/* ── 4. Preferences Section (Routing, Connections, Privacy & Security) ── */

function PreferencesSection({
  access,
}: {
  access: ReturnType<typeof useAiAccess>;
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
      <section className="rounded-[var(--radius-md)] border-0 bg-[color:var(--surface-raised)] shadow-[var(--shadow-sm)] p-5 space-y-4">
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
              <option value="">Let Ask Scholar decide</option>
              {connected.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex items-start gap-2.5 text-sm text-[color:var(--text-secondary)]">
          <input
            id="pref-use-my-order"
            type="checkbox"
            checked={access.settings.preferences[ROUTING_PREF] === "manual"}
            aria-describedby="pref-use-my-order-desc"
            onChange={(e) => void access.setPreference(ROUTING_PREF, e.target.checked ? "manual" : "auto")}
            className="mt-1 rounded cursor-pointer"
          />
          <div>
            <label htmlFor="pref-use-my-order" className="font-medium text-[color:var(--text-primary)] cursor-pointer">
              Use my order exactly
            </label>
            <p id="pref-use-my-order-desc" className="mt-0.5 text-xs text-[color:var(--text-muted)]">
              By default, quick tasks (chat, extraction, summaries) try your free high-allowance providers first, such as Groq, Z.ai, Cloudflare and OVHcloud, so your scarcer reasoning quota is kept for drafting and review.
              Turn this on to use your connections in the order you set for every task.
            </p>
          </div>
        </div>
      </section>

      <TierCascadeCard access={access} />
      <RecoveryPrefsCard access={access} />

      {/* 2. Connections Section (status only — model and tier are set on each provider's card) */}
      <section className="rounded-[var(--radius-md)] border-0 bg-[color:var(--surface-raised)] shadow-[var(--shadow-sm)] p-5 space-y-3">
        <div>
          <h3 className="text-sm font-semibold tracking-tight text-[color:var(--text-primary)]">Connections</h3>
          <p className="mt-0.5 text-xs text-[color:var(--text-muted)]">
            The model each connection uses. Change it on the provider's card in the Providers tab.
          </p>
        </div>

        {connected.length === 0 ? (
          <p className="text-xs text-[color:var(--text-muted)] py-2">
            No providers connected yet. Connect a provider in the Providers tab.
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
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* 3. Privacy & Security Section with Tooltip */}
      <section className="rounded-[var(--radius-md)] border-0 bg-[color:var(--surface-raised)] shadow-[var(--shadow-sm)] p-5 space-y-3">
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
                  <li>When an AI step runs on Ask Scholar&apos;s server (project agents, drafting, Ask Scholar and Deep Research), your key is sent over HTTPS in a request header for that request only, used in memory, and never logged or stored. Other requests never include it.</li>
                  <li>Local runners receive your text directly from this device; it never reaches Ask Scholar&apos;s servers.</li>
                </ul>
              </div>
            )}
          </div>
        </div>

        <div className="flex items-start gap-2.5 text-sm text-[color:var(--text-secondary)]">
          <input
            id="pref-local-ai-only"
            type="checkbox"
            checked={privacy === "no-cloud"}
            aria-describedby="pref-local-ai-only-desc"
            onChange={(e) => void access.setPreference("privacyPreference", e.target.checked ? "no-cloud" : "any")}
            className="mt-1 rounded cursor-pointer"
          />
          <div>
            <label htmlFor="pref-local-ai-only" className="font-medium text-[color:var(--text-primary)] cursor-pointer">
              Local AI only
            </label>
            <p id="pref-local-ai-only-desc" className="mt-0.5 text-xs text-[color:var(--text-muted)]">
              Never send my writing to a cloud provider. With this on, tasks that cannot run locally are refused rather than forwarded to cloud providers.
            </p>
          </div>
        </div>

        <div className="flex items-start gap-2.5 text-sm text-[color:var(--text-secondary)]">
          <input
            id="pref-confidential-mode"
            type="checkbox"
            checked={access.settings.preferences[CONFIDENTIAL_PREF] === "true"}
            aria-describedby="pref-confidential-mode-desc"
            onChange={(e) => void access.setPreference(CONFIDENTIAL_PREF, e.target.checked ? "true" : "false")}
            className="mt-1 rounded cursor-pointer"
          />
          <div>
            <label htmlFor="pref-confidential-mode" className="font-medium text-[color:var(--text-primary)] cursor-pointer">
              Confidential mode
            </label>
            <p id="pref-confidential-mode-desc" className="mt-0.5 text-xs text-[color:var(--text-muted)]">
              For unpublished thesis and manuscript text. Only sends your writing to providers that do not train on prompts (or to keys you mark as paid / zero-retention), and to your own local or tunnelled runners. Free tiers that may train on prompts, such as Google AI Studio&apos;s free tier, Mistral Free and OpenAI&apos;s complimentary tokens, are skipped.
            </p>
          </div>
        </div>
        {access.settings.preferences[CONFIDENTIAL_PREF] === "true" && (
          <ConfidentialExclusions connectedIds={connected.map((p) => p.id)} preferences={access.settings.preferences} />
        )}
      </section>
    </div>
  );
}

/* ── 1c. Recovery preferences (offline scaffold opt-in, paid hard stop) ── */

function RecoveryPrefsCard({ access }: { access: ReturnType<typeof useAiAccess> }) {
  const prefs = access.settings.preferences;
  const toggle = (key: string) => (e: ChangeEvent<HTMLInputElement>) => void access.setPreference(key, e.target.checked ? "true" : "false");
  return (
    <section className="rounded-[var(--radius-md)] border-0 bg-[color:var(--surface-raised)] shadow-[var(--shadow-sm)] p-5 space-y-3">
      <div>
        <h3 className="text-sm font-semibold tracking-tight text-[color:var(--text-primary)]">Recovery</h3>
        <p className="mt-0.5 text-xs text-[color:var(--text-muted)]">
          What Scholar does when every AI connection fails or a tier runs out.
        </p>
      </div>

      <div className="flex items-start gap-2.5 text-sm text-[color:var(--text-secondary)]">
        <input
          id="pref-offline-scaffold"
          type="checkbox"
          checked={prefs[OFFLINE_SCAFFOLD_PREF] === "true"}
          aria-describedby="pref-offline-scaffold-desc"
          onChange={toggle(OFFLINE_SCAFFOLD_PREF)}
          className="mt-1 rounded cursor-pointer"
        />
        <div>
          <label htmlFor="pref-offline-scaffold" className="font-medium text-[color:var(--text-primary)] cursor-pointer">
            Offline scaffold on total failure
          </label>
          <p id="pref-offline-scaffold-desc" className="mt-0.5 text-xs text-[color:var(--text-muted)]">
            When no AI can answer a first section draft, offer a clearly labelled outline built only from your own notes and sources. Off by default: a scaffold is never a surprise stand-in for AI-written prose, and it is never saved as your section.
          </p>
        </div>
      </div>

      <div className="flex items-start gap-2.5 text-sm text-[color:var(--text-secondary)]">
        <input
          id="pref-never-spend"
          type="checkbox"
          checked={prefs[NEVER_SPEND_PREF] === "true"}
          aria-describedby="pref-never-spend-desc"
          onChange={toggle(NEVER_SPEND_PREF)}
          className="mt-1 rounded cursor-pointer"
        />
        <div>
          <label htmlFor="pref-never-spend" className="font-medium text-[color:var(--text-primary)] cursor-pointer">
            Never spend without asking
          </label>
          <p id="pref-never-spend-desc" className="mt-0.5 text-xs text-[color:var(--text-muted)]">
            Stop instead of failing over to a paid key. With this on, a paid-tier key is never used automatically; you get the recovery panel instead of a charge.
          </p>
        </div>
      </div>
    </section>
  );
}

/* ── 1b. Cascade tiers (Fallback tiers order) ── */

const TIER_ORDER_PREF = "tierOrder";

function TierCascadeCard({
  access,
}: {
  access: ReturnType<typeof useAiAccess>;
}) {
  const order = parseTierOrder(access.settings.preferences.tierOrder) ?? [...DEFAULT_TIER_ORDER];
  const move = async (tier: (typeof order)[number], dir: -1 | 1) => {
    const i = order.indexOf(tier);
    const j = i + dir;
    if (j < 0 || j >= order.length) return;
    const next = [...order];
    next[i] = next[j];
    next[j] = tier;
    await access.setPreference(TIER_ORDER_PREF, next.join(","));
  };

  return (
    <section className="rounded-[var(--radius-md)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] p-5 space-y-4">
      <div>
        <h3 className="text-sm font-semibold tracking-tight text-[color:var(--text-primary)]">Fallback tiers</h3>
        <p className="mt-0.5 text-xs text-[color:var(--text-muted)]">
          When a tier's limits hit or its credits run out, Scholar tries the next tier in this order. Rearrange it to match how you want to spend.
        </p>
      </div>
      <div className="space-y-2">
        {order.map((tier, i) => (
          <div key={tier} className="flex items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-inset)] px-3 py-2">
            <span className="text-xs font-medium text-[color:var(--text-primary)]">
              {TIER_LABEL[tier]}
              <span className="ml-2 text-[11px] font-normal text-[color:var(--text-muted)]">{i === 0 ? "tried first" : i === order.length - 1 ? "tried last" : "tried next"}</span>
            </span>
            <span className="flex gap-1">
              <button
                type="button"
                aria-label={`Move ${TIER_LABEL[tier]} up`}
                disabled={i === 0}
                onClick={() => void move(tier, -1)}
                className="rounded-[var(--radius-sm)] border border-[color:var(--border-control)] bg-[color:var(--surface-canvas)] px-2 py-0.5 text-xs text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)] disabled:opacity-40 cursor-pointer disabled:cursor-default"
              >
                ↑
              </button>
              <button
                type="button"
                aria-label={`Move ${TIER_LABEL[tier]} down`}
                disabled={i === order.length - 1}
                onClick={() => void move(tier, 1)}
                className="rounded-[var(--radius-sm)] border border-[color:var(--border-control)] bg-[color:var(--surface-canvas)] px-2 py-0.5 text-xs text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)] disabled:opacity-40 cursor-pointer disabled:cursor-default"
              >
                ↓
              </button>
            </span>
          </div>
        ))}
      </div>
      <p className="pt-1 text-xs text-[color:var(--text-muted)]">
        Which tier each key spends from (free / paid) is chosen when you enter the key in the Providers tab.
      </p>
    </section>
  );
}
