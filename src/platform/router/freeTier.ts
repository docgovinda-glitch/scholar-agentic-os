/**
 * Narrows a provider's live model list to what its free tier serves, so a free key is never offered (or tested
 * with, or routed to) a model that can only answer "no quota left". The rule per provider is data in
 * `providerCatalog.ts` (`freeModels`); no model is named here. Providers with no such rule are returned whole.
 *
 * Pure: shared by the server routes and tests.
 */
import { getCloudProvider, type CloudProviderSpec } from "../../config/providerCatalog";
import type { LiveModel } from "./modelCuration";

const CATALOG_ID: Record<string, string> = { google: "gemini", anthropic: "claude" };

export function splitFreeTier(providerId: string, live: LiveModel[]): { models: LiveModel[]; paid: string[] } {
  const spec: CloudProviderSpec | undefined = getCloudProvider(CATALOG_ID[providerId] ?? providerId);
  const rule = spec?.freeModels;
  if (!rule) return { models: live, paid: [] };
  const isFree = (m: LiveModel) => m.free === true || (rule === "zero-price" ? m.id.endsWith(":free") : rule.ids.test(m.id));
  const models: LiveModel[] = [];
  const paid: string[] = [];
  for (const m of live) {
    if (isFree(m)) models.push(m);
    else paid.push(m.id);
  }
  return { models, paid };
}
