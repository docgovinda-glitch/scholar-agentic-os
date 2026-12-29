/**
 * VerifiedSource — the one shared shape every workspace's reading list,
 * literature corpus and citation audit uses. A VerifiedSource is always a
 * record that came back from a real scholarly provider (through the one
 * retrieval path, `retrieveSources`); nothing here invents or fills fields a
 * provider did not return.
 *
 * Pure: no I/O. The mapping from a retrieved record lives here so the server
 * routes and the browser never diverge about what "verified" means.
 */

export interface VerifiedSourceRecordInput {
  title?: string;
  authors?: string[] | Array<{ firstName?: string; lastName?: string; family?: string; given?: string; literal?: string }> | string;
  year?: string | number;
  venue?: string;
  journal?: string;
  containerTitle?: string;
  publisher?: string;
  doi?: string;
  url?: string;
  snippet?: string;
  /** Raw abstract text when the provider returned one; the summary is grounded in it. */
  abstract?: string;
  sourceType?: string;
  credibilityLevel?: string;
  openAccessUrl?: string;
  isRetracted?: boolean;
  citedByCount?: number;
  isOpenAccess?: boolean;
}

export interface VerifiedSource {
  id: string;
  title: string;
  authors: string[];
  year?: string;
  venue?: string;
  doi?: string;
  url?: string;
  abstract: string;
  isPeerReviewed: boolean;
  isOpenAccess: boolean;
  isRetracted: boolean;
  isPreprint: boolean;
  citationCount: number;
  /** The scholarly index the record came from (openalex, crossref, …). */
  providerSource: string;
  /** The retrieval pipeline's measured 0-100 relevance for the query. */
  relevance: number;
  /** Balanced authority score used to order reading lists (0-100). */
  authorityScore: number;
  /** The setup item ("Objective 2", "RQ 1") whose query found the record. */
  objectiveTag?: string;
}

const MAX_ABSTRACT_CHARS = 1500;

function authorNames(authors: VerifiedSourceRecordInput["authors"]): string[] {
  if (!authors) return [];
  const list = Array.isArray(authors) ? authors : [authors];
  const names: string[] = [];
  for (const a of list) {
    if (typeof a === "string") {
      if (a.trim()) names.push(a.trim());
    } else if (a && typeof a === "object") {
      const literal = (a as { literal?: string }).literal;
      const family = (a as { family?: string; lastName?: string }).family ?? (a as { lastName?: string }).lastName;
      const given = (a as { given?: string; firstName?: string }).given ?? (a as { firstName?: string }).firstName;
      const name = literal || [given, family].filter(Boolean).join(" ").trim();
      if (name) names.push(name);
    }
  }
  return names;
}

function yearString(year: string | number | undefined): string | undefined {
  const m = /\b(1[5-9]\d\d|20\d\d|21\d\d)\b/.exec(String(year ?? ""));
  return m ? m[1] : undefined;
}

function stableId(doi: string | undefined, url: string | undefined, title: string): string {
  const base = (doi || url || title).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return base.slice(0, 80) || "source";
}

export function isPeerReviewedSourceType(sourceType: string | undefined, credibilityLevel: string | undefined): boolean {
  if (credibilityLevel === "preprint - not peer-reviewed") return false;
  if (/preprint/i.test(sourceType ?? "")) return false;
  return /peer[- ]reviewed|journal|conference|proceedings/i.test(sourceType ?? "") || /article|scholarly work/i.test(sourceType ?? "");
}

/**
 * Balanced authority ranking: semantic relevance carries the most weight, then
 * venue quality, citation impact (log-dampened so a seminal paper does not
 * drown everything else), recency and abstract availability. Foundational
 * works keep ranking through citations while recent studies get the recency
 * term, so both ends of the literature appear.
 */
export function authorityScore(source: Omit<VerifiedSource, "authorityScore">): number {
  const relevance = Math.max(0, Math.min(100, source.relevance)) * 0.65;
  const venue = source.isPeerReviewed ? 12 : source.isPreprint ? 4 : 7;
  const citations = Math.min(12, Math.log10(1 + source.citationCount) * 6);
  const year = source.year ? Number(source.year) : NaN;
  const now = new Date().getFullYear();
  const recency = Number.isFinite(year) && year <= now ? Math.max(0, Math.min(6, 6 - (now - year) * 0.3)) : 0;
  const abstract = source.abstract.trim().length > 80 ? 5 : 0;
  return Math.round(Math.min(100, relevance + venue + citations + recency + abstract));
}

export function toVerifiedSource(
  record: VerifiedSourceRecordInput,
  providerSource: string,
  relevance: number,
  objectiveTag?: string,
): VerifiedSource | null {
  const title = (record.title ?? "").trim();
  if (!title) return null;
  const doi = (record.doi ?? "").trim() || undefined;
  const url = (record.url ?? "").trim() || undefined;
  const abstract = (record.abstract ?? record.snippet ?? "").trim().slice(0, MAX_ABSTRACT_CHARS);
  const isPreprint = /preprint/i.test(record.credibilityLevel ?? "") || /preprint/i.test(record.sourceType ?? "");
  const isPeerReviewed = isPeerReviewedSourceType(record.sourceType, record.credibilityLevel);
  const base = {
    id: stableId(doi, url, title),
    title,
    authors: authorNames(record.authors),
    year: yearString(record.year),
    venue: (record.venue ?? record.journal ?? record.containerTitle ?? record.publisher ?? "").trim() || undefined,
    doi,
    url: url || (doi ? `https://doi.org/${doi}` : undefined),
    abstract,
    isPeerReviewed,
    isOpenAccess: record.isOpenAccess === true || Boolean(record.openAccessUrl),
    isRetracted: record.isRetracted === true,
    isPreprint,
    citationCount: record.citedByCount ?? 0,
    providerSource,
    relevance: Math.round(relevance),
    ...(objectiveTag ? { objectiveTag } : {}),
  };
  return { ...base, authorityScore: authorityScore(base) };
}

export function rankVerifiedSources(sources: VerifiedSource[]): VerifiedSource[] {
  return [...sources].sort((a, b) => b.authorityScore - a.authorityScore || b.relevance - a.relevance);
}

export type RecencyFilter = "any" | "last-5-years" | "last-10-years";

export function passesRecencyFilter(year: string | undefined, filter: RecencyFilter): boolean {
  if (filter === "any" || !year) return true;
  const cutoff = new Date().getFullYear() - (filter === "last-5-years" ? 5 : 10);
  return Number(year) >= cutoff;
}

export function filterVerifiedSources(
  sources: VerifiedSource[],
  filters: { recency?: RecencyFilter; peerReviewedOnly?: boolean; openAccessOnly?: boolean } = {},
): VerifiedSource[] {
  return sources.filter(
    (s) =>
      passesRecencyFilter(s.year, filters.recency ?? "any") &&
      (!filters.peerReviewedOnly || s.isPeerReviewed) &&
      (!filters.openAccessOnly || s.isOpenAccess) &&
      !s.isRetracted,
  );
}

/**
 * Deterministic academic query expansion from the research title plus the
 * objectives/questions. Constructs are the salient noun phrases of each
 * objective/question (stop words, verbs and generic research words dropped);
 * each becomes its own targeted academic query alongside the title, so the
 * provider search matches constructs instead of a raw conversational string.
 */
const STOP_WORDS = new Set([
  "a", "an", "the", "and", "or", "of", "in", "on", "for", "to", "with", "by", "at", "from", "as", "is", "are", "be",
  "how", "what", "why", "which", "does", "do", "did", "can", "could", "will", "would", "should", "may", "might",
  "study", "research", "paper", "investigate", "investigates", "investigating", "examine", "examines", "examining",
  "explore", "explores", "exploring", "assess", "assesses", "assessing", "analyze", "analyzes", "analyzing",
  "evaluate", "evaluates", "evaluating", "impact", "effect", "effects", "role", "relationship", "between", "among",
  "objective", "objectives", "question", "questions", "aim", "aims", "focus", "focuses", "purpose", "goal", "goals",
  "understand", "understanding", "identify", "identifies", "identifying", "determine", "determines", "determining",
  "develop", "develops", "developing", "propose", "proposes", "proposing", "using", "use", "used", "based",
]);

function salientPhrases(text: string): string[] {
  const cleaned = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]+/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP_WORDS.has(w));
  if (cleaned.length === 0) return [];
  if (cleaned.length <= 6) return [cleaned.join(" ")];
  // Leading and trailing windows keep the head (construct) and tail (context/method) of a long phrase.
  return [cleaned.slice(0, 6).join(" "), cleaned.slice(-4).join(" ")];
}

export interface AcademicQueryPlan {
  query: string;
  /** Which setup item the query serves, so results can be tagged with their objective/RQ. */
  origin: { kind: "topic" | "objective" | "question"; index: number; label: string };
}

/** Deterministic academic query expansion (see module doc). */
export function buildAcademicQueryPlan(
  title: string,
  objectives: string[] = [],
  questions: string[] = [],
  maxQueries = 4,
): AcademicQueryPlan[] {
  const plans: AcademicQueryPlan[] = [];
  const push = (query: string, origin: AcademicQueryPlan["origin"]) => {
    const trimmed = query.trim().replace(/\s+/g, " ");
    if (trimmed.length >= 8 && !plans.some((p) => p.query.toLowerCase() === trimmed.toLowerCase())) {
      plans.push({ query: trimmed, origin });
    }
  };
  push(title, { kind: "topic", index: 0, label: "Topic" });
  // Anchor objective/question sub-queries with the title's core domain words so searches never drift off-topic.
  const anchorWords = salientPhrases(title)[0]?.split(/\s+/).slice(0, 3) ?? [];
  const anchorQuery = (phrase: string): string => {
    if (anchorWords.length === 0) return phrase;
    const lower = phrase.toLowerCase();
    const missing = anchorWords.filter((w) => !lower.includes(w.slice(0, Math.max(4, w.length - 1))));
    return missing.length > 0 ? `${missing.join(" ")} ${phrase}` : phrase;
  };
  objectives.forEach((o, i) => {
    for (const phrase of salientPhrases(o)) push(anchorQuery(phrase), { kind: "objective", index: i, label: `Objective ${i + 1}` });
  });
  questions.forEach((q, i) => {
    for (const phrase of salientPhrases(q)) push(anchorQuery(phrase), { kind: "question", index: i, label: `RQ ${i + 1}` });
  });
  return plans.slice(0, maxQueries);
}

export function buildAcademicQueries(
  title: string,
  objectives: string[] = [],
  questions: string[] = [],
  maxQueries = 4,
): string[] {
  return buildAcademicQueryPlan(title, objectives, questions, maxQueries).map((p) => p.query);
}

/**
 * One-paragraph summary grounded strictly in the record's own abstract and
 * metadata — no model in the loop, so nothing can be invented. An empty
 * abstract yields an honest "what the title/venue indicate" line instead of a
 * fabricated finding.
 */
export function summarizeFromAbstract(source: Pick<VerifiedSource, "abstract" | "title" | "venue" | "year">, topic: string): string {
  const abstract = source.abstract.trim();
  if (abstract) {
    const sentences = abstract.split(/(?<=[.!?])\s+/).filter((s) => s.trim().length > 0);
    const kept = sentences.slice(0, 2).join(" ");
    const relevance = topic && topic.toLowerCase() !== source.title.toLowerCase()
      ? ` Relevant to "${topic.slice(0, 120)}" as ${source.venue ? `a ${source.year ? `${source.year} ` : ""}source published in ${source.venue}` : `a ${source.year ? source.year : ""} scholarly source`.trim()}.`
      : "";
    return `${kept}${relevance}`;
  }
  const basis = [source.venue ? `published in ${source.venue}` : null, source.year ? `published in ${source.year}` : null]
    .filter(Boolean)
    .join(", ");
  return `No abstract is available from the scholarly index. The title indicates the source covers ${source.title.toLowerCase().replace(/\.$/, "")}${basis ? ` (${basis})` : ""}; open the DOI or source link to check its fit for "${topic.slice(0, 120)}".`;
}
