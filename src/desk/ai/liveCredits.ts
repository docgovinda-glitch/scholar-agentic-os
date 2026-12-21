/**
 * Shared live Scholar AI credits store for the signed-in user.
 *
 * Keeps every AI pill, header badge, composer status line, and the AI Access
 * page in sync without duplicate network requests. Automatically refreshes
 * right after every completed AI response so users watch their credits update
 * live in real time.
 */
import { useEffect, useState } from "react";
import { getMyCredits, type UserCreditsSummary } from "../aiAccess/aiAccessApi";
import { authHeaders } from "../api/authHeaders";
import { isSupabaseConfigured } from "../../services/supabaseClient";
import { lastAiAnswer } from "./liveAiStatus";

export type LiveCreditsSnapshot = UserCreditsSummary;

type Listener = (c: LiveCreditsSnapshot | null) => void;

const MIN_AUTO_REFRESH_MS = 15_000;
const POST_ANSWER_DELAY_MS = 250;

let current: LiveCreditsSnapshot | null = null;
let lastFetchedAt = 0;
let inflight: Promise<LiveCreditsSnapshot | null> | null = null;
let wired = false;
let postAnswerTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<Listener>();

function emit(): void {
  for (const l of listeners) l(current);
}

function isLocalhostBrowser(): boolean {
  if (typeof window === "undefined") return false;
  const host = window.location?.hostname ?? "";
  return host === "localhost" || host === "127.0.0.1";
}

async function canFetchCredits(): Promise<boolean> {
  if (isSupabaseConfigured()) {
    const hdrs = await authHeaders().catch(() => ({} as Record<string, string>));
    if (hdrs.Authorization) return true;
    return isLocalhostBrowser();
  }
  return false;
}

function ensureWired(): void {
  if (wired || typeof window === "undefined") return;
  wired = true;

  // Refresh live credits immediately after every AI answer finishes.
  lastAiAnswer.subscribe((ans) => {
    if (!ans) return;
    if (postAnswerTimer) clearTimeout(postAnswerTimer);
    postAnswerTimer = setTimeout(() => {
      postAnswerTimer = null;
      void liveCredits.refresh(true);
    }, POST_ANSWER_DELAY_MS);
  });

  const onRefresh = () => void liveCredits.refresh(true);
  const onFocus = () => void liveCredits.refresh(false);
  window.addEventListener("scholar:ai-config-changed", onRefresh);
  window.addEventListener("scholar:credits-changed", onRefresh);
  window.addEventListener("focus", onFocus);
}

export function creditsAllowanceFor(c: LiveCreditsSnapshot): number {
  if (typeof c.creditsAllowance === "number" && c.creditsAllowance > 0) {
    return Math.max(c.creditsAllowance, c.creditsBalance);
  }
  const fallback = c.tier === "premium" ? c.weeklyCreditsLimit || 2_000_000 : 100_000;
  return Math.max(fallback, c.creditsBalance);
}

export function formatCredits(n: number): string {
  return Math.max(0, Math.floor(n)).toLocaleString("en-US");
}

export const liveCredits = {
  get(): LiveCreditsSnapshot | null {
    return current;
  },

  subscribe(listener: Listener): () => void {
    ensureWired();
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },

  set(next: LiveCreditsSnapshot | null): void {
    current = next;
    if (next) lastFetchedAt = Date.now();
    emit();
  },

  clear(): void {
    current = null;
    lastFetchedAt = 0;
    inflight = null;
    emit();
  },

  async refresh(force = false): Promise<LiveCreditsSnapshot | null> {
    if (!force && current && Date.now() - lastFetchedAt < MIN_AUTO_REFRESH_MS) {
      return current;
    }
    if (inflight) return inflight;
    inflight = (async () => {
      try {
        if (!(await canFetchCredits())) return current;
        const data = await getMyCredits();
        current = data;
        lastFetchedAt = Date.now();
        emit();
        return data;
      } catch {
        return current;
      } finally {
        inflight = null;
      }
    })();
    return inflight;
  },
};

export function useScholarCredits(enabled = true): LiveCreditsSnapshot | null {
  const [credits, setCredits] = useState<LiveCreditsSnapshot | null>(() => liveCredits.get());

  useEffect(() => {
    const unsub = liveCredits.subscribe(setCredits);
    if (enabled) {
      void liveCredits.refresh(false);
    }
    return unsub;
  }, [enabled]);

  return credits;
}
