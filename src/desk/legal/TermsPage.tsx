import { Link } from "react-router-dom";

export default function TermsPage() {
  return (
    <main className="min-h-screen bg-[color:var(--surface-canvas)] text-[color:var(--text-primary)] px-4 py-10 sm:px-6">
      <article className="mx-auto max-w-3xl space-y-6">
        <header className="space-y-2 border-b border-[color:var(--border-subtle)] pb-6">
          <Link
            to="/"
            className="inline-flex items-center text-xs font-medium text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)]"
          >
            ← Back to Ask Scholar
          </Link>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Terms &amp; Conditions</h1>
          <p className="text-xs text-[color:var(--text-muted)]">Effective date: December 21, 2026</p>
        </header>

        <section className="space-y-3 text-sm leading-relaxed text-[color:var(--text-secondary)]">
          <h2 className="text-base font-semibold text-[color:var(--text-primary)]">1. Acceptance of Terms</h2>
          <p>
            By accessing or using Ask Scholar (<strong>askscholar.net</strong>), you agree to these Terms &amp;
            Conditions and our <Link to="/privacy" className="underline text-[color:var(--text-primary)]">Privacy Policy</Link>.
          </p>
        </section>

        <section className="space-y-3 text-sm leading-relaxed text-[color:var(--text-secondary)]">
          <h2 className="text-base font-semibold text-[color:var(--text-primary)]">2. Academic Integrity &amp; Acceptable Use</h2>
          <p>
            Ask Scholar is designed as a research, literature discovery, citation-verification, and writing assistance
            workspace. You are responsible for reviewing, verifying, and complying with your institution&apos;s academic
            integrity policies before submitting any work. You agree not to abuse, scrape, circumvent rate limits, or
            attempt unauthorized access to any accounts or systems.
          </p>
        </section>

        <section className="space-y-3 text-sm leading-relaxed text-[color:var(--text-secondary)]">
          <h2 className="text-base font-semibold text-[color:var(--text-primary)]">3. Scholar Credits, BYOK &amp; Premium Passes</h2>
          <ul className="list-disc space-y-1.5 pl-5">
            <li>
              <strong>Free Demo Credits:</strong> Eligible new accounts receive a one-time demo grant of 100,000
              Credits subject to our monthly Free pool budget. When the monthly Free pool is full, new requests join a
              FIFO queue until the next monthly reset.
            </li>
            <li>
              <strong>Bring Your Own Key (BYOK) &amp; Local AI:</strong> You may connect your own provider API keys or
              local models at any time with zero markup from Ask Scholar.
            </li>
            <li>
              <strong>Premium Pass ($1/week):</strong> Paid Premium passes provide 2,000,000 Credits for 7 days and
              automatically expire (auto-revoke) after 7 days unless renewed. Payments confirmed via Khalti or eSewa
              are activated manually by an administrator and are non-refundable once credits have been consumed.
            </li>
          </ul>
        </section>

        <section className="space-y-3 text-sm leading-relaxed text-[color:var(--text-secondary)]">
          <h2 className="text-base font-semibold text-[color:var(--text-primary)]">4. Intellectual Property</h2>
          <p>
            You retain full ownership of the documents, drafts, notes, and uploaded files you create or store in Ask
            Scholar. We claim no ownership over your scholarly outputs.
          </p>
        </section>

        <section className="space-y-3 text-sm leading-relaxed text-[color:var(--text-secondary)]">
          <h2 className="text-base font-semibold text-[color:var(--text-primary)]">5. Disclaimer &amp; Limitation of Liability</h2>
          <p>
            Ask Scholar is provided on an &ldquo;as is&rdquo; and &ldquo;as available&rdquo; basis. While we lock
            citations to real scholarly metadata, AI-generated text may contain errors and must be independently
            verified. To the maximum extent permitted by law, Ask Scholar is not liable for indirect or consequential
            damages arising from use of the service.
          </p>
        </section>

        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-[color:var(--border-subtle)] pt-6 text-xs text-[color:var(--text-muted)]">
          <span>© {new Date().getFullYear()} Ask Scholar</span>
          <div className="flex flex-wrap gap-4">
            <Link to="/tools/peer-reviewed-source-finder" className="underline hover:text-[color:var(--text-primary)]">Source Finder</Link>
            <Link to="/tools/academic-presentation-maker" className="underline hover:text-[color:var(--text-primary)]">Slide Maker</Link>
            <Link to="/guides/free-byok-alternatives-jenni-elicit" className="underline hover:text-[color:var(--text-primary)]">BYOK Guide</Link>
            <Link to="/privacy" className="underline hover:text-[color:var(--text-primary)]">Privacy Policy</Link>
            <Link to="/" className="underline hover:text-[color:var(--text-primary)]">Home</Link>
          </div>
        </footer>
      </article>
    </main>
  );
}
