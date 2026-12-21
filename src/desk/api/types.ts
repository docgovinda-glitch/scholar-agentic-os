import type {
  ClaimEvidenceGraph,
  ProjectView,
  RubricReport,
} from "../types";

export type ClaimGraphMutationResult = ProjectView & {
  claimGraph: ClaimEvidenceGraph;
  rubric?: RubricReport;
};

export interface AiOperationalStatus {
  connected: boolean;
  statusText: string;
  tier?: "byok" | "platform" | "local" | string;
  provider?: string;
  model?: string;
  isFallback?: boolean;
  credits?: {
    tier: "free" | "premium";
    status: "active" | "queued" | "exhausted";
    creditsBalance: number;
    creditsAllowance: number;
    queuePosition: number | null;
    periodResetAt: string | null;
    poolAvailable: boolean;
  };
  capabilities: {
    text: boolean;
    vision: boolean;
    document: boolean;
    webSearch: boolean;
    deepResearch: boolean;
  };
  providers: Array<{
    id: string;
    name: string;
    model: string;
    tier: string;
  }>;
  /** True when no usable key sits on this device, but the user's account has saved AI providers. */
  accountConnected?: boolean;
  accountProviders?: Array<{ id: string; name: string }>;
}

export interface ResearchStageTelemetry {
  id: "planning" | "discovery" | "retrieval" | "analysis" | "iteration" | "synthesis" | "followup" | string;
  label: string;
  status: "running" | "completed" | "skipped" | string;
  summary?: string;
  sourcesCount?: number;
  stageNumber?: number;
  detail?: string;
}

export interface AgenticQueryRequest {
  prompt: string;
  systemPrompt?: string;
  mode?: "normal" | "search" | "deep-research";
  citationStyle?: string;
  discipline?: string;
  filters?: {
    yearPreset?: "any" | "2020-2026" | "custom";
    yearFrom?: number;
    yearTo?: number;
    scopes?: string[];
  };
  signal?: AbortSignal;
  approvedSubQuestions?: string[];
  /** Works the researcher excluded in the Deep Research plan step. */
  excludedSources?: Array<{ title?: string; doi?: string; url?: string }>;
  preRetrievedSources?: Array<{
    id?: string;
    title: string;
    url?: string;
    doi?: string;
    snippet?: string;
    authors?: string[];
    year?: number | string;
    publicationDate?: string;
    venue?: string;
    journal?: string;
    openAccessUrl?: string;
    source?: string;
    sourceType?: string;
  }>;
  files?: Array<{ name: string; text?: string; content?: string; type?: string; size?: number }>;
  history?: Array<{ role: "user" | "assistant"; content: string }>;
  onChunk?: (chunk: string) => void;
  /** The router switched model mid-answer: the words shown so far were dropped. */
  onReset?: () => void;
  /** Deep research: each search, source read, check and writing step as it happens (the live activity feed). */
  onActivity?: (activity: { kind: "search" | "read" | "check" | "write"; text: string }) => void;
  onStageUpdate?: (update: { status: string; stage?: any }) => void;
}

export interface AgenticQueryResponse {
  ok: boolean;
  text: string;
  mode?: string;
  provider?: string;
  model?: string;
  plan?: string[];
  stages?: ResearchStageTelemetry[];
  citations?: Array<{
    title?: string;
    url?: string;
    snippet?: string;
    source?: string;
    venue?: string;
    year?: number | string;
    doi?: string;
    authorityBadge?: string;
    authorityTier?: string;
    domain?: string;
    publisher?: string;
    author?: string;
    authors?: string[];
    isPrimary?: boolean;
    sourceType?: "official" | "scholarly" | "media" | "web";
    stance?: "supporting" | "contradicting" | "mentioning";
  }>;
  citationStyle?: string;
  followUps?: string[];
  error?: string;
  wordCount?: number;
  verifiedSourcesCount?: number;
  peerReviewAudit?: {
    overallVerdict: string;
    critiques: Array<{
      type: "methodology" | "bias" | "counter_argument" | "sample_size" | "generalizability";
      title: string;
      explanation: string;
      severity: "low" | "medium" | "high";
    }>;
    methodologicalStrengths: string[];
    counterTheories: string[];
  };
  burstinessMetrics?: {
    averageLength: number;
    variance: number;
    burstinessScore: number;
    isSufficientlyBurst: boolean;
  };
  recommendedWorkspaceHandoff?: {
    targetFormatId: "OT-01" | "OT-10" | "OT-07" | "OT-22";
    formatLabel: string;
    topic: string;
    suggestedTitle: string;
    wordCountTarget?: number;
    citationStyle: string;
    retrievedSources: Array<{
      title: string;
      authors: string[];
      year?: number | string;
      doi?: string;
      url?: string;
      venue?: string;
    }>;
  };
}
