import { Link } from "react-router-dom";

/** Custom 404 screen with clear recovery paths and mobile-friendly touch targets. */
export default function NotFoundScreen() {
  return (
    <main className="min-h-screen flex flex-col items-center justify-center px-4 py-12 text-center bg-[color:var(--surface-canvas)] text-[color:var(--text-primary)]">
      <div className="w-full max-w-md rounded-[var(--radius-md)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] p-6 sm:p-8 space-y-4">
        <p className="inline-flex items-center rounded-full border border-[color:var(--border-subtle)] bg-[color:var(--surface-inset)] px-3 py-1 text-xs font-semibold tracking-wide text-[color:var(--text-secondary)]">
          404 · Not Found
        </p>
        <h1 className="text-2xl font-bold tracking-tight">Page not found</h1>
        <p className="text-sm leading-relaxed text-[color:var(--text-secondary)]">
          Nothing lives at this address. It may have been moved, deleted, or the link may be mistyped.
        </p>

        <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-2">
          <Link
            to="/projects"
            className="w-full sm:w-auto inline-flex items-center justify-center min-h-11 px-5 rounded-full text-sm font-semibold bg-[color:var(--accent-solid)] text-[color:var(--text-inverse)]"
          >
            Back to Workspace
          </Link>
          <Link
            to="/sources-finder"
            className="w-full sm:w-auto inline-flex items-center justify-center min-h-11 px-5 rounded-full text-sm font-medium border border-[color:var(--border-subtle)] text-[color:var(--text-primary)]"
          >
            Sources Finder
          </Link>
        </div>

        <nav aria-label="Helpful links" className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 pt-4 border-t border-[color:var(--border-subtle)] text-xs text-[color:var(--text-muted)]">
          <Link to="/citation-audit" className="underline hover:text-[color:var(--text-primary)]">Citation Audit</Link>
          <Link to="/paraphraser" className="underline hover:text-[color:var(--text-primary)]">Paraphraser</Link>
          <Link to="/presentation" className="underline hover:text-[color:var(--text-primary)]">Presentation Studio</Link>
          <Link to="/privacy" className="underline hover:text-[color:var(--text-primary)]">Privacy Policy</Link>
          <Link to="/terms" className="underline hover:text-[color:var(--text-primary)]">Terms</Link>
        </nav>
      </div>
    </main>
  );
}
