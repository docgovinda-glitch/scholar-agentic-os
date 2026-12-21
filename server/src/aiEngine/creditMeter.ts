/**
 * User credit wallets, Free-tier monthly $5 FIFO queue, Premium weekly resets,
 * and post-flight token/USD metering.
 *
 * Internal accounting tracks exact real tokens and USD spend; user-facing UI
 * multiplies real tokens by `creditsPerToken` (default 2: 50k tokens = 100k
 * Credits for Free, 1M tokens/wk = 2M Credits/wk for Premium).
 */

import { getSupabaseRestConfig, SupabaseTable } from "../supabaseRest";
import { writeAuditLog } from "./auditLog";
import { readPlatformProvidersForRouting } from "./platformPool";

export type WalletTier = "free" | "premium";
export type WalletStatus = "active" | "queued" | "exhausted";

interface PoolSettingsRow extends Record<string, unknown> {
  id: string;
  free_monthly_cap_usd: number | string;
  premium_seed_cap_usd: number | string;
  free_grant_tokens: number | string;
  premium_weekly_tokens: number | string;
  credits_per_token: number | string;
  free_spent_usd: number | string;
  premium_spent_usd: number | string;
  period_start: string;
  updated_at: string;
}

interface WalletRow extends Record<string, unknown> {
  user_id: string;
  tier: WalletTier;
  status: WalletStatus;
  token_balance: number | string;
  weekly_token_limit: number | string;
  queue_position: number | null;
  queued_at: string | null;
  period_reset_at: string | null;
  updated_at: string;
}

interface LedgerRow extends Record<string, unknown> {
  id?: string;
  user_id: string;
  provider_id: string;
  model: string | null;
  lane: string;
  input_tokens: number;
  output_tokens: number;
  credits_delta: number;
  cost_usd: number;
  reason?: string | null;
  created_at?: string;
}

export interface PoolSettings {
  freeMonthlyCapUsd: number;
  premiumSeedCapUsd: number;
  freeGrantTokens: number;
  premiumWeeklyTokens: number;
  creditsPerToken: number;
  freeSpentUsd: number;
  premiumSpentUsd: number;
  periodStart: string;
  nextPoolResetAt: string;
}

export interface UserWallet {
  userId: string;
  tier: WalletTier;
  status: WalletStatus;
  tokenBalance: number;
  creditsBalance: number;
  creditsAllowance: number;
  weeklyTokenLimit: number;
  weeklyCreditsLimit: number;
  queuePosition: number | null;
  queuedAt: string | null;
  periodResetAt: string | null;
  nextPoolResetAt: string;
}

function settingsTable() {
  const config = getSupabaseRestConfig();
  if (!config) throw new Error("Supabase is not configured.");
  return new SupabaseTable<PoolSettingsRow>(config, "platform_pool_settings");
}

function walletTable() {
  const config = getSupabaseRestConfig();
  if (!config) throw new Error("Supabase is not configured.");
  return new SupabaseTable<WalletRow>(config, "user_credit_wallets");
}

function ledgerTable() {
  const config = getSupabaseRestConfig();
  if (!config) throw new Error("Supabase is not configured.");
  return new SupabaseTable<LedgerRow>(config, "credit_ledger");
}

export function startOfMonthUtc(d = new Date()): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1, 0, 0, 0, 0));
}

export function startOfNextMonthUtc(d = new Date()): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1, 0, 0, 0, 0));
}

function toSettings(row: PoolSettingsRow): PoolSettings {
  return {
    freeMonthlyCapUsd: Number(row.free_monthly_cap_usd) || 5,
    premiumSeedCapUsd: Number(row.premium_seed_cap_usd) || 5,
    freeGrantTokens: Number(row.free_grant_tokens) || 50_000,
    premiumWeeklyTokens: Number(row.premium_weekly_tokens) || 1_000_000,
    creditsPerToken: Number(row.credits_per_token) || 2,
    freeSpentUsd: Number(row.free_spent_usd) || 0,
    premiumSpentUsd: Number(row.premium_spent_usd) || 0,
    periodStart: row.period_start,
    nextPoolResetAt: startOfNextMonthUtc().toISOString(),
  };
}

function toWallet(row: WalletRow, settings: PoolSettings): UserWallet {
  const tokenBalance = Math.max(0, Number(row.token_balance) || 0);
  const weeklyTokenLimit = Math.max(0, Number(row.weekly_token_limit) || settings.premiumWeeklyTokens);
  const creditsBalance = tokenBalance * settings.creditsPerToken;
  const baseAllowance =
    row.tier === "premium"
      ? weeklyTokenLimit * settings.creditsPerToken
      : settings.freeGrantTokens * settings.creditsPerToken;
  return {
    userId: row.user_id,
    tier: row.tier,
    status: row.status,
    tokenBalance,
    creditsBalance,
    creditsAllowance: Math.max(baseAllowance, creditsBalance),
    weeklyTokenLimit,
    weeklyCreditsLimit: weeklyTokenLimit * settings.creditsPerToken,
    queuePosition: row.queue_position,
    queuedAt: row.queued_at,
    periodResetAt: row.period_reset_at,
    nextPoolResetAt: settings.nextPoolResetAt,
  };
}

/**
 * Reads pool settings and lazily performs the 1st-of-month reset (zeroing
 * `free_spent_usd` / `premium_spent_usd` and activating queued free users).
 */
export async function getPoolSettings(): Promise<PoolSettings> {
  const tbl = settingsTable();
  let row = await tbl.selectOne("id=eq.default").catch(() => undefined);
  const monthStart = startOfMonthUtc();

  if (!row) {
    const now = new Date().toISOString();
    await tbl.insert({
      id: "default",
      free_monthly_cap_usd: 5,
      premium_seed_cap_usd: 5,
      free_grant_tokens: 50_000,
      premium_weekly_tokens: 1_000_000,
      credits_per_token: 2,
      free_spent_usd: 0,
      premium_spent_usd: 0,
      period_start: monthStart.toISOString(),
      updated_at: now,
    });
    row = await tbl.selectOne("id=eq.default");
  }
  if (!row) throw new Error("Could not initialize platform_pool_settings.");

  if (new Date(row.period_start).getTime() < monthStart.getTime()) {
    const now = new Date().toISOString();
    await tbl.update("id=eq.default", {
      free_spent_usd: 0,
      premium_spent_usd: 0,
      period_start: monthStart.toISOString(),
      updated_at: now,
    });
    row = {
      ...row,
      free_spent_usd: 0,
      premium_spent_usd: 0,
      period_start: monthStart.toISOString(),
      updated_at: now,
    };
    await activateQueuedFreeUsers(toSettings(row));
  }

  return toSettings(row);
}

async function activateQueuedFreeUsers(settings: PoolSettings): Promise<void> {
  const queued = await walletTable().select("tier=eq.free&status=eq.queued&order=queued_at.asc&limit=500");
  const now = new Date().toISOString();
  for (const w of queued) {
    await walletTable().update(`user_id=eq.${encodeURIComponent(w.user_id)}`, {
      status: "active",
      token_balance: settings.freeGrantTokens,
      queue_position: null,
      queued_at: null,
      updated_at: now,
    });
  }
}

export async function updatePoolSettings(
  patch: Partial<{
    freeMonthlyCapUsd: number;
    premiumSeedCapUsd: number;
    freeGrantTokens: number;
    premiumWeeklyTokens: number;
    creditsPerToken: number;
  }>,
  adminId: string
): Promise<PoolSettings> {
  await getPoolSettings();
  const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (patch.freeMonthlyCapUsd !== undefined) update.free_monthly_cap_usd = Math.max(0, patch.freeMonthlyCapUsd);
  if (patch.premiumSeedCapUsd !== undefined) update.premium_seed_cap_usd = Math.max(0, patch.premiumSeedCapUsd);
  if (patch.freeGrantTokens !== undefined) update.free_grant_tokens = Math.max(0, Math.floor(patch.freeGrantTokens));
  if (patch.premiumWeeklyTokens !== undefined) update.premium_weekly_tokens = Math.max(0, Math.floor(patch.premiumWeeklyTokens));
  if (patch.creditsPerToken !== undefined) update.credits_per_token = Math.max(1, Math.floor(patch.creditsPerToken));

  await settingsTable().update("id=eq.default", update);
  await writeAuditLog(adminId, "update_pool_settings", "platform_pool_settings", "default", patch);
  return getPoolSettings();
}

const ONE_WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Automatically revokes Premium access once its 1-week window (`period_reset_at`)
 * has elapsed, downgrading the wallet to `free` / `exhausted` (0 balance) until
 * renewed by an admin.
 */
async function expirePremiumIfElapsed(row: WalletRow, settings: PoolSettings): Promise<WalletRow> {
  if (row.tier !== "premium" || !row.period_reset_at) return row;
  const now = new Date();
  if (new Date(row.period_reset_at).getTime() > now.getTime()) return row;

  const oldTokens = Math.max(0, Number(row.token_balance) || 0);
  const nowIso = now.toISOString();
  await walletTable().update(`user_id=eq.${encodeURIComponent(row.user_id)}`, {
    tier: "free",
    status: "exhausted",
    token_balance: 0,
    period_reset_at: null,
    updated_at: nowIso,
  });

  if (oldTokens > 0) {
    await ledgerTable()
      .insert({
        user_id: row.user_id,
        provider_id: "platform",
        model: null,
        lane: "expiry",
        input_tokens: 0,
        output_tokens: 0,
        credits_delta: -(oldTokens * settings.creditsPerToken),
        cost_usd: 0,
        reason: "premium_auto_revoked_after_7d",
      })
      .catch(() => {});
  }

  return {
    ...row,
    tier: "free",
    status: "exhausted",
    token_balance: 0,
    period_reset_at: null,
    updated_at: nowIso,
  };
}

export async function getOrCreateWallet(userId: string): Promise<UserWallet> {
  const settings = await getPoolSettings();
  const tbl = walletTable();
  let row = await tbl.selectOne(`user_id=eq.${encodeURIComponent(userId)}`).catch(() => undefined);
  const now = new Date();

  if (row) {
    row = await expirePremiumIfElapsed(row, settings);
    return toWallet(row, settings);
  }

  // New free user: grant 50k tokens if $5 monthly Free pool has budget; otherwise FIFO queue
  const freePoolAvailable = settings.freeSpentUsd < settings.freeMonthlyCapUsd;
  if (freePoolAvailable) {
    await tbl.insert({
      user_id: userId,
      tier: "free",
      status: "active",
      token_balance: settings.freeGrantTokens,
      weekly_token_limit: settings.premiumWeeklyTokens,
      queue_position: null,
      queued_at: null,
      period_reset_at: null,
      updated_at: now.toISOString(),
    });
    await ledgerTable().insert({
      user_id: userId,
      provider_id: "platform",
      model: null,
      lane: "grant",
      input_tokens: 0,
      output_tokens: 0,
      credits_delta: settings.freeGrantTokens * settings.creditsPerToken,
      cost_usd: 0,
      reason: "free_welcome_grant",
    });
  } else {
    const queued = await tbl.select("select=user_id&status=eq.queued");
    await tbl.insert({
      user_id: userId,
      tier: "free",
      status: "queued",
      token_balance: 0,
      weekly_token_limit: settings.premiumWeeklyTokens,
      queue_position: queued.length + 1,
      queued_at: now.toISOString(),
      period_reset_at: null,
      updated_at: now.toISOString(),
    });
  }

  const created = await tbl.selectOne(`user_id=eq.${encodeURIComponent(userId)}`);
  if (!created) throw new Error("Could not initialize user credit wallet.");
  return toWallet(created, settings);
}

export async function canUsePlatformTokens(userId: string): Promise<{
  allowed: boolean;
  wallet: UserWallet;
  settings: PoolSettings;
  reason?: string;
}> {
  const settings = await getPoolSettings();
  const wallet = await getOrCreateWallet(userId);

  if (wallet.status === "queued") {
    return {
      allowed: false,
      wallet,
      settings,
      reason: `Free demo credits for this month are full. You are #${wallet.queuePosition ?? 1} in the queue for next month's reset.`,
    };
  }
  if (wallet.tokenBalance <= 0 || wallet.status === "exhausted") {
    return {
      allowed: false,
      wallet,
      settings,
      reason:
        wallet.tier === "free"
          ? "Your free demo credits are used up. Connect your own API key (BYOK) or upgrade to Premium ($1/week)."
          : "Your weekly Premium credits are used up. They reset automatically on your weekly cycle.",
    };
  }
  if (wallet.tier === "free" && settings.freeSpentUsd >= settings.freeMonthlyCapUsd) {
    return {
      allowed: false,
      wallet,
      settings,
      reason: "Free demo pool has reached this month's limit. Connect your own API key (BYOK) or upgrade to Premium.",
    };
  }
  return { allowed: true, wallet, settings };
}

export async function recordPlatformUsage(params: {
  userId: string;
  providerId: string;
  model?: string | null;
  inputTokens: number;
  outputTokens: number;
}): Promise<void> {
  const totalTokens = Math.max(0, Math.floor(params.inputTokens) + Math.floor(params.outputTokens));
  if (totalTokens === 0) return;

  const settings = await getPoolSettings();
  const wallet = await getOrCreateWallet(params.userId);
  const providers = await readPlatformProvidersForRouting().catch(() => []);
  const matched = providers.find((p) => p.providerId === params.providerId || p.baseProviderId === params.providerId);
  const inRate = matched?.inputCostPer1mUsd ?? 0.15;
  const outRate = matched?.outputCostPer1mUsd ?? 0.60;
  const costUsd = (params.inputTokens * inRate + params.outputTokens * outRate) / 1_000_000;

  const nextBalance = Math.max(0, wallet.tokenBalance - totalTokens);
  const nextStatus: WalletStatus = nextBalance <= 0 ? "exhausted" : "active";

  await walletTable().update(`user_id=eq.${encodeURIComponent(params.userId)}`, {
    token_balance: nextBalance,
    status: nextStatus,
    updated_at: new Date().toISOString(),
  });

  if (wallet.tier === "free") {
    await settingsTable().update("id=eq.default", {
      free_spent_usd: Number((settings.freeSpentUsd + costUsd).toFixed(6)),
      updated_at: new Date().toISOString(),
    });
  } else {
    await settingsTable().update("id=eq.default", {
      premium_spent_usd: Number((settings.premiumSpentUsd + costUsd).toFixed(6)),
      updated_at: new Date().toISOString(),
    });
  }

  await ledgerTable().insert({
    user_id: params.userId,
    provider_id: params.providerId,
    model: params.model ?? null,
    lane: "platform",
    input_tokens: Math.max(0, Math.floor(params.inputTokens)),
    output_tokens: Math.max(0, Math.floor(params.outputTokens)),
    credits_delta: -(totalTokens * settings.creditsPerToken),
    cost_usd: Number(costUsd.toFixed(6)),
    reason: "ai_completion",
  });
}

export async function adminSetUserWallet(
  userId: string,
  patch: { tier?: WalletTier; setTokens?: number; addTokens?: number; extendDays?: number; revokePremium?: boolean },
  adminId: string
): Promise<UserWallet> {
  const current = await getOrCreateWallet(userId);
  const settings = await getPoolSettings();
  const now = new Date();

  const isRevoking = Boolean(patch.revokePremium) || (patch.tier === "free" && current.tier === "premium");
  const isGrantingPremium = patch.tier === "premium" && !isRevoking;
  const nextTier: WalletTier = isRevoking ? "free" : patch.tier ?? current.tier;

  let nextTokens = current.tokenBalance;
  if (patch.setTokens !== undefined) {
    nextTokens = Math.max(0, Math.floor(patch.setTokens));
  } else if (patch.addTokens !== undefined) {
    nextTokens = Math.max(0, current.tokenBalance + Math.floor(patch.addTokens));
  } else if (isRevoking) {
    nextTokens = 0;
  } else if (isGrantingPremium || patch.extendDays) {
    nextTokens = settings.premiumWeeklyTokens;
  }

  const nextStatus: WalletStatus = nextTokens > 0 ? "active" : "exhausted";
  let periodResetAt: string | null = null;
  if (nextTier === "premium") {
    if (patch.extendDays && patch.extendDays > 0) {
      const baseMs =
        current.tier === "premium" && current.periodResetAt
          ? Math.max(now.getTime(), new Date(current.periodResetAt).getTime())
          : now.getTime();
      periodResetAt = new Date(baseMs + patch.extendDays * 24 * 60 * 60 * 1000).toISOString();
    } else if (isGrantingPremium || !current.periodResetAt) {
      periodResetAt = new Date(now.getTime() + ONE_WEEK_MS).toISOString();
    } else {
      periodResetAt = current.periodResetAt;
    }
  }

  await walletTable().update(`user_id=eq.${encodeURIComponent(userId)}`, {
    tier: nextTier,
    status: nextStatus,
    token_balance: nextTokens,
    queue_position: null,
    queued_at: null,
    period_reset_at: periodResetAt,
    updated_at: now.toISOString(),
  });

  const delta = (nextTokens - current.tokenBalance) * settings.creditsPerToken;
  if (delta !== 0) {
    await ledgerTable().insert({
      user_id: userId,
      provider_id: "admin",
      model: null,
      lane: "admin",
      input_tokens: 0,
      output_tokens: 0,
      credits_delta: delta,
      cost_usd: 0,
      reason: isRevoking ? `premium_revoked_by_${adminId}` : `admin_adjustment_by_${adminId}`,
    });
  }

  await writeAuditLog(
    adminId,
    isRevoking ? "revoke_premium" : isGrantingPremium ? "grant_premium" : "update_user_credits",
    "user_credit_wallet",
    userId,
    {
      tier: nextTier,
      tokenBalance: nextTokens,
      creditsBalance: nextTokens * settings.creditsPerToken,
      expiresAt: periodResetAt,
    }
  );

  return getOrCreateWallet(userId);
}

export async function listAllWallets(): Promise<Record<string, UserWallet>> {
  const settings = await getPoolSettings();
  const rows = await walletTable().select("");
  const out: Record<string, UserWallet> = {};
  for (const r of rows) {
    const checked = await expirePremiumIfElapsed(r, settings);
    out[checked.user_id] = toWallet(checked, settings);
  }
  return out;
}

export async function getQueueCount(): Promise<number> {
  const rows = await walletTable().select("select=user_id&status=eq.queued");
  return rows.length;
}

const REFERRAL_BONUS_TOKENS = 25_000; // = 50,000 displayed Credits

/**
 * Awards +25,000 real tokens (+50,000 Credits) to both the referred user and
 * the referrer once per referred account, while the monthly Free pool is open.
 */
export async function claimReferralBonus(
  referredUserId: string,
  referrerId: string
): Promise<{ claimed: boolean; bonusCredits: number; reason?: string }> {
  if (!referrerId || referredUserId === referrerId) {
    return { claimed: false, bonusCredits: 0, reason: "Invalid referral." };
  }
  const settings = await getPoolSettings();
  if (settings.freeSpentUsd >= settings.freeMonthlyCapUsd) {
    return { claimed: false, bonusCredits: 0, reason: "Monthly free pool cap reached." };
  }

  const existing = await ledgerTable()
    .select(`select=id&user_id=eq.${encodeURIComponent(referredUserId)}&reason=eq.referral_bonus&limit=1`)
    .catch(() => []);
  if (existing.length > 0) {
    return { claimed: false, bonusCredits: 0, reason: "Referral bonus already claimed." };
  }

  const referrerRow = await walletTable()
    .selectOne(`user_id=eq.${encodeURIComponent(referrerId)}`)
    .catch(() => undefined);
  if (!referrerRow) {
    return { claimed: false, bonusCredits: 0, reason: "Referrer not found." };
  }

  const referredWallet = await getOrCreateWallet(referredUserId);
  const now = new Date().toISOString();
  const bonusCredits = REFERRAL_BONUS_TOKENS * settings.creditsPerToken;

  // Credit referred user
  await walletTable().update(`user_id=eq.${encodeURIComponent(referredUserId)}`, {
    token_balance: referredWallet.tokenBalance + REFERRAL_BONUS_TOKENS,
    status: "active",
    updated_at: now,
  });
  await ledgerTable().insert({
    user_id: referredUserId,
    provider_id: "referral",
    model: null,
    lane: "grant",
    input_tokens: 0,
    output_tokens: 0,
    credits_delta: bonusCredits,
    cost_usd: 0,
    reason: "referral_bonus",
  });

  // Credit referrer
  const referrerTokens = Math.max(0, Number(referrerRow.token_balance) || 0);
  await walletTable().update(`user_id=eq.${encodeURIComponent(referrerId)}`, {
    token_balance: referrerTokens + REFERRAL_BONUS_TOKENS,
    status: "active",
    updated_at: now,
  });
  await ledgerTable().insert({
    user_id: referrerId,
    provider_id: "referral",
    model: null,
    lane: "grant",
    input_tokens: 0,
    output_tokens: 0,
    credits_delta: bonusCredits,
    cost_usd: 0,
    reason: `referral_reward_${referredUserId}`,
  });

  return { claimed: true, bonusCredits };
}

export interface PoolTokenStats {
  totalInputTokens: number;
  totalOutputTokens: number;
  totalTokensUsed: number;
  freeTokensUsed: number;
  premiumTokensUsed: number;
  estFreeTokensRemaining: number;
  estPremiumTokensRemaining: number;
  blendedCostPer1mUsd: number;
}

/**
 * Computes actual token usage for the current monthly pool period from
 * `credit_ledger` + `user_credit_wallets` tiers, plus estimated remaining
 * token capacity from the configured `$5` caps and active provider rates.
 */
export async function getPoolTokenStats(settings: PoolSettings): Promise<PoolTokenStats> {
  const [ledgerRows, wallets, providers] = await Promise.all([
    ledgerTable()
      .select(
        `select=user_id,input_tokens,output_tokens&lane=eq.platform&created_at=gte.${encodeURIComponent(settings.periodStart)}`
      )
      .catch(() => [] as LedgerRow[]),
    walletTable().select("select=user_id,tier").catch(() => [] as WalletRow[]),
    readPlatformProvidersForRouting().catch(() => []),
  ]);

  const tierByUser = new Map<string, WalletTier>();
  for (const w of wallets) tierByUser.set(w.user_id, w.tier);

  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let freeTokensUsed = 0;
  let premiumTokensUsed = 0;

  for (const row of ledgerRows) {
    const inp = Math.max(0, Number(row.input_tokens) || 0);
    const out = Math.max(0, Number(row.output_tokens) || 0);
    const sum = inp + out;
    totalInputTokens += inp;
    totalOutputTokens += out;
    if (tierByUser.get(row.user_id) === "premium") {
      premiumTokensUsed += sum;
    } else {
      freeTokensUsed += sum;
    }
  }

  // Blended cost per 1M tokens at 3:1 input:output ratio from lowest-cost enabled provider (default $0.2625/1M)
  const activeRates = providers.map((p) => (p.inputCostPer1mUsd * 3 + p.outputCostPer1mUsd) / 4).filter((r) => r > 0);
  const blendedCostPer1mUsd = activeRates.length > 0 ? Math.min(...activeRates) : 0.2625;

  const freeRemainingUsd = Math.max(0, settings.freeMonthlyCapUsd - settings.freeSpentUsd);
  const premiumRemainingUsd = Math.max(0, settings.premiumSeedCapUsd - settings.premiumSpentUsd);

  return {
    totalInputTokens,
    totalOutputTokens,
    totalTokensUsed: totalInputTokens + totalOutputTokens,
    freeTokensUsed,
    premiumTokensUsed,
    estFreeTokensRemaining: Math.floor((freeRemainingUsd / blendedCostPer1mUsd) * 1_000_000),
    estPremiumTokensRemaining: Math.floor((premiumRemainingUsd / blendedCostPer1mUsd) * 1_000_000),
    blendedCostPer1mUsd: Number(blendedCostPer1mUsd.toFixed(4)),
  };
}
