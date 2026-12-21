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
  type PlatformProviderSummary,
} from "../aiAccess/aiAccessApi";

export type Tab = "dashboard" | "users" | "pool" | "admins" | "audit";

const TABS: Array<{ id: Tab; label: string; requiredScope?: Scope; mainAdminOnly?: boolean }> = [
  { id: "dashboard", label: "Dashboard" },
  { id: "users", label: "Users", requiredScope: "manage_users" },
  { id: "pool", label: "AI Pool", mainAdminOnly: true },
  { id: "admins", label: "Admins", requiredScope: "manage_admins" },
  { id: "audit", label: "Audit Logs" },
];

const PROVIDER_NAME_BY_ID = new Map<string, string>(CLOUD_PROVIDERS.map((p) => [p.id, p.name]));

interface ProviderGroup {
  baseProviderId: string;
  name: string;
  totalKeys: number;
  activeKeys: number;
  keys: PlatformProviderSummary[];
}

function groupProviders(providers: PlatformProviderSummary[]): ProviderGroup[] {
  const byBase = new Map<string, PlatformProviderSummary[]>();
  for (const p of providers) {
    const base = p.baseProviderId || p.providerId.split("#")[0];
    const list = byBase.get(base) ?? [];
    list.push(p);
    byBase.set(base, list);
  }
  return [...byBase.entries()]
    .map(([baseProviderId, keys]) => {
      const sorted = [...keys].sort((a, b) => (a.slot ?? 1) - (b.slot ?? 1));
      return {
        baseProviderId,
        name: PROVIDER_NAME_BY_ID.get(baseProviderId) ?? baseProviderId,
        totalKeys: sorted.length,
        activeKeys: sorted.filter((k) => k.isEnabled).length,
        keys: sorted,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

function formatExpiry(iso: string | null | undefined): string {
  if (!iso) return "7-day pass";
  const diffMs = new Date(iso).getTime() - Date.now();
  if (diffMs <= 0) return "Expired (auto-revoking)";
  const hours = Math.floor(diffMs / (60 * 60 * 1000));
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  if (days >= 1) return `Auto-revokes in ${days}d ${remHours}h`;
  if (hours >= 1) return `Auto-revokes in ${hours}h`;
  return "Auto-revokes in <1h";
}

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
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-5 py-4">
          <h1 className="text-base font-semibold tracking-tight text-[color:var(--text-primary)]">Admin</h1>
          <button type="button" onClick={onClose} className="rounded-[var(--radius-sm)] px-2.5 py-1.5 text-sm text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)]">
            {closeLabel}
          </button>
        </div>
        <nav className="mx-auto flex max-w-5xl gap-1 overflow-x-auto px-5 pb-2">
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

      <div className="mx-auto max-w-5xl px-5 py-6">
        {tab === "dashboard" && (
          <DashboardTab
            identity={identity}
            canManageUsers={canSee("users")}
            onOpenTab={onTabChange}
          />
        )}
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

function DashboardTab({
  identity,
  canManageUsers,
  onOpenTab,
}: {
  identity: AdminIdentity;
  canManageUsers: boolean;
  onOpenTab: (tab: Tab) => void;
}) {
  const [pool, setPool] = useState<AdminPoolState | null>(null);
  const [users, setUsers] = useState<UserSearchResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [filterTier, setFilterTier] = useState<"all" | "premium" | "free" | "queued">("all");
  const [filterText, setFilterText] = useState("");
  const [busyUserId, setBusyUserId] = useState<string | null>(null);

  function loadAll() {
    setLoading(true);
    setError(null);
    const jobs: Array<Promise<void>> = [];
    if (identity.isMainAdmin) {
      jobs.push(
        getAdminPool()
          .then(setPool)
          .catch((e) => setError((e as Error).message))
      );
    }
    if (canManageUsers) {
      jobs.push(
        listUsers()
          .then(setUsers)
          .catch((e) => setError((e as Error).message))
      );
    }
    Promise.all(jobs).finally(() => setLoading(false));
  }

  useEffect(loadAll, [identity.isMainAdmin, canManageUsers]);

  async function mutatePremium(
    u: UserSearchResult,
    action: "grant" | "revoke" | "extend"
  ) {
    setBusyUserId(u.userId);
    setError(null);
    setMessage(null);
    try {
      const patch =
        action === "grant"
          ? { tier: "premium" as const }
          : action === "extend"
            ? { tier: "premium" as const, extendDays: 7 }
            : { revokePremium: true };
      const wallet = await updateUserCredits(u.userId, patch);
      setUsers((prev) => prev.map((r) => (r.userId === u.userId ? { ...r, wallet } : r)));
      const label = u.email ?? u.username ?? u.userId;
      setMessage(
        action === "revoke"
          ? `Revoked Premium from ${label}.`
          : action === "extend"
            ? `Extended Premium (+7 days) for ${label}.`
            : `Granted Premium (7 days, ${wallet.creditsBalance.toLocaleString()} Credits) to ${label}.`
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusyUserId(null);
    }
  }

  const groups = groupProviders(pool?.providers ?? []);
  const totalKeys = pool?.providers.length ?? 0;
  const activeKeys = (pool?.providers ?? []).filter((p) => p.isEnabled).length;
  const totalTokensLeft = pool
    ? pool.tokenStats.estFreeTokensRemaining + pool.tokenStats.estPremiumTokensRemaining
    : 0;
  const premiumUsers = users.filter((u) => u.wallet?.tier === "premium");
  const queuedUsers = users.filter((u) => u.wallet?.status === "queued");
  const freeUsers = users.filter((u) => u.wallet?.tier !== "premium");

  const filteredUsers = users.filter((u) => {
    if (filterTier === "premium" && u.wallet?.tier !== "premium") return false;
    if (filterTier === "free" && u.wallet?.tier === "premium") return false;
    if (filterTier === "queued" && u.wallet?.status !== "queued") return false;
    if (filterText.trim()) {
      const needle = filterText.trim().toLowerCase();
      const hay = `${u.email ?? ""} ${u.username ?? ""} ${u.fullName ?? ""}`.toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-[color:var(--text-primary)]">Admin Overview</h2>
          <p className="text-xs text-[color:var(--text-muted)]">
            Live pool token capacity, connected APIs by provider, and 7-day Premium access controls.
          </p>
        </div>
        <button
          type="button"
          onClick={loadAll}
          disabled={loading}
          className="rounded-[var(--radius-sm)] border border-[color:var(--border-subtle)] px-3 py-1.5 text-xs font-medium text-[color:var(--text-primary)] disabled:opacity-50"
        >
          {loading ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      <ErrorNotice error={error} />
      {message && <p role="status" className="text-sm text-[color:var(--text-secondary)]">{message}</p>}

      {pool && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <p className="text-xs text-[color:var(--text-muted)]">Tokens Left to Use</p>
            <p className="mt-1 text-xl font-semibold text-[color:var(--text-primary)]">
              {totalTokensLeft.toLocaleString()}
            </p>
            <p className="mt-1 text-xs text-[color:var(--text-secondary)]">
              Used: {pool.tokenStats.totalTokensUsed.toLocaleString()} ({pool.tokenStats.totalInputTokens.toLocaleString()} in · {pool.tokenStats.totalOutputTokens.toLocaleString()} out)
            </p>
          </Card>

          <Card>
            <p className="text-xs text-[color:var(--text-muted)]">Connected APIs</p>
            <p className="mt-1 text-xl font-semibold text-[color:var(--text-primary)]">
              {activeKeys} / {totalKeys} keys
            </p>
            <p className="mt-1 text-xs text-[color:var(--text-secondary)]">
              Across {groups.length} provider{groups.length === 1 ? "" : "s"} · ${pool.tokenStats.blendedCostPer1mUsd}/1M est.
            </p>
          </Card>

          <Card>
            <p className="text-xs text-[color:var(--text-muted)]">Free Demo Pool</p>
            <p className="mt-1 text-xl font-semibold text-[color:var(--text-primary)]">
              ${pool.settings.freeSpentUsd.toFixed(3)} / ${pool.settings.freeMonthlyCapUsd.toFixed(2)}
            </p>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[color:var(--surface-inset)]">
              <div
                className="h-full bg-[color:var(--accent-solid)]"
                style={{
                  width: `${Math.min(100, pool.settings.freeMonthlyCapUsd > 0 ? (pool.settings.freeSpentUsd / pool.settings.freeMonthlyCapUsd) * 100 : 100)}%`,
                }}
              />
            </div>
            <p className="mt-1.5 text-xs text-[color:var(--text-secondary)]">
              ~{pool.tokenStats.estFreeTokensRemaining.toLocaleString()} tokens left · {pool.queuedCount} queued
            </p>
          </Card>

          <Card>
            <p className="text-xs text-[color:var(--text-muted)]">Premium Pool</p>
            <p className="mt-1 text-xl font-semibold text-[color:var(--text-primary)]">
              ${pool.settings.premiumSpentUsd.toFixed(3)} / ${pool.settings.premiumSeedCapUsd.toFixed(2)}
            </p>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[color:var(--surface-inset)]">
              <div
                className="h-full bg-[color:var(--accent-solid)]"
                style={{
                  width: `${Math.min(100, pool.settings.premiumSeedCapUsd > 0 ? (pool.settings.premiumSpentUsd / pool.settings.premiumSeedCapUsd) * 100 : 100)}%`,
                }}
              />
            </div>
            <p className="mt-1.5 text-xs text-[color:var(--text-secondary)]">
              ~{pool.tokenStats.estPremiumTokensRemaining.toLocaleString()} tokens left · {premiumUsers.length} Premium user{premiumUsers.length === 1 ? "" : "s"}
            </p>
          </Card>
        </div>
      )}

      {identity.isMainAdmin && pool && (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[color:var(--text-primary)]">
                Connected APIs by Provider ({groups.length} providers · {totalKeys} keys)
              </h3>
              <p className="text-xs text-[color:var(--text-muted)]">
                Shows every connected provider and how many API keys are attached to each.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onOpenTab("pool")}
              className="rounded-[var(--radius-sm)] border border-[color:var(--border-subtle)] px-3 py-1 text-xs font-medium text-[color:var(--text-primary)]"
            >
              Manage / Add API Keys
            </button>
          </div>

          {groups.length === 0 ? (
            <p className="mt-3 text-sm text-[color:var(--text-muted)]">
              No API keys connected yet. Open AI Pool to import or add keys.
            </p>
          ) : (
            <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {groups.map((g) => (
                <div
                  key={g.baseProviderId}
                  className="rounded-[var(--radius-md)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-canvas)] p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-[color:var(--text-primary)]">{g.name}</span>
                    <span className="rounded-full bg-[color:var(--accent-subtle)] px-2 py-0.5 text-xs font-medium text-[color:var(--text-primary)]">
                      {g.totalKeys} {g.totalKeys === 1 ? "key" : "keys"}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-[color:var(--text-muted)]">
                    {g.activeKeys} active{g.activeKeys < g.totalKeys ? ` · ${g.totalKeys - g.activeKeys} disabled` : ""}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {g.keys.map((k) => (
                      <span
                        key={k.providerId}
                        className={`inline-flex items-center gap-1 rounded-[var(--radius-sm)] border px-2 py-0.5 font-mono text-xs ${
                          k.isEnabled
                            ? "border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] text-[color:var(--text-primary)]"
                            : "border-[color:var(--border-subtle)] bg-[color:var(--surface-inset)] text-[color:var(--text-muted)] line-through"
                        }`}
                      >
                        #{k.slot ?? 1} {k.maskedPreview}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {identity.isMainAdmin && pool?.analytics && (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[color:var(--text-primary)]">Site Analytics (Privacy-First)</h3>
              <p className="text-xs text-[color:var(--text-muted)]">
                Cookieless traffic counters since server start ({new Date(pool.analytics.startedAt).toLocaleString()}).
              </p>
            </div>
            <span className="rounded-full bg-[color:var(--surface-inset)] px-2.5 py-0.5 text-xs font-semibold text-[color:var(--text-primary)]">
              {pool.analytics.totalPageViews.toLocaleString()} page views · {pool.analytics.totalEvents.toLocaleString()} events
            </span>
          </div>
          {pool.analytics.topPaths.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {pool.analytics.topPaths.map((item) => (
                <span
                  key={item.path}
                  className="rounded-[var(--radius-sm)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-canvas)] px-2.5 py-1 text-xs text-[color:var(--text-secondary)]"
                >
                  <strong className="text-[color:var(--text-primary)]">{item.path}</strong> · {item.views}
                </span>
              ))}
            </div>
          )}
        </Card>
      )}

      {canManageUsers && (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[color:var(--text-primary)]">
                Quick Premium Access ({users.length} users)
              </h3>
              <p className="text-xs text-[color:var(--text-muted)]">
                Grant 7-day Premium (2,000,000 Credits) or revoke immediately. Premium auto-revokes after 1 week.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ["all", `All (${users.length})`],
                  ["premium", `Premium (${premiumUsers.length})`],
                  ["free", `Free (${freeUsers.length})`],
                  ["queued", `Queued (${queuedUsers.length})`],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilterTier(key)}
                  className={`rounded-[var(--radius-sm)] border px-2.5 py-1 text-xs font-medium ${
                    filterTier === key
                      ? "border-[color:var(--accent)] bg-[color:var(--accent-subtle)] text-[color:var(--text-primary)]"
                      : "border-[color:var(--border-subtle)] text-[color:var(--text-secondary)]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <input
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="Filter users by email, username, or name…"
            className="mt-3 w-full rounded-[var(--radius-sm)] border border-[color:var(--border-control)] px-2.5 py-1.5 text-sm"
          />

          <div className="mt-3 space-y-2">
            {filteredUsers.map((u) => {
              const isPremium = u.wallet?.tier === "premium";
              const isBusy = busyUserId === u.userId;
              return (
                <div
                  key={u.userId}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-canvas)] px-3.5 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-[color:var(--text-primary)]">
                        {u.email ?? u.username ?? u.userId}
                      </span>
                      {isPremium ? (
                        <span className="rounded-full bg-[color:var(--state-success-subtle)] px-2 py-0.5 text-xs font-semibold text-[color:var(--state-success)]">
                          Premium · {formatExpiry(u.wallet?.periodResetAt)}
                        </span>
                      ) : u.wallet?.status === "queued" ? (
                        <span className="rounded-full bg-[color:var(--state-warning-subtle)] px-2 py-0.5 text-xs font-medium text-[color:var(--state-warning)]">
                          Queued #{u.wallet.queuePosition ?? 1}
                        </span>
                      ) : (
                        <span className="rounded-full bg-[color:var(--surface-inset)] px-2 py-0.5 text-xs font-medium text-[color:var(--text-secondary)]">
                          Free
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-xs text-[color:var(--text-muted)]">
                      {u.wallet
                        ? `${u.wallet.tokenBalance.toLocaleString()} tokens left (${u.wallet.creditsBalance.toLocaleString()} Credits)`
                        : "Not initialized yet (100,000 Credits on first use)"}
                    </p>
                  </div>

                  <div className="flex flex-wrap shrink-0 gap-2">
                    {isPremium ? (
                      <>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => mutatePremium(u, "extend")}
                          className="rounded-[var(--radius-sm)] border border-[color:var(--border-subtle)] px-2.5 py-1 text-xs font-medium text-[color:var(--text-primary)] disabled:opacity-50"
                        >
                          Renew +7d
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => mutatePremium(u, "revoke")}
                          className="rounded-[var(--radius-sm)] border border-[color:var(--accent-border)] bg-[color:var(--state-danger-subtle)] px-3 py-1 text-xs font-semibold text-[color:var(--state-danger)] disabled:opacity-50"
                        >
                          Revoke Premium
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => mutatePremium(u, "grant")}
                        className="rounded-[var(--radius-sm)] bg-[color:var(--accent-solid)] px-3 py-1 text-xs font-semibold text-[color:var(--text-inverse)] disabled:opacity-50"
                      >
                        Grant Premium (7d)
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
            {!loading && filteredUsers.length === 0 && (
              <p className="text-sm text-[color:var(--text-muted)]">No matching users.</p>
            )}
          </div>
        </Card>
      )}
    </div>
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

  async function adjustCredits(
    u: UserSearchResult,
    patch: { tier?: "free" | "premium"; addTokens?: number; extendDays?: number; revokePremium?: boolean }
  ) {
    setMessage(null);
    setError(null);
    try {
      const wallet = await updateUserCredits(u.userId, patch);
      setResults((rs) => rs.map((r) => (r.userId === u.userId ? { ...r, wallet } : r)));
      setMessage(
        patch.revokePremium
          ? `Revoked Premium from ${u.email ?? u.username ?? u.userId}.`
          : `Updated ${u.email ?? u.username ?? u.userId}: ${wallet.tier} (${wallet.creditsBalance.toLocaleString()} Credits).`
      );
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
                    {u.wallet.tier === "premium" && ` (${formatExpiry(u.wallet.periodResetAt)})`}
                    {u.wallet.status === "queued"
                      ? ` (queued #${u.wallet.queuePosition ?? 1})`
                      : ` · ${u.wallet.creditsBalance.toLocaleString()} Credits (${u.wallet.tokenBalance.toLocaleString()} tokens)`}
                  </>
                )}
              </p>
            </div>
            <div className="flex flex-wrap shrink-0 gap-2">
              {u.wallet?.tier === "premium" ? (
                <>
                  <button
                    type="button"
                    onClick={() => adjustCredits(u, { tier: "premium", extendDays: 7 })}
                    className="rounded-[var(--radius-sm)] border border-[color:var(--border-subtle)] px-2.5 py-1 text-xs font-medium text-[color:var(--text-primary)]"
                  >
                    Renew +7d
                  </button>
                  <button
                    type="button"
                    onClick={() => adjustCredits(u, { revokePremium: true })}
                    className="rounded-[var(--radius-sm)] border border-[color:var(--accent-border)] bg-[color:var(--state-danger-subtle)] px-2.5 py-1 text-xs font-semibold text-[color:var(--state-danger)]"
                  >
                    Revoke Premium
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => adjustCredits(u, { tier: "premium" })}
                  className="rounded-[var(--radius-sm)] bg-[color:var(--accent-solid)] px-2.5 py-1 text-xs font-semibold text-[color:var(--text-inverse)]"
                >
                  Grant Premium (7d)
                </button>
              )}
              <button type="button" onClick={() => adjustCredits(u, { addTokens: 50_000 })} className="rounded-[var(--radius-sm)] border border-[color:var(--border-subtle)] px-2 py-1 text-xs font-medium text-[color:var(--text-primary)]">
                +100k Credits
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
  const [slot, setSlot] = useState<number>(1);
  const [apiKey, setApiKey] = useState("");
  const [allowedModels, setAllowedModels] = useState("");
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
    const fc = Number(freeCap);
    const pc = Number(premiumCap);
    const fg = Number(freeGrant);
    const pw = Number(premiumWeekly);
    if (![fc, pc, fg, pw].every((n) => Number.isFinite(n) && n >= 0)) {
      setError("All pool settings must be valid non-negative numbers.");
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await updateAdminPoolSettings({
        freeMonthlyCapUsd: fc,
        premiumSeedCapUsd: pc,
        freeGrantTokens: fg,
        premiumWeeklyTokens: pw,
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
    const inNum = Number(inCost);
    const outNum = Number(outCost);
    const prioNum = Number(priority);
    if (!Number.isFinite(inNum) || inNum < 0 || !Number.isFinite(outNum) || outNum < 0 || !Number.isFinite(prioNum) || prioNum < 0) {
      setError("Input cost, output cost, and priority must be valid non-negative numbers.");
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const parsedModels = allowedModels
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean);
      await saveAdminPoolProvider({
        providerId,
        slot,
        apiKey: apiKey.trim() || undefined,
        allowedModels: parsedModels,
        inputCostPer1mUsd: inNum,
        outputCostPer1mUsd: outNum,
        priority: prioNum,
      });
      setApiKey("");
      setMessage(`Saved ${providerId}${slot > 1 ? ` (Key #${slot})` : ""} to AI Pool.`);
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
        <div className="mt-3 grid gap-2 sm:grid-cols-3">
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
            Key slot (add multiple keys per provider)
            <select value={slot} onChange={(e) => setSlot(Number(e.target.value))} className="mt-1 w-full rounded-[var(--radius-sm)] border border-[color:var(--border-control)] bg-transparent px-2 py-1.5 text-sm">
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  Key #{n}{n === 1 ? " (Primary)" : " (Backup)"}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs text-[color:var(--text-secondary)]">
            API Key (leave blank to keep existing)
            <input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="sk-..." className="mt-1 w-full rounded-[var(--radius-sm)] border border-[color:var(--border-control)] px-2 py-1 text-sm" />
          </label>
          <label className="text-xs text-[color:var(--text-secondary)] sm:col-span-3">
            Allowed models for all users (comma-separated, blank = auto)
            <input value={allowedModels} onChange={(e) => setAllowedModels(e.target.value)} placeholder="mistral-small-latest" className="mt-1 w-full rounded-[var(--radius-sm)] border border-[color:var(--border-control)] px-2 py-1 text-sm" />
          </label>
          <label className="text-xs text-[color:var(--text-secondary)]">
            Input $/1M tokens
            <input value={inCost} onChange={(e) => setInCost(e.target.value)} className="mt-1 w-full rounded-[var(--radius-sm)] border border-[color:var(--border-control)] px-2 py-1 text-sm" />
          </label>
          <label className="text-xs text-[color:var(--text-secondary)]">
            Output $/1M tokens
            <input value={outCost} onChange={(e) => setOutCost(e.target.value)} className="mt-1 w-full rounded-[var(--radius-sm)] border border-[color:var(--border-control)] px-2 py-1 text-sm" />
          </label>
          <label className="text-xs text-[color:var(--text-secondary)]">
            Priority (lower = first)
            <input value={priority} onChange={(e) => setPriority(e.target.value)} className="mt-1 w-full rounded-[var(--radius-sm)] border border-[color:var(--border-control)] px-2 py-1 text-sm" />
          </label>
        </div>
        <div className="mt-3 flex items-center gap-2">
          <button type="button" onClick={handleAddProvider} disabled={busy} className="rounded-[var(--radius-sm)] bg-[color:var(--accent-solid)] px-3 py-1.5 text-xs font-medium text-[color:var(--text-inverse)] disabled:opacity-50">
            Save provider key
          </button>
        </div>
      </Card>

      <div className="space-y-3">
        {groupProviders(pool?.providers ?? []).map((g) => (
          <Card key={g.baseProviderId}>
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[color:var(--border-subtle)]">
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-[color:var(--text-primary)]">{g.name}</span>
                <span className="rounded-full bg-[color:var(--accent-subtle)] px-2 py-0.5 text-xs font-medium text-[color:var(--text-primary)]">
                  {g.totalKeys} {g.totalKeys === 1 ? "key connected" : "keys connected"}
                </span>
                <span className="text-xs text-[color:var(--text-muted)]">({g.activeKeys} active)</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setProviderId(g.baseProviderId);
                  setSlot(Math.min(5, g.totalKeys + 1));
                }}
                className="rounded-[var(--radius-sm)] border border-[color:var(--border-subtle)] px-2.5 py-1 text-xs font-medium text-[color:var(--text-primary)]"
              >
                + Add another key
              </button>
            </div>
            <div className="mt-2 space-y-2">
              {g.keys.map((p) => (
                <div key={p.providerId} className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-sm)] bg-[color:var(--surface-canvas)] px-3 py-2">
                  <div>
                    <span className="text-xs font-semibold text-[color:var(--text-primary)]">Key #{p.slot ?? 1}</span>
                    <span className="ml-2 font-mono text-xs text-[color:var(--text-muted)]">{p.maskedPreview}</span>
                    <span className="ml-2 text-xs text-[color:var(--text-muted)]">
                      ${p.inputCostPer1mUsd}/1M in · ${p.outputCostPer1mUsd}/1M out · priority {p.priority} · {p.isEnabled ? "enabled" : "disabled"}
                    </span>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => toggleAdminPoolProvider(p.providerId, !p.isEnabled).then(load).catch((e) => setError((e as Error).message))}
                      className="rounded-[var(--radius-sm)] border border-[color:var(--border-subtle)] px-2.5 py-1 text-xs font-medium"
                    >
                      {p.isEnabled ? "Disable" : "Enable"}
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteAdminPoolProvider(p.providerId).then(load).catch((e) => setError((e as Error).message))}
                      className="rounded-[var(--radius-sm)] px-2.5 py-1 text-xs font-medium text-[color:var(--state-danger)]"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </Card>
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
