import { liveCredits } from "../ai/liveCredits";
import { getCloudProvider } from "../../config/providerCatalog";
import { postWithBrowserHandOff } from "./browserHandOff";
import { authedFetch, authedJsonFetch, json, UnauthenticatedError } from "./client";
import { providersWithStoredKey } from "../../services/userAiSettings";
import { getAiAccessStatus } from "../aiAccess/aiAccessApi";
import type {
  CoverLetter,
  GateSummary,
  GenerationJob,
  JournalRequirementsProposal,
  PeerReviewHistory,
  ReviewLens,
} from "../types";
import type { AiOperationalStatus } from "./types";

/** The server answered that no AI connection is set up (HTTP 400, code ai_provider_required). */
export class StudioNoAiSourceError extends Error {
  readonly kind = "no_ai_source" as const;
  constructor(reason: string) {
    super(reason);
    this.name = "StudioNoAiSourceError";
  }
}

/** POSTs an AI feature, completing the browser hand-off to a local model when the server asks (see `browserHandOff.ts`). */
async function postAi(url: string, body: Record<string, unknown>): Promise<Response> {
  return postWithBrowserHandOff(authedJsonFetch, url, body);
}

/** Reads a JSON answer, turning "no AI connected" into StudioNoAiSourceError so panels can point to AI Access. */
async function aiJson<T>(res: Response): Promise<T> {
  if (res.status === 400) {
    const body = (await res.json().catch(() => ({}))) as { code?: string; error?: string };
    if (body.code === "ai_provider_required") throw new StudioNoAiSourceError(body.error || "No AI is connected.");
    throw new Error(body.error || "Request failed (400)");
  }
  return json<T>(res);
}

export async function extractJournalRequirements(params: {
  projectId: string;
  guidelinesText: string;
}): Promise<{ proposal: JournalRequirementsProposal }> {
  const { projectId, ...requestBody } = params;
  const res = await postAi(`/api/projects/${encodeURIComponent(projectId)}/journal-requirements/extract`, requestBody);
  return aiJson<{ proposal: JournalRequirementsProposal }>(res);
}

export async function getManuscriptJob(projectId: string): Promise<GenerationJob | null> {
  const res = await authedFetch(`/api/projects/${encodeURIComponent(projectId)}/manuscript/job`);
  if (res.status === 404) return null;
  return json<GenerationJob>(res);
}

export function startManuscriptJob(projectId: string): Promise<GenerationJob> {
  return authedJsonFetch(`/api/projects/${encodeURIComponent(projectId)}/manuscript/start`, "POST", {}).then((r) => json(r));
}

export async function generateNextSection(params: {
  projectId: string;
}): Promise<{ generationJob: GenerationJob }> {
  const { projectId, ...requestBody } = params;
  const res = await postAi(`/api/projects/${encodeURIComponent(projectId)}/manuscript/next-section`, requestBody);
  return aiJson<{ generationJob: GenerationJob }>(res);
}

export async function runCoherenceCheck(params: {
  projectId: string;
}): Promise<{ generationJob: GenerationJob }> {
  const { projectId, ...requestBody } = params;
  const res = await postAi(`/api/projects/${encodeURIComponent(projectId)}/manuscript/coherence-check`, requestBody);
  return aiJson<{ generationJob: GenerationJob }>(res);
}

export function getPeerReviewHistory(projectId: string): Promise<PeerReviewHistory> {
  return authedFetch(`/api/projects/${encodeURIComponent(projectId)}/manuscript/peer-review`).then((r) => json(r));
}

export async function runPeerReview(params: {
  projectId: string;
  lenses?: ReviewLens[];
}): Promise<{ peerReviewHistory: PeerReviewHistory; gates: GateSummary[] }> {
  const { projectId, ...requestBody } = params;
  const res = await postAi(`/api/projects/${encodeURIComponent(projectId)}/manuscript/peer-review`, requestBody);
  return aiJson<{ peerReviewHistory: PeerReviewHistory; gates: GateSummary[] }>(res);
}

export function pauseManuscriptJob(projectId: string): Promise<GenerationJob> {
  return authedJsonFetch(`/api/projects/${encodeURIComponent(projectId)}/manuscript/pause`, "POST", {}).then((r) => json(r));
}

export function resumeManuscriptJob(projectId: string): Promise<GenerationJob> {
  return authedJsonFetch(`/api/projects/${encodeURIComponent(projectId)}/manuscript/resume`, "POST", {}).then((r) => json(r));
}

export async function getCoverLetter(projectId: string): Promise<CoverLetter | null> {
  const res = await authedFetch(`/api/projects/${encodeURIComponent(projectId)}/cover-letter`);
  if (res.status === 404) return null;
  return json<CoverLetter>(res);
}

export async function generateCoverLetter(params: {
  projectId: string;
}): Promise<{ coverLetter: CoverLetter }> {
  const { projectId, ...requestBody } = params;
  const res = await postAi(`/api/projects/${encodeURIComponent(projectId)}/cover-letter`, requestBody);
  return aiJson<{ coverLetter: CoverLetter }>(res);
}

export async function exportProject(projectId: string, format: "docx" | "odt" | "pdf"): Promise<Blob> {
  const res = await authedJsonFetch(`/api/projects/${encodeURIComponent(projectId)}/export`, "POST", { format });
  if (res.status === 401) throw new UnauthenticatedError();
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: "Export failed" }));
    throw new Error((err as { error?: string }).error || "Export failed");
  }
  return res.blob();
}

export function sendCopilotMessage(
  projectId: string,
  stage: string,
  message: string,
  history: Array<{ role: "user" | "assistant"; content: string }>
): Promise<{ ok: boolean; response: string }> {
  return authedJsonFetch(`/api/projects/${encodeURIComponent(projectId)}/agentic/copilot-chat`, "POST", { stage, message, history }).then((r) =>
    json<{ ok: boolean; response: string }>(r)
  );
}

/** "openrouter" reads as "OpenRouter", the way the provider spells itself. */
const providerName = (id: string): string => getCloudProvider(id)?.name ?? id;

/**
 * The device has no usable key, but the account may still hold saved providers (the
 * AI Access page lists those). Asking the account keeps the two surfaces honest with
 * each other: "connected on your account, add a key on this device" instead of a
 * flat "No AI is connected" that contradicts the AI Access page. Never throws.
 */
async function withAccountState(status: AiOperationalStatus): Promise<AiOperationalStatus> {
  if (status.connected) return status;
  try {
    const account = await getAiAccessStatus();
    const byok = (account.connections ?? []).filter((c) => c.tier === "byok");
    if (byok.length === 0) return status;
    return {
      ...status,
      accountConnected: true,
      accountProviders: byok.map((c) => ({ id: c.provider_id, name: providerName(c.provider_id) })),
    };
  } catch {
    return status;
  }
}

export async function getAiOperationalStatus(): Promise<AiOperationalStatus> {
  let byokProviders: string[] = [];
  try {
    byokProviders = providersWithStoredKey();
  } catch {
    byokProviders = [];
  }
  const hasClientByok = byokProviders.length > 0;

  try {
    const res = await authedFetch("/api/ai/status");
    if (res.ok) {
      const serverStatus = await res.json();
      const connected = Boolean(serverStatus.connected || hasClientByok);
      const isPlatform = !hasClientByok && serverStatus.tier === "platform";
      const activeProvider = isPlatform
        ? "Scholar AI"
        : serverStatus.providers?.[0]?.name || (hasClientByok ? providerName(byokProviders[0]) : undefined);
      const activeModel = isPlatform ? undefined : serverStatus.providers?.[0]?.model;

      if (serverStatus.credits && typeof serverStatus.credits.creditsBalance === "number") {
        const prev = liveCredits.get();
        liveCredits.set({
          tier: serverStatus.credits.tier,
          status: serverStatus.credits.status,
          creditsBalance: serverStatus.credits.creditsBalance,
          creditsAllowance: serverStatus.credits.creditsAllowance,
          weeklyCreditsLimit: prev?.weeklyCreditsLimit ?? serverStatus.credits.creditsAllowance ?? 2_000_000,
          queuePosition: serverStatus.credits.queuePosition ?? null,
          periodResetAt: serverStatus.credits.periodResetAt ?? null,
          nextPoolResetAt: prev?.nextPoolResetAt ?? "",
          poolAvailable: serverStatus.credits.poolAvailable,
          referralCode: prev?.referralCode,
          contact: prev?.contact,
        });
      }

      return withAccountState({
        connected,
        statusText: connected ? "Ready" : "AI Disconnected",
        tier: hasClientByok ? "byok" : serverStatus.tier,
        provider: activeProvider,
        model: activeModel,
        credits: serverStatus.credits,
        capabilities: {
          text: connected,
          vision: Boolean(serverStatus.capabilities?.vision || (hasClientByok && byokProviders.includes("gemini"))),
          document: true,
          webSearch: true,
          deepResearch: connected,
        },
        providers: serverStatus.providers || [],
      });
    }
  } catch {}

  return withAccountState({
    connected: hasClientByok,
    statusText: hasClientByok ? "Ready" : "AI Disconnected",
    provider: hasClientByok ? providerName(byokProviders[0]) : undefined,
    capabilities: {
      text: hasClientByok,
      vision: hasClientByok,
      document: true,
      webSearch: false,
      deepResearch: false,
    },
    providers: byokProviders.map((p: string) => ({ id: p, name: providerName(p), model: "byok", tier: "client" })),
  });
}
