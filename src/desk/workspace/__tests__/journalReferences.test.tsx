// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import React from "react";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import AuditExportMode from "../AuditExportMode";
import EvidenceMatrixMode from "../EvidenceMatrixMode";
import RefereeRebuttalMode from "../RefereeRebuttalMode";
import { ResearchProvider } from "../ResearchContext";
import * as api from "../../api";
import * as refApi from "../../journal/referenceApi";
import type { ProjectView } from "../../types";
import type { ReferenceRecord } from "../../../domain/journal/references";

vi.mock("../../api", () => ({
  saveIntakeAnswers: vi.fn(),
  getProject: vi.fn(),
  getDocument: vi.fn().mockResolvedValue(null),
  getRubric: vi.fn().mockResolvedValue(null),
  getOutputTypeSpec: vi.fn().mockResolvedValue({ id: "OT-10", label: "Journal Article", structure: { sections: [] } }),
  isSupabaseConfigured: vi.fn().mockReturnValue(false),
  getSupabaseClient: vi.fn(),
  setGlobalManualModelOverride: vi.fn(),
  downloadProjectExportBlob: vi.fn(),
  downloadRefereeResponseLetterBlob: vi.fn(),
  uploadProjectUserData: vi.fn(),
  updateProjectUserData: vi.fn(),
  authedJsonFetch: vi.fn(),
  saveAuthors: vi.fn(),
  simulateFiveRefereeReview: vi.fn(),
  generateProjectRebuttalMatrix: vi.fn(),
}));
vi.mock("../../journal/referenceApi", () => ({ lookupDoi: vi.fn(), checkDois: vi.fn() }));

describe("Journal References & Citations", () => {
const NOW = "2026-11-02T00:00:00.000Z";
const harris: ReferenceRecord = {
  id: "doi_10_1038_numpy",
  kind: "article",
  title: "Array programming with NumPy",
  authors: [{ family: "Harris", given: "Charles R." }, { family: "Millman", given: "K. Jarrod" }, { family: "van der Walt", given: "Stéfan J." }],
  year: 2020,
  container: "Nature",
  volume: "585",
  pages: "357-362",
  doi: "10.1038/numpy",
  registry: "crossref",
  integrity: { status: "clean", checkedAt: NOW },
};

function projectWith(answers: Record<string, string>): ProjectView {
  return {
    projectId: "proj-refs",
    userId: "u",
    outputTypeId: "OT-10",
    currentStage: "export",
    gates: {},
    answers: { working_title: "On arrays", ...answers },
    authors: [],
    claimGraph: { nodes: [], edges: [] },
    evidenceLedger: { items: [] },
  } as unknown as ProjectView;
}

let current: ProjectView;
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.getProject).mockImplementation(async () => current);
  vi.mocked(api.saveIntakeAnswers).mockImplementation(async (_id, updates) => {
    current = { ...current, answers: { ...current.answers, ...(updates as Record<string, string>) } };
    return current;
  });
  window.URL.createObjectURL = vi.fn().mockReturnValue("blob:x");
  window.URL.revokeObjectURL = vi.fn();
});

const mount = (ui: React.ReactElement) =>
  render(
    <ResearchProvider projectId="proj-refs" initialStage="export" onStageChangeCallback={vi.fn()}>
      {ui}
    </ResearchProvider>
  );

describe("References in Audit & Export", () => {
  it("blocks export while a citation points to no source, and says why", async () => {
    current = projectWith({
      manuscript_markdown: "Arrays are central [CITE:doi_10_1038_numpy]. A claim [CITE:ghost].",
      approved_vault_sources: JSON.stringify([{ id: "doi_10_1038_numpy", title: "Array programming with NumPy", authors: ["Charles R. Harris"], year: 2020, doi: "10.1038/numpy" }]),
      reference_records: JSON.stringify({ doi_10_1038_numpy: harris }),
    });
    mount(<AuditExportMode />);
    const panel = await screen.findByRole("region", { name: "References" });
    expect(within(panel).getByText("1 to fix before export")).toBeInTheDocument();
    expect(within(panel).getByText("No source")).toBeInTheDocument();
    expect(within(panel).getByText("Registered")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Download Journal Manuscript \(\.docx\)/i }));
    expect(await screen.findByText(/Fix the references first: 1 citation points to no source/)).toBeInTheDocument();
    expect(api.downloadProjectExportBlob).not.toHaveBeenCalled();
  });

  it("exports with citations in the chosen style and a reference list", async () => {
    current = projectWith({
      citation_style: "APA 7",
      manuscript_markdown: "Arrays are central [CITE:doi_10_1038_numpy].",
      approved_vault_sources: JSON.stringify([{ id: "doi_10_1038_numpy", title: "Array programming with NumPy", authors: ["Charles R. Harris"], year: 2020, doi: "10.1038/numpy" }]),
      reference_records: JSON.stringify({ doi_10_1038_numpy: harris }),
    });
    vi.mocked(api.downloadProjectExportBlob).mockResolvedValue(new Blob(["x"]));
    mount(<AuditExportMode />);
    await screen.findByText("1 cited · all resolved");
    expect((screen.getByRole("combobox", { name: /Citation & Bibliography Style/i }) as HTMLSelectElement).value).toBe("apa7");

    fireEvent.click(screen.getByRole("button", { name: /Download Journal Manuscript \(\.docx\)/i }));
    await waitFor(() => expect(api.downloadProjectExportBlob).toHaveBeenCalled());
    const sent = vi.mocked(api.downloadProjectExportBlob).mock.calls[0][2]?.manuscriptMarkdown ?? "";
    expect(sent).toContain("Arrays are central (Harris et al., 2020).");
    expect(sent).toContain("## References\n\nHarris, C. R., Millman, K. J., & van der Walt, S. J. (2020). Array programming with NumPy. *Nature*, *585*, 357–362. https://doi.org/10.1038/numpy");

    // Switching to IEEE numbers the citations instead.
    fireEvent.change(screen.getByRole("combobox", { name: /Citation & Bibliography Style/i }), { target: { value: "ieee" } });
    fireEvent.click(screen.getByRole("button", { name: /Download Journal Manuscript \(\.docx\)/i }));
    await waitFor(() => expect(api.downloadProjectExportBlob).toHaveBeenCalledTimes(2));
    expect(vi.mocked(api.downloadProjectExportBlob).mock.calls[1][2]?.manuscriptMarkdown).toContain("Arrays are central [1].");
  });

  it("checks DOIs: a source with only typed details gets its registered record, and a retraction blocks until acknowledged", async () => {
    current = projectWith({
      manuscript_markdown: "Old result [CITE:src_old].",
      approved_vault_sources: JSON.stringify([{ id: "src_old", title: "Old result", authors: ["Jane Smith"], year: 2019, doi: "10.1000/old" }]),
    });
    vi.mocked(refApi.lookupDoi).mockResolvedValue({
      record: {
        ...harris,
        id: "doi_10_1000_old",
        title: "A withdrawn result",
        authors: [{ family: "Smith", given: "Jane" }],
        year: 2019,
        doi: "10.1000/old",
        integrity: { status: "retracted", notice: "https://doi.org/10.1000/notice", checkedAt: NOW },
      },
      abstract: "",
    });
    mount(<AuditExportMode />);
    const panel = await screen.findByRole("region", { name: "References" });
    expect(within(panel).getByText("Not checked")).toBeInTheDocument();

    fireEvent.click(within(panel).getByRole("button", { name: "Check DOIs and retractions" }));
    expect(await within(panel).findByText("Retracted")).toBeInTheDocument();
    expect(refApi.lookupDoi).toHaveBeenCalledWith("proj-refs", "10.1000/old");
    const saved = JSON.parse(current.answers.reference_records as string);
    expect(saved.src_old).toMatchObject({ id: "src_old", title: "A withdrawn result", registry: "crossref" });
    // Only the keys this action changed are sent, so answers saved elsewhere meanwhile are not overwritten with a stale copy.
    expect(Object.keys(vi.mocked(api.saveIntakeAnswers).mock.calls.at(-1)![1] as object).sort()).toEqual(["reference_records", "references_checked_at"]);
    expect(within(panel).getByText("1 to fix before export")).toBeInTheDocument();

    fireEvent.click(within(panel).getByRole("checkbox", { name: /I cite this paper to discuss its retraction/ }));
    expect(await within(panel).findByText("1 cited · 1 to review")).toBeInTheDocument();
    expect(JSON.parse(current.answers.acknowledged_retractions as string)).toEqual(["src_old"]);
    expect(Object.keys(vi.mocked(api.saveIntakeAnswers).mock.calls.at(-1)![1] as object)).toEqual(["acknowledged_retractions"]);
  });
});

describe("Structured exports in Delivery", () => {
  const answers = () => ({
    target_journal: "IEEE Transactions on Software Engineering",
    citation_style: "IEEE",
    manuscript_markdown: "### § Abstract\n\nShort abstract.\n\n### § Introduction\n\nArrays are central [CITE:doi_10_1038_numpy].",
    approved_vault_sources: JSON.stringify([{ id: "doi_10_1038_numpy", title: "Array programming with NumPy", authors: ["Charles R. Harris"], year: 2020, doi: "10.1038/numpy" }]),
    reference_records: JSON.stringify({ doi_10_1038_numpy: harris }),
  });
  const blobs = () => vi.mocked(window.URL.createObjectURL).mock.calls.map((c) => c[0] as Blob);

  it("JATS XML carries the abstract, the section and a linked reference", async () => {
    current = projectWith(answers());
    mount(<AuditExportMode />);
    await screen.findByText("1 cited · all resolved");
    fireEvent.click(screen.getByRole("button", { name: /JATS XML \(\.xml\)/ }));
    const xml = await blobs()[0].text();
    expect(xml).toContain("<abstract><p>Short abstract.</p></abstract>");
    expect(xml).toContain('<xref ref-type="bibr" rid="ref-doi_10_1038_numpy">');
    expect(xml).toContain("<surname>Harris</surname>");
  });

  it("the LaTeX template is suggested from the journal and the package uses it", async () => {
    current = projectWith(answers());
    mount(<AuditExportMode />);
    await screen.findByText("1 cited · all resolved");
    await waitFor(() => expect((screen.getByRole("combobox", { name: "LaTeX template" }) as HTMLSelectElement).value).toBe("ieeetran"));
    fireEvent.click(screen.getByRole("button", { name: /LaTeX \(\.zip\)/ }));
    await waitFor(() => expect(blobs().length).toBe(1));
    const { default: JSZip } = await import("jszip");
    const zip = await JSZip.loadAsync(await blobs()[0].arrayBuffer());
    const tex = await zip.file("main.tex")!.async("string");
    expect(tex).toContain("\\documentclass[journal]{IEEEtran}");
    expect(tex).toContain("Arrays are central~\\cite{doi_10_1038_numpy}.");
    expect(await zip.file("references.bib")!.async("string")).toContain("@article{doi_10_1038_numpy,");
    expect(await zip.file("README.txt")!.async("string")).toContain("https://ctan.org/pkg/ieeetran");
  });
});

describe("Add a source by DOI in Evidence", () => {
  it("adds the registered record as a source and keeps the record for the reference list", async () => {
    current = projectWith({});
    vi.mocked(refApi.lookupDoi).mockResolvedValue({ record: harris, abstract: "NumPy is the primary array programming library." });
    mount(<EvidenceMatrixMode />);
    fireEvent.change(await screen.findByRole("textbox", { name: "DOI" }), { target: { value: "https://doi.org/10.1038/numpy" } });
    fireEvent.click(screen.getByRole("button", { name: "Add by DOI" }));
    expect(await screen.findByText(/Added Harris et al\., 2020/)).toBeInTheDocument();

    const sources = JSON.parse(current.answers.approved_vault_sources as string);
    expect(sources[0]).toMatchObject({
      id: "doi_10_1038_numpy",
      title: "Array programming with NumPy",
      authors: ["Charles R. Harris", "K. Jarrod Millman", "Stéfan J. van der Walt"],
      year: 2020,
      doi: "10.1038/numpy",
      extractedFindings: "NumPy is the primary array programming library.",
    });
    expect(JSON.parse(current.answers.reference_records as string).doi_10_1038_numpy.registry).toBe("crossref");
  });

  it("warns when the registry lists a retraction", async () => {
    current = projectWith({});
    vi.mocked(refApi.lookupDoi).mockResolvedValue({ record: { ...harris, integrity: { status: "retracted", checkedAt: NOW } }, abstract: "" });
    mount(<EvidenceMatrixMode />);
    fireEvent.change(await screen.findByRole("textbox", { name: "DOI" }), { target: { value: "10.1038/numpy" } });
    fireEvent.click(screen.getByRole("button", { name: "Add by DOI" }));
    expect(await screen.findByText(/Crossref lists a retraction for this paper/)).toBeInTheDocument();
  });
});

describe("Figures and tables", () => {
  const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

  it("Evidence: a table is typed in, captioned and saved on the project", async () => {
    current = projectWith({});
    mount(<EvidenceMatrixMode />);
    const panel = await screen.findByRole("region", { name: "Figures and tables" });
    fireEvent.click(within(panel).getByRole("button", { name: "Add table" }));
    await waitFor(() => expect(JSON.parse(current.answers.manuscript_figures as string)).toHaveLength(1));
    const rows = await within(panel).findByLabelText("Table tab1 rows");
    fireEvent.change(rows, { target: { value: "Group\tn\nSleep\t15\nWake\t15" } });
    fireEvent.blur(rows);
    const caption = within(panel).getByLabelText("Table tab1 caption");
    fireEvent.change(caption, { target: { value: "Participants by group." } });
    fireEvent.blur(caption);
    await waitFor(() =>
      expect(JSON.parse(current.answers.manuscript_figures as string)[0]).toMatchObject({
        id: "tab1",
        kind: "table",
        caption: "Participants by group.",
        rows: [["Group", "n"], ["Sleep", "15"], ["Wake", "15"]],
      })
    );
    expect(within(panel).getByText("[TAB:tab1]")).toBeInTheDocument();
  });

  it("Delivery: an uncited figure is flagged, and the LaTeX package carries the cited one's image", async () => {
    current = projectWith({
      manuscript_markdown: "### § Results\n\nRecall rose ([FIG:fig1]).",
      manuscript_figures: JSON.stringify([
        { id: "fig1", kind: "figure", caption: "Recall by condition.", altText: "Bars", image: PNG },
        { id: "fig2", kind: "figure", caption: "Sleep stages.", altText: "" },
      ]),
    });
    mount(<AuditExportMode />);
    const checks = await screen.findByRole("region", { name: "Verification" });
    expect(within(checks).getByText("Fix references")).toBeInTheDocument();
    expect(within(checks).getByText(/Never referred to in the text: figure “Sleep stages.”/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /LaTeX \(\.zip\)/ }));
    await waitFor(() => expect(vi.mocked(window.URL.createObjectURL).mock.calls.length).toBe(1));
    const { default: JSZip } = await import("jszip");
    const zip = await JSZip.loadAsync(await (vi.mocked(window.URL.createObjectURL).mock.calls[0][0] as Blob).arrayBuffer());
    expect(Object.keys(zip.files).sort()).toEqual(["README.txt", "figure1.png", "main.tex"]);
    expect(await zip.file("main.tex")!.async("string")).toContain("Recall rose (Figure~\\ref{fig:1}).");
  });
});

describe("Do sources support their sentences", () => {
  it("runs the check with the author's AI, saves the result, and lists problems first", async () => {
    current = projectWith({
      manuscript_markdown: "Arrays are central [CITE:doi_10_1038_numpy].",
      approved_vault_sources: JSON.stringify([{ id: "doi_10_1038_numpy", title: "Array programming with NumPy", authors: ["Charles R. Harris"], year: 2020, keyFindings: "NumPy underpins scientific Python." }]),
      reference_records: JSON.stringify({ doi_10_1038_numpy: harris }),
    });
    vi.mocked(api.authedJsonFetch).mockResolvedValue({
      ok: true,
      json: async () => ({
        fingerprint: "x",
        truncated: 0,
        results: [{ key: "p1", citeId: "doi_10_1038_numpy", sentence: "Arrays are central.", verdict: "partly", quote: "NumPy underpins scientific Python", reason: "Narrower claim." }],
      }),
    } as Response);
    mount(<AuditExportMode />);
    const panel = await screen.findByRole("region", { name: "Do sources support their sentences" });
    fireEvent.click(within(panel).getByRole("button", { name: "Check with my AI" }));
    await waitFor(() => expect(current.answers.citation_support).toBeTruthy());
    expect(vi.mocked(api.authedJsonFetch).mock.calls[0][0]).toBe("/api/projects/proj-refs/agentic/citations/support");
    expect(Object.keys(vi.mocked(api.saveIntakeAnswers).mock.calls.at(-1)![1] as object)).toEqual(["citation_support"]);
    expect(await within(panel).findByText("Partly")).toBeInTheDocument();
    expect(within(panel).getByText("“NumPy underpins scientific Python”")).toBeInTheDocument();
    expect(within(panel).getByText(/Source: Array programming with NumPy\. Narrower claim\./)).toBeInTheDocument();
    // The saved fingerprint ("x") doesn't match this text, so the result is marked out of date.
    expect(within(panel).getByText(/The text has changed since this check/)).toBeInTheDocument();
  });
});
});

// ── Consolidated from journalAuthors.test.tsx ─────────────────────────────
describe("Journal Authors Suite", () => {
function projectWith(answers: Record<string, string>): ProjectView {
  return {
    projectId: "proj-authors",
    userId: "u",
    outputTypeId: "OT-10",
    currentStage: "export",
    gates: {},
    answers: { working_title: "Sleep and memory", ...answers },
    authors: [],
    claimGraph: { nodes: [], edges: [] },
    evidenceLedger: { items: [] },
  } as unknown as ProjectView;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.getProject).mockResolvedValue(projectWith({ manuscript_markdown: "### § Introduction\n\nText." }));
  vi.mocked(api.saveIntakeAnswers).mockImplementation(async (_id, updates) => ({ ...projectWith({}), answers: updates as Record<string, string> }));
  vi.mocked(api.saveAuthors).mockImplementation(async (_id, authors) => ({ ...projectWith({ manuscript_markdown: "### § Introduction\n\nText." }), authors }) as ProjectView);
  window.URL.createObjectURL = vi.fn().mockReturnValue("blob:x");
  window.URL.revokeObjectURL = vi.fn();
});

const mount = () =>
  render(
    <ResearchProvider projectId="proj-authors" initialStage="export" onStageChangeCallback={vi.fn()}>
      <AuditExportMode />
    </ResearchProvider>
  );

const fill = (labelText: string, value: string) => fireEvent.change(screen.getByLabelText(labelText), { target: { value } });

describe("Authors in Delivery", () => {
  it("adds co-authors with CRediT roles, saves them on their own, and writes the contribution statement", async () => {
    mount();
    const editor = await screen.findByRole("region", { name: "Authors" });
    expect(within(editor).getByText("Add at least one author.")).toBeInTheDocument();

    fireEvent.click(within(editor).getByRole("button", { name: "Add author" }));
    fireEvent.click(within(editor).getByRole("button", { name: "Add author" }));
    fill("Author 1 first name", "Ada");
    fill("Author 1 surname", "Lovelace");
    fill("Author 1 affiliation", "UCL");
    fill("Author 1 email", "ada@ucl.ac.uk");
    fill("Author 1 ORCID iD", "https://orcid.org/0000000218250097");
    fireEvent.blur(screen.getByLabelText("Author 1 ORCID iD"));
    fill("Author 2 first name", "Charles");
    fill("Author 2 surname", "Babbage");
    fill("Author 2 affiliation", "Cambridge");

    const roles = (n: number) => within(screen.getByRole("group", { name: `Author ${n} CRediT roles` }));
    fireEvent.click(roles(1).getByRole("button", { name: "Conceptualization" }));
    fireEvent.click(roles(1).getByRole("button", { name: "Writing – original draft" }));
    expect(within(editor).getByText("Charles Babbage: choose at least one CRediT role.")).toBeInTheDocument();
    fireEvent.click(roles(2).getByRole("button", { name: "Software" }));
    expect(within(editor).queryByRole("list", { name: "Author details still needed" })).not.toBeInTheDocument();
    expect((screen.getByLabelText("Author 1 ORCID iD") as HTMLInputElement).value).toBe("0000-0002-1825-0097");

    // No save button: leaving a field saves, and a reorder saves at once in the order shown.
    expect(within(editor).queryByRole("button", { name: "Save authors" })).not.toBeInTheDocument();
    fireEvent.click(within(editor).getByRole("button", { name: "Move author 2 up" }));
    await waitFor(() => expect(api.saveAuthors).toHaveBeenCalled());
    const saved = vi.mocked(api.saveAuthors).mock.calls.at(-1)![1];
    expect(saved.map((a) => [a.firstName, a.surname, a.isCorresponding, a.creditRoles])).toEqual([
      ["Charles", "Babbage", false, ["Software"]],
      ["Ada", "Lovelace", true, ["Conceptualization", "Writing – original draft"]],
    ]);
    expect(await within(editor).findByText("Authors saved.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Write from the authors' CRediT roles" }));
    expect((screen.getByRole("textbox", { name: "CRediT Statement" }) as HTMLTextAreaElement).value).toBe(
      "C. Babbage: Software. A. Lovelace: Conceptualization, Writing – original draft."
    );

    // Every author reaches the structured exports.
    fireEvent.click(screen.getByRole("button", { name: /JATS XML \(\.xml\)/ }));
    const xml = await (vi.mocked(window.URL.createObjectURL).mock.calls[0][0] as Blob).text();
    expect(xml).toContain("<surname>Babbage</surname>");
    expect(xml).toContain('<contrib-id contrib-id-type="orcid">https://orcid.org/0000-0002-1825-0097</contrib-id><name><surname>Lovelace</surname>');
  });

  it("flags an ORCID iD whose check digit is wrong", async () => {
    mount();
    const editor = await screen.findByRole("region", { name: "Authors" });
    fireEvent.click(within(editor).getByRole("button", { name: "Add author" }));
    fill("Author 1 ORCID iD", "0000-0002-1825-0098");
    expect(screen.getByLabelText("Author 1 ORCID iD")).toHaveAttribute("aria-invalid", "true");
    expect(within(editor).getByText(/check digit doesn't match/)).toBeInTheDocument();
  });

  it("saves a typed field when the author leaves it or presses Enter, and nothing when unchanged", async () => {
    mount();
    const editor = await screen.findByRole("region", { name: "Authors" });
    fireEvent.click(within(editor).getByRole("button", { name: "Add author" }));
    fill("Author 1 first name", "Ada");
    expect(api.saveAuthors).not.toHaveBeenCalled();
    fireEvent.blur(screen.getByLabelText("Author 1 first name"));
    await waitFor(() => expect(api.saveAuthors).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.saveAuthors).mock.calls[0][1][0]).toMatchObject({ firstName: "Ada" });
    expect(await within(editor).findByText("Authors saved.")).toBeInTheDocument();

    // Leaving a field without a change sends nothing.
    fireEvent.blur(screen.getByLabelText("Author 1 first name"));
    expect(api.saveAuthors).toHaveBeenCalledTimes(1);

    fill("Author 1 surname", "Lovelace");
    fireEvent.keyDown(screen.getByLabelText("Author 1 surname"), { key: "Enter" });
    fireEvent.blur(screen.getByLabelText("Author 1 surname"));
    await waitFor(() => expect(api.saveAuthors).toHaveBeenCalledTimes(2));
    expect(vi.mocked(api.saveAuthors).mock.calls[1][1][0]).toMatchObject({ firstName: "Ada", surname: "Lovelace" });
  });
});
});

// ── Consolidated from journalVerification.test.tsx ────────────────────────
describe("Journal Verification Suite", () => {
function projectWith(answers: Record<string, string>): ProjectView {
  return {
    projectId: "proj-verify",
    userId: "u",
    outputTypeId: "OT-10",
    currentStage: "export",
    gates: {},
    answers: { working_title: "Sleep and memory", ...answers },
    authors: [],
    claimGraph: { nodes: [], edges: [] },
    evidenceLedger: { items: [] },
  } as unknown as ProjectView;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.saveIntakeAnswers).mockImplementation(async (_id, updates) => ({ ...projectWith({}), answers: updates as Record<string, string> }));
});

const mount = () =>
  render(
    <ResearchProvider projectId="proj-verify" initialStage="export" onStageChangeCallback={vi.fn()}>
      <AuditExportMode />
    </ResearchProvider>
  );

describe("Verification in Delivery", () => {
  it("recomputes reported statistics and shows the one that doesn't add up", async () => {
    vi.mocked(api.getProject).mockResolvedValue(
      projectWith({
        target_word_count: "60",
        manuscript_markdown: [
          "### § Abstract",
          "",
          "Sleep improved recall by 14% (Figure 1).",
          "",
          "### § Results",
          "",
          "Recall was higher after sleep, t(28) = 2.20, p = .36, and correlated with sleep length, r(48) = .28, p = .049.",
          "We analysed recall; later we analyzed recognition (Figure 1).",
        ].join("\n"),
      })
    );
    mount();
    const panel = await screen.findByRole("region", { name: "Verification" });
    expect(within(panel).getByText("3 to fix")).toBeInTheDocument();
    expect(within(panel).getByText("1 don't add up")).toBeInTheDocument();
    expect(within(panel).getByText(/recomputed p \.036\. This changes the conclusion at \.05\./)).toBeInTheDocument();
    expect(within(panel).getByText(/“analyzed” \(1\) and “analysed” \(1\)/)).toBeInTheDocument();
    expect(within(panel).getByText(/The abstract states 14%/)).toBeInTheDocument();
    expect(screen.getByText(/Action required/)).toBeInTheDocument();
  });

  it("says when there are no results to recompute, rather than passing them", async () => {
    vi.mocked(api.getProject).mockResolvedValue(projectWith({ manuscript_markdown: "### § Introduction\n\nA short qualitative study." }));
    mount();
    const panel = await screen.findByRole("region", { name: "Verification" });
    expect(within(panel).getByText("None found")).toBeInTheDocument();
    expect(within(panel).getByText("No problems found")).toBeInTheDocument();
  });
});

describe("Reporting checklist in Delivery", () => {
  it("suggests the guideline, records where each item is reported, and saves", async () => {
    let answers: Record<string, string> = {
      manuscript_markdown: "### § Methods\n\nWe ran a randomised controlled trial of 60 adults.\n\n### § Results\n\nRecall rose.",
    };
    vi.mocked(api.getProject).mockImplementation(async () => projectWith(answers));
    vi.mocked(api.saveIntakeAnswers).mockImplementation(async (_id, updates) => {
      answers = { ...answers, ...(updates as Record<string, string>) };
      return projectWith(answers);
    });
    mount();
    const panel = await screen.findByRole("region", { name: "Reporting checklist" });
    const select = within(panel).getByRole("combobox", { name: "Reporting guideline" }) as HTMLSelectElement;
    expect(within(select).getByRole("option", { name: /CONSORT 2025 .*\(suggested for this study\)/ })).toBeInTheDocument();
    fireEvent.change(select, { target: { value: "consort" } });
    await waitFor(() => expect(JSON.parse(answers.reporting_checklist).checklistId).toBe("consort"));

    expect(within(panel).getByText("Identification as a randomised trial")).toBeInTheDocument();
    fireEvent.change(within(panel).getByLabelText("Item 1a status"), { target: { value: "reported" } });
    const where = within(panel).getByLabelText("Item 1a location");
    fireEvent.change(where, { target: { value: "Title" } });
    fireEvent.blur(where);
    await waitFor(() => expect(JSON.parse(answers.reporting_checklist).entries["1a"]).toEqual({ status: "reported", location: "Title", note: "" }));
    expect(within(panel).getByText("1 of 42 items done")).toBeInTheDocument();

    fireEvent.change(within(panel).getByLabelText("Item 2 status"), { target: { value: "not_applicable" } });
    expect(await within(panel).findByText("Item 2: marked not applicable without a reason.")).toBeInTheDocument();
    expect(within(panel).getByRole("link", { name: "Official checklist" })).toHaveAttribute("href", "https://www.consort-spirit.org/");
  });
});
});

// ── Consolidated from journalRevision.test.tsx ────────────────────────────
describe("Journal Revision Suite", () => {
let current: ProjectView;
function projectWith(answers: Record<string, string>): ProjectView {
  return {
    projectId: "proj-rev",
    userId: "u",
    outputTypeId: "OT-10",
    currentStage: "peer_review",
    gates: {},
    answers: { working_title: "Sleep and memory", target_journal: "Journal of Sleep", ...answers },
    authors: [],
    claimGraph: { nodes: [], edges: [] },
    evidenceLedger: { items: [] },
  } as unknown as ProjectView;
}

beforeEach(() => {
  vi.clearAllMocks();
  current = projectWith({ manuscript_markdown: "### § Introduction\n\nOld intro.\n\n### § Results\n\nNo effect sizes." });
  vi.mocked(api.getProject).mockImplementation(async () => current);
  vi.mocked(api.saveIntakeAnswers).mockImplementation(async (_id, updates) => {
    current = { ...current, answers: { ...current.answers, ...(updates as Record<string, string>) } };
    return current;
  });
});

const mount = () =>
  render(
    <ResearchProvider projectId="proj-rev" initialStage="peer_review" onStageChangeCallback={vi.fn()}>
      <RefereeRebuttalMode />
    </ResearchProvider>
  );

describe("Reviews from the journal", () => {
  it("imports the reviewers' comments, records replies and changed sections, and writes the response letter", async () => {
    mount();
    const panel = await screen.findByRole("region", { name: "Reviews from the journal" });
    fireEvent.change(within(panel).getByLabelText("Reviewers' comments"), {
      target: { value: "Decision: minor revision.\n\nReviewer 1\n1. Report effect sizes.\n2. Figure 2 is hard to read.\n\nReviewer 2\nCite Walker (2017).\n\nBest regards,\nThe Editor" },
    });
    expect(within(panel).getByText(/3 comments from 2 reviewers/)).toBeInTheDocument();
    fireEvent.click(within(panel).getByRole("button", { name: "Start the revision" }));

    await waitFor(() => expect(JSON.parse(current.answers.revision_round as string).comments).toHaveLength(3));
    const stored = JSON.parse(current.answers.revision_round as string);
    expect(stored.round).toBe(1);
    expect(stored.baseline).toEqual({ Introduction: "Old intro.", Results: "No effect sizes." });
    expect(within(panel).getByText("0 of 3 answered")).toBeInTheDocument();

    const reply = within(panel).getByLabelText("Response to Reviewer 1 comment 1");
    fireEvent.change(reply, { target: { value: "We added Cohen's d for each test." } });
    fireEvent.blur(reply);
    fireEvent.change(within(panel).getByLabelText("Status of Reviewer 1 comment 1"), { target: { value: "revised" } });
    const comment = within(panel).getByRole("article", { name: "Reviewer 1, comment 1" });
    fireEvent.click(within(comment).getByRole("button", { name: "Results" }));

    await waitFor(() => expect(within(panel).getByText("1 of 3 answered")).toBeInTheDocument());
    const saved = JSON.parse(current.answers.revision_round as string).comments[0];
    expect(saved).toMatchObject({ response: "We added Cohen's d for each test.", status: "revised", sections: ["Results"] });

    let copied = "";
    Object.assign(navigator, { clipboard: { writeText: async (t: string) => { copied = t; } } });
    fireEvent.click(within(panel).getByRole("button", { name: "Copy letter" }));
    expect(copied).toContain("**Journal:** Journal of Sleep");
    expect(copied).toContain("**Comment 1.** Report effect sizes.\n\n**Response.** We added Cohen's d for each test.\n\n_Revised. Changed in: Results._");
    expect(copied).toContain("**Comment 1.** Cite Walker (2017).\n\n**Response.** _Not yet written._");
    expect(within(panel).getByText(/2 comments still need a reply/)).toBeInTheDocument();
  });

  it("asks for reviewer headings when none are found", async () => {
    mount();
    const panel = await screen.findByRole("region", { name: "Reviews from the journal" });
    fireEvent.change(within(panel).getByLabelText("Reviewers' comments"), { target: { value: "Please fix the figures." } });
    expect(within(panel).getByText(/No reviewer headings found/)).toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "Start the revision" })).toBeDisabled();
  });
});
});
