import { ExternalLink } from "lucide-react";
import { getCloudProvider } from "../../config/providerCatalog";
import { getLocalRunner } from "../../config/localRunnerCatalog";

/** A provider id as the person knows it. */
export function providerLabel(id: string): string {
  return getCloudProvider(id)?.name ?? getLocalRunner(id)?.name ?? id;
}

const QUICK_START: Array<{ id: string; kind: "cloud" | "local"; badge: string; time: string }> = [
  { id: "gemini", kind: "cloud", badge: "Free key, no card", time: "About 2 minutes" },
  { id: "groq", kind: "cloud", badge: "Free key, very fast", time: "About 2 minutes" },
  { id: "ollama", kind: "local", badge: "Private, on your computer", time: "About 10 minutes" },
];

/** Three good ways to start, for someone who has never connected an AI. */
export function QuickStart({ onOpen }: { onOpen: (id: string) => void }) {
  return (
    <section aria-label="Get started" className="rounded-[var(--radius-md)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] p-5 space-y-3">
      <div>
        <h3 className="text-sm font-semibold tracking-tight text-[color:var(--text-primary)]">Connect an AI to get started</h3>
        <p className="mt-0.5 text-xs text-[color:var(--text-secondary)] max-w-xl">
          Scholar uses your own AI account. Pick one; you can add more later and Scholar will choose between them for each task.
        </p>
      </div>
      <ol className="grid gap-3 md:grid-cols-3">
        {QUICK_START.map((q, i) => {
          const cloud = q.kind === "cloud" ? getCloudProvider(q.id) : undefined;
          const local = q.kind === "local" ? getLocalRunner(q.id) : undefined;
          const name = cloud?.name ?? local?.name ?? q.id;
          const description = cloud?.description ?? local?.description ?? "";
          const link = cloud?.getKeyUrl ?? local?.installUrl;
          return (
            <li key={q.id} className="rounded-[var(--radius-md)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-canvas)] p-4 flex flex-col gap-2">
              {/* Badges wrap under the name rather than running past the card edge. */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-[color:var(--text-primary)]">{name}</span>
                {i === 0 && <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-[color:var(--accent-solid)] text-[color:var(--text-inverse)]">Recommended</span>}
                <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-[color:var(--surface-inset)] text-[color:var(--text-secondary)] border border-[color:var(--border-subtle)]">{q.badge}</span>
              </div>
              <p className="text-xs text-[color:var(--text-secondary)] flex-1">{description}</p>
              <p className="text-xs text-[color:var(--text-muted)]">{q.time}</p>
              <div className="flex items-center gap-3 flex-wrap">
                <button type="button" onClick={() => onOpen(q.id)} className="rounded-[var(--radius-sm)] bg-[color:var(--accent-solid)] hover:bg-[color:var(--accent-hover)] text-[color:var(--text-inverse)] px-3 py-1.5 text-xs font-semibold cursor-pointer">
                  Set up {name}
                </button>
                {link && (
                  <a href={link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs underline text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)]">
                    {q.kind === "cloud" ? "Get a key" : "Download"} <ExternalLink className="w-3 h-3" aria-hidden="true" />
                  </a>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
