/**
 * VerifiedSourceCard — the shared display card for a verified scholarly
 * record: verified badge with DOI link, metadata pills (year, venue,
 * peer-reviewed / open-access / preprint, citation count), the formatted
 * citation with 1-click copy, and the abstract-grounded one-paragraph summary.
 * Used by Sources Finder's reading list and the Gap Mapper's screening gate.
 */
import { useState } from "react";
import { BookOpen, BadgeCheck, ChevronDown, ChevronUp, Copy } from "lucide-react";
import { showAppToast } from "../../components/ui/FeedbackSystem.tsx";
import type { VerifiedSource } from "../../domain/research/verifiedSource.ts";
import { formatSourceCitation } from "./sourceFormat.ts";
import type { AskCitationStyleId } from "../scholarCitationEngine.ts";

export interface VerifiedSourceCardProps {
  source: VerifiedSource & { summary?: string };
  style: AskCitationStyleId;
  selected?: boolean;
  onToggleSelect?: (id: string) => void;
  /** Optional extra actions row (handoff buttons etc.). */
  actions?: React.ReactNode;
}

export async function copyText(text: string, label: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    showAppToast(`${label} copied to clipboard.`, "success", 2000);
  } catch {
    showAppToast("Could not copy to clipboard.", "warning", 2500);
  }
}

export function VerifiedSourceCard({ source, style, selected, onToggleSelect, actions }: VerifiedSourceCardProps) {
  const citation = formatSourceCitation(source, style);
  const [showFullAbstract, setShowFullAbstract] = useState(false);
  const summary = source.summary ?? "";
  const hasLongerAbstract = source.abstract.trim().length > summary.trim().length;
  return (
    <li className="rounded-2xl border border-neutral-200/90 bg-white p-5 shadow-[0_1px_3px_rgba(0,0,0,0.04)] dark:border-white/10 dark:bg-ink-750">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold leading-snug text-neutral-900 dark:text-neutral-100">{source.title}</h3>
          <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
            {[source.authors.length > 0 ? source.authors.join(", ") : null, source.year, source.venue].filter(Boolean).join(" · ")}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {onToggleSelect && (
            <input
              type="checkbox"
              checked={Boolean(selected)}
              onChange={() => onToggleSelect(source.id)}
              aria-label={`Select ${source.title}`}
              className="h-4 w-4 cursor-pointer rounded border-neutral-300 accent-[color:var(--research)] dark:border-white/20"
            />
          )}
          <BadgeCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
        </div>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {source.objectiveTag && (
          <span className="rounded-full bg-[color:var(--research)]/10 px-2 py-0.5 text-[11px] font-medium text-[color:var(--research)] dark:bg-[color:var(--research)]/15">
            {source.objectiveTag}
          </span>
        )}
        {source.isPeerReviewed && (
          <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">
            Peer-reviewed
          </span>
        )}
        {source.isPreprint && (
          <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">
            Preprint
          </span>
        )}
        {source.isOpenAccess && (
          <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-700 dark:bg-sky-500/10 dark:text-sky-300">
            Open access
          </span>
        )}
        {source.citationCount > 0 && (
          <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-[11px] font-medium text-neutral-600 dark:bg-white/10 dark:text-neutral-300">
            {source.citationCount.toLocaleString()} citations
          </span>
        )}
        {source.doi && (
          <a
            href={`https://doi.org/${source.doi}`}
            target="_blank"
            rel="noopener noreferrer"
            data-compact="true"
            className="rounded-full bg-neutral-100 px-2 py-0.5 text-[11px] font-medium text-sky-600 hover:underline dark:bg-white/10 dark:text-sky-400"
          >
            DOI: {source.doi}
          </a>
        )}
      </div>

      <div className="mt-3 rounded-xl bg-neutral-50 px-3.5 py-3 dark:bg-white/5">
        <p className="text-xs leading-relaxed text-neutral-700 dark:text-neutral-300">{citation}</p>
        <div className="mt-2 flex items-center gap-3">
          <button
            type="button"
            onClick={() => void copyText(citation, "Citation")}
            className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-neutral-500 transition-colors hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white"
          >
            <Copy className="h-3 w-3" aria-hidden="true" />
            <span>Copy citation</span>
          </button>
          {source.url && (
            <a
              href={source.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-600 hover:underline dark:text-sky-400"
            >
              <BookOpen className="h-3 w-3" aria-hidden="true" />
              <span>Open source</span>
            </a>
          )}
        </div>
      </div>

      {summary && <p className="mt-3 text-xs leading-relaxed text-neutral-600 dark:text-neutral-300">{summary}</p>}
      {hasLongerAbstract && (
        <div className="mt-1.5">
          <button
            type="button"
            data-compact="true"
            onClick={() => setShowFullAbstract((v) => !v)}
            aria-expanded={showFullAbstract}
            className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-neutral-500 transition-colors hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white"
          >
            {showFullAbstract ? <ChevronUp className="h-3 w-3" aria-hidden="true" /> : <ChevronDown className="h-3 w-3" aria-hidden="true" />}
            {showFullAbstract ? "Hide abstract" : "Show full abstract"}
          </button>
          {showFullAbstract && (
            <p className="mt-1.5 text-xs leading-relaxed text-neutral-600 dark:text-neutral-300">{source.abstract}</p>
          )}
        </div>
      )}
      {actions && <div className="mt-3 flex flex-wrap gap-2">{actions}</div>}
    </li>
  );
}
