import { XCircle, Zap } from "lucide-react";
import { useState } from "react";
import { providerAccessFacts, type CloudProviderSpec } from "../../config/providerCatalog";
import BackupKeys from "./BackupKeys";
import type { ConnectionTier, ProviderView } from "./useAiAccess";
import { readProviderKey } from "../../services/userAiSettings";
import { verifyProviderKey } from "./aiAccessApi";
import type { ConnectCloudResult } from "./useAiAccess";
import { normalizeBaseUrl } from "../../platform/router/baseUrl";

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
  privateTier = false,
  onPrivateTierChange,
}: {
  view: ProviderView;
  spec: CloudProviderSpec;
  /** The person says this key is on a paid / zero-retention plan, which Confidential mode then accepts. */
  privateTier?: boolean;
  onPrivateTierChange?: (value: boolean) => void;
  tier?: ConnectionTier;
  onConnect: (input: { apiKey: string; model: string; baseUrl?: string; makeDefault: boolean; tier?: ConnectionTier }) => Promise<ConnectCloudResult>;
  onDisconnect: () => Promise<void>;
  onSetModel: (model: string) => Promise<void>;
  onMakeDefault: () => Promise<void>;
  onBack?: () => void;
}) {
  const facts = providerAccessFacts(spec);
  const tier: ConnectionTier = tierProp ?? view.tier ?? "byok";
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState(view.selectedModel ?? "");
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
      const outcome = await onConnect({ apiKey: apiKey.trim(), model: model.trim(), baseUrl: address, makeDefault, tier });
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

      <header className="flex items-start gap-3">
        <span aria-hidden className="text-2xl leading-none" style={{ color: spec.color }}>
          {spec.icon}
        </span>
        <div className="min-w-0">
          <h2 className="text-lg font-semibold tracking-tight text-[color:var(--text-primary)]">{spec.name}</h2>
          <p className="mt-0.5 text-sm text-[color:var(--text-secondary)]">{spec.description}</p>
        </div>
      </header>

      <FactRow facts={facts} tier={tier} connected={view.connected} />

      {/* Connected view: compact summary card — data policy, status, replace key, and actions in one place */}
      {view.connected ? (
        <div className="space-y-3">
          <DataPolicy spec={spec} privateTier={privateTier} onChange={onPrivateTierChange} />

          {/* Status + key replacement in one card */}
          <section className="rounded-[var(--radius-md)] border border-[color:var(--state-success)] bg-[color:var(--state-success-subtle)] p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-[color:var(--state-success)]">
                  Connected · automatic per task
                </p>
                <p className="mt-0.5 text-xs text-[color:var(--text-secondary)]">
                  {view.hasKeyOnDevice
                    ? "Encrypted and synced to your account."
                    : "Not on this device yet — paste a key below."}
                </p>
              </div>
              {!view.isDefault && (
                <button
                  type="button"
                  onClick={() => void handleMakeDefault()}
                  className="shrink-0 rounded-[var(--radius-sm)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-canvas)] px-2.5 py-1 text-xs font-medium text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)] cursor-pointer"
                >
                  Make default
                </button>
              )}
            </div>

            {/* Inline key replacement — no separate step needed when already connected */}
            <div>
              <label htmlFor={`apikey-${spec.id}`} className="text-xs font-medium text-[color:var(--text-primary)]">
                Replace key (optional)
              </label>
              <div className="mt-1 flex gap-2">
                <input
                  id={`apikey-${spec.id}`}
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="Paste a new key to replace"
                  autoComplete="off"
                  spellCheck={false}
                  className="flex-1 rounded-[var(--radius-sm)] border border-[color:var(--border-control)] bg-[color:var(--surface-canvas)] px-3 py-2 text-sm text-[color:var(--text-primary)]"
                />
                <button
                  type="button"
                  onClick={() => void handleConnect()}
                  disabled={busy || !apiKey.trim()}
                  className="shrink-0 rounded-[var(--radius-md)] bg-[color:var(--accent-solid)] px-3 py-2 text-sm font-semibold text-[color:var(--text-inverse)] disabled:opacity-60 cursor-pointer"
                >
                  {busy ? "Saving…" : "Save"}
                </button>
                <button
                  type="button"
                  onClick={() => void handleTestPing()}
                  disabled={pingRunning}
                  className="shrink-0 rounded-[var(--radius-md)] border border-emerald-600/30 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-800 dark:text-emerald-400 px-3 py-2 text-sm font-medium disabled:opacity-50 cursor-pointer transition-colors"
                >
                  {pingRunning ? "Testing…" : "Test"}
                </button>
              </div>
              {pingResult && (
                <div className={`mt-2 rounded-[var(--radius-sm)] border p-2 text-xs font-mono flex items-center justify-between gap-2 ${
                  pingResult.ok
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300"
                    : "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                }`}>
                  <div className="flex items-center gap-2">
                    <span>{pingResult.ok ? <Zap className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> : <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}</span>
                    <span>{pingResult.message}</span>
                  </div>
                  {pingResult.latencyMs !== undefined && pingResult.latencyMs > 0 && (
                    <span className="shrink-0 px-1.5 py-0.5 rounded bg-black/5 dark:bg-white/10 text-xs">{pingResult.latencyMs}ms</span>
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

          {/* Backup keys + get-new-key link + disconnect collapsed to keep the page short */}
          <details className="rounded-[var(--radius-md)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] p-3">
            <summary className="cursor-pointer text-xs font-semibold text-[color:var(--text-primary)]">
              Backup keys &amp; advanced
            </summary>
            <div className="mt-3 space-y-3">
              <div>
                <p className="text-xs text-[color:var(--text-secondary)]">{facts.costNote}</p>
                {facts.usageLimits && <p className="mt-1 text-xs text-[color:var(--text-muted)]">Limits: {facts.usageLimits}</p>}
                <a
                  href={spec.getKeyUrl}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="mt-1 inline-block text-xs font-medium text-[color:var(--accent-solid)] hover:underline"
                >
                  Open {spec.name}'s API key page →
                </a>
              </div>
              <BackupKeys providerId={spec.id} providerName={spec.name} baseUrl={baseUrl.trim() || undefined} quotaScopeNote={spec.quotaScopeNote} />
              <div className="pt-2 border-t border-[color:var(--border-subtle)]">
                <button
                  type="button"
                  onClick={() => void handleDisconnect()}
                  className="rounded-[var(--radius-sm)] border border-[color:var(--state-danger)] px-3 py-1.5 text-xs font-medium text-[color:var(--state-danger)] hover:bg-[color:var(--state-danger-subtle)]"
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
          <DataPolicy spec={spec} privateTier={privateTier} onChange={onPrivateTierChange} />

          <ol className="space-y-3">
            <Step n={1} title={`Get a key from ${spec.name}`}>
              <p className="text-sm text-[color:var(--text-secondary)]">{facts.costNote}</p>
              {facts.usageLimits && <p className="mt-1 text-xs text-[color:var(--text-muted)]">Limits: {facts.usageLimits}</p>}
              <a
                href={spec.getKeyUrl}
                target="_blank"
                rel="noreferrer noopener"
                className="mt-2 inline-block text-sm font-medium text-[color:var(--accent-solid)] hover:underline"
              >
                Open {spec.name}'s API key page →
              </a>
            </Step>

            <Step n={2} title="Paste your key">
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
                className="w-full rounded-[var(--radius-sm)] border border-[color:var(--border-control)] bg-[color:var(--surface-inset)] px-3 py-2 text-sm text-[color:var(--text-primary)]"
              />
              <p className="mt-1 text-xs text-[color:var(--text-muted)]">
                Encrypted and saved to your account. Models are chosen automatically per task.
              </p>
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
                  className="rounded-[var(--radius-md)] bg-[color:var(--accent-solid)] px-4 py-2 text-sm font-semibold text-[color:var(--text-inverse)] disabled:opacity-60 cursor-pointer"
                >
                  {busy ? "Testing…" : "Test and connect"}
                </button>
                <button
                  type="button"
                  onClick={() => void handleTestPing()}
                  disabled={pingRunning || !apiKey.trim()}
                  className="rounded-[var(--radius-md)] border border-emerald-600/30 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-800 dark:text-emerald-400 px-3 py-2 text-sm font-medium disabled:opacity-50 cursor-pointer flex items-center gap-1.5 transition-colors"
                >
                  <span>{pingRunning ? "Testing…" : "Test connection"}</span>
                </button>
              </div>
              {pingResult && (
                <div className={`mt-3 rounded-[var(--radius-sm)] border p-2.5 text-xs font-mono flex items-center justify-between gap-2 ${
                  pingResult.ok
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300"
                    : "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                }`}>
                  <div className="flex items-center gap-2">
                    <span>{pingResult.ok ? <Zap className="w-4 h-4 shrink-0" aria-hidden="true" /> : <XCircle className="w-4 h-4 shrink-0" aria-hidden="true" />}</span>
                    <span>{pingResult.message}</span>
                  </div>
                  {pingResult.latencyMs !== undefined && pingResult.latencyMs > 0 && (
                    <span className="shrink-0 px-2 py-0.5 rounded bg-black/5 dark:bg-white/10 text-xs">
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
        </>
      )}
    </div>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <li className="rounded-[var(--radius-md)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] p-4">
      <div className="flex items-baseline gap-2">
        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[color:var(--accent-subtle)] text-xs font-semibold text-[color:var(--text-primary)]">
          {n}
        </span>
        <h3 className="text-sm font-semibold text-[color:var(--text-primary)]">{title}</h3>
      </div>
      <div className="mt-2 pl-7">{children}</div>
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
    <section aria-label="Data policy" data-testid="data-policy" className={`rounded-[var(--radius-md)] border p-3 text-xs ${trains ? "border-[color:var(--state-warning)] bg-[color:var(--state-warning-subtle)]" : "border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)]"}`}>
      <p className="font-semibold text-[color:var(--text-primary)]">{trains ? "Free-tier prompts may be used for training" : policy?.trainsOnFreeTier === "no-training" ? "Not used for training by default" : "Data policy not confirmed"}</p>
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

/** The five facts the request asked to be stated explicitly for every provider. */
function FactRow({ facts, tier, connected }: { facts: ReturnType<typeof providerAccessFacts>; tier: ConnectionTier; connected: boolean }) {
  const chips: Array<{ label: string; tone: "good" | "warn" | "neutral" }> = [
    { label: facts.costLabel, tone: facts.usableWithoutPaying ? "good" : facts.costLabel === "Paid" ? "warn" : "neutral" },
    { label: "Bring your own key", tone: "neutral" },
    { label: facts.requiresApiKey ? "API key required" : "No API key needed", tone: "neutral" },
    { label: facts.requiresRegistration ? "Account required" : "No account needed", tone: "neutral" },
    { label: facts.usageLimits ? "Has usage limits" : "No published limit", tone: facts.usageLimits ? "warn" : "neutral" },
    { label: connected ? "Connected" : "Not connected", tone: connected ? "good" : "neutral" },
  ];
  return (
    <ul className="flex flex-wrap gap-1.5">
      {chips.map((c) => (
        <li key={c.label}>
          <Chip tone={c.tone}>{c.label}</Chip>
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
