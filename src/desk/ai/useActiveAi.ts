import { useEffect, useState } from "react";
import { activeConnection } from "./modelChoices";
import { creditsAllowanceFor, formatCredits, useScholarCredits } from "./liveCredits";

/** The connection that answers AI requests first, from BYOK/local or server-side Scholar AI credits. */
export function useActiveAi(): {
  isConfigured: boolean;
  isPlatform: boolean;
  providerName: string;
  modelId: string;
  creditsBalance?: number;
  creditsAllowance?: number;
  label: string;
} {
  const [active, setActive] = useState<{ provider: string; model: string } | null>(null);
  const credits = useScholarCredits();

  useEffect(() => {
    let alive = true;
    activeConnection()
      .then((c) => alive && setActive(c ? { provider: c.provider, model: c.model } : null))
      .catch(() => alive && setActive(null));
    return () => {
      alive = false;
    };
  }, []);

  if (active) {
    return {
      isConfigured: true,
      isPlatform: false,
      providerName: active.provider,
      modelId: active.model,
      label: active.provider,
    };
  }

  if (credits && credits.poolAvailable !== false) {
    const allowance = creditsAllowanceFor(credits);
    const activeCredits = credits.status === "active" && credits.creditsBalance > 0;
    return {
      isConfigured: activeCredits,
      isPlatform: true,
      providerName: "Scholar AI",
      modelId: "",
      creditsBalance: credits.creditsBalance,
      creditsAllowance: allowance,
      label:
        credits.status === "queued"
          ? `Scholar AI · Queued #${credits.queuePosition ?? 1}`
          : activeCredits
            ? `Scholar AI · ${formatCredits(credits.creditsBalance)} credits left`
            : "Scholar AI · 0 credits left",
    };
  }

  return { isConfigured: false, isPlatform: false, providerName: "", modelId: "", label: "No AI connected" };
}
