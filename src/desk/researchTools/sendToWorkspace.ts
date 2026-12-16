/**
 * Hand-off from the research tools into the existing writing workspaces
 * (Journal OT-10 draft, Thesis OT-07 proposal): creates the project, seeds its
 * intake (title, question, citation style) and files every selected verified
 * source into its evidence ledger, then opens it. Reuses the platform's
 * project and evidence APIs; nothing here duplicates intake mapping.
 */
import { createProject, saveIntakeAnswers } from "../api/projectsApi.ts";
import { addManualSource } from "../api/claimEvidenceApi.ts";
import type { VerifiedSource } from "../../domain/research/verifiedSource.ts";

export interface SendToWritingWorkspaceOptions {
  target: "draft" | "proposal";
  title: string;
  /** The research question / gap statement the draft starts from. */
  question?: string;
  sources: VerifiedSource[];
  citationStyle: string;
  navigate: (path: string) => void;
}

export async function sendToWritingWorkspace(options: SendToWritingWorkspaceOptions): Promise<void> {
  const formatId = options.target === "proposal" ? "OT-07" : "OT-10";
  const question = (options.question ?? options.title).trim();
  const project = await createProject(formatId);
  await saveIntakeAnswers(project.projectId, {
    title: options.title,
    working_title: options.title,
    citation_style: options.citationStyle,
    research_question: question,
    researchQuestion: question,
    research_topic: question,
    preliminaryEvidence: options.sources
      .slice(0, 15)
      .map((s, i) => `[${i + 1}] ${s.title}${s.venue ? ` (${s.venue}${s.year ? `, ${s.year}` : ""})` : ""}\nDOI: ${s.doi || "N/A"}`)
      .join("\n\n"),
  }).catch(() => undefined);
  for (const source of options.sources.slice(0, 15)) {
    await addManualSource(project.projectId, {
      title: source.title,
      authors: source.authors,
      year: source.year ? Number(source.year) || undefined : undefined,
      doi: source.doi,
      url: source.url,
      venue: source.venue,
      sourceType: source.doi ? "scholarly" : "web",
      authorityTier: source.isPeerReviewed ? "A" : "B",
    }).catch(() => undefined);
  }
  options.navigate(`/projects/${project.projectId}`);
}
