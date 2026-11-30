/**
 * Deterministic, zero-token extraction of compact study metadata tags (design, sample size, preprint flag)
 * from retrieved titles, snippets, URLs, and DOIs for Deep Research evidence digests.
 */

export interface StudyFactSource {
  title?: string;
  snippet?: string;
  url?: string;
  doi?: string;
  sourceType?: string;
}

const PREPRINT_PATTERN =
  /arxiv\.org|biorxiv\.org|medrxiv\.org|chemrxiv\.org|qeios\.com|researchsquare\.com|ssrn\.com|preprints\.org|osf\.io|psyarxiv|socarxiv|10\.48550\/arxiv|10\.1101\/|10\.32388\/|10\.21203\/|10\.2139\/ssrn|10\.20944\/preprints|10\.58445\/rars|\bpreprint\b/i;

const DESIGN_PATTERNS: Array<[RegExp, string]> = [
  [/\bmeta-analysis\b|\bpooled analysis\b/i, "Meta-analysis"],
  [/\bsystematic review\b/i, "Systematic review"],
  [/\bphase\s+(?:III|3)\b/i, "Phase III"],
  [/\bphase\s+(?:II|2)\s*\/\s*(?:III|3)\b/i, "Phase II/III"],
  [/\bphase\s+(?:I|1)\s*\/\s*(?:II|2)\b/i, "Phase I/II"],
  [/\bphase\s+(?:II|2)\b/i, "Phase II"],
  [/\bphase\s+(?:I|1)\b/i, "Phase I"],
  [/\brandomized controlled trial\b|\brandomised controlled trial\b|\b\bRCT\b/i, "RCT"],
  [/\bcohort\b/i, "Cohort"],
  [/\bcase[- ]control\b/i, "Case-control"],
  [/\btarget trial emulation\b/i, "Target trial emulation"],
];

/** Extracts a concise deterministic tag such as `Meta-analysis | N=984` or empty string when none found. */
export function extractStudyMetadataTag(source: StudyFactSource): string {
  const haystack = `${source.title || ""} ${source.snippet || ""}`;
  const signal = `${source.url || ""} ${source.doi || ""} ${haystack}`;
  const parts: string[] = [];

  if (PREPRINT_PATTERN.test(signal) || (source.sourceType || "").toLowerCase().includes("preprint")) {
    parts.push("Preprint (not peer-reviewed)");
  }

  for (const [re, label] of DESIGN_PATTERNS) {
    if (re.test(haystack)) {
      parts.push(label);
      break;
    }
  }

  const sampleMatch = haystack.match(
    /(?:\b[nN]\s*=\s*(\d{1,3}(?:,\d{3})+|\d{2,6})\b|\b(\d{1,3}(?:,\d{3})+|\d{2,6})\s+(?:patients|adults|participants|subjects|individuals|cases)\b)/
  );
  const sampleVal = sampleMatch?.[1] || sampleMatch?.[2];
  if (sampleVal) {
    parts.push(`N=${sampleVal}`);
  }

  return parts.join(" | ");
}
