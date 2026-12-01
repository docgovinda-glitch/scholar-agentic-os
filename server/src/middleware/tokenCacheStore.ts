import crypto from "node:crypto";
import { getRedisClient } from "../redisClient.ts";
import { __resetSecurityAlertsForTests } from "../monitoring/securityAlerts.ts";

export interface CachedTokenUser {
  id: string;
  email: string | null;
}

interface CachedTokenEntry {
  user: CachedTokenUser;
  expiresAt: number;
}

const MAX_CACHE_SIZE = 1000;
const MAX_REVOKED_CACHE_SIZE = 5000;
export const TOKEN_TTL_MS = 300_000; // 5 minutes
const DEFAULT_REVOCATION_TTL_MS = 60 * 60 * 1000; // 1 hour
const MAX_REVOCATION_TTL_MS = 24 * 60 * 60 * 1000;
const REDIS_REVOKED_PREFIX = "scholar:auth:revoked:";

export const ACCOUNT_STATUS_TTL_MS = 60_000; // 60 seconds

const tokenCache = new Map<string, CachedTokenEntry>();
const revokedTokenCache = new Map<string, number>(); // sha256(token) -> expiresAt
const accountStatusCache = new Map<string, { blocked: boolean; expiresAt: number }>();

export function clearAllAuthCaches(): void {
  tokenCache.clear();
  revokedTokenCache.clear();
  accountStatusCache.clear();
  __resetSecurityAlertsForTests();
}

function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function resolveRevocationTtlMs(token: string): number {
  const parts = token.split(".");
  if (parts.length === 3) {
    try {
      const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as { exp?: unknown };
      if (typeof payload.exp === "number") {
        const remaining = payload.exp * 1000 - Date.now();
        if (remaining <= 0) return TOKEN_TTL_MS;
        return Math.min(MAX_REVOCATION_TTL_MS, Math.max(TOKEN_TTL_MS, remaining));
      }
    } catch {
      // Fall back to default revocation TTL for non-JWT / opaque tokens.
    }
  }
  return DEFAULT_REVOCATION_TTL_MS;
}

function setLocalRevokedHash(tokenHash: string, ttlMs: number): void {
  const now = Date.now();
  if (!revokedTokenCache.has(tokenHash) && revokedTokenCache.size >= MAX_REVOKED_CACHE_SIZE) {
    for (const [k, exp] of revokedTokenCache.entries()) {
      if (exp <= now) revokedTokenCache.delete(k);
    }
    if (revokedTokenCache.size >= MAX_REVOKED_CACHE_SIZE) {
      const oldest = revokedTokenCache.keys().next().value;
      if (oldest) revokedTokenCache.delete(oldest);
    }
  }
  revokedTokenCache.set(tokenHash, now + ttlMs);
}

/**
 * Immediately invalidates an access token on logout across the in-memory LRU
 * cache, local JWT verification, and Redis-backed multi-instance deployments.
 */
export async function revokeAccessToken(token: string): Promise<void> {
  const trimmed = token.trim();
  if (!trimmed) return;

  tokenCache.delete(trimmed);
  const tokenHash = hashToken(trimmed);
  const ttlMs = resolveRevocationTtlMs(trimmed);
  setLocalRevokedHash(tokenHash, ttlMs);

  const redis = getRedisClient();
  if (redis) {
    try {
      await redis.set(`${REDIS_REVOKED_PREFIX}${tokenHash}`, "1", "PX", ttlMs);
    } catch (err) {
      console.warn(
        "[auth] Failed to persist token revocation in Redis (local denylist active):",
        err instanceof Error ? err.message : String(err)
      );
    }
  }
}

/**
 * Evicts cached tokens and cached account status for a user immediately when an
 * admin suspends, restores, or hard-deletes their account.
 */
export async function invalidateUserAuthCache(userId: string): Promise<void> {
  if (!userId) return;
  accountStatusCache.delete(userId);
  for (const [token, entry] of tokenCache.entries()) {
    if (entry.user.id === userId) {
      tokenCache.delete(token);
    }
  }
}

export async function isTokenRevoked(token: string): Promise<boolean> {
  const tokenHash = hashToken(token);
  const localExp = revokedTokenCache.get(tokenHash);
  if (localExp !== undefined) {
    if (localExp > Date.now()) {
      return true;
    }
    revokedTokenCache.delete(tokenHash);
  }

  const redis = getRedisClient();
  if (redis) {
    try {
      const val = await redis.get(`${REDIS_REVOKED_PREFIX}${tokenHash}`);
      if (val !== null) {
        setLocalRevokedHash(tokenHash, TOKEN_TTL_MS);
        return true;
      }
    } catch {
      // Transient Redis read error: rely on local revocation denylist.
    }
  }

  return false;
}

export function getCachedTokenUser(token: string): CachedTokenUser | null {
  const entry = tokenCache.get(token);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    tokenCache.delete(token);
    return null;
  }
  // LRU touch: remove and re-insert to mark most recently used
  tokenCache.delete(token);
  tokenCache.set(token, entry);
  return entry.user;
}

export function deleteCachedToken(token: string): void {
  tokenCache.delete(token);
}

export function setCachedTokenUser(token: string, user: CachedTokenUser, expSeconds?: number): void {
  let expiresAt = Date.now() + TOKEN_TTL_MS;
  if (expSeconds && typeof expSeconds === "number") {
    const jwtExpMs = expSeconds * 1000;
    expiresAt = Math.min(expiresAt, jwtExpMs);
  }
  if (tokenCache.size >= MAX_CACHE_SIZE) {
    const oldestKey = tokenCache.keys().next().value;
    if (oldestKey) tokenCache.delete(oldestKey);
  }
  tokenCache.set(token, { user, expiresAt });
}

export function getCachedAccountStatus(userId: string): { blocked: boolean; expiresAt: number } | undefined {
  return accountStatusCache.get(userId);
}

export function setCachedAccountStatus(userId: string, blocked: boolean): void {
  if (accountStatusCache.size >= MAX_CACHE_SIZE) {
    const oldestKey = accountStatusCache.keys().next().value;
    if (oldestKey) accountStatusCache.delete(oldestKey);
  }
  accountStatusCache.set(userId, { blocked, expiresAt: Date.now() + ACCOUNT_STATUS_TTL_MS });
}
