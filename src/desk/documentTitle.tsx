/**
 * The one writer of `document.title` and per-route SEO meta tags (description,
 * canonical URL, OpenGraph, Twitter Cards, and robots directives). Also fires
 * cookieless page-view analytics on route changes.
 */
import { useEffect, useSyncExternalStore } from "react";
import { useLocation } from "react-router-dom";
import { trackPageView } from "../services/analytics";
import { SEO_LANDING_BY_PATH } from "../shared/seoRoutes";

const APP = "Ask Scholar";
export const CANONICAL_ORIGIN = "https://askscholar.net";
const DEFAULT_DESCRIPTION =
  "Ask Scholar: AI academic research workspace for scholarly writing, verified citations, literature discovery, coursework, theses, and presentations.";

let projectName = "";
const listeners = new Set<() => void>();

function publish(name: string): void {
  if (name === projectName) return;
  projectName = name;
  listeners.forEach((listener) => listener());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** A workspace says what the open project is called. Cleared when it closes. */
export function useProjectDocumentTitle(name: string | null | undefined): void {
  const clean = (name ?? "").trim();
  useEffect(() => {
    if (clean) publish(clean);
  }, [clean]);
  useEffect(() => () => publish(""), []);
}

interface RouteSeoMeta {
  pattern: RegExp;
  title: string;
  description: string;
}

const ROUTE_META: RouteSeoMeta[] = [
  {
    pattern: /^\/signin\/?$/,
    title: "Sign in",
    description: "Sign in to Ask Scholar to access your research workspaces, verified citations, and saved projects.",
  },
  {
    pattern: /^\/$/,
    title: "Projects",
    description: DEFAULT_DESCRIPTION,
  },
  {
    pattern: /^\/projects\/?$/,
    title: "Projects",
    description: DEFAULT_DESCRIPTION,
  },
  {
    pattern: /^\/presentation\/?$/,
    title: "Presentation Studio",
    description: "Create academic slides, defense decks, and scholarly presentations with AI-assisted structure and themes.",
  },
  {
    pattern: /^\/sources-finder\/?$/,
    title: "Sources Finder",
    description: "Discover peer-reviewed papers, DOIs, and scholarly references across OpenAlex, Crossref, PubMed, and arXiv.",
  },
  {
    pattern: /^\/literature-gap-mapper\/?$/,
    title: "Literature & Gap Mapper",
    description: "Synthesize academic literature, map research consensus and contradictions, and identify evidence-locked gaps.",
  },
  {
    pattern: /^\/citation-audit\/?$/,
    title: "Citation Audit & Auto-Cite",
    description: "Verify in-text citations against live scholarly indexes, detect unsupported claims, and format APA, IEEE, MLA, Chicago, Harvard, and Vancouver references.",
  },
  {
    pattern: /^\/humanizer\/?$/,
    title: "Humanizer",
    description: "Rewrite AI-assisted academic prose into natural human cadence while locking citations, figures, and clean Unicode.",
  },
  {
    pattern: /^\/privacy\/?$/,
    title: "Privacy Policy",
    description: "Learn how Ask Scholar protects your academic drafts, encrypts BYOK API keys, and handles privacy and data deletion.",
  },
  {
    pattern: /^\/terms\/?$/,
    title: "Terms & Conditions",
    description: "Read Ask Scholar's Terms & Conditions covering academic integrity, Scholar Credits, BYOK, and 7-day Premium passes.",
  },
  {
    pattern: /^\/ai-access(\/|$)/,
    title: "AI Access",
    description: "Manage Scholar Credits, connect your own AI API keys (BYOK), or configure local AI models in Ask Scholar.",
  },
  {
    pattern: /^\/settings\/?$/,
    title: "Account Settings",
    description: "Manage your Ask Scholar profile, security, and plan preferences.",
  },
  {
    pattern: /^\/onboarding\/?$/,
    title: "Complete your profile",
    description: "Finish setting up your Ask Scholar research workspace.",
  },
  {
    pattern: /^\/admin(\/|$)/,
    title: "Admin",
    description: "Ask Scholar Administration",
  },
  {
    pattern: /^\/signup\/?$/,
    title: "Create account",
    description: "Create a free Ask Scholar account with 100,000 Demo Credits to try every academic research workspace.",
  },
  {
    pattern: /^\/(signup|reset-password|verify-email)(\/|$)/,
    title: "Account",
    description: "Manage your Ask Scholar account verification and recovery.",
  },
];

export function titleFor(pathname: string, name: string): string {
  const clean = pathname.replace(/\/+$/, "") || "/";
  const seo = SEO_LANDING_BY_PATH.get(clean);
  if (seo) return seo.title;
  if (/^\/projects\/[^/]+/.test(pathname)) return `${name || "Project"} | ${APP}`;
  const route = ROUTE_META.find((r) => r.pattern.test(pathname));
  return `${route ? route.title : "Page not found"} | ${APP}`;
}

export function metaFor(pathname: string, name: string): { title: string; description: string; robots: string } {
  const clean = pathname.replace(/\/+$/, "") || "/";
  const seo = SEO_LANDING_BY_PATH.get(clean);
  if (seo) {
    return { title: seo.title, description: seo.description, robots: "index, follow" };
  }
  const title = titleFor(pathname, name);
  if (/^\/projects\/[^/]+/.test(pathname)) {
    return { title, description: DEFAULT_DESCRIPTION, robots: "index, follow" };
  }
  const route = ROUTE_META.find((r) => r.pattern.test(pathname));
  if (!route) {
    return {
      title,
      description: "The requested page could not be found on Ask Scholar.",
      robots: "index, follow",
    };
  }
  return {
    title,
    description: route.description,
    robots: "index, follow",
  };
}

export function canonicalUrlFor(pathname: string): string {
  const clean = pathname === "/" ? "/" : pathname.replace(/\/+$/, "") || "/";
  return `${CANONICAL_ORIGIN}${clean}`;
}

function upsertHeadLink(rel: string, href: string): void {
  let el = document.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`);
  if (!el) {
    el = document.createElement("link");
    el.rel = rel;
    document.head.appendChild(el);
  }
  if (el.href !== href) el.href = href;
}

function upsertMeta(attr: "name" | "property", key: string, content: string): void {
  let el = document.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement("meta");
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  if (el.content !== content) el.content = content;
}

export function DocumentTitle(): null {
  const { pathname } = useLocation();
  const name = useSyncExternalStore(subscribe, () => projectName, () => "");
  useEffect(() => {
    const meta = metaFor(pathname, name);
    document.title = meta.title;
    const canonical = canonicalUrlFor(pathname);
    upsertHeadLink("canonical", canonical);
    upsertMeta("name", "description", meta.description);
    upsertMeta("name", "robots", meta.robots);
    upsertMeta("property", "og:title", meta.title);
    upsertMeta("property", "og:description", meta.description);
    upsertMeta("property", "og:url", canonical);
    upsertMeta("name", "twitter:title", meta.title);
    upsertMeta("name", "twitter:description", meta.description);
    trackPageView(pathname);
  }, [pathname, name]);
  return null;
}
