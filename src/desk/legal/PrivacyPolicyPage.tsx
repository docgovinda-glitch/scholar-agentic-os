import { Link } from "react-router-dom";

export default function PrivacyPolicyPage() {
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
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Privacy Policy</h1>
          <p className="text-xs text-[color:var(--text-muted)]">Effective date: December 21, 2026</p>
        </header>

        <section className="space-y-3 text-sm leading-relaxed text-[color:var(--text-secondary)]">
          <h2 className="text-base font-semibold text-[color:var(--text-primary)]">1. Information We Collect</h2>
          <p>
            When you create an Ask Scholar account, we store your email address, username, optional profile details
            (name, affiliation, academic level), and the research projects, drafts, citations, and vault items you save.
          </p>
          <p>
            When you connect your own AI provider API keys (BYOK), keys saved for multi-device sync are encrypted at
            rest using envelope encryption (AES-256-GCM with per-key content keys wrapped under a server master key).
            Transient keys sent per request are held only in memory for that request and are never written to logs.
          </p>
        </section>

        <section className="space-y-3 text-sm leading-relaxed text-[color:var(--text-secondary)]">
          <h2 className="text-base font-semibold text-[color:var(--text-primary)]">2. How We Use Your Information</h2>
          <ul className="list-disc space-y-1.5 pl-5">
            <li>To authenticate your account, sync your workspaces, and protect against spam and abuse.</li>
            <li>To route AI prompts to either your connected BYOK / local model or our managed Scholar Credits pool.</li>
            <li>To track Free Demo and Premium credit balances, monthly pool limits, and audit administrative actions.</li>
            <li>To measure anonymized page views and platform reliability (respecting browser Do Not Track settings).</li>
          </ul>
        </section>

        <section className="space-y-3 text-sm leading-relaxed text-[color:var(--text-secondary)]">
          <h2 className="text-base font-semibold text-[color:var(--text-primary)]">3. Third-Party Services &amp; AI Providers</h2>
          <p>
            Ask Scholar uses Supabase for authentication and encrypted database storage. When you run an AI step, your
            prompt is transmitted only to the AI provider configured in your AI Access settings (or the platform pool
            provider when using Scholar Credits) and scholarly metadata indexes (such as OpenAlex, Crossref, PubMed, and
            arXiv) for citation verification.
          </p>
          <p>
            You may enable <strong>Local AI only</strong> or <strong>Confidential mode</strong> in AI Access Preferences
            at any time to prevent prompts from being sent to third-party training tiers.
          </p>
        </section>

        <section className="space-y-3 text-sm leading-relaxed text-[color:var(--text-secondary)]">
          <h2 className="text-base font-semibold text-[color:var(--text-primary)]">4. Cookies &amp; Local Storage</h2>
          <p>
            We use essential browser storage solely for authentication sessions, theme preference, local drafts, and
            client-side BYOK configuration. We do not sell personal data or run third-party advertising trackers.
          </p>
        </section>

        <section className="space-y-3 text-sm leading-relaxed text-[color:var(--text-secondary)]">
          <h2 className="text-base font-semibold text-[color:var(--text-primary)]">5. Your Rights &amp; Data Deletion</h2>
          <p>
            You can export your work, remove saved API keys in AI Access, or request permanent deletion of your account
            and all associated records at any time by contacting support via WhatsApp/Viber (+977 9851108291) or from
            Account Settings.
          </p>
        </section>

        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-[color:var(--border-subtle)] pt-6 text-xs text-[color:var(--text-muted)]">
          <span>© {new Date().getFullYear()} Ask Scholar</span>
          <div className="flex flex-wrap gap-4">
            <Link to="/tools/apa-citation-checker" className="underline hover:text-[color:var(--text-primary)]">APA Citation Checker</Link>
            <Link to="/tools/harvard-citation-checker" className="underline hover:text-[color:var(--text-primary)]">Harvard Checker</Link>
            <Link to="/guides/check-chatgpt-fake-citations" className="underline hover:text-[color:var(--text-primary)]">Fake Citation Guide</Link>
            <Link to="/terms" className="underline hover:text-[color:var(--text-primary)]">Terms &amp; Conditions</Link>
            <Link to="/" className="underline hover:text-[color:var(--text-primary)]">Home</Link>
          </div>
        </footer>
      </article>
    </main>
  );
}
