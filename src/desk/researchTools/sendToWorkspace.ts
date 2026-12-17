/**
 * Hand-off from the research tools into the existing writing workspaces
 * (Journal OT-10 draft, Thesis OT-07 proposal): creates the project, seeds its
 * intake (title, question, citation style) and files every selected verified
 * source into its evidence ledger, then opens it. Reuses the platform's
 * project and evidence APIs; nothing here duplicates intake mapping.
 *
 * Nothing fails silently: the evidence ledger writes run with bounded
 * concurrency and every failure is reported (a warning toast for partial
 * loss, a thrown error when the hand-off cannot deliver what it promised).
 */
import { createProject, saveIntakeAnswers } from "../api/projectsApi.ts";
import { addManualSource } from "../api/claimEvidenceApi.ts";
import { showAppToast } from "../../components/ui/FeedbackSystem.tsx";
import type { VerifiedSource } from "../../domain/research/verifiedSource.ts";

export interface SendToWritingWorkspaceOptions {
  target: "draft" | "proposal";
  title: string;
  /** The research question / gap statement the draft starts from. */
  question?: string;
  sources: VerifiedSource[];
  citationStyle: string;
  navigate: (path: string) => void;
  /**
   * Smart stage landing (#6a): the writing workspace's stage that matches what
   * the sending workspace already completed (e.g. "literature" when a finished
   * literature review arrives), so the person is not sent back to step 1.
   */
  initialStage?: string;
  /** Extra material carried along (e.g. a generated literature review). */
  notes?: string;
}

/** The evidence ledger's per-hand-off cap: writing workspaces beyond this cannot absorb more rows usefully. */
const MAX_EVIDENCE_SOURCES = 15;
/** Bounded concurrency: batches of source writes, so one slow request cannot stretch the hand-off. */
const SOURCE_BATCH_SIZE = 5;

export async function sendToWritingWorkspace(options: SendToWritingWorkspaceOptions): Promise<void> {
  const formatId = options.target === "proposal" ? "OT-07" : "OT-10";
  const question = (options.question ?? options.title).trim();
  const capped = options.sources.slice(0, MAX_EVIDENCE_SOURCES);
  if (options.sources.length > MAX_EVIDENCE_SOURCES) {
    showAppToast(
      `Attaching the top ${MAX_EVIDENCE_SOURCES} of your ${options.sources.length} selected sources (the evidence ledger's cap).`,
      "info",
      4000,
    );
  }
  const project = await createProject(formatId);
  const evidence = capped
    .map((s, i) => `[${i + 1}] ${s.title}${s.venue ? ` (${s.venue}${s.year ? `, ${s.year}` : ""})` : ""}\nDOI: ${s.doi || "N/A"}`)
    .join("\n\n");
  try {
    await saveIntakeAnswers(project.projectId, {
      title: options.title,
      working_title: options.title,
      citation_style: options.citationStyle,
      research_question: question,
      researchQuestion: question,
      research_topic: question,
      preliminaryEvidence: options.notes ? `${options.notes}\n\n${evidence}` : evidence,
    });
  } catch {
    throw new Error(
      "The writing workspace was created, but its research setup could not be saved. Open it from your projects list and add the details, or try the hand-off again.",
    );
  }
  let succeeded = 0;
  let failed = 0;
  for (let i = 0; i < capped.length; i += SOURCE_BATCH_SIZE) {
    const batch = capped.slice(i, i + SOURCE_BATCH_SIZE);
    const results = await Promise.allSettled(
      batch.map((source) =>
        addManualSource(project.projectId, {
          title: source.title,
          authors: source.authors,
          year: source.year ? Number(source.year) || undefined : undefined,
          doi: source.doi,
          url: source.url,
          venue: source.venue,
          sourceType: source.doi ? "scholarly" : "web",
          authorityTier: source.isPeerReviewed ? "A" : "B",
        }),
      ),
    );
    for (const result of results) {
      if (result.status === "fulfilled") succeeded += 1;
      else failed += 1;
    }
  }
  if (capped.length > 0 && failed === capped.length) {
    throw new Error(
      `The writing workspace was created, but none of its ${capped.length} sources could be attached to the evidence ledger. Open it from your projects list and try again.`,
    );
  }
  if (failed > 0) {
    showAppToast(
      `${failed} of ${capped.length} sources could not be attached to the evidence ledger — the rest are there.`,
      "warning",
      5000,
    );
  }
  options.navigate(
    options.initialStage
      ? `/projects/${project.projectId}/${options.initialStage}`
      : `/projects/${project.projectId}`,
  );
}
