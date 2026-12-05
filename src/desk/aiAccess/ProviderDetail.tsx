import { ChevronDown, XCircle, Zap } from "lucide-react";
import { useEffect, useState } from "react";
import { providerAccessFacts, type CloudProviderSpec } from "../../config/providerCatalog";
import BackupKeys from "./BackupKeys";
import type { ConnectionTier, ProviderView } from "./useAiAccess";
import { readProviderKey } from "../../services/userAiSettings";
import { verifyProviderKey } from "./aiAccessApi";
import type { ConnectCloudResult } from "./useAiAccess";
import { normalizeBaseUrl } from "../../platform/router/baseUrl";
import { fetchAllModelsFor, fetchLiveModels, recommendFor, WORKSPACE_LABEL } from "../ai/modelChoices";
import { useOpenedWorkspace } from "./openedWorkspace";
import type { CuratedModel } from "../../platform/router/modelCuration";
import { catalogTier } from "../../platform/router/tierCascade";

/**
 * The configuration surface for ONE cloud provider.
 *
 * This is what replaced the single generic "AI provider" form. That form
 * showed every provider as a radio list and one shared API-key box, so the
 * question it answered was "which provider do you want?" — a question that
 * only makes sense if you can have exactly one. Here the question is "how do
 * I set up THIS provider", asked separately for each, which is what having
 * many connections at once requires.
 *
 * The steps are numbered and stated in full because the audience is assumed
 * to be non-technical (doc 25): where to get a key, what it costs, what the
 * limits are, and what happens to the key once entered. Every one of those
 * facts comes from the catalogue via providerAccessFacts() rather than being
 * written per provider, so none of them can drift from what the router
 * actually does.
 */
export default function ProviderDetail({
  view,
  spec,
  tier: tierProp,
  onConnect,
  onDisconnect,
  onSetModel,
  onMakeDefault,
  onBack,
  onDone,
  privateTier = false,
  onPrivateTierChange,
}: {
  view: ProviderView;
  spec: CloudProviderSpec;
  /** The person says this key is on a paid / zero-retention plan, which Confidential mode then accepts. */
  privateTier?: boolean;
  onPrivateTierChange?: (value: boolean) => void;
  tier?: ConnectionTier;
  onConnect: (input: { apiKey: string; model: string; baseUrl?: string; makeDefault: boolean; tier?: ConnectionTier; cascadeTier?: "free" | "paid" }) => Promise<ConnectCloudResult>;
  onDisconnect: () => Promise<void>;
  onSetModel: (model: string) => Promise<void>;
  onMakeDefault: () => Promise<void>;
  onBack?: () => void;
  onDone?: () => void;
}) {
  const facts = providerAccessFacts(spec);
  const tier: ConnectionTier = tierProp ?? view.tier ?? "byok";
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState(view.selectedModel ?? "");
  /** Which cascade tier this key spends from (free/paid); chosen at key entry, editable in Preferences. */
  const [cascadeTier, setCascadeTier] = useState<"free" | "paid">(catalogTier(spec.id) === "paid" ? "paid" : "free");
  /** The connection's live verified models, for the connected view's model picker. */
  const [modelOptions, setModelOptions] = useState<CuratedModel[] | null>(null);
  /** How many models the provider lists, before curation: the count "Show all" offers. */
  const [listedCount, setListedCount] = useState(0);
  /** The connection's full verified list, once the person asks for more than the curated picks. */
  const [everyModel, setEveryModel] = useState<CuratedModel[] | null>(null);
  const [loadingEvery, setLoadingEvery] = useState(false);
  useEffect(() => {
    if (!view.connected) return;
    let alive = true;
    fetchLiveModels()
      .then((ps) => {
        const p = ps.find((x) => x.provider === spec.id);
        if (alive) {
          setModelOptions(p?.models ?? []);
          setListedCount(p?.totalListed ?? 0);
        }
      })
      .catch(() => {
        if (alive) setModelOptions([]);
      });
    return () => {
      alive = false;
    };
  }, [view.connected, spec.id]);

  /** The curated picks are a shortlist, not a limit: this asks the provider for everything it lists. */
  async function loadEveryModel() {
    setLoadingEvery(true);
    try {
      setEveryModel(await fetchAllModelsFor(spec.id));
    } catch {
      // The shortlist stays; a failed listing is not a reason to lose the picker.
    } finally {
      setLoadingEvery(false);
    }
  }
  /** Set when a workspace header sent the person here: its pick is marked in the list below. */
  const openedIn = useOpenedWorkspace();
  const { recommended, why } = openedIn ? recommendFor(openedIn, modelOptions ?? []) : { recommended: undefined, why: "" };
  const [baseUrl, setBaseUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [makeDefault, setMakeDefault] = useState(!view.connected);

  const [found, setFound] = useState<ConnectCloudResult | null>(null);

  const [pingRunning, setPingRunning] = useState(false);
  const [pingResult, setPingResult] = useState<{ ok: boolean; latencyMs?: number; message?: string } | null>(null);

  async function handleTestPing() {
    setPingRunning(true);
    setPingResult(null);
    const start = Date.now();
    try {
      const key = apiKey.trim() || (await readProviderKey(spec.id));
      if (!key && !view.connected) {
        setPingResult({
          ok: false,
          latencyMs: 0,
          message: "Please enter an API key to test connection.",
        });
        return;
      }
      const check = await verifyProviderKey(spec.id, key || "", baseUrl.trim() || undefined);
      const latencyMs = Date.now() - start;
      setPingResult(
        check.ok
          ? { ok: true, latencyMs, message: check.note && !check.tested ? check.note : `Key accepted in ${latencyMs}ms${check.modelsDetected ? ` • ${check.modelsDetected} models available` : ""}` }
          : { ok: false, latencyMs, message: check.error || "Connection test failed." }
      );
    } catch (e: any) {
      setPingResult({
        ok: false,
        latencyMs: Date.now() - start,
        message: e.message || "Failed to reach provider endpoint.",
      });
    } finally {
      setPingRunning(false);
    }
  }

  async function handleConnect() {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      if (spec.requiresCustomBaseUrl && !baseUrl.trim()) {
        setError("This provider needs a custom address — see the note under the field.");
        return;
      }
      // A typed address is cleaned (a pasted full endpoint is cut back to its base) and checked before anything is sent.
      let address: string | undefined;
      if (baseUrl.trim()) {
        const checked = normalizeBaseUrl(baseUrl);
        if (!checked.ok) {
          setError(checked.reason);
          return;
        }
        address = checked.url;
        setBaseUrl(checked.url);
      }
      // No model is required: an empty one means "best available", chosen live and tested by the server.
      const outcome = await onConnect({ apiKey: apiKey.trim(), model: model.trim(), baseUrl: address, makeDefault, tier, cascadeTier });
      setFound(outcome);
      setModel(outcome.model ?? "");
      if (!outcome.ok) {
        setError(outcome.error ?? "Could not connect.");
        return;
      }
      setApiKey("");
      setResult(
        outcome.tested
          ? `Connected: your key works (${outcome.tested.model} answered in ${(outcome.tested.latencyMs / 1000).toFixed(1)}s).${outcome.model ? "" : " Scholar will choose a model for each task."}`
          : outcome.modelsDetected != null
          ? `Connected. ${outcome.modelsDetected} model${outcome.modelsDetected === 1 ? "" : "s"} available.`
          : "Connected."
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleMakeDefault() {
    await onMakeDefault();
  }

  async function handleDisconnect() {
    await onDisconnect();
  }

  return (
    <div className="space-y-5">
      {onBack && (
        <button
          type="button"
          onClick={onBack}
          className="text-sm font-medium text-[color:var(--accent-solid)] hover:underline"
        >
          ← Back
        </button>
      )}

      <header className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0 flex-1">
          <span
            aria-hidden
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--surface-inset)] text-base leading-none"
            style={{ color: spec.color }}
          >
            {spec.icon}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold tracking-tight whitespace-nowrap text-[color:var(--text-primary)]">{spec.name}</h2>
              <Chip tone={view.connected ? "good" : "neutral"}>
                {view.connected ? "Connected" : "Not connected"}
              </Chip>
            </div>
            <p className="mt-0.5 text-xs text-[color:var(--text-secondary)]">{spec.description}</p>
          </div>
        </div>
        {onDone && (
          <button
            type="button"
            onClick={onDone}
            className="shrink-0 rounded-[var(--radius-sm)] border border-[color:var(--border-control)] bg-[color:var(--surface-canvas)] px-3 py-1.5 text-xs font-medium text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)] cursor-pointer"
          >
            Done
          </button>
        )}
      </header>

      {/* Connected view: calm unified card matching app surface tokens */}
      {view.connected ? (
        <div className="space-y-3">
          <section className="rounded-[var(--radius-md)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] p-4 space-y-3.5">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="flex items-center gap-2 text-sm font-medium text-[color:var(--text-primary)]">
                  <span className="h-2 w-2 shrink-0 rounded-full bg-[color:var(--state-success)]" aria-hidden="true" />
                  <span>Connected · automatic per task</span>
                </p>
                <p className="mt-0.5 pl-4 text-xs text-[color:var(--text-muted)]">
                  {view.hasKeyOnDevice
                    ? "Encrypted and synced to your account."
                    : "Not on this device yet — paste a key below."}
                </p>
              </div>
              {view.isDefault ? (
                <Chip tone="neutral">Default</Chip>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleMakeDefault()}
                  className="shrink-0 rounded-[var(--radius-sm)] border border-[color:var(--border-control)] bg-[color:var(--surface-canvas)] px-2.5 py-1 text-xs font-medium text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)] cursor-pointer"
                >
                  Make default
                </button>
              )}
            </div>

            <div className="border-t border-[color:var(--border-subtle)] pt-3">
              <label htmlFor={`modelpick-${spec.id}`} className="text-xs font-medium text-[color:var(--text-secondary)]">
                Model for {spec.name}
              </label>
              <select
                id={`modelpick-${spec.id}`}
                value={view.selectedModel && view.selectedModel !== "auto" ? view.selectedModel : ""}
                onChange={(e) => void onSetModel(e.target.value)}
                className="mt-1.5 w-full rounded-[var(--radius-sm)] border border-[color:var(--border-control)] bg-[color:var(--surface-inset)] px-3 py-2 text-sm text-[color:var(--text-primary)] cursor-pointer"
              >
                <option value="">Auto — choose for each task (Recommended)</option>
                {(everyModel ?? modelOptions ?? []).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.displayName ?? m.id}
                    {m.contextWindow ? ` · ${(m.contextWindow / 1000).toFixed(0)}k context` : ""}
                    {openedIn && m.id === recommended?.id ? ` — best for ${WORKSPACE_LABEL[openedIn]}` : ""}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs text-[color:var(--text-muted)]">
                Recommended: Auto picks the highest-capacity model with quota left for each task. A pinned model is used for every task.
              </p>
              {!everyModel && listedCount > (modelOptions?.length ?? 0) && (
                <button
                  type="button"
                  onClick={() => void loadEveryModel()}
                  disabled={loadingEvery}
                  className="mt-1 text-xs font-medium text-[color:var(--accent)] underline underline-offset-2 hover:opacity-80 disabled:opacity-50 cursor-pointer"
                >
                  {loadingEvery ? "Loading…" : `Show all ${listedCount} models`}
                </button>
              )}
              {/* The workspace that sent the person here advises in its own words, at the point
                  of choosing — the pill that used to carry this line is now just status. */}
              {openedIn && recommended && (
                <p className="mt-1 text-xs text-[color:var(--text-secondary)]" data-testid="workspace-recommendation">
                  Best for {WORKSPACE_LABEL[openedIn]}: {recommended.displayName ?? recommended.id} ({why}).
                </p>
              )}
            </div>

            <div className="border-t border-[color:var(--border-subtle)] pt-3">
              <label htmlFor={`apikey-${spec.id}`} className="text-xs font-medium text-[color:var(--text-secondary)]">
                Replace key (optional)
              </label>
              <div className="mt-1.5 flex gap-2">
                <input
                  id={`apikey-${spec.id}`}
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="Paste a new key to replace"
                  autoComplete="off"
                  spellCheck={false}
                  className="flex-1 rounded-[var(--radius-sm)] border border-[color:var(--border-control)] bg-[color:var(--surface-inset)] px-3 py-2 text-sm text-[color:var(--text-primary)]"
                />
                <button
                  type="button"
                  onClick={() => void handleConnect()}
                  disabled={busy || !apiKey.trim()}
                  className="shrink-0 rounded-[var(--radius-md)] bg-[color:var(--accent-solid)] hover:bg-[color:var(--accent-hover)] px-3.5 py-2 text-sm font-semibold text-[color:var(--text-inverse)] disabled:opacity-50 cursor-pointer transition-colors"
                >
                  {busy ? "Saving…" : "Save"}
                </button>
                <button
                  type="button"
                  onClick={() => void handleTestPing()}
                  disabled={pingRunning}
                  className="shrink-0 rounded-[var(--radius-md)] border border-[color:var(--border-control)] bg-[color:var(--surface-canvas)] hover:bg-[color:var(--surface-hover)] text-[color:var(--text-primary)] px-3 py-2 text-sm font-medium disabled:opacity-50 cursor-pointer transition-colors"
                >
                  {pingRunning ? "Testing…" : "Test"}
                </button>
              </div>
              {pingResult && (
                <div className={`mt-2.5 rounded-[var(--radius-sm)] border p-2.5 text-xs flex items-center justify-between gap-2 ${
                  pingResult.ok
                    ? "border-[color:var(--border-subtle)] bg-[color:var(--surface-inset)] text-[color:var(--state-success)]"
                    : "border-[color:var(--state-danger)] bg-[color:var(--state-danger-subtle)] text-[color:var(--state-danger)]"
                }`}>
                  <div className="flex items-center gap-2 min-w-0">
                    <span>{pingResult.ok ? <Zap className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> : <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}</span>
                    <span className="truncate">{pingResult.message}</span>
                  </div>
                  {pingResult.latencyMs !== undefined && pingResult.latencyMs > 0 && (
                    <span className="shrink-0 font-mono text-[color:var(--text-muted)]">{pingResult.latencyMs}ms</span>
                  )}
                </div>
              )}
            </div>
          </section>

          {error && (
            <p role="alert" className="rounded-[var(--radius-md)] border border-[color:var(--state-danger)] bg-[color:var(--state-danger-subtle)] px-3 py-2 text-sm text-[color:var(--state-danger)]">
              {error}
            </p>
          )}
          {result && (
            <p className="rounded-[var(--radius-md)] border border-[color:var(--state-success)] bg-[color:var(--state-success-subtle)] px-3 py-2 text-sm text-[color:var(--state-success)]">
              {result}
            </p>
          )}

          {/* Privacy notice, facts, backup keys, get-new-key link + disconnect collapsed under Privacy & advanced */}
          <details className="group/adv pt-2 border-t border-[color:var(--border-subtle)]">
            <summary className="flex items-center gap-1.5 cursor-pointer list-none select-none text-xs font-medium text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] [&::-webkit-details-marker]:hidden">
              <ChevronDown className="h-3.5 w-3.5 shrink-0 motion-safe:transition-transform -rotate-90 group-open/adv:rotate-0" aria-hidden="true" />
              <span>Privacy &amp; advanced</span>
            </summary>
            <div className="mt-3 space-y-3 pt-3 border-t border-[color:var(--border-subtle)]">
              <DataPolicy spec={spec} privateTier={privateTier} onChange={onPrivateTierChange} />
              <FactRow facts={facts} />
              <div>
                <p className="text-xs text-[color:var(--text-secondary)]">{facts.costNote}</p>
                {facts.usageLimits && <p className="mt-1 text-xs text-[color:var(--text-muted)]">Limits: {facts.usageLimits}</p>}
                <a
                  href={spec.getKeyUrl}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="mt-1.5 inline-block text-xs font-medium text-[color:var(--text-primary)] underline underline-offset-2 hover:opacity-80"
                >
                  Open {spec.name}'s API key page →
                </a>
              </div>
              <BackupKeys providerId={spec.id} providerName={spec.name} baseUrl={baseUrl.trim() || undefined} quotaScopeNote={spec.quotaScopeNote} />
              <div className="pt-2.5 border-t border-[color:var(--border-subtle)]">
                <button
                  type="button"
                  onClick={() => void handleDisconnect()}
                  className="rounded-[var(--radius-sm)] border border-[color:var(--state-danger)] px-3 py-1.5 text-xs font-medium text-[color:var(--state-danger)] hover:bg-[color:var(--state-danger-subtle)] cursor-pointer"
                >
                  Disconnect and forget key
                </button>
              </div>
            </div>
          </details>
        </div>
      ) : (
        /* Not-connected view: numbered steps */
        <>
          <ol className="space-y-2">
            <Step n={1} title={`Get a key from ${spec.name}`}>
              <a
                href={spec.getKeyUrl}
                target="_blank"
                rel="noreferrer noopener"
                className="inline-block text-xs font-medium text-[color:var(--text-primary)] underline underline-offset-2 hover:opacity-80"
              >
                Open {spec.name}'s API key page →
              </a>
            </Step>

            <Step n={2} title="Paste your key">
              <div className="mb-3">
                <label htmlFor={`cascadetier-${spec.id}`} className="text-xs font-medium text-[color:var(--text-primary)]">
                  Which tier does this key spend from?
                </label>
                <select
                  id={`cascadetier-${spec.id}`}
                  value={cascadeTier}
                  onChange={(e) => setCascadeTier(e.target.value === "paid" ? "paid" : "free")}
                  className="mt-1 w-full rounded-[var(--radius-sm)] border border-[color:var(--border-control)] bg-[color:var(--surface-inset)] px-3 py-2 text-sm text-[color:var(--text-primary)] cursor-pointer"
                >
                  <option value="free">Free tier — tried first, costs nothing</option>
                  <option value="paid">Paid — bills this key when free tiers run out</option>
                </select>
                <p className="mt-1 text-xs text-[color:var(--text-muted)]">
                  You can change this later in Preferences → Fallback tiers ("What each key spends").
                </p>
              </div>
              <label htmlFor={`apikey-${spec.id}`} className="sr-only">
                {spec.name} API key
              </label>
              <input
                id={`apikey-${spec.id}`}
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="Paste your key"
                autoComplete="off"
                spellCheck={false}
                className="w-full rounded-[var(--radius-sm)] border border-[color:var(--border-control)] bg-[color:var(--surface-inset)] px-3 py-1.5 text-sm text-[color:var(--text-primary)]"
              />
              {spec.requiresCustomBaseUrl && (
                <div className="mt-3">
                  <label className="text-xs font-medium text-[color:var(--text-primary)]" htmlFor={`baseurl-${spec.id}`}>
                    Address for your account
                  </label>
                  <input
                    id={`baseurl-${spec.id}`}
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder="https://…"
                    className="mt-1 w-full rounded-[var(--radius-sm)] border border-[color:var(--border-control)] bg-[color:var(--surface-inset)] px-3 py-2 text-sm text-[color:var(--text-primary)]"
                  />
                  <p className="mt-1 text-xs text-[color:var(--text-muted)]">{spec.customBaseUrlHint}</p>
                  {(() => {
                    const c = baseUrl.trim() ? normalizeBaseUrl(baseUrl) : null;
                    return c && c.ok ? <p className="mt-1 text-xs text-[color:var(--text-secondary)]">Your key will be sent only to <span className="font-mono">{c.host}</span>.</p> : null;
                  })()}
                </div>
              )}
              {found?.needsModel && (
                <div className="mt-3">
                  <label className="text-xs font-medium text-[color:var(--text-primary)]" htmlFor={`model-${spec.id}`}>
                    Model ID (this provider does not publish a model list)
                  </label>
                  <input
                    id={`model-${spec.id}`}
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    placeholder="Exact model id from provider docs"
                    className="mt-1 w-full rounded-[var(--radius-sm)] border border-[color:var(--border-control)] bg-[color:var(--surface-inset)] px-3 py-1.5 text-sm text-[color:var(--text-primary)]"
                  />
                </div>
              )}
            </Step>

            <Step n={3} title="Test the connection and save">
              <label className="flex items-center gap-2 text-sm text-[color:var(--text-secondary)]">
                <input type="checkbox" checked={makeDefault} onChange={(e) => setMakeDefault(e.target.checked)} />
                Make this my default provider
              </label>
              <div className="flex flex-wrap items-center gap-3 mt-3">
                <button
                  type="button"
                  onClick={() => void handleConnect()}
                  disabled={busy || !apiKey.trim()}
                  className="rounded-[var(--radius-md)] bg-[color:var(--accent-solid)] hover:bg-[color:var(--accent-hover)] px-4 py-2 text-sm font-semibold text-[color:var(--text-inverse)] disabled:opacity-50 cursor-pointer transition-colors"
                >
                  {busy ? "Testing…" : "Test and connect"}
                </button>
                <button
                  type="button"
                  onClick={() => void handleTestPing()}
                  disabled={pingRunning || !apiKey.trim()}
                  className="rounded-[var(--radius-md)] border border-[color:var(--border-control)] bg-[color:var(--surface-canvas)] hover:bg-[color:var(--surface-hover)] text-[color:var(--text-primary)] px-3 py-2 text-sm font-medium disabled:opacity-50 cursor-pointer flex items-center gap-1.5 transition-colors"
                >
                  <span>{pingRunning ? "Testing…" : "Test connection"}</span>
                </button>
              </div>
              {pingResult && (
                <div className={`mt-3 rounded-[var(--radius-sm)] border p-2.5 text-xs flex items-center justify-between gap-2 ${
                  pingResult.ok
                    ? "border-[color:var(--border-subtle)] bg-[color:var(--surface-inset)] text-[color:var(--state-success)]"
                    : "border-[color:var(--state-danger)] bg-[color:var(--state-danger-subtle)] text-[color:var(--state-danger)]"
                }`}>
                  <div className="flex items-center gap-2 min-w-0">
                    <span>{pingResult.ok ? <Zap className="w-4 h-4 shrink-0" aria-hidden="true" /> : <XCircle className="w-4 h-4 shrink-0" aria-hidden="true" />}</span>
                    <span className="truncate">{pingResult.message}</span>
                  </div>
                  {pingResult.latencyMs !== undefined && pingResult.latencyMs > 0 && (
                    <span className="shrink-0 font-mono text-[color:var(--text-muted)]">
                      {pingResult.latencyMs}ms
                    </span>
                  )}
                </div>
              )}
              <p className="mt-1.5 text-xs text-[color:var(--text-muted)]">
                We send one request to {spec.name} to check the key works before saving it. Nothing is saved if it fails.
              </p>
            </Step>
          </ol>

          {error && (
            <p role="alert" className="rounded-[var(--radius-md)] border border-[color:var(--state-danger)] bg-[color:var(--state-danger-subtle)] px-3 py-2 text-sm text-[color:var(--state-danger)]">
              {error}
            </p>
          )}
          {result && (
            <p className="rounded-[var(--radius-md)] border border-[color:var(--state-success)] bg-[color:var(--state-success-subtle)] px-3 py-2 text-sm text-[color:var(--state-success)]">
              {result}
            </p>
          )}

          <details className="group/adv pt-2 border-t border-[color:var(--border-subtle)]">
            <summary className="flex items-center gap-1.5 cursor-pointer list-none select-none text-xs font-medium text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] [&::-webkit-details-marker]:hidden">
              <ChevronDown className="h-3.5 w-3.5 shrink-0 motion-safe:transition-transform -rotate-90 group-open/adv:rotate-0" aria-hidden="true" />
              <span>Privacy &amp; advanced</span>
            </summary>
            <div className="mt-3 space-y-3 pt-3 border-t border-[color:var(--border-subtle)]">
              <DataPolicy spec={spec} privateTier={privateTier} onChange={onPrivateTierChange} />
              <FactRow facts={facts} />
            </div>
          </details>
        </>
      )}
    </div>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <li className="rounded-[var(--radius-md)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] p-2.5 sm:p-3">
      <div className="flex items-center gap-2">
        <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[color:var(--accent-subtle)] text-[11px] font-semibold text-[color:var(--text-primary)]">
          {n}
        </span>
        <h3 className="text-xs font-semibold text-[color:var(--text-primary)]">{title}</h3>
      </div>
      <div className="mt-1.5 pl-6">{children}</div>
    </li>
  );
}

/**
 * What the provider does with prompts on its free tier, and the person's own word about their key. Confidential mode
 * (AI Access → Preferences) uses both: it skips providers that may train on prompts unless the key is marked paid.
 */
function DataPolicy({ spec, privateTier, onChange }: { spec: CloudProviderSpec; privateTier: boolean; onChange?: (value: boolean) => void }) {
  const policy = spec.dataPolicy;
  const trains = policy?.trainsOnFreeTier === "free-tier-trains" || policy?.trainsOnFreeTier === "opt-in-training";
  return (
    <section
      aria-label="Data policy"
      data-testid="data-policy"
      className={`rounded-[var(--radius-md)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-inset)] p-3.5 text-xs ${
        trains ? "border-l-2 border-l-[color:var(--state-warning)]" : ""
      }`}
    >
      <p className="font-semibold text-[color:var(--text-primary)] flex items-center gap-1.5">
        {trains && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[color:var(--state-warning)]" aria-hidden="true" />}
        <span>{trains ? "Free-tier prompts may be used for training" : policy?.trainsOnFreeTier === "no-training" ? "Not used for training by default" : "Data policy not confirmed"}</span>
      </p>
      <p className="mt-0.5 text-[color:var(--text-secondary)]">{policy?.note ?? `We have not confirmed how ${spec.name} handles prompts on its free tier. Check its terms before sending unpublished work.`}</p>
      {onChange && policy?.trainsOnFreeTier !== "no-training" && (
        <label className="mt-2 flex items-start gap-2 text-[color:var(--text-secondary)] cursor-pointer">
          <input type="checkbox" checked={privateTier} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 rounded border-[color:var(--border-control)]" />
          <span>This key is on a paid or zero-data-retention plan, so Confidential mode may use it.</span>
        </label>
      )}
    </section>
  );
}

/** Uniform monochrome metadata pills so status/warning colors stay meaningful rather than noisy. */
function FactRow({ facts }: { facts: ReturnType<typeof providerAccessFacts> }) {
  const labels = [
    facts.costLabel,
    "Bring your own key",
    facts.requiresApiKey ? "API key required" : "No API key needed",
    facts.requiresRegistration ? "Account required" : "No account needed",
    facts.usageLimits ? "Has usage limits" : "No published limit",
  ];
  return (
    <ul className="flex flex-wrap gap-1.5">
      {labels.map((label) => (
        <li key={label}>
          <Chip tone="neutral">{label}</Chip>
        </li>
      ))}
    </ul>
  );
}

export function Chip({ tone, children }: { tone: "good" | "warn" | "neutral"; children: React.ReactNode }) {
  const cls =
    tone === "good"
      ? "border-[color:var(--state-success)] bg-[color:var(--state-success-subtle)] text-[color:var(--state-success)]"
      : tone === "warn"
        ? "border-[color:var(--state-warning)] bg-[color:var(--state-warning-subtle)] text-[color:var(--state-warning)]"
        : "border-[color:var(--border-subtle)] bg-[color:var(--surface-inset)] text-[color:var(--text-secondary)]";
  return <span className={`inline-block rounded-full border px-2 py-0.5 text-xs font-medium ${cls}`}>{children}</span>;
}
