import { useEffect, useState } from "react";
import { getSupabaseClient, isSupabaseConfigured } from "../../services/supabaseClient";
import { CLOUD_PROVIDERS } from "../../config/providerCatalog";
import {
  getAdmins,
  grantAdminAccess,
  revokeAdminAccess,
  setAdminScopes,
  listUsers,
  searchUsers,
  setUserAccountStatus,
  updateUserCredits,
  deleteUserPermanently,
  getAuditLog,
  getAdminPool,
  updateAdminPoolSettings,
  saveAdminPoolProvider,
  importAdminPoolKeys,
  toggleAdminPoolProvider,
  deleteAdminPoolProvider,
  SCOPES,
  type Scope,
  type AdminRosterEntry,
  type UserSearchResult,
  type AuditLogEntry,
  type AdminPoolState,
} from "../aiAccess/aiAccessApi";

export type Tab = "users" | "pool" | "admins" | "audit";

const TABS: Array<{ id: Tab; label: string; requiredScope?: Scope; mainAdminOnly?: boolean }> = [
  { id: "users", label: "Users", requiredScope: "manage_users" },
  { id: "pool", label: "AI Pool", mainAdminOnly: true },
  { id: "admins", label: "Admins", requiredScope: "manage_admins" },
  { id: "audit", label: "Audit Logs" },
];

/** Validates a URL's :tab segment — used by AdminApp.tsx's route, since the URL is attacker/typo-controlled and Tab is not a runtime type. */
export function isAdminTab(value: string | undefined): value is Tab {
  return TABS.some((t) => t.id === value);
}

/** Friendly, one-line description of what each scope actually unlocks — used by the Admins tab's grant/edit checkboxes. */
 const SCOPE_LABELS: Record<Scope, string> = {
  manage_users: "Search, suspend/restore, and permanently delete user accounts",
  manage_admins: "Grant, revoke, and edit other admins' permissions",
};

export interface AdminIdentity {
  isMainAdmin: boolean;
  scopes: Scope[];
}

/**
 * Admin AI Infrastructure — Section 16. Reachable only at the dedicated
 * /admin URL (src/admin/AdminApp.tsx), which itself only renders this after
 * the server's /whoami confirms the signed-in account is an admin. Every
 * request this panel makes still goes through that same server-side check
 * (and, per-mutation, a requireScopeInline scope check) again on each
 * route, so this component being reachable proves nothing on its own — it's
 * the routes, not the UI, that enforce access. Tabs a caller's own scopes
 * don't cover are hidden, not merely disabled — hiding is what actually
 * keeps a limited admin from seeing controls that would just 403 anyway.
 */
export default function AdminPanel({
  onClose,
  closeLabel = "Close",
  identity,
  tab,
  onTabChange,
}: {
  onClose: () => void;
  closeLabel?: string;
  identity: AdminIdentity;
  /** Driven by the URL (/admin/:tab) in AdminApp.tsx, so each tab is directly linkable and Back/Forward move between them. */
  tab: Tab;
  onTabChange: (tab: Tab) => void;
}) {
  const canSee = (id: Tab) => {
    const t = TABS.find((x) => x.id === id);
    if (t?.mainAdminOnly) return identity.isMainAdmin;
    return !t?.requiredScope || identity.isMainAdmin || identity.scopes.includes(t.requiredScope);
  };
  const visibleTabs = TABS.filter((t) => canSee(t.id));

  return (
    <div className="min-h-screen bg-[color:var(--surface-canvas)]">
      <header className="border-b border-[color:var(--border-subtle)]">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-4 px-5 py-4">
          <h1 className="text-base font-semibold tracking-tight text-[color:var(--text-primary)]">Admin</h1>
          <button type="button" onClick={onClose} className="rounded-[var(--radius-sm)] px-2.5 py-1.5 text-sm text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)]">
            {closeLabel}
          </button>
        </div>
        <nav className="mx-auto flex max-w-4xl gap-1 overflow-x-auto px-5 pb-2">
          {visibleTabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => onTabChange(t.id)}
              className={`shrink-0 rounded-[var(--radius-sm)] px-3 py-1.5 text-sm ${
                tab === t.id ? "bg-[color:var(--surface-hover)] text-[color:var(--text-primary)] font-medium" : "text-[color:var(--text-secondary)]"
              }`}
            >
              {t.label}
            </button>
          ))}
        </nav>
      </header>

      <div className="mx-auto max-w-4xl px-5 py-6">
        {tab === "users" && canSee("users") && <UsersTab />}
        {tab === "pool" && canSee("pool") && <AiPoolTab />}
        {tab === "admins" && canSee("admins") && <AdminsTab isMainAdmin={identity.isMainAdmin} />}
        {tab === "audit" && <AuditTab />}
      </div>
    </div>
  );
}

function Card({ children }: { children: React.ReactNode }) {
  return <div className="rounded-[var(--radius-md)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] p-4">{children}</div>;
}

function ErrorNotice({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <p role="alert" className="mb-4 rounded-[var(--radius-md)] border border-[color:var(--accent-border)] bg-[color:var(--state-danger-subtle)] px-3 py-2 text-sm text-[color:var(--state-danger)]">
      {error}
    </p>
  );
}

/**
 * User accounts — search, suspend/restore (reversible, one click, no data
 * loss — profiles.account_status, now actually enforced server-side by
 * requireAuth on every route, not just the login screen), and permanent
 * deletion (irreversible — requires typing the account's own current email
 * to confirm, checked again server-side against Supabase's own record for
 * that id, not just trusted from this form).
 */
function UsersTab() {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<UserSearchResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<UserSearchResult | null>(null);
  const [confirmEmail, setConfirmEmail] = useState("");

  function loadAll() {
    setLoading(true);
    setError(null);
    listUsers()
      .then(setResults)
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(false));
  }

  useEffect(loadAll, []);

  async function handleSearch() {
    const trimmed = query.trim();
    if (!trimmed) {
      loadAll();
      return;
    }
    if (trimmed.length < 2) return;
    setSearching(true);
    setError(null);
    try {
      setResults(await searchUsers(trimmed));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSearching(false);
    }
  }

  async function toggleStatus(u: UserSearchResult) {
    setMessage(null);
    setError(null);
    const next = u.accountStatus === "suspended" ? "active" : "suspended";
    try {
      await setUserAccountStatus(u.userId, next);
      setMessage(`${next === "suspended" ? "Suspended" : "Restored"} ${u.email ?? u.username ?? u.userId}.`);
      setResults((rs) => rs.map((r) => (r.userId === u.userId ? { ...r, accountStatus: next } : r)));
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function adjustCredits(u: UserSearchResult, patch: { tier?: "free" | "premium"; addTokens?: number }) {
    setMessage(null);
    setError(null);
    try {
      const wallet = await updateUserCredits(u.userId, patch);
      setResults((rs) => rs.map((r) => (r.userId === u.userId ? { ...r, wallet } : r)));
      setMessage(`Updated ${u.email ?? u.username ?? u.userId}: ${wallet.tier} (${wallet.creditsBalance.toLocaleString()} Credits).`);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setMessage(null);
    setError(null);
    try {
      await deleteUserPermanently(deleteTarget.userId, confirmEmail);
      setMessage(`Permanently deleted ${deleteTarget.email ?? deleteTarget.userId}.`);
      setResults((rs) => rs.filter((r) => r.userId !== deleteTarget.userId));
      setDeleteTarget(null);
      setConfirmEmail("");
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <div className="space-y-4">
      <ErrorNotice error={error} />
      {message && <p role="status" className="text-sm text-[color:var(--text-secondary)]">{message}</p>}

      <Card>
        <h2 className="text-sm font-semibold text-[color:var(--text-primary)]">Users ({results.length})</h2>
        <div className="mt-2 flex gap-2">
          <input
            value={query}
            onChange={(e) => {
              const next = e.target.value;
              setQuery(next);
              if (next.trim() === "") loadAll();
            }}
            onKeyDown={(e) => e.key === "Enter" && handleSearch()}
            placeholder="Search by email or username"
            className="min-w-[220px] flex-1 rounded-[var(--radius-sm)] border border-[color:var(--border-control)] px-2.5 py-1.5 text-sm"
          />
          <button type="button" onClick={handleSearch} disabled={searching || loading} className="rounded-[var(--radius-sm)] border border-[color:var(--border-subtle)] px-3 py-1.5 text-xs font-medium disabled:opacity-50">
            {searching ? "Searching…" : "Search"}
          </button>
        </div>
      </Card>

      {loading && <p className="text-sm text-[color:var(--text-muted)]">Loading users…</p>}

      {!loading && results.length === 0 && !error && (
        <p className="text-sm text-[color:var(--text-muted)]">No users found.</p>
      )}

      <div className="space-y-2">
        {results.map((u) => (
          <div key={u.userId} className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] px-4 py-2.5">
            <div>
              <span className="text-sm font-medium text-[color:var(--text-primary)]">{u.email ?? u.username ?? u.userId}</span>
              {u.username && u.email && <span className="ml-2 text-xs text-[color:var(--text-muted)]">@{u.username}</span>}
              {u.fullName && <span className="ml-2 text-xs text-[color:var(--text-secondary)]">· {u.fullName}</span>}
              <p className="mt-0.5 text-xs text-[color:var(--text-muted)]">
                {u.accountStatus ?? "active"}
                {u.wallet && (
                  <>
                    {" · "}
                    <span className="font-medium text-[color:var(--text-primary)]">{u.wallet.tier}</span>
                    {u.wallet.status === "queued"
                      ? ` (queued #${u.wallet.queuePosition ?? 1})`
                      : ` · ${u.wallet.creditsBalance.toLocaleString()} Credits (${u.wallet.tokenBalance.toLocaleString()} tokens)`}
                  </>
                )}
              </p>
            </div>
            <div className="flex flex-wrap shrink-0 gap-2">
              <button type="button" onClick={() => adjustCredits(u, { addTokens: 50_000 })} className="rounded-[var(--radius-sm)] border border-[color:var(--border-subtle)] px-2 py-1 text-xs font-medium text-[color:var(--text-primary)]">
                +100k Credits
              </button>
              <button
                type="button"
                onClick={() => adjustCredits(u, { tier: u.wallet?.tier === "premium" ? "free" : "premium" })}
                className="rounded-[var(--radius-sm)] border border-[color:var(--border-subtle)] px-2 py-1 text-xs font-medium text-[color:var(--text-primary)]"
              >
                {u.wallet?.tier === "premium" ? "Set Free" : "Set Premium"}
              </button>
              <button type="button" onClick={() => toggleStatus(u)} className="rounded-[var(--radius-sm)] px-2.5 py-1 text-xs font-medium text-[color:var(--text-primary)]">
                {u.accountStatus === "suspended" ? "Restore" : "Suspend"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setDeleteTarget(u);
                  setConfirmEmail("");
                }}
                className="rounded-[var(--radius-sm)] px-2.5 py-1 text-xs font-medium text-[color:var(--state-danger)]"
              >
                Delete…
              </button>
            </div>
          </div>
        ))}
      </div>

      {deleteTarget && (
        <div className="rounded-[var(--radius-md)] border border-[color:var(--state-danger)] bg-[color:var(--state-danger-subtle)] p-4">
          <p className="text-sm font-semibold text-[color:var(--state-danger)]">Permanently delete this account?</p>
          <p className="mt-1 text-xs text-[color:var(--text-secondary)]">
            This is irreversible — it removes {deleteTarget.email ?? deleteTarget.userId} and everything owned by this account. Type the account's
            email ({deleteTarget.email ?? "unknown — cannot confirm by email"}) to confirm.
          </p>
          <input
            value={confirmEmail}
            onChange={(e) => setConfirmEmail(e.target.value)}
            placeholder="Type the account's email to confirm"
            className="mt-2 w-full rounded-[var(--radius-sm)] border border-[color:var(--border-control)] px-2.5 py-1.5 text-sm"
          />
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              onClick={confirmDelete}
              disabled={!confirmEmail || !deleteTarget.email}
              className="rounded-[var(--radius-sm)] bg-[color:var(--state-danger)] px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
            >
              Permanently delete
            </button>
            <button type="button" onClick={() => setDeleteTarget(null)} className="rounded-[var(--radius-sm)] border border-[color:var(--border-subtle)] px-3 py-1.5 text-xs font-medium">
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function AiPoolTab() {
  const [pool, setPool] = useState<AdminPoolState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [freeCap, setFreeCap] = useState("5");
  const [premiumCap, setPremiumCap] = useState("5");
  const [freeGrant, setFreeGrant] = useState("50000");
  const [premiumWeekly, setPremiumWeekly] = useState("1000000");

  const [providerId, setProviderId] = useState<string>(CLOUD_PROVIDERS[0]?.id ?? "mistral");
  const [apiKey, setApiKey] = useState("");
  const [freeModels, setFreeModels] = useState("");
  const [premiumModels, setPremiumModels] = useState("");
  const [inCost, setInCost] = useState("0.15");
  const [outCost, setOutCost] = useState("0.60");
  const [priority, setPriority] = useState("100");

  function load() {
    getAdminPool()
      .then((data) => {
        setPool(data);
        setFreeCap(String(data.settings.freeMonthlyCapUsd));
        setPremiumCap(String(data.settings.premiumSeedCapUsd));
        setFreeGrant(String(data.settings.freeGrantTokens));
        setPremiumWeekly(String(data.settings.premiumWeeklyTokens));
      })
      .catch((e) => setError((e as Error).message));
  }
  useEffect(load, []);

  async function saveSettings() {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await updateAdminPoolSettings({
        freeMonthlyCapUsd: Number(freeCap),
        premiumSeedCapUsd: Number(premiumCap),
        freeGrantTokens: Number(freeGrant),
        premiumWeeklyTokens: Number(premiumWeekly),
      });
      setMessage("Pool settings saved.");
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleImport() {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await importAdminPoolKeys();
      setMessage(
        res.importedCount > 0
          ? `Imported ${res.importedCount} provider(s) from your AI Access keys: ${res.providers.join(", ")}.`
          : "No saved keys found in your AI Access account."
      );
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleAddProvider() {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const parseList = (s: string) =>
        s
          .split(",")
          .map((x) => x.trim())
          .filter(Boolean);
      await saveAdminPoolProvider({
        providerId,
        apiKey: apiKey.trim() || undefined,
        allowedModelsFree: parseList(freeModels),
        allowedModelsPremium: parseList(premiumModels),
        inputCostPer1mUsd: Number(inCost) || 0.15,
        outputCostPer1mUsd: Number(outCost) || 0.6,
        priority: Number(priority) || 100,
      });
      setApiKey("");
      setMessage(`Saved ${providerId} to AI Pool.`);
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <ErrorNotice error={error} />
      {message && <p role="status" className="text-sm text-[color:var(--text-secondary)]">{message}</p>}

      {pool && (
        <>
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-[color:var(--text-primary)]">Actual Pool Token Meter (This Month)</h2>
              <span className="text-xs text-[color:var(--text-muted)]">
                Est. blended rate: ${pool.tokenStats.blendedCostPer1mUsd}/1M tokens
              </span>
            </div>
            <p className="mt-1 text-xl font-semibold text-[color:var(--text-primary)]">
              {pool.tokenStats.totalTokensUsed.toLocaleString()} tokens used{" "}
              <span className="text-xs font-normal text-[color:var(--text-muted)]">
                ({pool.tokenStats.totalInputTokens.toLocaleString()} in · {pool.tokenStats.totalOutputTokens.toLocaleString()} out)
              </span>
            </p>
            <p className="mt-1 text-xs text-[color:var(--text-secondary)]">
              Est. total pool capacity left:{" "}
              <strong>{(pool.tokenStats.estFreeTokensRemaining + pool.tokenStats.estPremiumTokensRemaining).toLocaleString()} tokens</strong>{" "}
              (Free ~{pool.tokenStats.estFreeTokensRemaining.toLocaleString()} · Premium ~{pool.tokenStats.estPremiumTokensRemaining.toLocaleString()})
            </p>
          </Card>

          <div className="grid gap-3 sm:grid-cols-2">
            <Card>
              <p className="text-xs text-[color:var(--text-muted)]">Free Demo Pool (Monthly)</p>
              <p className="mt-1 text-lg font-semibold text-[color:var(--text-primary)]">
                ${pool.settings.freeSpentUsd.toFixed(4)} / ${pool.settings.freeMonthlyCapUsd.toFixed(2)}
              </p>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[color:var(--surface-inset)]">
                <div
                  className="h-full bg-[color:var(--accent-solid)]"
                  style={{
                    width: `${Math.min(100, pool.settings.freeMonthlyCapUsd > 0 ? (pool.settings.freeSpentUsd / pool.settings.freeMonthlyCapUsd) * 100 : 100)}%`,
                  }}
                />
              </div>
              <p className="mt-2 text-xs text-[color:var(--text-secondary)]">
                Used: {pool.tokenStats.freeTokensUsed.toLocaleString()} tokens · Est. left: ~{pool.tokenStats.estFreeTokensRemaining.toLocaleString()} · Queued: {pool.queuedCount}
              </p>
            </Card>
            <Card>
              <p className="text-xs text-[color:var(--text-muted)]">Premium Pool (Monthly Seed)</p>
              <p className="mt-1 text-lg font-semibold text-[color:var(--text-primary)]">
                ${pool.settings.premiumSpentUsd.toFixed(4)} / ${pool.settings.premiumSeedCapUsd.toFixed(2)}
              </p>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[color:var(--surface-inset)]">
                <div
                  className="h-full bg-[color:var(--accent-solid)]"
                  style={{
                    width: `${Math.min(100, pool.settings.premiumSeedCapUsd > 0 ? (pool.settings.premiumSpentUsd / pool.settings.premiumSeedCapUsd) * 100 : 100)}%`,
                  }}
                />
              </div>
              <p className="mt-2 text-xs text-[color:var(--text-secondary)]">
                Used: {pool.tokenStats.premiumTokensUsed.toLocaleString()} tokens · Est. left: ~{pool.tokenStats.estPremiumTokensRemaining.toLocaleString()}
              </p>
            </Card>
          </div>
        </>
      )}

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[color:var(--text-primary)]">Pool Settings</h2>
          <button type="button" onClick={handleImport} disabled={busy} className="rounded-[var(--radius-sm)] border border-[color:var(--border-subtle)] px-3 py-1 text-xs font-medium disabled:opacity-50">
            Import from my AI Access keys
          </button>
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-4">
          <label className="text-xs text-[color:var(--text-secondary)]">
            Free cap ($/mo)
            <input value={freeCap} onChange={(e) => setFreeCap(e.target.value)} className="mt-1 w-full rounded-[var(--radius-sm)] border border-[color:var(--border-control)] px-2 py-1 text-sm" />
          </label>
          <label className="text-xs text-[color:var(--text-secondary)]">
            Premium seed ($/mo)
            <input value={premiumCap} onChange={(e) => setPremiumCap(e.target.value)} className="mt-1 w-full rounded-[var(--radius-sm)] border border-[color:var(--border-control)] px-2 py-1 text-sm" />
          </label>
          <label className="text-xs text-[color:var(--text-secondary)]">
            Free tokens (1x)
            <input value={freeGrant} onChange={(e) => setFreeGrant(e.target.value)} className="mt-1 w-full rounded-[var(--radius-sm)] border border-[color:var(--border-control)] px-2 py-1 text-sm" />
          </label>
          <label className="text-xs text-[color:var(--text-secondary)]">
            Premium weekly (1x)
            <input value={premiumWeekly} onChange={(e) => setPremiumWeekly(e.target.value)} className="mt-1 w-full rounded-[var(--radius-sm)] border border-[color:var(--border-control)] px-2 py-1 text-sm" />
          </label>
        </div>
        <button type="button" onClick={saveSettings} disabled={busy} className="mt-3 rounded-[var(--radius-sm)] border border-[color:var(--border-subtle)] px-3 py-1.5 text-xs font-medium disabled:opacity-50">
          Save settings
        </button>
      </Card>

      <Card>
        <h2 className="text-sm font-semibold text-[color:var(--text-primary)]">Add or update provider API key</h2>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <label className="text-xs text-[color:var(--text-secondary)]">
            Provider
            <select value={providerId} onChange={(e) => setProviderId(e.target.value)} className="mt-1 w-full rounded-[var(--radius-sm)] border border-[color:var(--border-control)] bg-transparent px-2 py-1.5 text-sm">
              {CLOUD_PROVIDERS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.id})
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs text-[color:var(--text-secondary)]">
            API Key (leave blank to keep existing)
            <input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="sk-..." className="mt-1 w-full rounded-[var(--radius-sm)] border border-[color:var(--border-control)] px-2 py-1 text-sm" />
          </label>
          <label className="text-xs text-[color:var(--text-secondary)]">
            Free models (comma-separated, blank = auto)
            <input value={freeModels} onChange={(e) => setFreeModels(e.target.value)} placeholder="mistral-small-latest" className="mt-1 w-full rounded-[var(--radius-sm)] border border-[color:var(--border-control)] px-2 py-1 text-sm" />
          </label>
          <label className="text-xs text-[color:var(--text-secondary)]">
            Premium models (comma-separated, blank = auto)
            <input value={premiumModels} onChange={(e) => setPremiumModels(e.target.value)} placeholder="mistral-small-latest, mistral-large-latest" className="mt-1 w-full rounded-[var(--radius-sm)] border border-[color:var(--border-control)] px-2 py-1 text-sm" />
          </label>
          <label className="text-xs text-[color:var(--text-secondary)]">
            Input $/1M tokens
            <input value={inCost} onChange={(e) => setInCost(e.target.value)} className="mt-1 w-full rounded-[var(--radius-sm)] border border-[color:var(--border-control)] px-2 py-1 text-sm" />
          </label>
          <label className="text-xs text-[color:var(--text-secondary)]">
            Output $/1M tokens
            <input value={outCost} onChange={(e) => setOutCost(e.target.value)} className="mt-1 w-full rounded-[var(--radius-sm)] border border-[color:var(--border-control)] px-2 py-1 text-sm" />
          </label>
        </div>
        <div className="mt-3 flex items-center gap-2">
          <label className="text-xs text-[color:var(--text-secondary)]">
            Priority
            <input value={priority} onChange={(e) => setPriority(e.target.value)} className="ml-2 w-20 rounded-[var(--radius-sm)] border border-[color:var(--border-control)] px-2 py-1 text-sm" />
          </label>
          <button type="button" onClick={handleAddProvider} disabled={busy} className="rounded-[var(--radius-sm)] border border-[color:var(--border-subtle)] px-3 py-1.5 text-xs font-medium disabled:opacity-50">
            Save provider
          </button>
        </div>
      </Card>

      <div className="space-y-2">
        {(pool?.providers ?? []).map((p) => (
          <div key={p.providerId} className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] px-4 py-2.5">
            <div>
              <span className="text-sm font-medium text-[color:var(--text-primary)]">{p.providerId}</span>
              <span className="ml-2 font-mono text-xs text-[color:var(--text-muted)]">{p.maskedPreview}</span>
              <p className="mt-0.5 text-xs text-[color:var(--text-muted)]">
                ${p.inputCostPer1mUsd}/1M in · ${p.outputCostPer1mUsd}/1M out · priority {p.priority} · {p.isEnabled ? "enabled" : "disabled"}
              </p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => toggleAdminPoolProvider(p.providerId, !p.isEnabled).then(load)}
                className="rounded-[var(--radius-sm)] border border-[color:var(--border-subtle)] px-2.5 py-1 text-xs font-medium"
              >
                {p.isEnabled ? "Disable" : "Enable"}
              </button>
              <button
                type="button"
                onClick={() => deleteAdminPoolProvider(p.providerId).then(load)}
                className="rounded-[var(--radius-sm)] px-2.5 py-1 text-xs font-medium text-[color:var(--state-danger)]"
              >
                Remove
              </button>
            </div>
          </div>
        ))}
        {pool && pool.providers.length === 0 && (
          <p className="text-sm text-[color:var(--text-muted)]">No platform providers configured yet. Add one above or import from your AI Access keys.</p>
        )}
      </div>
    </div>
  );
}

function ScopeCheckboxes({ selected, onChange }: { selected: Scope[]; onChange: (scopes: Scope[]) => void }) {
  function toggle(scope: Scope) {
    onChange(selected.includes(scope) ? selected.filter((s) => s !== scope) : [...selected, scope]);
  }
  return (
    <div className="mt-2 space-y-1">
      {SCOPES.map((s) => (
        <label key={s} className="flex items-start gap-2 text-xs text-[color:var(--text-secondary)]">
          <input type="checkbox" checked={selected.includes(s)} onChange={() => toggle(s)} className="mt-0.5" />
          <span>
            <span className="font-medium text-[color:var(--text-primary)]">{s}</span> — {SCOPE_LABELS[s]}
          </span>
        </label>
      ))}
    </div>
  );
}

/**
 * Who can reach this panel at all. Before this tab existed, admin_users was
 * only viewable or editable with a raw SQL statement in Supabase — invisible
 * from the app, easy to lose track of. Granting/revoking/scoping here still
 * goes through the same requireScope("manage_admins")-gated routes as
 * everything else, so this is not a new hole: an admin with that specific
 * permission is required to create or reconfigure another one.
 */
function AdminsTab({ isMainAdmin }: { isMainAdmin: boolean }) {
  const [admins, setAdmins] = useState<AdminRosterEntry[]>([]);
  const [selfId, setSelfId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [newUserId, setNewUserId] = useState("");
  const [newNote, setNewNote] = useState("");
  const [newScopes, setNewScopes] = useState<Scope[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editScopes, setEditScopes] = useState<Scope[]>([]);

  function load() {
    getAdmins().then(setAdmins).catch((e) => setError((e as Error).message));
  }
  useEffect(() => {
    load();
    if (isSupabaseConfigured()) {
      getSupabaseClient()
        .auth.getUser()
        .then(({ data }) => setSelfId(data.user?.id ?? null));
    }
  }, []);

  async function handleGrant() {
    setMessage(null);
    setError(null);
    try {
      await grantAdminAccess(newUserId.trim(), newScopes, newNote.trim() || undefined);
      setMessage(`Granted admin access to ${newUserId.trim()}.`);
      setNewUserId("");
      setNewNote("");
      setNewScopes([]);
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function handleRevoke(userId: string) {
    setMessage(null);
    setError(null);
    try {
      await revokeAdminAccess(userId);
      setMessage(`Revoked admin access from ${userId}.`);
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function handleSaveScopes(userId: string) {
    setMessage(null);
    setError(null);
    try {
      await setAdminScopes(userId, editScopes);
      setMessage(`Updated permissions for ${userId}.`);
      setEditingId(null);
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <div className="space-y-4">
      <ErrorNotice error={error} />
      {message && <p role="status" className="text-sm text-[color:var(--text-secondary)]">{message}</p>}

      <Card>
        <p className="text-xs text-[color:var(--text-muted)]">
          The hardcoded main admin (set via the server's MAIN_ADMIN_EMAIL) always has every permission and never appears below — it isn't a row in
          this table, so it can never be revoked by anyone, including itself.
          {isMainAdmin && " You are signed in as the main admin."}
        </p>
      </Card>

      <Card>
        <h2 className="text-sm font-semibold text-[color:var(--text-primary)]">Grant admin access</h2>
        <p className="mt-1 text-xs text-[color:var(--text-muted)]">
          Choose exactly which permissions this admin gets — leave all unchecked for a read-only admin who can see dashboards, usage, and the audit
          log, but change nothing.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <input
            value={newUserId}
            onChange={(e) => setNewUserId(e.target.value)}
            placeholder="User id"
            className="min-w-[220px] flex-1 rounded-[var(--radius-sm)] border border-[color:var(--border-control)] px-2.5 py-1.5 text-sm"
          />
          <input
            value={newNote}
            onChange={(e) => setNewNote(e.target.value)}
            placeholder="Note (optional)"
            className="w-56 rounded-[var(--radius-sm)] border border-[color:var(--border-control)] px-2.5 py-1.5 text-sm"
          />
        </div>
        <ScopeCheckboxes selected={newScopes} onChange={setNewScopes} />
        <button
          type="button"
          onClick={handleGrant}
          disabled={!newUserId.trim()}
          className="mt-3 rounded-[var(--radius-sm)] border border-[color:var(--border-subtle)] px-3 py-1.5 text-xs font-medium disabled:opacity-50"
        >
          Grant admin
        </button>
      </Card>

      <div className="space-y-2">
        {admins.map((a) => (
          <div key={a.userId} className="rounded-[var(--radius-md)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] px-4 py-2.5">
            <div className="flex items-center justify-between">
              <div>
                <span className="text-sm font-medium text-[color:var(--text-primary)]">{a.fullName ?? a.username ?? a.userId}</span>
                {a.username && <span className="ml-2 text-xs text-[color:var(--text-muted)]">@{a.username}</span>}
                <p className="mt-0.5 text-xs text-[color:var(--text-muted)]">
                  Granted {new Date(a.grantedAt).toLocaleDateString()}
                  {a.note ? ` — ${a.note}` : ""}
                  {a.userId === selfId ? " — this is you" : ""}
                </p>
                <p className="mt-0.5 text-xs text-[color:var(--text-secondary)]">{a.scopes.length > 0 ? a.scopes.join(", ") : "No permissions granted (read-only)"}</p>
              </div>
              {a.userId === selfId ? (
                <span
                  className="shrink-0 text-xs text-[color:var(--text-muted)]"
                  title="You can't change your own admin access or permissions here — ask another admin, or edit the database directly."
                >
                  (you)
                </span>
              ) : (
                <div className="flex shrink-0 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(editingId === a.userId ? null : a.userId);
                      setEditScopes(a.scopes);
                    }}
                    className="rounded-[var(--radius-sm)] px-2.5 py-1 text-xs font-medium text-[color:var(--text-primary)]"
                  >
                    {editingId === a.userId ? "Cancel" : "Edit permissions"}
                  </button>
                  <button type="button" onClick={() => handleRevoke(a.userId)} className="rounded-[var(--radius-sm)] px-2.5 py-1 text-xs font-medium text-[color:var(--state-danger)]">
                    Revoke
                  </button>
                </div>
              )}
            </div>
            {editingId === a.userId && a.userId !== selfId && (
              <div className="mt-2 border-t border-[color:var(--border-subtle)] pt-2">
                <ScopeCheckboxes selected={editScopes} onChange={setEditScopes} />
                <button
                  type="button"
                  onClick={() => handleSaveScopes(a.userId)}
                  className="mt-2 rounded-[var(--radius-sm)] border border-[color:var(--border-subtle)] px-3 py-1.5 text-xs font-medium"
                >
                  Save permissions
                </button>
              </div>
            )}
          </div>
        ))}
        {admins.length === 0 && !error && <p className="text-sm text-[color:var(--text-muted)]">No other admins found.</p>}
      </div>
    </div>
  );
}

function AuditTab() {
  const [rows, setRows] = useState<AuditLogEntry[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getAuditLog().then(setRows).catch((e) => setError((e as Error).message));
  }, []);

  return (
    <div className="space-y-2">
      <ErrorNotice error={error} />
      {rows.map((r) => (
        <div key={r.id} className="rounded-[var(--radius-md)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] px-4 py-2 text-sm text-[color:var(--text-secondary)]">
          <span className="font-medium text-[color:var(--text-primary)]">{r.action}</span>
          {r.target_type && ` · ${r.target_type}${r.target_id ? `:${r.target_id}` : ""}`} · {new Date(r.created_at).toLocaleString()}
        </div>
      ))}
      {rows.length === 0 && !error && <p className="text-sm text-[color:var(--text-muted)]">No admin actions recorded yet.</p>}
    </div>
  );
}
