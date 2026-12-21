import { Link, useLocation } from "react-router-dom";
import { SEO_LANDING_BY_PATH, SEO_LANDING_PAGES } from "../../shared/seoRoutes";
import NotFoundScreen from "../NotFoundScreen";

export default function SeoLandingPage() {
  const { pathname } = useLocation();
  const clean = pathname.replace(/\/+$/, "") || "/";
  const spec = SEO_LANDING_BY_PATH.get(clean);

  if (!spec) return <NotFoundScreen />;

  const related = SEO_LANDING_PAGES.filter((p) => p.path !== spec.path);

  return (
    <main className="min-h-screen bg-[color:var(--surface-canvas)] text-[color:var(--text-primary)] px-4 py-10 sm:px-6">
      <article className="mx-auto max-w-3xl space-y-8">
        <header className="space-y-4 border-b border-[color:var(--border-subtle)] pb-7">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[color:var(--text-muted)]">
            <Link to="/" className="font-medium text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)]">
              ← Ask Scholar
            </Link>
            <span className="rounded-full border border-[color:var(--border-subtle)] bg-[color:var(--surface-inset)] px-2.5 py-0.5 font-medium uppercase tracking-wide">
              {spec.category === "tool" ? "Free Academic Tool" : "Research Guide"}
            </span>
          </div>

          <h1 className="text-2xl font-bold tracking-tight sm:text-4xl">{spec.h1}</h1>
          <p className="text-sm sm:text-base leading-relaxed text-[color:var(--text-secondary)]">{spec.subtitle}</p>

          <div className="flex flex-wrap gap-3 pt-1">
            <Link
              to={spec.ctaTo}
              className="inline-flex items-center justify-center min-h-11 rounded-full bg-[color:var(--accent-solid)] px-5 py-2.5 text-sm font-semibold text-[color:var(--text-inverse)]"
            >
              {spec.ctaLabel}
            </Link>
            {spec.secondaryCtaLabel && spec.secondaryCtaTo && (
              <Link
                to={spec.secondaryCtaTo}
                className="inline-flex items-center justify-center min-h-11 rounded-full border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] px-5 py-2.5 text-sm font-medium text-[color:var(--text-primary)]"
              >
                {spec.secondaryCtaLabel}
              </Link>
            )}
          </div>
        </header>

        <section className="rounded-[var(--radius-md)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] p-5 sm:p-6 space-y-3">
          <h2 className="text-base font-semibold text-[color:var(--text-primary)]">Key Highlights</h2>
          <ul className="space-y-2 text-sm text-[color:var(--text-secondary)] list-disc pl-5">
            {spec.highlights.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </section>

        <section className="space-y-4">
          <h2 className="text-lg font-semibold text-[color:var(--text-primary)]">How It Works</h2>
          <div className="grid gap-3 sm:grid-cols-3">
            {spec.steps.map((step) => (
              <div
                key={step.heading}
                className="rounded-[var(--radius-md)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] p-4 space-y-1.5"
              >
                <h3 className="text-sm font-semibold text-[color:var(--text-primary)]">{step.heading}</h3>
                <p className="text-xs leading-relaxed text-[color:var(--text-secondary)]">{step.body}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-[color:var(--text-primary)]">Frequently Asked Questions</h2>
          <div className="space-y-2.5">
            {spec.faqs.map((faq) => (
              <details
                key={faq.q}
                open
                className="rounded-[var(--radius-md)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] p-4"
              >
                <summary className="cursor-pointer text-sm font-semibold text-[color:var(--text-primary)]">
                  {faq.q}
                </summary>
                <p className="mt-2 text-sm leading-relaxed text-[color:var(--text-secondary)]">{faq.a}</p>
              </details>
            ))}
          </div>
        </section>

        <section className="space-y-3 border-t border-[color:var(--border-subtle)] pt-6">
          <h2 className="text-sm font-semibold text-[color:var(--text-primary)]">More Free Academic Tools &amp; Guides</h2>
          <div className="grid gap-2 sm:grid-cols-2">
            {related.map((r) => (
              <Link
                key={r.path}
                to={r.path}
                className="rounded-[var(--radius-sm)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] px-3.5 py-2.5 text-xs font-medium text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)]"
              >
                {r.h1}
              </Link>
            ))}
          </div>
        </section>

        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-[color:var(--border-subtle)] pt-6 text-xs text-[color:var(--text-muted)]">
          <span>© {new Date().getFullYear()} Ask Scholar · askscholar.net</span>
          <div className="flex flex-wrap gap-4">
            <Link to="/sources-finder" className="underline hover:text-[color:var(--text-primary)]">Sources Finder</Link>
            <Link to="/citation-audit" className="underline hover:text-[color:var(--text-primary)]">Citation Audit</Link>
            <Link to="/presentation" className="underline hover:text-[color:var(--text-primary)]">Presentation Studio</Link>
            <Link to="/privacy" className="underline hover:text-[color:var(--text-primary)]">Privacy</Link>
            <Link to="/terms" className="underline hover:text-[color:var(--text-primary)]">Terms</Link>
          </div>
        </footer>
      </article>
    </main>
  );
}
