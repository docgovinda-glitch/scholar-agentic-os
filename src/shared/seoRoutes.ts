/**
 * Shared public SEO route catalog — imported by both `server.ts` (for SSR meta,
 * canonical, OpenGraph, Twitter, and FAQPage JSON-LD injection) and the React
 * client (`documentTitle.tsx` and `SeoLandingPage.tsx`).
 *
 * Pure TypeScript: no React, DOM, or Node built-ins.
 */

export interface SeoFaq {
  q: string;
  a: string;
}

export interface SeoLandingSpec {
  path: string;
  category: "tool" | "guide";
  title: string;
  description: string;
  h1: string;
  subtitle: string;
  ctaLabel: string;
  ctaTo: string;
  secondaryCtaLabel?: string;
  secondaryCtaTo?: string;
  highlights: string[];
  steps: Array<{ heading: string; body: string }>;
  faqs: SeoFaq[];
}

export const SEO_LANDING_PAGES: readonly SeoLandingSpec[] = [
  {
    path: "/tools/apa-citation-checker",
    category: "tool",
    title: "Free APA 7 Citation Checker & Fake-Citation Detector | Ask Scholar",
    description:
      "Check APA 7th edition in-text citations and reference lists against live OpenAlex, Crossref, and PubMed indexes. Catch hallucinated DOIs and format references free.",
    h1: "Free APA 7 Citation Checker & Auto-Cite",
    subtitle:
      "Verify every in-text citation and DOI against real scholarly indexes (OpenAlex, Crossref, PubMed, arXiv) before you submit your paper.",
    ctaLabel: "Open Citation Audit Free",
    ctaTo: "/citation-audit",
    secondaryCtaLabel: "Find Verified Sources",
    secondaryCtaTo: "/sources-finder",
    highlights: [
      "Verifies author names, years, titles, and DOIs against live Crossref & OpenAlex metadata",
      "Flags retracted papers, non-existent citations, and unsupported claims automatically",
      "Formats verified references into clean APA 7th edition bibliographies",
      "Includes 100,000 Free Demo Credits + free BYOK (Bring Your Own Key) mode",
    ],
    steps: [
      {
        heading: "1. Paste your draft or reference list",
        body: "Drop any academic essay, literature review, or journal draft into Citation Audit—no credit card required.",
      },
      {
        heading: "2. Cross-check against live scholarly indexes",
        body: "Ask Scholar queries OpenAlex, Crossref, Europe PMC, DOAJ, and arXiv to verify whether each cited work exists and is not retracted.",
      },
      {
        heading: "3. Replace unsupported claims with verified citations",
        body: "Get 2–3 real, peer-reviewed supporting papers for any unsupported claim and export APA 7 references cleanly.",
      },
    ],
    faqs: [
      {
        q: "Does Ask Scholar invent or guess DOIs?",
        a: "Never. Every reference and DOI returned by Ask Scholar comes directly from live scholarly metadata APIs (OpenAlex, Crossref, PubMed/Europe PMC, arXiv, DataCite, and DOAJ).",
      },
      {
        q: "Is the APA 7 citation checker free to use?",
        a: "Yes. You can run deterministic citation audits directly in the public preview, and new accounts start with 100,000 Free Demo Credits plus unlimited BYOK support.",
      },
    ],
  },
  {
    path: "/tools/harvard-citation-checker",
    category: "tool",
    title: "Free Harvard Reference & Citation Checker | Ask Scholar",
    description:
      "Verify Harvard-style in-text citations and bibliographies for university assignments and dissertations. Detect fake citations and format references accurately.",
    h1: "Free Harvard Reference & Citation Verifier",
    subtitle:
      "Built for UK, Commonwealth, and international university coursework—verify every (Author, Year) citation against real peer-reviewed sources.",
    ctaLabel: "Audit Harvard Citations Free",
    ctaTo: "/citation-audit",
    secondaryCtaLabel: "Start Coursework Workspace",
    secondaryCtaTo: "/projects",
    highlights: [
      "Checks (Author, Year) in-text citations against real Crossref, OpenAlex, and PubMed records",
      "Detects unmatched citations, missing bibliography entries, and retracted studies",
      "Supports Harvard, APA 7, IEEE, MLA 9, Chicago, and Vancouver formatting",
      "Works seamlessly with Coursework brief extraction and marks-weighted drafting",
    ],
    steps: [
      {
        heading: "1. Select Harvard citation style",
        body: "Open Citation Audit and choose Harvard from the citation style selector.",
      },
      {
        heading: "2. Run live metadata verification",
        body: "Every citation is checked against real scholarly databases so fabricated or misattributed references are caught before Turnitin or grader review.",
      },
      {
        heading: "3. Export your verified reference list",
        body: "Fix flagged entries and download a clean bibliography ready for submission.",
      },
    ],
    faqs: [
      {
        q: "Can it check UK university Harvard coursework assignments?",
        a: "Yes. Both the Citation Audit tool and the Coursework & Essays workspace support Harvard referencing and British/Oxford spelling.",
      },
      {
        q: "Do I need a paid subscription?",
        a: "No. Public citation verification previews work immediately, new accounts receive 100,000 Free Demo Credits, and you can connect your own API key (BYOK) for free.",
      },
    ],
  },
  {
    path: "/tools/peer-reviewed-source-finder",
    category: "tool",
    title: "Free Peer-Reviewed Paper & Source Finder | Ask Scholar",
    description:
      "Search OpenAlex, Crossref, PubMed, arXiv, DOAJ, and DataCite in one place. Find verified peer-reviewed papers with real DOIs, abstracts, and instant citations.",
    h1: "Free Peer-Reviewed Source Finder",
    subtitle:
      "Search six major scholarly databases at once and get deduplicated, authority-ranked academic papers with real DOIs and full abstracts.",
    ctaLabel: "Find Scholarly Sources Free",
    ctaTo: "/sources-finder",
    secondaryCtaLabel: "Audit Your Citations",
    secondaryCtaTo: "/citation-audit",
    highlights: [
      "Searches OpenAlex, Crossref, Europe PMC/PubMed, arXiv, DOAJ, and DataCite in parallel",
      "Ranks results by scholarly authority, peer-review status, and recency",
      "Reads open-access full texts from PubMed Central and arXiv during Deep Research",
      "Saves approved sources directly to your Knowledge Vault and project bibliographies",
    ],
    steps: [
      {
        heading: "1. Enter your research topic or assignment brief",
        body: "Type your topic, research question, or objectives into Sources Finder.",
      },
      {
        heading: "2. Filter by recency and peer-review status",
        body: "Review real abstracts, citation counts, open-access PDFs, and verified DOIs.",
      },
      {
        heading: "3. Import straight into your paper or slides",
        body: "Approve the strongest papers and carry them directly into Coursework, Journal Article, Thesis, or Presentation Studio.",
      },
    ],
    faqs: [
      {
        q: "Where do the papers come from?",
        a: "Ask Scholar queries OpenAlex, Crossref, Europe PMC/PubMed, Semantic Scholar, DOAJ, DataCite, and arXiv live—no static or invented database.",
      },
      {
        q: "Can I use Sources Finder without signing in?",
        a: "Yes. You can preview verified papers on /sources-finder immediately and sign in for free to save sources and synthesize literature reviews.",
      },
    ],
  },
  {
    path: "/tools/academic-presentation-maker",
    category: "tool",
    title: "Free Academic & Thesis Defense Presentation Maker | Ask Scholar",
    description:
      "Turn a research paper, coursework draft, or thesis into structured academic slides with curated themes, presenter notes, Q&A prep, and PowerPoint (.pptx) export.",
    h1: "Free Academic & Thesis Defense Slide Maker",
    subtitle:
      "Convert any research topic or document into a structured scholarly presentation deck with PowerPoint (.pptx), PDF, and Markdown export.",
    ctaLabel: "Open Presentation Studio Free",
    ctaTo: "/presentation",
    secondaryCtaLabel: "Explore Full Workspace",
    secondaryCtaTo: "/projects",
    highlights: [
      "Works right away—even without creating an account",
      "8 academic-ready visual themes with clean typography and contrast",
      "Built-in Presenter mode and audience / viva Q&A simulator",
      "Exports directly to PowerPoint (.pptx), PDF, Markdown, and JSON",
    ],
    steps: [
      {
        heading: "1. Start from a topic or upload a document",
        body: "Paste your thesis abstract, upload a PDF/DOCX, or enter a lecture title.",
      },
      {
        heading: "2. Customize outline, slides, and theme",
        body: "Edit every card inline and pick a clean academic theme tailored to seminars or thesis defenses.",
      },
      {
        heading: "3. Export to PowerPoint or present live",
        body: "Download a clean .pptx deck or rehearse with the built-in audience Q&A simulator.",
      },
    ],
    faqs: [
      {
        q: "Can I export slides to PowerPoint (.pptx)?",
        a: "Yes. Presentation Studio exports native .pptx files alongside PDF and Markdown.",
      },
      {
        q: "Does Presentation Studio work signed out?",
        a: "Yes—you can open /presentation and start building a deck immediately in your browser.",
      },
    ],
  },
  {
    path: "/guides/check-chatgpt-fake-citations",
    category: "guide",
    title: "How to Check if ChatGPT Invented Your Citations (2026 Guide) | Ask Scholar",
    description:
      "Step-by-step guide to catching hallucinated DOIs, fake journal papers, and fabricated author-year references generated by AI tools—using free scholarly verification.",
    h1: "How to Check if ChatGPT Invented Your Citations",
    subtitle:
      "Why LLMs fabricate plausible-looking DOIs and how to verify every reference against OpenAlex, Crossref, and PubMed in under 60 seconds.",
    ctaLabel: "Run Free Citation Audit Now",
    ctaTo: "/citation-audit",
    secondaryCtaLabel: "Find Real Peer-Reviewed Papers",
    secondaryCtaTo: "/sources-finder",
    highlights: [
      "LLMs predict likely author-title patterns rather than querying a real bibliography database",
      "A real-looking DOI like 10.1016/j.example.2023.104512 often resolves to a completely different paper—or 404s",
      "Checking every citation against Crossref + OpenAlex catches 100% of fabricated references",
      "Ask Scholar's Citation Lock strips unverified citations automatically so nothing fake enters your final draft",
    ],
    steps: [
      {
        heading: "Step 1: Never trust unverified AI references",
        body: "General chatbots mix real author surnames with plausible journal names and recent years, creating citations that look authentic until your professor checks them.",
      },
      {
        heading: "Step 2: Run an automated Citation Audit",
        body: "Paste your text into Ask Scholar's Citation Audit (/citation-audit). Each citation is verified live against Crossref, OpenAlex, Europe PMC, and arXiv.",
      },
      {
        heading: "Step 3: Replace flagged citations with verified primary sources",
        body: "For any unsupported claim or missing paper, pull 2–3 real, peer-reviewed sources with clickable DOIs and format them in APA 7, Harvard, or IEEE.",
      },
    ],
    faqs: [
      {
        q: "Why does ChatGPT make up academic references?",
        a: "Standard language models generate tokens by statistical likelihood without checking a live citation database unless grounded in a scholarly retrieval pipeline.",
      },
      {
        q: "How does Ask Scholar prevent fake citations?",
        a: "Ask Scholar uses Citation Lock: every [CITE:id] token must resolve to a real source retrieved from OpenAlex, Crossref, PubMed, arXiv, or your uploaded Vault files.",
      },
    ],
  },
  {
    path: "/guides/free-byok-alternatives-jenni-elicit",
    category: "guide",
    title: "Free Alternatives to Jenni AI & Elicit Using Your Own API Key (BYOK) | Ask Scholar",
    description:
      "Compare Ask Scholar's zero-markup BYOK and local AI architecture with expensive academic AI subscriptions like Jenni AI, Elicit, and Consensus.",
    h1: "Free BYOK Alternatives to Jenni AI & Elicit",
    subtitle:
      "Why pay $20–$40/month for marked-up AI wrappers when you can connect free cloud tiers, your own API key (BYOK), or local Ollama models?",
    ctaLabel: "Try Ask Scholar Free (100,000 Credits)",
    ctaTo: "/projects",
    secondaryCtaLabel: "Explore Sources Finder",
    secondaryCtaTo: "/sources-finder",
    highlights: [
      "Zero subscription markup: connect any of 38 cloud providers (Gemini, Mistral, DeepSeek, Groq, OpenRouter, OpenAI, Claude)",
      "100% private local AI support via Ollama, LM Studio, Jan, and llama.cpp",
      "100,000 Free Demo Credits on signup—or $1/week Premium (2,000,000 Credits/week) if you prefer not to manage keys",
      "Full academic suite: Coursework, Journal Manuscripts, Theses, Citation Audit, Deep Research, and Presentation Studio",
    ],
    steps: [
      {
        heading: "Option 1: Start immediately with 100,000 Free Demo Credits",
        body: "Create a free account and test Ask Scholar, Coursework drafting, Deep Research, and Citation Audit right away with zero setup.",
      },
      {
        heading: "Option 2: Connect a free or pay-as-you-go BYOK API key",
        body: "Open AI Access → Providers and paste a free-tier or low-cost key (such as Gemini, Groq, Mistral, DeepSeek, or OpenRouter). Keys are encrypted at rest and never marked up.",
      },
      {
        heading: "Option 3: Run 100% offline with Local AI",
        body: "Connect Ollama or LM Studio on your own computer for confidential research with zero cloud calls.",
      },
    ],
    faqs: [
      {
        q: "Is BYOK really free on Ask Scholar?",
        a: "Yes. Ask Scholar charges $0 markup when you connect your own API key or local model runner—you pay only your provider's direct rate (or use their free tier).",
      },
      {
        q: "What if I don't want to set up my own API key?",
        a: "New accounts receive 100,000 Free Demo Credits, and you can upgrade to a 7-day Premium pass ($1/week for 2,000,000 Credits) anytime.",
      },
    ],
  },
];

export const SEO_LANDING_BY_PATH = new Map<string, SeoLandingSpec>(
  SEO_LANDING_PAGES.map((p) => [p.path, p])
);

export const PUBLIC_ROUTE_META: Record<string, { title: string; description: string }> = {
  "/": {
    title: "Ask Scholar — AI Academic Research & Writing Workspace",
    description:
      "Ask Scholar: AI academic research workspace for scholarly writing, verified citations, literature discovery, coursework, theses, and presentations.",
  },
  "/sources-finder": {
    title: "Sources Finder | Ask Scholar",
    description:
      "Discover peer-reviewed papers, DOIs, and scholarly references across OpenAlex, Crossref, PubMed, and arXiv.",
  },
  "/citation-audit": {
    title: "Citation Audit & Auto-Cite | Ask Scholar",
    description:
      "Verify in-text citations against live scholarly indexes, detect unsupported claims, and format APA, IEEE, MLA, Chicago, Harvard, and Vancouver references.",
  },
  "/humanizer": {
    title: "Humanizer | Ask Scholar",
    description:
      "Rewrite AI-assisted academic prose into natural human cadence while locking citations, figures, and clean Unicode.",
  },
  "/presentation": {
    title: "Presentation Studio | Ask Scholar",
    description:
      "Create academic slides, defense decks, and scholarly presentations with AI-assisted structure, themes, and PowerPoint export.",
  },
  "/privacy": {
    title: "Privacy Policy | Ask Scholar",
    description:
      "Learn how Ask Scholar protects your academic drafts, encrypts BYOK API keys, and handles privacy and data deletion.",
  },
  "/terms": {
    title: "Terms & Conditions | Ask Scholar",
    description:
      "Read Ask Scholar's Terms & Conditions covering academic integrity, Scholar Credits, BYOK, and 7-day Premium passes.",
  },
  ...Object.fromEntries(SEO_LANDING_PAGES.map((p) => [p.path, { title: p.title, description: p.description }])),
};
