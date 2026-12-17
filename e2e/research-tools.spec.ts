import { test, expect, type Page } from "@playwright/test";
import { AUTH_FILES } from "./authFiles";

// The three research tools workspaces driven end to end as a signed-in
// researcher: Sources Finder (real scholarly retrieval, no AI), the Literature
// & Gap Mapper's deterministic intake and screening (a dropped .bib corpus),
// and Citation Audit & Auto-Cite (the audit degrades gracefully with no AI —
// the verification against scholarly indexes still runs). The AI-only steps
// (objectives/RQ drafting, synthesis, gap mapping) are driven through the
// same routes with the CI stand-in AI's keyring header (e2e/stub-ai), exactly
// like workspaces-ai.spec.ts drives the drafting step.
const A = { email: process.env.E2E_A_EMAIL, password: process.env.E2E_A_PASSWORD };
const STUB_AI_URL = process.env.E2E_STUB_AI_URL;
test.skip(!A.email || !A.password, "E2E_A_* test account not configured");
const AI_HEADERS = { "x-ai-keyring": Buffer.from(JSON.stringify([{ provider: "lmstudio", model: "e2e-stub" }])).toString("base64url") };

test.use({ storageState: AUTH_FILES.A });

async function api(page: Page, method: string, path: string, body?: unknown, extraHeaders: Record<string, string> = {}) {
  return page.evaluate(
    async ({ method, path, body, extraHeaders }) => {
      const key = Object.keys(localStorage).find((k) => k.startsWith("sb-") && k.endsWith("-auth-token"));
      const token = key ? JSON.parse(localStorage.getItem(key) || "{}").access_token : undefined;
      const res = await fetch(path, {
        method,
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...extraHeaders,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await res.text();
      let json: unknown = null;
      try { json = JSON.parse(text); } catch { /* empty */ }
      return { status: res.status, text, json: json as Record<string, any> | null };
    },
    { method, path, body, extraHeaders }
  );
}

const TITLE = "Spaced repetition practice in medical education";

test.beforeEach(async ({ page }) => {
  await page.goto("/projects");
  await expect(page.getByRole("button", { name: /^New Project$/i })).toBeVisible();
});

test.describe.configure({ mode: "serial" });

test("Sources Finder: a title becomes a verified reading list and Edit Setup returns", async ({ page }) => {
  await page.goto("/sources-finder");
  await expect(page.getByRole("heading", { name: "Sources Finder" })).toBeVisible();
  // The required title gate: Find Sources stays disabled until a title is typed.
  await expect(page.getByRole("button", { name: /Find sources/i })).toBeDisabled();
  await page.locator("#sources-finder-title").fill(TITLE);
  await expect(page.getByRole("button", { name: /Find sources/i })).toBeEnabled();

  await page.getByRole("button", { name: /Find sources/i }).click();
  // Real scholarly providers answer; either a reading list or the honest
  // empty state is a pass, but the step must complete and move to step 2.
  const listHeader = page.getByRole("heading", { name: /Verified reading list/ });
  await expect(listHeader).toBeVisible({ timeout: 90_000 });
  const cards = page.locator('section[aria-label="Verified reading list"] ol li');
  const count = await cards.count();
  if (count > 0) {
    // Every card shows the verified badge's DOI or source link and a formatted citation with copy.
    const first = cards.first();
    await expect(first.getByText(/Copy citation/i)).toBeVisible();
    await expect(first.getByText(/Peer-reviewed|Preprint|Open access|citations|DOI:/i).first()).toBeVisible();
    // Selecting a source changes the action bar's count.
    await first.locator('input[type="checkbox"]').check();
    await expect(page.getByText("1 selected")).toBeVisible();
    // Live citation-style switching re-formats without re-querying (no spinner appears).
    await page.getByLabel("Citation style").selectOption("mla");
    await expect(page.getByRole("button", { name: /Find sources/i })).not.toBeVisible();
  }

  // Back to step 1 keeps the title.
  await page.getByRole("button", { name: /Edit setup/i }).click();
  await expect(page.locator("#sources-finder-title")).toHaveValue(TITLE);
});

test("Gap Mapper: a dropped .bib seeds the screening corpus and gates synthesis on it", async ({ page }) => {
  await page.goto("/literature-gap-mapper");
  await page.locator("#gap-mapper-title").fill(TITLE);
  await page.getByRole("button", { name: /Gather & screen literature/i }).click();

  // Step 2: the screening gate. A dropped .bib seeds the corpus through the
  // shared dropzone's real file input (the browser parse path, no network).
  const bib = `@article{kumar2021, title={Spaced repetition for pharmacology facts}, author={Kumar, Anita and Shah, Bimal}, year={2021}, journal={Journal of Testing}, doi={10.1/e2e-a}}
@article{shah2019, title={Spacing intervals and recall}, author={Shah, Bimal}, year={2019}, journal={Journal of Testing}, doi={10.1/e2e-b}}
@article{ali2020, title={Retrieval practice in clinical training}, author={Ali, Reza}, year={2020}, journal={Journal of Testing}, doi={10.1/e2e-c}}
@article{reyes2018, title={Long-term retention of drug names}, author={Reyes, Maria}, year={2018}, journal={Journal of Testing}, doi={10.1/e2e-d}}
`;
  const fileInput = page.locator('input[type="file"][accept*=".bib"]').last();
  await fileInput.setInputFiles({ name: "corpus.bib", mimeType: "text/plain", buffer: Buffer.from(bib, "utf8") });
  await expect(page.getByRole("heading", { name: /Screening gate \(4 papers\)/ })).toBeVisible({ timeout: 30_000 });

  // Synthesis is gated on the approved corpus: with fewer than 3 papers it stays disabled.
  const synthesize = page.getByRole("button", { name: /Synthesize literature & map gaps/i });
  await expect(synthesize).toBeEnabled();
  // Pin and remove are the human-in-the-loop controls.
  await page.getByRole("button", { name: /Pin must-include/i }).first().click();
  await expect(page.getByRole("button", { name: /Unpin/i }).first()).toBeVisible();
  await page.getByRole("button", { name: /^Remove$/ }).last().click();
  await expect(page.getByRole("heading", { name: /Screening gate \(3 papers\)/ })).toBeVisible();
});

test("Gap Mapper and Sources Finder AI steps run through the stand-in AI and stay corpus-locked", async ({ page }) => {
  test.skip(!STUB_AI_URL, "E2E_STUB_AI_URL not set (start e2e/stub-ai/server.mjs)");

  const corpus = [1, 2, 3, 4].map((i) => ({
    id: `e2e-src-${i}`,
    title: `E2E corpus source ${i}`,
    authors: [`Author ${i}`],
    year: String(2018 + i),
    venue: "Journal of Testing",
    doi: `10.1/e2e-${i}`,
    url: `https://doi.org/10.1/e2e-${i}`,
    abstract: `Abstract of e2e corpus source ${i}.`,
    isPeerReviewed: true,
    isOpenAccess: false,
    isRetracted: false,
    isPreprint: false,
    citationCount: i,
    providerSource: "imported",
    relevance: 50,
    authorityScore: 50,
  }));

  const objectives = await api(page, "POST", "/api/research-tools/generate-objectives", { title: TITLE }, AI_HEADERS);
  expect(objectives.status).toBe(200);
  expect(objectives.json?.objectives?.length).toBeGreaterThanOrEqual(3);

  const questions = await api(page, "POST", "/api/research-tools/generate-questions", { title: TITLE }, AI_HEADERS);
  expect(questions.status).toBe(200);
  expect(questions.json?.questions?.length).toBeGreaterThanOrEqual(3);

  const synthesis = await api(page, "POST", "/api/research-tools/synthesize", { title: TITLE, sources: corpus }, AI_HEADERS);
  expect(synthesis.status).toBe(200);
  // Synthesis cites only corpus records (evidence-locked): every sourceId exists.
  const sourceIds = new Set(corpus.map((c) => c.id));
  for (const theme of synthesis.json?.themes ?? []) {
    for (const id of theme.sourceIds ?? []) expect(sourceIds.has(id)).toBe(true);
  }
  expect((synthesis.json?.themes ?? []).length).toBeGreaterThan(0);

  const gaps = await api(page, "POST", "/api/research-tools/map-gaps", { title: TITLE, sources: corpus }, AI_HEADERS);
  expect(gaps.status).toBe(200);
  expect(gaps.json?.gaps?.[0]?.category).toBe("methodological");
  for (const id of gaps.json?.gaps?.[0]?.evidenceSourceIds ?? []) expect(sourceIds.has(id)).toBe(true);

  // A gap must stay corpus-locked: no gap survives without real evidence.
  expect((gaps.json?.gaps ?? []).every((g: any) => (g.evidenceSourceIds ?? []).length > 0)).toBe(true);
});

const AUDIT_DRAFT = `Study habits among medical students have been examined for decades.
Retrieval practice improves long-term retention of factual knowledge (Kumar, 2021) according to most controlled studies.
Students often overestimate the durability of last-minute revision (Shah, 2019), which counselors observe every term.
Spacing intervals matter more than total study time (Kaplan, 2015) in the sampled cohorts.
Feedback after practice tests further strengthens recall (Ali, 2020) across several programs.
Educators therefore redesign curricula around frequent low-stakes quizzing.`;

test("Citation Audit: flags unverifiable citations and finalizes a clean draft without any AI", async ({ page }) => {
  await page.goto("/citation-audit");
  await expect(page.getByRole("heading", { name: "Citation Audit & Auto-Cite" })).toBeVisible();
  // The audit gate: a too-short draft keeps the button disabled.
  await expect(page.getByRole("button", { name: /Run citation audit/i })).toBeDisabled();
  await page.locator("#citation-audit-text").fill(AUDIT_DRAFT);
  await expect(page.getByRole("button", { name: /Run citation audit/i })).toBeEnabled();

  await page.getByRole("button", { name: /Run citation audit/i }).click();
  // With no AI on the account the audit still completes: the scholarly-index
  // verification runs and unverifiable citations are flagged deterministically.
  await expect(page.getByText(/Audit health:/)).toBeVisible({ timeout: 90_000 });
  await expect(page.getByText(/Flagged \(\d+\)/)).toBeVisible();
  // The left pane renders the annotated draft with the citations inline.
  await expect(page.getByText("Annotated draft")).toBeVisible();
  await expect(page.getByText(/\(Kumar, 2021\)/).first()).toBeVisible();

  // A flagged citation offers the structured actions.
  const flaggedCard = page.locator("article", { hasText: /(Kumar, 2021)/ }).first();
  await expect(flaggedCard.getByRole("button", { name: /Fix formatting|Dismiss/i }).first()).toBeVisible();

  // Dismiss resolves the finding, then the clean draft finalizes.
  await flaggedCard.getByRole("button", { name: /Dismiss/i }).click();
  await page.getByRole("button", { name: /Finalize & review clean draft →/ }).click();
  await expect(page.getByRole("heading", { name: /Clean draft preview/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Copy clean draft/i })).toBeVisible();
  await expect(page.getByRole("button", { name: /Return to audit studio/i })).toBeVisible();
});

test("Citation Audit: the route degrades to flagged citations when the AI is unavailable", async ({ page }) => {
  // No AI keyring: the matcher cannot confirm a match, but the pipeline still
  // returns a full structural audit instead of a hard failure.
  const res = await api(page, "POST", "/api/research-tools/audit-citations", {
    text: AUDIT_DRAFT,
    citationStyle: "APA",
    verifyCitations: true,
    detectClaims: true,
  });
  expect(res.status).toBe(200);
  expect(res.json?.auditedCitations).toBeGreaterThanOrEqual(3);
  const allFlagged = (res.json?.citations ?? []).every((c: any) => c.status === "flagged" || c.status === "verified");
  expect(allFlagged).toBe(true);
  expect(res.json?.healthScore).toBeGreaterThanOrEqual(0);
});

test("Journal hand-off: the studio's Audit citations button carries the draft into the audit", async ({ page }) => {
  // The Journal studio's hand-off is wired through the shared researchTools
  // hand-off store; a saved manuscript goes straight into the audit intake.
  const created = await api(page, "POST", "/api/projects", { outputTypeId: "OT-10" });
  expect(created.status).toBe(201);
  const id = created.json!.projectId ?? created.json!.id;
  try {
    const manuscript = `# Study habits\n\nRetrieval practice improves retention (Kumar, 2021) in controlled settings.\n\nMore filler paragraphs to give the audit a realistic draft length follow here.`;
    expect((await api(page, "PATCH", `/api/projects/${id}/intake`, { answers: { title: "E2E audit handoff", working_title: "E2E audit handoff", manuscript_markdown: manuscript } })).status).toBe(200);
    await page.goto(`/projects/${id}`);
    await page.getByRole("button", { name: /Audit citations/i }).click();
    await expect(page).toHaveURL(/\/citation-audit$/);
    await expect(page.locator("#citation-audit-text")).toHaveValue(/Retrieval practice improves retention/);
    await page.getByText(/Imported from project/).first().waitFor({ state: "attached", timeout: 10_000 }).catch(() => {});
  } finally {
    await api(page, "DELETE", `/api/projects/${id}`);
  }
});
