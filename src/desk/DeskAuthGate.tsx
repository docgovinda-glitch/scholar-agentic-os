import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { Navigate, Outlet, useLocation, useSearchParams } from "react-router-dom";
import { useDeskSession } from "./useDeskSession";
import { getProfile } from "../services/supabaseAuthService";

/**
 * Route guards for Desk's authentication boundary.
 *
 * Exports route-level guards:
 * - RequireAuth protects authenticated routes (redirecting guests to /signin)
 * - PublicOnly protects guest auth routes (redirecting authenticated visitors to /projects)
 * - RequireOnboarding ensures profile setup is completed before workspace access
 * - RequireRecovery protects password recovery flows
 */

/** Exported for VerifyEmailRoute (AuthFlow.tsx), which needs the same loading/unconfigured treatment while it does its own status-specific guarding. */
export function SessionBoundaryFallback({ status }: { status: "loading" | "unconfigured" }) {
  if (status === "loading") {
    return (
      <Centered>
        {/* Not a spinner: this resolves in milliseconds from local storage in
            the common case, and a spinner that flashes for one frame reads as
            a glitch. */}
        <p className="text-sm text-[color:var(--text-muted)]">Checking your session…</p>
      </Centered>
    );
  }
  // Developers need the variable names; visitors to a live site do not, and
  // cannot act on them. Either way the page offers a way out instead of ending.
  const showSetupDetails = import.meta.env.DEV;
  return (
    <Centered>
      <div className="max-w-md text-center">
        <h1 className="text-lg font-semibold text-[color:var(--text-primary)]">
          {showSetupDetails ? "Sign-in is not configured" : "Sign-in is unavailable right now"}
        </h1>
        {showSetupDetails ? (
          <>
            <p className="mt-2 text-sm text-[color:var(--text-secondary)]">
              This deployment is missing <code className="px-1.5 py-0.5 rounded-md bg-neutral-100 text-neutral-800 text-xs font-medium">VITE_SUPABASE_URL</code> and{" "}
              <code className="px-1.5 py-0.5 rounded-md bg-neutral-100 text-neutral-800 text-xs font-medium">VITE_SUPABASE_ANON_KEY</code>. Until they are set, no one can sign in
              and your work cannot be saved.
            </p>
            {/* UX7: say what happened, what it means, and what to do. */}
            <p className="mt-3 text-xs text-[color:var(--text-muted)]">
              See <code className="px-1.5 py-0.5 rounded-md bg-neutral-100 text-neutral-800 font-medium">.env.example</code> for both values.
            </p>
          </>
        ) : (
          <p className="mt-2 text-sm text-[color:var(--text-secondary)]">
            We can't sign you in or save your work at the moment. Please try again in a few minutes.
          </p>
        )}
        <div className="mt-5 flex items-center justify-center gap-3">
          <a
            href="/"
            className="inline-flex items-center justify-center min-h-11 px-5 rounded-full bg-neutral-900 text-white text-sm font-semibold hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--focus-ring)]"
          >
            Back to home
          </a>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex items-center justify-center min-h-11 px-5 rounded-full border border-neutral-300 text-sm font-medium text-[color:var(--text-primary)] hover:bg-neutral-100 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--focus-ring)]"
          >
            Try again
          </button>
        </div>
      </div>
    </Centered>
  );
}

/**
 * Only allowed off-site-redirect guard this app needs: the `redirect` query
 * param on /signin comes from the URL (attacker-controllable), so it must
 * never be followed unless it's an internal, absolute path — otherwise
 * `?redirect=https://evil.example` or `?redirect=//evil.example` would turn
 * a successful sign-in into an open redirect off the site.
 */
function safeInternalRedirect(target: string | null): string | null {
  if (!target) return null;
  if (!target.startsWith("/") || target.startsWith("//")) return null;
  // Browsers read "/\evil.example" as "//evil.example", and URL parsers strip
  // tabs and newlines, so backslashes and control characters are refused too.
  if (/[\u0000-\u001f\u007f\\]/.test(target)) return null;
  return target;
}

/**
 * Layout route guarding every authenticated Desk route (server-side, the
 * real enforcement is requireAuth on /api/projects and /api/studio — this is
 * the client half, same split DeskAuthGate always drew).
 *
 * Re-evaluates on every render because useDeskSession() is itself live
 * subscribed to Supabase's onAuthStateChange — so pressing Back to a
 * protected route after signing out redirects immediately; React Router
 * re-runs this tree rather than caching what it rendered last time.
 */
export function RequireAuth() {
  const session = useDeskSession();
  const location = useLocation();

  if (session.status === "loading") return <SessionBoundaryFallback status="loading" />;
  if (session.status === "unconfigured") return <SessionBoundaryFallback status="unconfigured" />;
  if (session.status === "signed-out") {
    // Only the guest-usable project routes are open to signed-out visitors.
    // /signin and /signup are top-level routes outside this guard, so they
    // never reach it.
    if (location.pathname === "/projects" || location.pathname.startsWith("/projects/draft-")) {
      return <Outlet />;
    }
    const redirect = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/signin?redirect=${redirect}`} replace />;
  }
  // Sent straight to the set-new-password route: see useDeskSession's
  // "recovery" status doc comment for why the URL alone can't be trusted to
  // rediscover this reliably on its own.
  if (session.status === "recovery") return <Navigate to="/reset-password/confirm" replace />;
  // Email verification link was followed: show the success screen before
  // allowing the user into the rest of the authenticated app.
  if (session.status === "email-verified") return <Navigate to="/verify-email" replace />;

  return <Outlet />;
}

/**
 * Wraps every unauthenticated auth screen (landing, sign-in, sign-up, ...).
 * A signed-in visitor landing here — by typing the URL, or by pressing Back
 * to a point in history before they signed in — gets redirected into the
 * app rather than shown a stale auth form. Also where a successful sign-in
 * actually lands the user: RequireAuth sent them to
 * /signin?redirect=<original path>, and once useDeskSession flips to
 * "signed-in" this same check fires and follows that param — no separate
 * post-login navigation needed anywhere else.
 */
export function PublicOnly({ children }: { children: ReactNode }) {
  const session = useDeskSession();
  const [searchParams] = useSearchParams();

  if (session.status === "loading") return <SessionBoundaryFallback status="loading" />;
  if (session.status === "unconfigured") return <SessionBoundaryFallback status="unconfigured" />;
  if (session.status === "signed-in") {
    const redirect = safeInternalRedirect(searchParams.get("redirect"));
    return <Navigate to={redirect ?? "/projects"} replace />;
  }
  if (session.status === "recovery") return <Navigate to="/reset-password/confirm" replace />;
  if (session.status === "email-verified") return <Navigate to="/verify-email" replace />;

  return <>{children}</>;
}

/** Guards /reset-password/confirm — only meaningful mid password-recovery. */
export function RequireRecovery({ children }: { children: ReactNode }) {
  const session = useDeskSession();

  if (session.status === "loading") return <SessionBoundaryFallback status="loading" />;
  if (session.status === "unconfigured") return <SessionBoundaryFallback status="unconfigured" />;
  if (session.status !== "recovery") {
    return <Navigate to={session.status === "signed-in" ? "/projects" : "/signin"} replace />;
  }
  return <>{children}</>;
}

function Centered({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-[color:var(--surface-canvas)] px-4 py-10">
      {children}
    </div>
  );
}

/**
 * Ensures the authenticated user has completed their profile (i.e. onboarding).
 * If essential fields are missing (e.g. from a fresh Google OAuth signup),
 * they are redirected to /onboarding.
 */
export function RequireOnboarding() {
  const [status, setStatus] = useState<"loading" | "complete" | "incomplete">("loading");
  const session = useDeskSession();

  useEffect(() => {
    // Only check if we are actually signed in
    if (session.status !== "signed-in") return;

    let active = true;
    getProfile().then((res) => {
      if (!active) return;
      if (!res.success) {
        // If we can't fetch it, we might be signed out or offline. 
        // We'll let RequireAuth handle the signed-out case.
        setStatus("complete"); 
        return;
      }
      
      const { userType, educationLevel } = res.profile;
      // These are the core fields that regular sign-up collects but Google does not.
      if (!userType || !educationLevel) {
        setStatus("incomplete");
      } else {
        setStatus("complete");
      }
    }).catch(() => {
      // Like an unsuccessful lookup above: never trap the user on a spinner.
      if (active) setStatus("complete");
    });

    return () => {
      active = false;
    };
  }, [session.status]);

  if (session.status !== "signed-in") {
    // Let RequireAuth handle the redirect
    return <Outlet />;
  }

  if (status === "loading") {
    return <SessionBoundaryFallback status="loading" />;
  }

  if (status === "incomplete") {
    return <Navigate to="/onboarding" replace />;
  }

  return <Outlet />;
}

