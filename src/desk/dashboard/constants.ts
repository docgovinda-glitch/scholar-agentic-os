/** Curated 4 essential academic formats */
export const FORMAT_TILES = [
  {
    id: "OT-01",
    label: "Coursework & Essays",
    title: "Coursework & Essays",
    guidance: "Turn your assignment brief into a well-structured essay that meets your grading rubric, with clear arguments and formatted citations.",
    specs: "Matches your brief · Grading rubric check · Any word limit",
    footer: "Matches your brief · Grading rubric check · Any word limit",
    usp: "Grading Rubric Check · Clear Arguments",
    features: "Matches your brief · Grading rubric check · Any word limit",
    budget: "Matches your brief · Grading rubric check · Any word limit",
  },
  {
    id: "OT-10",
    label: "Journal Article",
    title: "Journal Article",
    guidance: "Write a publication-ready research paper with structured sections, literature review, and peer-review checks.",
    specs: "Standard paper format · Peer-review ready · 4,000 – 10,000 words",
    footer: "Standard paper format · Peer-review ready · 4,000 – 10,000 words",
    usp: "Peer-Review Ready · Standard Paper Format",
    features: "Standard paper format · Peer-review ready · 4,000 – 10,000 words",
    budget: "Standard paper format · Peer-review ready · 4,000 – 10,000 words",
  },
  {
    id: "SOURCES-FINDER",
    kind: "sources-finder",
    route: "/sources-finder",
    label: "Sources Finder",
    title: "Sources Finder",
    guidance: "Enter a title or research topic and get a structured reading list of authentic sources — each with a properly formatted citation and a one-paragraph summary.",
    specs: "Verified sources only · APA, MLA, Chicago · One-paragraph summaries",
    footer: "Verified sources only · APA, MLA, Chicago · One-paragraph summaries",
    usp: "Authentic Sources · Formatted Citations",
    features: "Verified sources only · APA, MLA, Chicago · One-paragraph summaries",
    budget: "Verified sources only · APA, MLA, Chicago · One-paragraph summaries",
  },

  {
    id: "LITERATURE-GAP-MAPPER",
    kind: "sources-finder",
    route: "/literature-gap-mapper",
    label: "Literature & Gap Mapper",
    title: "Literature & Gap Mapper",
    guidance: "Enter a research title or question and get a synthesis of the literature — the major themes, methods and findings — plus concrete, categorized research gaps, each tied to real cited sources.",
    specs: "Thematic synthesis · Categorized gaps · Cited sources only",
    footer: "Thematic synthesis · Categorized gaps · Cited sources only",
    usp: "Literature Synthesis · Research Gaps",
    features: "Thematic synthesis · Categorized gaps · Cited sources only",
    budget: "Thematic synthesis · Categorized gaps · Cited sources only",
  },
  {
    id: "CITATION-AUDIT",
    kind: "sources-finder",
    route: "/citation-audit",
    label: "Citation Audit & Auto-Cite",
    title: "Citation Audit & Auto-Cite",
    guidance: "Paste or upload a draft and get a citation audit — existing citations verified or flagged, unsupported claims highlighted, and authentic supporting citations suggested and inserted where needed.",
    specs: "Citation verification · Missing-citation suggestions · Clean insertion",
    footer: "Citation verification · Missing-citation suggestions · Clean insertion",
    usp: "Verify Citations · Auto-Cite Claims",
    features: "Citation verification · Missing-citation suggestions · Clean insertion",
    budget: "Citation verification · Missing-citation suggestions · Clean insertion",
  },
  {
    id: "HUMANIZER",
    kind: "sources-finder",
    route: "/humanizer",
    label: "Humanizer",
    title: "Humanizer",
    guidance: "Rewrite AI-assisted drafts into natural, human-cadence prose — breaking uniform sentence rhythm, removing AI clichés, and preserving every citation and figure verbatim.",
    specs: "Multi-pass rhythm rewrite · Citation lock · Live AI-tell diff",
    footer: "Multi-pass rhythm rewrite · Citation lock · Live AI-tell diff",
    usp: "Natural Cadence · Citations Preserved",
    features: "Multi-pass rhythm rewrite · Citation lock · Live AI-tell diff",
    budget: "Multi-pass rhythm rewrite · Citation lock · Live AI-tell diff",
  },
];

/** Tiles that open a dedicated workspace instead of creating a project. */
const WORKSPACE_TILE_ROUTES: Record<string, string> = Object.fromEntries(
  FORMAT_TILES.filter((t): t is (typeof FORMAT_TILES)[number] & { route: string } => typeof (t as { route?: unknown }).route === "string").map((t) => [t.id, t.route])
);

export function isWorkspaceTile(id: string): boolean {
  return id in WORKSPACE_TILE_ROUTES;
}

export function workspaceTileRoute(id: string): string | undefined {
  return WORKSPACE_TILE_ROUTES[id];
}

export const STAGE_BREAKDOWNS: Record<string, { phases: string[]; highlights: string }> = {
  "OT-01": {
    highlights: "Rigorous coursework workflow with syllabus alignment and citation provenance audit.",
    phases: [
      "Phase I: Assignment Scope & Rubric Analysis",
      "Phase II: Source Discovery & Ingestion",
      "Phase III: Grounded Multi-Section Drafting",
      "Phase IV: Citation Auditor & Defense Script",
    ],
  },
  "OT-10": {
    highlights: "Full 25-stage peer-reviewed pipeline for high-impact journal submissions.",
    phases: [
      "Phase I (Stages 1–6): Domain Mapping & Gap Lock",
      "Phase II (Stages 7–14): Evidentiary Matrix & Source Audit",
      "Phase III (Stages 15–18): Peer-Reviewed Agentic Drafting",
      "Phase IV (Stages 19–21): Academic Voice & Guideline Fit",
      "Phase V (Stages 22–25): LaTeX/PDF Export & Sign-Off",
    ],
  },
};

/** Starters for a research question: a tap puts the opening words in the composer for the person to finish. */


export const WEBSITE_ASSISTANT_FAQS = [
  {
    question: "How do I set up AI?",
    shortLabel: "How do I set up AI?",
  },
  {
    question: "What is Sources Finder?",
    shortLabel: "What is Sources Finder?",
  },
  {
    question: "How do I create a research project?",
    shortLabel: "How do I create a research project?",
  },
  {
    question: "What is the Evidence phase?",
    shortLabel: "What is the Evidence phase?",
  },
  {
    question: "How do I add sources?",
    shortLabel: "How do I add sources?",
  },
  {
    question: "Where can I find my projects?",
    shortLabel: "Where can I find my projects?",
  },
  {
    question: "How does the Journal Article workflow work?",
    shortLabel: "Journal Article workflow?",
  },
  {
    question: "What is Scholar AI Engine?",
    shortLabel: "What is Scholar AI Engine?",
  },
  {
    question: "How do I configure an AI provider?",
    shortLabel: "Configure AI provider?",
  },
];

export function getFormatTileTheme(id: string) {
  switch (id) {
    case "OT-01":
      return {
        badgeBg: "bg-blue-50/90 text-blue-600 dark:bg-blue-500/10 dark:text-blue-400 border border-blue-100 dark:border-blue-500/20",
        accentText: "text-blue-600 dark:text-blue-400",
        hoverBorder: "hover:border-blue-300 dark:hover:border-blue-500/40",
      };
    case "OT-10":
      return {
        badgeBg: "bg-slate-100/90 text-slate-700 dark:bg-white/10 dark:text-slate-300 border border-slate-200/80 dark:border-white/10",
        accentText: "text-slate-700 dark:text-slate-300",
        hoverBorder: "hover:border-slate-300 dark:hover:border-white/25",
      };
    case "LITERATURE-GAP-MAPPER":
      return {
        badgeBg: "bg-violet-50/90 text-violet-600 dark:bg-violet-500/10 dark:text-violet-300/90 border border-violet-100 dark:border-violet-500/20",
        accentText: "text-violet-600 dark:text-violet-300/90",
        hoverBorder: "hover:border-violet-300 dark:hover:border-violet-500/40",
      };
    case "CITATION-AUDIT":
      return {
        badgeBg: "bg-amber-50/90 text-amber-600 dark:bg-amber-500/10 dark:text-amber-300/90 border border-amber-100 dark:border-amber-500/20",
        accentText: "text-amber-600 dark:text-amber-300/90",
        hoverBorder: "hover:border-amber-300 dark:hover:border-amber-500/40",
      };
    case "SOURCES-FINDER":
      return {
        badgeBg: "bg-teal-50/90 text-teal-600 dark:bg-teal-500/10 dark:text-teal-300/90 border border-teal-100 dark:border-teal-500/20",
        accentText: "text-teal-600 dark:text-teal-300/90",
        hoverBorder: "hover:border-teal-300 dark:hover:border-teal-500/40",
      };
    case "HUMANIZER":
      return {
        badgeBg: "bg-emerald-50/90 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-300/90 border border-emerald-100 dark:border-emerald-500/20",
        accentText: "text-emerald-600 dark:text-emerald-300/90",
        hoverBorder: "hover:border-emerald-300 dark:hover:border-emerald-500/40",
      };
    default:
      return {
        badgeBg: "bg-slate-50 dark:bg-neutral-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-white/5",
        accentText: "text-slate-500 dark:text-neutral-400",
        hoverBorder: "hover:border-slate-300 dark:hover:border-neutral-700",
      };
  }
}

/**
 * Formats a new project can be started in: the two creatable tiles plus
 * Master's Thesis and Presentation Studio (reached from hand-offs). Anything
 * else in a `?newFormat=` link (the retired Research Proposal OT-15, old ids)
 * goes back to /projects with a notice instead of booting the generic shell.
 */
 const CREATABLE_FORMAT_IDS = ["OT-01", "OT-10", "OT-07", "OT-22"] as const;

export function isCreatableFormat(id: string | null | undefined): boolean {
  return !!id && (CREATABLE_FORMAT_IDS as readonly string[]).includes(id.toUpperCase());
}
