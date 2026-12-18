import React, { useState, useMemo, useCallback, useEffect } from "react";
import { ChevronDown } from "lucide-react";
import { useResearchWorkspace } from "./ResearchContext";
import { saveAuthors } from "../api";
import type { Author } from "../types";
import {
  exportJournalToDocx,
  exportRefereeLetterToDocx,
  downloadBlob,
} from "./services/journalExportService";
import {
  downloadProjectExportBlob,
  downloadRefereeResponseLetterBlob,
} from "../api";
import type { WordBudgetBlueprint, RebuttalMatrixItem } from "./types";
import ReferencesCheck from "../journal/ReferencesCheck";
import ReportingChecklistPanel from "../journal/ReportingChecklistPanel";
import { parseChecklistState, suggestChecklist, type ChecklistState } from "../../domain/journal/reportingChecklist";
import { sectionsOf } from "../../domain/journal/revision";
import CitationSupportPanel, { parseSavedSupport, type SavedSupport } from "../journal/CitationSupportPanel";
import VerificationChecks, { useVerification } from "../journal/VerificationChecks";
import { LATEX_TEMPLATES, buildLatex, exportParts, packageReadme, suggestTemplate, type LatexTemplate } from "../../domain/journal/latex";
import { buildJats } from "../../domain/journal/jats";
import { numberHeadings, numberingForStyle } from "../../domain/journal/headingNumbers";
import { suggestWordLayout } from "../../domain/journal/wordLayouts";
import { parseFigures, placeFigures } from "../../domain/journal/figures";
import AuthorsEditor from "../journal/AuthorsEditor";
import { checkAuthors, creditStatement as creditFromRoles, fullName, type ManuscriptAuthor } from "../../domain/journal/authorship";
import { checkDois, lookupDoi } from "../journal/referenceApi";
import { studioEvidence } from "../../domain/journal/studioEvidence";
import { countManuscriptWords, journalTargetWords, manuscriptAnswerPatch, readManuscriptMarkdown } from "../../domain/journal/manuscriptText";
import { auditCitations, recordsForSources } from "../../domain/journal/referenceAudit";
import { cleanDoi, parseReferenceRecords, type ReferenceRecord } from "../../domain/journal/references";
import { isNumeric, renderManuscript, styleKey, type StyleKey } from "../../domain/journal/citationStyles";
import { safeParseAnswerField } from "../../shared/projectStateSchema";
import { isPlaceholderTitle } from "../projectNaming";

/** The style select's values (kept from before) and their labels. */
const STYLE_OPTIONS: Array<{ value: string; key: StyleKey; label: string }> = [
  { value: "apa7", key: "apa", label: "APA 7th Edition (author–date)" },
  { value: "ieee", key: "ieee", label: "IEEE (numbered [1])" },
  { value: "harvard", key: "harvard", label: "Harvard (author, year)" },
  { value: "chicago", key: "chicago", label: "Chicago (author–date)" },
  { value: "mla9", key: "mla", label: "MLA 9th Edition (author)" },
  { value: "vancouver", key: "vancouver", label: "Vancouver / ICMJE (numbered)" },
];
const styleSelectValue = (raw: string | undefined) => STYLE_OPTIONS.find((o) => o.key === styleKey(raw))?.value ?? "apa7";

interface PrimaryDataEntry {
  id: string;
  name?: string;
  title?: string;
  datasetName?: string;
}


export default function AuditExportMode() {
  const { project, projectId, setProject, saveProjectAnswers } = useResearchWorkspace();
  const effectiveProjectId = project?.projectId || projectId;

  const answers = useMemo(() => project?.answers || {}, [project?.answers]);
  // The user's own choice; never a made-up journal name in their export.
  const targetJournalName = String(answers.target_journal || "").trim() || "Target journal not yet selected";

  // Assembled manuscript markdown
  const manuscriptMarkdown = useMemo(() => readManuscriptMarkdown(answers), [answers]);

  // Mode 1 Word budget blueprint
  const blueprint: WordBudgetBlueprint | null = useMemo(() => {
    const raw = answers["word_budget_blueprint"] || answers["word_budget"];
    if (!raw) return null;
    try {
      return typeof raw === "string" ? JSON.parse(raw) : raw;
    } catch {
      return null;
    }
  }, [answers]);

  // Mode 4 Rebuttal matrix items
  const rebuttalMatrix: RebuttalMatrixItem[] = useMemo(() => {
    const raw = answers["rebuttal_matrix"];
    if (!raw) return [];
    try {
      const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }, [answers]);

  // Primary datasets uploaded in Mode 2
  const primaryDatasets: PrimaryDataEntry[] = useMemo(() => {
    const raw = answers["user_datasets"] || answers["user_data_entries"];
    if (!raw) return [];
    try {
      const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }, [answers]);

  // Registered sources in Mode 2

  // ── 1. Word Count Compliance ──
  // The same target and the same count the Studio and the header show:
  // the Blueprint's (or journal profile's) target, else the default 6,000.
  const targetWords = useMemo(() => journalTargetWords(answers), [answers]);
  const actualWords = useMemo(() => countManuscriptWords(manuscriptMarkdown), [manuscriptMarkdown]);

  const wordDeltaPercent = useMemo(() => {
    if (targetWords === 0) return 0;
    return Number((((actualWords - targetWords) / targetWords) * 100).toFixed(1));
  }, [actualWords, targetWords]);

  // Whether the author chose the target (Blueprint or journal profile) or it is the default.
  const targetIsDefault = !blueprint?.targetTotalWords && !(parseInt(String(answers["target_word_count"] ?? ""), 10) > 0);
  const isWordCountCompliant = actualWords > 0 && Math.abs(wordDeltaPercent) <= 5.0;

  // ── 2. References: every citation resolved, nothing retracted unacknowledged ──
  const sources = useMemo(() => studioEvidence(answers), [answers]);
  const savedRecords = useMemo(() => parseReferenceRecords(answers["reference_records"]), [answers]);
  const acknowledgedRetractions = useMemo(
    () => safeParseAnswerField<string[]>(answers["acknowledged_retractions"], []).filter((x) => typeof x === "string"),
    [answers]
  );
  const referenceAudit = useMemo(
    () => auditCitations(manuscriptMarkdown, sources, savedRecords, acknowledgedRetractions),
    [manuscriptMarkdown, sources, savedRecords, acknowledgedRetractions]
  );
  const [checkingRefs, setCheckingRefs] = useState(false);
  const [refCheckError, setRefCheckError] = useState<string | null>(null);

  // ── 3. Verification: statistics, spelling, abstract numbers, numbering ──
  const figures = useMemo(() => parseFigures(answers["manuscript_figures"]), [answers]);
  const verification = useVerification(manuscriptMarkdown, figures);

  // ── 4. 2026 Publisher Ethical Declarations ──
  const [dataAvailabilityEnabled, setDataAvailabilityEnabled] = useState(true);
  const [competingInterestsEnabled, setCompetingInterestsEnabled] = useState(true);
  const [creditEnabled, setCreditEnabled] = useState(true);
  const [aiDisclosureEnabled, setAiDisclosureEnabled] = useState(true);

  // Declarations are statements the authors make, so they start empty: only
  // the authors know their funding, interests, contributions and data access.
  // A starting draft that names their own datasets is offered, never filled in.
  const datasetDraft = useMemo(() => {
    if (primaryDatasets.length === 0) return "";
    const names = primaryDatasets.map((d) => d.title || d.name || d.id).join(", ");
    return `The data analysed in this study (${names}) are available from the corresponding author on reasonable request.`;
  }, [primaryDatasets]);

  const [dataAvailabilityStatement, setDataAvailabilityStatement] = useState(answers["data_availability_statement"] || "");
  const [competingInterestsStatement, setCompetingInterestsStatement] = useState(answers["competing_interests_statement"] || "");
  const [creditStatement, setCreditStatement] = useState(answers["credit_statement"] || "");
  const [aiDisclosureStatement, setAiDisclosureStatement] = useState(answers["ai_disclosure_statement"] || "");

  const [saveStatus, setSaveStatus] = useState<string | null>(null);

  // ── Submission Package Formatter State ──
  const [layoutMode, setLayoutMode] = useState<"1-column-double" | "2-column-camera">(
    "1-column-double"
  );
  const [citationStyle, setCitationStyle] = useState<string>(styleSelectValue(answers["citation_style"]));
  // The publisher's LaTeX class: suggested from the target journal, the author's to change.
  const [latexTemplate, setLatexTemplate] = useState<LatexTemplate>(() =>
    suggestTemplate(`${answers["target_journal"] || ""} ${answers["publisher"] || ""}`)
  );
  const latexTemplateChosen = React.useRef(false);
  // Word layout follows the suggested class until the author picks one.
  const layoutChosen = React.useRef(false);
  const [lineNumbers, setLineNumbers] = useState(true);
  const renderedManuscript = useMemo(
    () => renderManuscript(manuscriptMarkdown, recordsForSources(sources, savedRecords), styleKey(citationStyle)),
    [manuscriptMarkdown, sources, savedRecords, citationStyle]
  );
  const styleLabel = STYLE_OPTIONS.find((o) => o.value === citationStyle)?.label.replace(/ \(.*\)$/, "") ?? "APA 7th Edition";
  // The title page is the author's: start from what the project has, never a stand-in person.
  const [title, setTitle] = useState(answers["working_title"] || (project as { title?: string })?.title || "");
  const [runningHead, setRunningHead] = useState(answers["running_head"] || "");
  // Every author, in byline order, as saved on the project. An ORCID saved the
  // older way (answers.author_orcid) still belongs to the first author.
  const authorsFromProject = useCallback(
    (): ManuscriptAuthor[] =>
      (project?.authors ?? []).map((a, i) => ({
        id: a.id || `au-${i}`,
        firstName: a.firstName || "",
        surname: a.surname || "",
        affiliation: a.affiliation || "",
        email: a.email || "",
        orcid: a.orcid || (i === 0 ? answers["author_orcid"] || "" : ""),
        isCorresponding: Boolean(a.isCorresponding) || (i === 0 && !(project?.authors ?? []).some((x) => x.isCorresponding)),
        creditRoles: Array.isArray(a.creditRoles) ? a.creditRoles : [],
      })),
    [project?.authors, answers]
  );
  const [authorList, setAuthorList] = useState<ManuscriptAuthor[]>(authorsFromProject);
  const authorsDirty = React.useRef(false);
  const [authorSave, setAuthorSave] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const namedAuthors = authorList.filter((a) => fullName(a));
  const corresponding = namedAuthors.find((a) => a.isCorresponding) ?? namedAuthors[0];
  const authorName = namedAuthors.map(fullName).join(", ");
  const affiliation = namedAuthors[0]?.affiliation ?? "";
  const email = corresponding?.email ?? "";
  const orcid = corresponding?.orcid ?? "";
  const [keywords, setKeywords] = useState(answers["keywords"] || "");

  useEffect(() => {
    if (project) {
      const rawTitle = answers["working_title"] || (project as { title?: string })?.title || "";
      if (rawTitle) {
        setTitle(isPlaceholderTitle(rawTitle) ? "" : rawTitle);
      }
      if (answers["running_head"]) {
        setRunningHead(answers["running_head"]);
      }
      if (!authorsDirty.current) setAuthorList(authorsFromProject());
      if (answers["citation_style"]) {
        setCitationStyle(styleSelectValue(answers["citation_style"]));
      }
      if (!latexTemplateChosen.current) {
        const suggestedClass = suggestTemplate(`${answers["target_journal"] || ""} ${answers["publisher"] || ""}`);
        setLatexTemplate(suggestedClass);
        if (!layoutChosen.current) {
          const two = suggestWordLayout(suggestedClass) === "two_column";
          setLayoutMode(two ? "2-column-camera" : "1-column-double");
          setLineNumbers(!two);
        }
      }
      for (const [key, set] of [
        ["data_availability_statement", setDataAvailabilityStatement],
        ["competing_interests_statement", setCompetingInterestsStatement],
        ["credit_statement", setCreditStatement],
        ["ai_disclosure_statement", setAiDisclosureStatement],
        ["keywords", setKeywords],
      ] as const) {
        if (answers[key]) set(answers[key]);
      }
    }
  }, [project, answers]);

  const [isExporting, setIsExporting] = useState<string | null>(null);
  // An error stays until the author dismisses it; a success note fades on its own.
  const [exportNotice, setExportNoticeState] = useState<{ kind: "info" | "error"; text: string } | null>(null);
  const setExportNotice = (text: string) => setExportNoticeState({ kind: "info", text });
  const setExportError = (text: string) => setExportNoticeState({ kind: "error", text });
  const clearExportNotice = () => setExportNoticeState(null);
  const clearExportNoticeSoon = () => {
    setTimeout(() => setExportNoticeState(null), 5000);
  };

  // Pre-submission check status
  // The share of the five checks that pass; nothing is granted up front.
  const declarationsWritten = [
    [dataAvailabilityEnabled, dataAvailabilityStatement],
    [competingInterestsEnabled, competingInterestsStatement],
    [creditEnabled, creditStatement],
    [aiDisclosureEnabled, aiDisclosureStatement],
  ].every(([on, text]) => on && String(text).trim().length > 0);
  // A failed author save must never read as a complete title page.
  const titlePageComplete = !isPlaceholderTitle(title) && authorSave !== "error" && checkAuthors(authorList).length === 0;
  // Text checks pass only when there is text to check.
  const hasText = actualWords > 0;
  const citationsOk = hasText && referenceAudit.blocking === 0;
  const verificationOk = hasText && verification.problems === 0;
  const g7Checks = [isWordCountCompliant, citationsOk, verificationOk, declarationsWritten, titlePageComplete];
  const g7Passed = g7Checks.filter(Boolean).length;
  const g7CertifiedReady = g7Checks.every(Boolean);

  const g7CheckLabels: Array<{ label: string; ok: boolean; anchor: string }> = [
    { label: "Word count", ok: isWordCountCompliant, anchor: "check-word-count" },
    { label: "Citations", ok: citationsOk, anchor: "check-citations" },
    { label: "Verification", ok: verificationOk, anchor: "check-verification" },
    { label: "Declarations", ok: declarationsWritten, anchor: "check-declarations" },
    { label: "Title page", ok: titlePageComplete, anchor: "check-title-page" },
  ];
  const cardRefs = React.useRef<Map<string, HTMLElement>>(new Map());
  const scrollToCard = (anchor: string) => {
    cardRefs.current.get(anchor)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const [collapsedCards, setCollapsedCards] = React.useState<Record<string, boolean>>({});

  // Append Declarations to Manuscript End-Matter
  const handleAppendDeclarations = useCallback(async () => {
    if (!project) return;
    setSaveStatus("Appending declarations...");

    let declarationsText = "\n\n## Declarations\n\n";
    if (dataAvailabilityEnabled && dataAvailabilityStatement.trim()) {
      declarationsText += `**Data & Primary Material Availability:** ${dataAvailabilityStatement}\n\n`;
    }
    if (competingInterestsEnabled && competingInterestsStatement.trim()) {
      declarationsText += `**Competing Interests / Funding Declaration:** ${competingInterestsStatement}\n\n`;
    }
    if (creditEnabled && creditStatement.trim()) {
      declarationsText += `**CRediT Author Contribution Statement:** ${creditStatement}\n\n`;
    }
    if (aiDisclosureEnabled && aiDisclosureStatement.trim()) {
      declarationsText += `**Transparent Methodology & AI-Assisted Tool Disclosure:** ${aiDisclosureStatement}\n\n`;
    }

    let updatedMarkdown = manuscriptMarkdown;
    const declIndex = updatedMarkdown.indexOf("## Declarations");
    if (declIndex !== -1) {
      // Replace existing declarations
      const refIndex = updatedMarkdown.indexOf("## References", declIndex);
      if (refIndex !== -1) {
        updatedMarkdown =
          updatedMarkdown.slice(0, declIndex) +
          declarationsText.trim() +
          "\n\n" +
          updatedMarkdown.slice(refIndex);
      } else {
        updatedMarkdown = updatedMarkdown.slice(0, declIndex) + declarationsText.trim();
      }
    } else {
      // Append before References if references exist, otherwise at bottom
      const refIndex = updatedMarkdown.indexOf("## References");
      if (refIndex !== -1) {
        updatedMarkdown =
          updatedMarkdown.slice(0, refIndex) +
          declarationsText +
          updatedMarkdown.slice(refIndex);
      } else {
        updatedMarkdown += declarationsText;
      }
    }

    // Only the keys this action changes are sent (the server merges them), so answers saved elsewhere meanwhile are kept.
    const nextAnswers = {
      ...manuscriptAnswerPatch(updatedMarkdown, answers),
      data_availability_statement: dataAvailabilityStatement,
      competing_interests_statement: competingInterestsStatement,
      credit_statement: creditStatement,
      ai_disclosure_statement: aiDisclosureStatement,
      working_title: title,
      running_head: runningHead,
      author_orcid: orcid,
      keywords,
    };

    try {
      const updated = await saveProjectAnswers(effectiveProjectId, nextAnswers);
      setProject(updated);
      setSaveStatus("Declarations successfully appended to manuscript end-matter!");
      setTimeout(() => setSaveStatus(null), 4000);
    } catch {
      setSaveStatus("Failed to save declarations to project answers.");
    }
  }, [
    project,
    effectiveProjectId,
    answers,
    manuscriptMarkdown,
    dataAvailabilityEnabled,
    dataAvailabilityStatement,
    competingInterestsEnabled,
    competingInterestsStatement,
    creditEnabled,
    creditStatement,
    aiDisclosureEnabled,
    aiDisclosureStatement,
    title,
    runningHead,
    orcid,
    keywords,
    setProject,
  ]);

  // Looks up cited DOIs: a full record where there is none from the registry
  // yet, otherwise just the current retraction status. Saved on the project.
  const handleCheckReferences = useCallback(async () => {
    if (!effectiveProjectId) return;
    setCheckingRefs(true);
    setRefCheckError(null);
    try {
      const cited = new Set(referenceAudit.rows.map((r) => r.id));
      const next: Record<string, ReferenceRecord> = { ...savedRecords };
      const toLookUp: Array<{ id: string; doi: string }> = [];
      const toCheck: Array<{ id: string; doi: string }> = [];
      for (const src of sources) {
        if (!cited.has(src.id) || src.isUserData) continue;
        const rec = savedRecords[src.id];
        const doi = cleanDoi(rec?.doi ?? src.doi);
        if (!doi) continue;
        (rec && rec.registry !== "author" ? toCheck : toLookUp).push({ id: src.id, doi });
      }
      let failed = 0;
      for (const { id, doi } of toLookUp) {
        try {
          const { record } = await lookupDoi(effectiveProjectId, doi);
          next[id] = { ...record, id };
        } catch {
          failed += 1;
        }
      }
      if (toCheck.length) {
        const { results } = await checkDois(effectiveProjectId, toCheck.map((x) => x.doi));
        for (const { id, doi } of toCheck) if (results[doi]) next[id] = { ...next[id], integrity: results[doi] };
      }
      const saved = await saveProjectAnswers(effectiveProjectId, {
        reference_records: JSON.stringify(next),
        references_checked_at: new Date().toISOString(),
      });
      setProject(saved);
      if (failed) setRefCheckError(`${failed} DOI${failed === 1 ? "" : "s"} could not be found or reached; ${failed === 1 ? "it stays" : "they stay"} "Not checked".`);
    } catch (err: unknown) {
      setRefCheckError(err instanceof Error ? err.message : "The references could not be checked.");
    } finally {
      setCheckingRefs(false);
    }
  }, [effectiveProjectId, referenceAudit, savedRecords, sources, answers, setProject]);

  const handleAcknowledgeRetraction = useCallback(
    async (id: string, on: boolean) => {
      if (!effectiveProjectId) return;
      const next = on ? Array.from(new Set([...acknowledgedRetractions, id])) : acknowledgedRetractions.filter((x) => x !== id);
      const saved = await saveProjectAnswers(effectiveProjectId, { acknowledged_retractions: JSON.stringify(next) });
      setProject(saved);
    },
    [effectiveProjectId, acknowledgedRetractions, answers, setProject]
  );

  // Export waits while a citation points nowhere or to an unacknowledged retraction.
  const exportBlocked = referenceAudit.blocking > 0;
  const exportBlockedNotice = `Fix the references first: ${referenceAudit.blocking} citation${referenceAudit.blocking === 1 ? "" : "s"} ${referenceAudit.blocking === 1 ? "points" : "point"} to no source or to a retracted paper. See "2. References".`;
  // Figures and tables go after the references, numbered by first mention, with their captions.
  const exportText = useMemo(() => numberHeadings(placeFigures(renderedManuscript.markdown, figures).markdown, "none"), [renderedManuscript, figures]);
  // The same text with section numbers the way this journal family prints them, for Word, PDF and Markdown.
  const headingNumbering = numberingForStyle(styleKey(citationStyle));
  const numberedText = useMemo(() => numberHeadings(exportText, headingNumbering), [exportText, headingNumbering]);
  // The declarations the authors wrote and left switched on; nothing else.
  const writtenDeclarations = (
    [
      ["Data Availability", dataAvailabilityEnabled, dataAvailabilityStatement],
      ["Competing Interests", competingInterestsEnabled, competingInterestsStatement],
      ["Author Contributions", creditEnabled, creditStatement],
      ["Use of AI Tools", aiDisclosureEnabled, aiDisclosureStatement],
    ] as Array<[string, boolean, string]>
  )
    .filter(([, on, text]) => on && String(text).trim())
    .map(([label, , text]) => ({ label, text: String(text).trim() }));

  // Authors save on their own (blur, Enter, or a reorder/role change); only
  // an edited list is sent, and edits made while a save runs stay unsaved.
  const authorEdits = React.useRef(0);
  const handleSaveAuthors = useCallback(
    async (list: ManuscriptAuthor[]) => {
      if (!effectiveProjectId || !authorsDirty.current) return;
      const version = authorEdits.current;
      setAuthorSave("saving");
      try {
        const saved = await saveAuthors(
          effectiveProjectId,
          list.map((a) => ({ ...a, orcid: a.orcid?.trim() || undefined, affiliation: a.affiliation?.trim() || undefined })) as Author[]
        );
        if (authorEdits.current === version) authorsDirty.current = false;
        setProject(saved);
        setAuthorSave("saved");
      } catch {
        setAuthorSave("error");
      }
    },
    [effectiveProjectId, setProject]
  );

  // Export handlers
  const handleDownloadDocx = useCallback(async () => {
    if (!effectiveProjectId) return;
    if (exportBlocked) {
      setExportError(exportBlockedNotice);
      return;
    }
    let failed = false;
    setIsExporting("docx");
    setExportNotice("Compiling journal submission Word (.docx) document...");

    try {
      // Try backend endpoint first
      const blob = await downloadProjectExportBlob(effectiveProjectId, "docx", {
        template: layoutMode === "2-column-camera" ? "ieee" : "apa7",
        manuscriptMarkdown: numberedText,
        layout: layoutMode === "2-column-camera" ? "two_column" : "review",
        lineNumbers,
      });
      downloadBlob(blob, `${title.replace(/[^a-zA-Z0-9_-]/g, "_")}_Submission.docx`);
      setExportNotice("Downloaded Journal Submission (.docx) successfully.");
    } catch {
      // Client-side AST fallback using exportJournalToDocx
      try {
        await exportJournalToDocx({
          title,
          targetJournal: targetJournalName,
          template: layoutMode === "2-column-camera" ? "ieee" : "apa7",
          citationStyle,
          headingNumbering,
          authors: namedAuthors.map((a) => ({ name: fullName(a), affiliation: a.affiliation, email: a.email, isCorresponding: a.isCorresponding })),
          // The abstract goes in the front matter once; the rest keeps the manuscript's own headings.
          abstract: exportParts(exportText).abstract || answers["abstract"] || "",
          keywords: keywords.split(",").map((s) => s.trim()).filter(Boolean),
          sections: [{ section: "", content: exportParts(exportText).body }],
          declarations: {
            dataAvailability: dataAvailabilityStatement,
            conflictOfInterest: competingInterestsStatement,
            authorContributions: creditStatement,
          },
        });
        setExportNotice("Downloaded Journal Submission (.docx) successfully via AST compiler.");
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : "Error";
        failed = true;
        setExportError(`Failed to export DOCX: ${msg}`);
      }
    } finally {
      setIsExporting(null);
      if (!failed) clearExportNoticeSoon();
    }
  }, [
    lineNumbers,
    project,
    effectiveProjectId,
    layoutMode,
    title,
    citationStyle,
    authorName,
    affiliation,
    email,
    answers,
    keywords,
    exportText,
    numberedText,
    headingNumbering,
    exportBlocked,
    exportBlockedNotice,
    dataAvailabilityStatement,
    competingInterestsStatement,
    creditStatement,
  ]);

  const handleDownloadPdf = useCallback(async () => {
    if (!effectiveProjectId) return;
    if (exportBlocked) {
      setExportError(exportBlockedNotice);
      return;
    }
    let failed = false;
    setIsExporting("pdf");
    setExportNotice("Compiling camera-ready PDF document...");

    try {
      const blob = await downloadProjectExportBlob(effectiveProjectId, "pdf", {
        template: layoutMode === "2-column-camera" ? "ieee" : "nature",
        manuscriptMarkdown: numberedText,
      });
      downloadBlob(blob, `${title.replace(/[^a-zA-Z0-9_-]/g, "_")}_CameraReady.pdf`);
      setExportNotice("Downloaded Camera-Ready (.pdf) successfully.");
    } catch {
      failed = true;
      setExportError("The .pdf could not be compiled. The PDF compiler needs the backend service; check your connection and try again.");
    } finally {
      setIsExporting(null);
      if (!failed) clearExportNoticeSoon();
    }
  }, [project, effectiveProjectId, layoutMode, title, exportBlocked, exportBlockedNotice, numberedText]);

  const handleDownloadRefereeLetter = useCallback(async () => {
    if (!effectiveProjectId) return;
    let failed = false;
    setIsExporting("letter");
    setExportNotice("Compiling Point-by-Point Referee Response Letter (.docx)...");

    try {
      // Call backend route
      const blob = await downloadRefereeResponseLetterBlob(effectiveProjectId);
      downloadBlob(blob, "Referee_Response_Letter.docx");
      setExportNotice("Downloaded Referee_Response_Letter.docx successfully.");
    } catch {
      // Client-side fallback
      try {
        const letterBlob = await exportRefereeLetterToDocx(
          title,
          authorName,
          targetJournalName,
          rebuttalMatrix
        );
        downloadBlob(letterBlob, "Referee_Response_Letter.docx");
        setExportNotice("Downloaded Referee_Response_Letter.docx successfully via AST compiler.");
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : "Error";
        failed = true;
        setExportError(`Failed to export Referee Response Letter: ${msg}`);
      }
    } finally {
      setIsExporting(null);
      if (!failed) clearExportNoticeSoon();
    }
  }, [project, title, authorName, layoutMode, rebuttalMatrix]);

  const handleQuickExport = useCallback(
    (format: "latex" | "jats" | "typst" | "markdown") => {
      if (exportBlocked) {
        setExportError(exportBlockedNotice);
        return;
      }
      if (format === "markdown") {
        const blob = new Blob([numberedText], { type: "text/markdown;charset=utf-8" });
        downloadBlob(blob, `${title.replace(/[^a-zA-Z0-9_-]/g, "_")}.md`);
      } else if (format === "latex" || format === "jats") {
        const parts = exportParts(manuscriptMarkdown);
        const shared = {
          title,
          journal: String(answers.target_journal || "").trim() || undefined,
          authors: namedAuthors.map((a) => ({ name: fullName(a), affiliation: a.affiliation, email: a.email, orcid: a.orcid })),
          abstract: parts.abstract || String(answers["abstract"] || ""),
          keywords: keywords.split(",").map((k: string) => k.trim()).filter(Boolean),
          body: parts.body,
          declarations: writtenDeclarations,
          records: recordsForSources(sources, savedRecords),
          figures,
        };
        const base = title.replace(/[^a-zA-Z0-9_-]/g, "_") || "manuscript";
        if (format === "jats") {
          downloadBlob(new Blob([buildJats(shared)], { type: "application/xml;charset=utf-8" }), `${base}.xml`);
        } else {
          const pkg = buildLatex({ ...shared, template: latexTemplate, style: styleKey(citationStyle) });
          void (async () => {
            const { default: JSZip } = await import("jszip");
            const zip = new JSZip();
            zip.file("main.tex", pkg.tex);
            if (pkg.bib) zip.file("references.bib", pkg.bib);
            for (const f of pkg.files) zip.file(f.name, f.data);
            zip.file("README.txt", packageReadme(latexTemplate, shared.journal ?? ""));
            downloadBlob(await zip.generateAsync({ type: "blob" }), `${base}_latex.zip`);
          })();
        }
      } else if (format === "typst") {
        const typstContent = `#set page(paper: "a4", margin: 2.5cm)\n#set text(font: "Linux Libertine", size: 11pt)\n\n= ${title}\n\n*${authorName}*\n_${affiliation}_\n\n${exportText}`;
        const blob = new Blob([typstContent], { type: "text/plain;charset=utf-8" });
        downloadBlob(blob, `${title.replace(/[^a-zA-Z0-9_-]/g, "_")}.typ`);
      }
    },
    [exportText, numberedText, exportBlocked, exportBlockedNotice, title, authorName, affiliation, namedAuthors, answers, manuscriptMarkdown, keywords, writtenDeclarations, sources, savedRecords, latexTemplate, citationStyle, figures]
  );

  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden bg-[color:var(--surface-canvas)]">
      {/* ── Studio Header ── */}
      <div className="border-b border-[color:var(--border-control)] bg-[color:var(--surface-raised)] px-6 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-[color:var(--accent-subtle)] text-[color:var(--accent)]">
              Delivery
            </span>
            <h2 className="text-lg font-bold text-[color:var(--text-primary)]">
              Pre-Submission Check
            </h2>
          </div>
          <p className="text-xs text-[color:var(--text-secondary)] mt-0.5">
            Word count, references, verification and declarations checked before you export the submission files.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div
            className={`px-3 py-1.5 rounded-lg border text-xs font-bold flex items-center gap-2 ${
              g7CertifiedReady
                ? "bg-[color:var(--state-success-subtle)] text-[color:var(--state-success)] border-[color:var(--state-success)]"
                : "bg-[color:var(--state-warning-subtle)] text-[color:var(--state-warning)] border-[color:var(--state-warning)]"
            }`}
          >
            <span>{g7CertifiedReady ? "✓ Ready to submit" : "Action required"}</span>
            <span className="px-1.5 py-0.2 rounded bg-[color:var(--surface-raised)] text-xs">
              {g7Passed} of {g7Checks.length} checks pass
            </span>
          </div>
        </div>
      </div>

      {/* ── G7 Check Summary Strip ── */}
      <div className="border-b border-[color:var(--border-control)] bg-[color:var(--surface-canvas)] px-6 py-2 flex flex-wrap items-center gap-1.5">
        {g7CheckLabels.map((c) => (
          <button
            key={c.anchor}
            type="button"
            onClick={() => scrollToCard(c.anchor)}
            className={`inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium border transition-colors ${
              c.ok
                ? "bg-[color:var(--state-success-subtle)] text-[color:var(--state-success)] border-[color:var(--state-success)]/30 hover:opacity-80"
                : "bg-[color:var(--state-warning-subtle)] text-[color:var(--state-warning)] border-[color:var(--state-warning)]/30 hover:opacity-80"
            }`}
          >
            <span aria-hidden="true">{c.ok ? "✓" : "✗"}</span>
            <span>{c.label}</span>
          </button>
        ))}
        <span className="ml-auto text-[11px] text-[color:var(--text-muted)]">
          {g7Passed}/{g7Checks.length} checks pass
        </span>
      </div>

      {/* ── Feedback Notice ── */}
      {saveStatus && (
        <div className="bg-[color:var(--state-info-subtle)] text-[color:var(--state-info)] border-b border-[color:var(--border-control)] px-6 py-2.5 text-xs font-medium flex items-center justify-between">
          <span>{saveStatus}</span>
        </div>
      )}

      {/* ── Main Two-Panel Grid ── */}
      <div className="flex-1 overflow-y-auto p-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* ==================================================================== */}
        {/* LEFT PANEL: PRE-SUBMISSION CHECKS                                    */}
        {/* ==================================================================== */}
        <section
          aria-label="Pre-submission checks"
          className="lg:col-span-7 flex flex-col gap-6"
        >
          {/* Card Header */}
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold uppercase tracking-wider text-[color:var(--text-secondary)] flex items-center gap-2">
              <span>Pre-submission checks</span>
              <span className="text-xs font-normal normal-case text-[color:var(--text-muted)]">
                (Word budget, references, verification, declarations &amp; title page)
              </span>
            </h3>
          </div>

          {/* 1. Word Count Budget Compliance */}
          <div
            id="check-word-count"
            ref={(el) => { if (el) cardRefs.current.set("check-word-count", el); }}
            className="p-4 rounded-xl border border-[color:var(--border-control)] bg-[color:var(--surface-raised)] flex flex-col gap-3 scroll-mt-4"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCollapsedCards((c) => ({ ...c, "check-word-count": !c["check-word-count"] }))}
                  aria-expanded={!collapsedCards["check-word-count"]}
                  className="cursor-pointer text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)]"
                >
                  <ChevronDown className={`w-3.5 h-3.5 transition-transform ${collapsedCards["check-word-count"] ? "-rotate-90" : ""}`} aria-hidden="true" />
                </button>
                <span className="font-bold text-sm text-[color:var(--text-primary)]">
                  1. Word Count Budget Compliance
                </span>
                <span className="text-xs text-[color:var(--text-muted)]">
                  ({targetIsDefault ? "default target; set yours in Blueprint" : "target from Blueprint"})
                </span>
              </div>
              <span
                className={`text-xs font-bold px-2 py-0.5 rounded ${
                  isWordCountCompliant
                    ? "bg-[color:var(--state-success-subtle)] text-[color:var(--state-success)]"
                    : "bg-[color:var(--state-warning-subtle)] text-[color:var(--state-warning)]"
                }`}
              >
                {isWordCountCompliant
                  ? `Within Budget (±5% Target: ${actualWords.toLocaleString()} / ${targetWords.toLocaleString()} words, ${wordDeltaPercent > 0 ? "+" : ""}${wordDeltaPercent}%)`
                  : `Budget Deviation: ${actualWords.toLocaleString()} / ${targetWords.toLocaleString()} words (${wordDeltaPercent > 0 ? "+" : ""}${wordDeltaPercent}%)`}
              </span>
            </div>

            {!collapsedCards["check-word-count"] && (
              <>
            <div className="grid grid-cols-3 gap-3 text-xs">
              <div className="p-2.5 rounded bg-[color:var(--surface-canvas)] border border-[color:var(--border-control)]">
                <div className="text-xs text-[color:var(--text-muted)]">Actual Manuscript Words</div>
                <div className="text-base font-bold text-[color:var(--text-primary)] mt-0.5">
                  {actualWords.toLocaleString()}
                </div>
              </div>
              <div className="p-2.5 rounded bg-[color:var(--surface-canvas)] border border-[color:var(--border-control)]">
                <div className="text-xs text-[color:var(--text-muted)]">Blueprint Target</div>
                <div className="text-base font-bold text-[color:var(--text-primary)] mt-0.5">
                  {targetWords.toLocaleString()}
                </div>
              </div>
              <div className="p-2.5 rounded bg-[color:var(--surface-canvas)] border border-[color:var(--border-control)]">
                <div className="text-xs text-[color:var(--text-muted)]">Tolerance Band (±5%)</div>
                <div className="text-base font-bold text-[color:var(--text-primary)] mt-0.5">
                  {`${Math.round(targetWords * 0.95).toLocaleString()} – ${Math.round(targetWords * 1.05).toLocaleString()}`}
                </div>
              </div>
            </div>

            {blueprint?.sections && (
              <div className="mt-1 border-t border-[color:var(--border-control)] pt-2">
                <div className="text-xs font-bold text-[color:var(--text-secondary)] mb-1.5">
                  Section Budget Allocation Breakdown:
                </div>
                <div className="space-y-1 max-h-32 overflow-y-auto pr-1">
                  {blueprint.sections.map((sec) => (
                    <div
                      key={sec.id}
                      className="flex items-center justify-between text-xs py-1 px-2 rounded bg-[color:var(--surface-canvas)]"
                    >
                      <span className="font-medium text-[color:var(--text-primary)]">
                        {sec.sectionName || sec.sectionKey}
                      </span>
                      <span className="text-[color:var(--text-muted)]">
                        Target: {sec.targetWords}w
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
              </>
            )}
          </div>

          {/* 2. References */}
          <div
            id="check-citations"
            ref={(el) => { if (el) cardRefs.current.set("check-citations", el); }}
            className="scroll-mt-4 flex flex-col gap-3"
          >
          <ReferencesCheck
            audit={referenceAudit}
            references={renderedManuscript.references}
            styleLabel={styleLabel}
            numbered={isNumeric(styleKey(citationStyle))}
            hasText={hasText}
            canCheck={referenceAudit.rows.some((r) => !["missing", "data", "unregistered"].includes(r.state))}
            checking={checkingRefs}
            checkError={refCheckError}
            lastChecked={answers["references_checked_at"] || undefined}
            onCheck={handleCheckReferences}
            acknowledged={acknowledgedRetractions}
            onAcknowledge={handleAcknowledgeRetraction}
          />

          {effectiveProjectId && referenceAudit.rows.length > 0 && (
            <CitationSupportPanel
              projectId={effectiveProjectId}
              manuscript={manuscriptMarkdown}
              saved={parseSavedSupport(answers["citation_support"])}
              titleOf={(id) => sources.find((s) => s.id === id)?.title ?? id}
              onSave={async (support: SavedSupport) => {
                const saved = await saveProjectAnswers(effectiveProjectId, { citation_support: JSON.stringify(support) });
                setProject(saved);
              }}
            />
          )}

          </div>

          {/* 3. Verification */}
          <div
            id="check-verification"
            ref={(el) => { if (el) cardRefs.current.set("check-verification", el); }}
            className="scroll-mt-4"
          >
          <VerificationChecks markdown={manuscriptMarkdown} figures={figures} />
          </div>

          {/* Reporting guideline checklist (optional: CONSORT, PRISMA, STROBE, ARRIVE) */}
          {effectiveProjectId && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[color:var(--text-muted)] px-1">
                Optional · Reporting guideline checklist
              </div>
              <ReportingChecklistPanel
                stored={parseChecklistState(answers["reporting_checklist"])}
                suggested={suggestChecklist(
                  String(answers["article_type"] || ""),
                  String(answers["study_design"] || answers["methodology"] || ""),
                  title,
                  Object.entries(sectionsOf(manuscriptMarkdown))
                    .filter(([t]) => /method|design/i.test(t))
                    .map(([, text]) => text.slice(0, 2000))
                    .join(" ")
                )}
                sections={Object.keys(sectionsOf(manuscriptMarkdown))}
                title={title}
                onSave={async (state: ChecklistState | null) => {
                  const saved = await saveProjectAnswers(effectiveProjectId, { reporting_checklist: state ? JSON.stringify(state) : "" });
                  setProject(saved);
                }}
              />
            </div>
          )}

          {/* 4. 2026 Publisher Ethical & Provenance Declarations */}
          <div
            id="check-declarations"
            ref={(el) => { if (el) cardRefs.current.set("check-declarations", el); }}
            className="p-4 rounded-xl border border-[color:var(--border-control)] bg-[color:var(--surface-raised)] flex flex-col gap-4 scroll-mt-4"
          >
            <div className="flex items-center justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setCollapsedCards((c) => ({ ...c, "check-declarations": !c["check-declarations"] }))}
                    aria-expanded={!collapsedCards["check-declarations"]}
                    className="cursor-pointer text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)]"
                  >
                    <ChevronDown className={`w-3.5 h-3.5 transition-transform ${collapsedCards["check-declarations"] ? "-rotate-90" : ""}`} aria-hidden="true" />
                  </button>
                  <span className="font-bold text-sm text-[color:var(--text-primary)]">
                    4. 2026 Publisher Ethical & Provenance Declarations
                  </span>
                  <span
                    className={`text-xs font-bold px-2 py-0.5 rounded ${
                      declarationsWritten
                        ? "bg-[color:var(--state-success-subtle)] text-[color:var(--state-success)]"
                        : "bg-[color:var(--state-warning-subtle)] text-[color:var(--state-warning)]"
                    }`}
                  >
                    {declarationsWritten ? "Complete" : "Incomplete"}
                  </span>
                </div>
                <p className="text-xs text-[color:var(--text-muted)] mt-0.5">
                  ICMJE, COPE, Elsevier, Wiley standard compliance statements.
                </p>
              </div>
              <button
                type="button"
                onClick={handleAppendDeclarations}
                className="px-3 py-1.5 rounded-lg bg-[color:var(--accent-solid)] text-[color:var(--text-inverse)] hover:opacity-90 text-xs font-bold transition shadow-sm"
              >
                Append Declarations to Manuscript End-Matter
              </button>
            </div>

            {!collapsedCards["check-declarations"] && (
              <div className="flex flex-col gap-4">

            {/* Declaration 1: Data Availability */}
            <div className="p-3 rounded-lg border border-[color:var(--border-control)] bg-[color:var(--surface-canvas)] flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={dataAvailabilityEnabled}
                    onChange={(e) => setDataAvailabilityEnabled(e.target.checked)}
                    className="accent-[color:var(--accent)]"
                  />
                  <span className="text-xs font-bold text-[color:var(--text-primary)]">
                    Data & Primary Material Availability Statement
                  </span>
                </label>
                {datasetDraft && dataAvailabilityEnabled && !dataAvailabilityStatement.trim() && (
                  <button
                    type="button"
                    onClick={() => setDataAvailabilityStatement(datasetDraft)}
                    className="text-xs font-bold px-1.5 py-0.5 rounded bg-[color:var(--accent-subtle)] text-[color:var(--accent)] cursor-pointer"
                  >
                    Start from my datasets
                  </button>
                )}
              </div>
              {dataAvailabilityEnabled && (
                <textarea
                  aria-label="Data Availability Statement"
                  rows={2}
                  placeholder="Where readers can get your data, e.g. a repository and DOI, or 'available from the corresponding author on reasonable request'."
                  value={dataAvailabilityStatement}
                  onChange={(e) => setDataAvailabilityStatement(e.target.value)}
                  className="w-full text-xs p-2 rounded border border-[color:var(--border-control)] bg-[color:var(--surface-raised)] text-[color:var(--text-primary)] focus:outline-none focus:border-[color:var(--border-strong)]"
                />
              )}
            </div>

            {/* Declaration 2: Competing Interests */}
            <div className="p-3 rounded-lg border border-[color:var(--border-control)] bg-[color:var(--surface-canvas)] flex flex-col gap-2">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={competingInterestsEnabled}
                  onChange={(e) => setCompetingInterestsEnabled(e.target.checked)}
                  className="accent-[color:var(--accent)]"
                />
                <span className="text-xs font-bold text-[color:var(--text-primary)]">
                  Competing Interests / Funding Declaration
                </span>
              </label>
              {competingInterestsEnabled && (
                <textarea
                  aria-label="Competing Interests Statement"
                  rows={2}
                  placeholder="Your funding sources and any competing interests, e.g. 'The authors declare no competing interests.' Only you can state this."
                  value={competingInterestsStatement}
                  onChange={(e) => setCompetingInterestsStatement(e.target.value)}
                  className="w-full text-xs p-2 rounded border border-[color:var(--border-control)] bg-[color:var(--surface-raised)] text-[color:var(--text-primary)] focus:outline-none focus:border-[color:var(--border-strong)]"
                />
              )}
            </div>

            {/* Declaration 3: CReDiT Author Contributions */}
            <div className="p-3 rounded-lg border border-[color:var(--border-control)] bg-[color:var(--surface-canvas)] flex flex-col gap-2">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={creditEnabled}
                  onChange={(e) => setCreditEnabled(e.target.checked)}
                  className="accent-[color:var(--accent)]"
                />
                <span className="text-xs font-bold text-[color:var(--text-primary)]">
                  CRediT Author Contribution Statement
                </span>
              </label>
              {creditEnabled && authorList.some((a) => a.creditRoles.length > 0) && (
                <button
                  type="button"
                  onClick={() => setCreditStatement(creditFromRoles(authorList))}
                  className="self-start px-2.5 py-1 rounded-md text-xs font-semibold border border-[color:var(--border-control)] text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)] cursor-pointer"
                >
                  Write from the authors' CRediT roles
                </button>
              )}
              {creditEnabled && (
                <textarea
                  aria-label="CRediT Statement"
                  rows={2}
                  placeholder="Who did what, using CRediT roles, e.g. 'A. Author: Conceptualization, Writing – original draft. B. Author: Formal analysis.'"
                  value={creditStatement}
                  onChange={(e) => setCreditStatement(e.target.value)}
                  className="w-full text-xs p-2 rounded border border-[color:var(--border-control)] bg-[color:var(--surface-raised)] text-[color:var(--text-primary)] focus:outline-none focus:border-[color:var(--border-strong)]"
                />
              )}
            </div>

            {/* Declaration 4: Transparent Methodology & AI Disclosure */}
            <div className="p-3 rounded-lg border border-[color:var(--border-control)] bg-[color:var(--surface-canvas)] flex flex-col gap-2">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={aiDisclosureEnabled}
                  onChange={(e) => setAiDisclosureEnabled(e.target.checked)}
                  className="accent-[color:var(--accent)]"
                />
                <span className="text-xs font-bold text-[color:var(--text-primary)]">
                  Transparent Methodology &amp; AI-Assisted Tool Disclosure
                </span>
              </label>
              {aiDisclosureEnabled && (
                <textarea
                  aria-label="AI Disclosure Statement"
                  rows={2}
                  placeholder="How you used AI tools in preparing this work and that you take responsibility for the content, as your journal requires."
                  value={aiDisclosureStatement}
                  onChange={(e) => setAiDisclosureStatement(e.target.value)}
                  className="w-full text-xs p-2 rounded border border-[color:var(--border-control)] bg-[color:var(--surface-raised)] text-[color:var(--text-primary)] focus:outline-none focus:border-[color:var(--border-strong)]"
                />
              )}
            </div>
              </div>
            )}
          </div>

          {/* 5. Title Page & Editorial Metadata status summary */}
          <div
            id="check-title-page"
            ref={(el) => { if (el) cardRefs.current.set("check-title-page", el); }}
            className="p-4 rounded-xl border border-[color:var(--border-control)] bg-[color:var(--surface-raised)] flex items-center justify-between gap-3 scroll-mt-4"
          >
            <div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCollapsedCards((c) => ({ ...c, "check-title-page": !c["check-title-page"] }))}
                  aria-expanded={!collapsedCards["check-title-page"]}
                  className="cursor-pointer text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)]"
                >
                  <ChevronDown className={`w-3.5 h-3.5 transition-transform ${collapsedCards["check-title-page"] ? "-rotate-90" : ""}`} aria-hidden="true" />
                </button>
                <span className="font-bold text-sm text-[color:var(--text-primary)]">
                  5. Title Page &amp; Editorial Metadata
                </span>
              </div>
              <p className="text-xs text-[color:var(--text-muted)] mt-0.5">
                {isPlaceholderTitle(title) && checkAuthors(authorList).length > 0
                  ? "Missing full article title and author metadata."
                  : isPlaceholderTitle(title)
                  ? "Enter a full article title in Title Page & Editorial Metadata."
                  : checkAuthors(authorList).length > 0
                  ? "Complete author & corresponding author details in the Title Page panel."
                  : "Full article title and author metadata are complete."}
              </p>
            </div>
            <span
              className={`shrink-0 text-xs font-bold px-2 py-0.5 rounded ${
                titlePageComplete
                  ? "bg-[color:var(--state-success-subtle)] text-[color:var(--state-success)]"
                  : "bg-[color:var(--state-warning-subtle)] text-[color:var(--state-warning)]"
              }`}
            >
              {titlePageComplete ? "Complete" : "Incomplete"}
            </span>
          </div>
        </section>

        {/* ==================================================================== */}
        {/* RIGHT PANEL: CAMERA-READY SUBMISSION PACKAGE EXPORTER                */}
        {/* ==================================================================== */}
        <section
          aria-label="Camera-Ready Submission Package Exporter"
          className="lg:col-span-5 flex flex-col gap-6"
        >
          {/* Card Header */}
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold uppercase tracking-wider text-[color:var(--text-secondary)] flex items-center gap-2">
              <span>Submission Package Exporter</span>
            </h3>
          </div>

          {/* Layout & Style Configuration */}
          <div className="p-4 rounded-xl border border-[color:var(--border-control)] bg-[color:var(--surface-raised)] flex flex-col gap-4">
            <h4 className="text-xs font-bold uppercase tracking-wider text-[color:var(--text-secondary)]">
              Layout & Citation Typography
            </h4>

            {/* Manuscript Layout Selector */}
            <div>
              <label className="block text-xs font-bold text-[color:var(--text-primary)] mb-1.5">
                Manuscript Layout Mode
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    layoutChosen.current = true;
                    setLayoutMode("1-column-double");
                    setLineNumbers(true);
                  }}
                  className={`p-2.5 rounded-lg border text-left transition ${
                    layoutMode === "1-column-double"
                      ? "border-[color:var(--border-strong)] bg-[color:var(--accent-subtle)] text-[color:var(--text-primary)] shadow-sm"
                      : "border-[color:var(--border-control)] bg-[color:var(--surface-canvas)] text-[color:var(--text-secondary)] hover:border-[color:var(--border-strong)]"
                  }`}
                >
                  <div className="text-xs font-bold">1-Column Double-Spaced</div>
                  <div className="text-xs text-[color:var(--text-muted)] mt-0.5">
                    12 pt Times, double-spaced, one column: the review copy most journals ask for
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    layoutChosen.current = true;
                    setLayoutMode("2-column-camera");
                    setLineNumbers(false);
                  }}
                  className={`p-2.5 rounded-lg border text-left transition ${
                    layoutMode === "2-column-camera"
                      ? "border-[color:var(--border-strong)] bg-[color:var(--accent-subtle)] text-[color:var(--text-primary)] shadow-sm"
                      : "border-[color:var(--border-control)] bg-[color:var(--surface-canvas)] text-[color:var(--text-secondary)] hover:border-[color:var(--border-strong)]"
                  }`}
                >
                  <div className="text-xs font-bold">2-Column Camera-Ready</div>
                  <div className="text-xs text-[color:var(--text-muted)] mt-0.5">
                    10 pt Times, single-spaced, two columns (IEEE Transactions style)
                  </div>
                </button>
              </div>
              <label className="mt-2 flex items-center gap-2 text-xs text-[color:var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={lineNumbers}
                  onChange={(e) => {
                    layoutChosen.current = true;
                    setLineNumbers(e.target.checked);
                  }}
                />
                Line numbers in the Word file (reviewers cite them; many journals require them at first submission)
              </label>
            </div>

            {/* Citation Style Selector */}
            <div>
              <label
                htmlFor="citation-style-select"
                className="block text-xs font-bold text-[color:var(--text-primary)] mb-1"
              >
                Citation & Bibliography Style
              </label>
              <select
                id="citation-style-select"
                value={citationStyle}
                onChange={(e) => setCitationStyle(e.target.value)}
                className="w-full text-xs p-2 rounded-lg border border-[color:var(--border-control)] bg-[color:var(--surface-canvas)] text-[color:var(--text-primary)] focus:outline-none focus:border-[color:var(--border-strong)]"
              >
                {STYLE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Publisher LaTeX class */}
            <div>
              <label htmlFor="latex-template-select" className="block text-xs font-bold text-[color:var(--text-primary)] mb-1">
                LaTeX template
              </label>
              <select
                id="latex-template-select"
                value={latexTemplate}
                onChange={(e) => {
                  latexTemplateChosen.current = true;
                  setLatexTemplate(e.target.value as LatexTemplate);
                }}
                className="w-full text-xs p-2 rounded-lg border border-[color:var(--border-control)] bg-[color:var(--surface-canvas)] text-[color:var(--text-primary)] focus:outline-none focus:border-[color:var(--border-strong)]"
              >
                {LATEX_TEMPLATES.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs text-[color:var(--text-muted)]">
                Switching journal? Pick its publisher's class and citation style; the LaTeX and Word files are rebuilt from the same text.
              </p>
            </div>
          </div>

          {/* Author & Title Page Metadata */}
          <div className="p-4 rounded-xl border border-[color:var(--border-control)] bg-[color:var(--surface-raised)] flex flex-col gap-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-[color:var(--text-secondary)]">
              Title Page & Editorial Metadata
            </h4>

            <div>
              <label
                htmlFor="meta-title"
                className="block text-xs font-bold text-[color:var(--text-primary)] mb-1"
              >
                Full Article Title
              </label>
              <input
                id="meta-title"
                  placeholder="Your article title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full text-xs p-2 rounded border border-[color:var(--border-control)] bg-[color:var(--surface-canvas)] text-[color:var(--text-primary)] focus:outline-none focus:border-[color:var(--border-strong)]"
              />
            </div>

            <div>
              <label
                htmlFor="meta-running-head"
                className="block text-xs font-bold text-[color:var(--text-primary)] mb-1"
              >
                Running Head (Max 50 Characters)
              </label>
              <input
                id="meta-running-head"
                  placeholder="Short title for page headers"
                type="text"
                maxLength={50}
                value={runningHead}
                onChange={(e) => setRunningHead(e.target.value)}
                className="w-full text-xs p-2 rounded border border-[color:var(--border-control)] bg-[color:var(--surface-canvas)] text-[color:var(--text-primary)] focus:outline-none focus:border-[color:var(--border-strong)]"
              />
            </div>

            <AuthorsEditor
              authors={authorList}
              onChange={(next) => {
                authorsDirty.current = true;
                authorEdits.current += 1;
                setAuthorSave("idle");
                setAuthorList(next);
              }}
              onSave={handleSaveAuthors}
              saveState={authorSave}
            />

            <div>
              <label
                htmlFor="meta-keywords"
                className="block text-xs font-bold text-[color:var(--text-primary)] mb-1"
              >
                Keywords (5–7 Comma-Separated)
              </label>
              <input
                id="meta-keywords"
                  placeholder="5–7 keywords, separated by commas"
                type="text"
                value={keywords}
                onChange={(e) => setKeywords(e.target.value)}
                className="w-full text-xs p-2 rounded border border-[color:var(--border-control)] bg-[color:var(--surface-canvas)] text-[color:var(--text-primary)] focus:outline-none focus:border-[color:var(--border-strong)]"
              />
            </div>
          </div>

          {/* 1-Click Submission Downloads */}
          <div className="p-4 rounded-xl border border-[color:var(--border-control)] bg-[color:var(--surface-raised)] flex flex-col gap-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-[color:var(--text-secondary)]">
              1-Click Submission Package Downloads
            </h4>

            {exportNotice && (
              <div
                role={exportNotice.kind === "error" ? "alert" : "status"}
                className={`flex items-start justify-between gap-2 p-2.5 rounded-lg text-xs font-medium ${
                  exportNotice.kind === "error"
                    ? "bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/30"
                    : "bg-[color:var(--state-info-subtle)] text-[color:var(--state-info)] border border-[color:var(--border-control)]"
                }`}
              >
                <span>{exportNotice.text}</span>
                <button
                  type="button"
                  onClick={clearExportNotice}
                  aria-label="Dismiss notice"
                  className="shrink-0 font-bold cursor-pointer hover:opacity-70"
                >
                  ✕
                </button>
              </div>
            )}

            {/* Download Journal Manuscript (.docx) */}
            <button
              type="button"
              disabled={isExporting !== null}
              onClick={handleDownloadDocx}
              className="w-full py-2.5 px-4 rounded-lg bg-[color:var(--accent-solid)] text-[color:var(--text-inverse)] hover:opacity-90 font-bold text-xs flex items-center justify-between gap-2 text-left transition shadow-sm disabled:opacity-50"
            >
              <span className="min-w-0">Download Journal Manuscript (.docx)</span>
              <span className="shrink-0 whitespace-nowrap text-xs font-normal px-2 py-0.5 rounded bg-[color:var(--surface-canvas)] text-[color:var(--text-primary)]">
                Word AST • Dedicated Title Page
              </span>
            </button>

            {/* Download Camera-Ready (.pdf) */}
            <button
              type="button"
              disabled={isExporting !== null}
              onClick={handleDownloadPdf}
              className="w-full py-2.5 px-4 rounded-lg border border-[color:var(--border-control)] bg-[color:var(--surface-canvas)] hover:border-[color:var(--border-strong)] text-[color:var(--text-primary)] font-bold text-xs flex items-center justify-between gap-2 text-left transition disabled:opacity-50"
            >
              <span className="min-w-0">Download Camera-Ready Manuscript (.pdf)</span>
              <span className="shrink-0 whitespace-nowrap text-xs text-[color:var(--text-muted)]">
                Typeset PDF
              </span>
            </button>

            {/* Download Referee Response Letter (.docx) */}
            <button
              type="button"
              disabled={isExporting !== null}
              onClick={handleDownloadRefereeLetter}
              className="w-full py-2.5 px-4 rounded-lg border border-[color:var(--border-control)] bg-[color:var(--surface-canvas)] hover:border-[color:var(--border-strong)] text-[color:var(--text-primary)] font-bold text-xs flex items-center justify-between gap-2 text-left transition disabled:opacity-50"
            >
              <span className="min-w-0">Download Point-by-Point Referee Response Letter (.docx)</span>
              <span className="shrink-0 whitespace-nowrap text-xs text-[color:var(--text-muted)]">
                Review Rebuttal Letter
              </span>
            </button>

            {/* Secondary Formats */}
            <div className="border-t border-[color:var(--border-control)] pt-3 mt-1">
              <div className="text-xs font-bold text-[color:var(--text-muted)] mb-2">
                Secondary Formats:
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <button
                  type="button"
                  onClick={() => handleQuickExport("latex")}
                  title={`main.tex for ${LATEX_TEMPLATES.find((t) => t.id === latexTemplate)?.label}, references.bib and a README, in one .zip`}
                  className="py-1.5 px-2 rounded border border-[color:var(--border-control)] bg-[color:var(--surface-canvas)] text-[color:var(--text-primary)] text-xs font-semibold hover:border-[color:var(--border-strong)] transition"
                >
                  LaTeX (.zip)
                </button>
                <button
                  type="button"
                  onClick={() => handleQuickExport("jats")}
                  title="JATS 1.3 XML, the format journals and PubMed Central exchange articles in"
                  className="py-1.5 px-2 rounded border border-[color:var(--border-control)] bg-[color:var(--surface-canvas)] text-[color:var(--text-primary)] text-xs font-semibold hover:border-[color:var(--border-strong)] transition"
                >
                  JATS XML (.xml)
                </button>
                <button
                  type="button"
                  onClick={() => handleQuickExport("typst")}
                  className="py-1.5 px-2 rounded border border-[color:var(--border-control)] bg-[color:var(--surface-canvas)] text-[color:var(--text-primary)] text-xs font-semibold hover:border-[color:var(--border-strong)] transition"
                >
                  Typst (.typ)
                </button>
                <button
                  type="button"
                  onClick={() => handleQuickExport("markdown")}
                  className="py-1.5 px-2 rounded border border-[color:var(--border-control)] bg-[color:var(--surface-canvas)] text-[color:var(--text-primary)] text-xs font-semibold hover:border-[color:var(--border-strong)] transition"
                >
                  Markdown (.md)
                </button>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
