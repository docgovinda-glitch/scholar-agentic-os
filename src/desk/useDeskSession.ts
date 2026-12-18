import { useEffect, useState } from "react";
import { getSupabaseClient, isSupabaseConfigured } from "../services/supabaseClient";
import { syncUserPreferences } from "../services/userPreferencesSync";

/**
 * Desk's view of the Supabase session.
 *
 * The session here is the same thing `src/desk/api.ts` reads to build its
 * Authorization header, so what the UI believes about sign-in and what the
 * server will accept cannot drift apart.
 */

export type SessionState =
  | { status: "loading" }
  | { status: "signed-out" }
  | { status: "signed-in"; userId: string; email: string | null; name?: string | null }
  /**
   * A recovery link was just followed. Distinct from "signed-out" so
   * DeskAuthGate can send AuthFlow straight to the set-new-password screen
   * instead of AuthFlow having to rediscover this for itself — by the time
   * AuthFlow would mount and run its own check, Supabase has already
   * consumed the one-time PASSWORD_RECOVERY event and stripped the URL's
   * token fragment, so a second, later check reliably finds nothing.
   */
  | { status: "recovery" }
  /**
   * Email verification link was just followed. User's email is now verified
   * and they have been automatically signed in. Distinct from regular "signed-in"
   * so DeskAuthGate can show a verification success confirmation before routing
   * to the main app. `acknowledge()` is how the success screen's "Continue"
   * button clears this back to "signed-in" — without it, nothing ever
   * transitions out of this status (SIGNED_IN events keep re-resolving into
   * "email-verified" too, since the underlying Supabase session never
   * changes), leaving the user stuck on the confirmation screen forever even
   * though they already hold a valid session.
   */
  | { status: "email-verified"; userId: string; email: string | null; acknowledge: () => void }
  /** Supabase env vars are absent — the app cannot authenticate anyone. */
  | { status: "unconfigured" };

/**
 * True while the current page load is a password-recovery link arriving,
 * checked directly against the URL rather than waiting on Supabase's
 * PASSWORD_RECOVERY event — same reasoning and same check as
 * `supabaseAuthService.onPasswordRecovery`: the event and `getSession()`'s
 * promise can resolve in either order, but the URL is available synchronously
 * before either does.
 */
function isPasswordRecoveryUrl(): boolean {
  const url = new URL(window.location.href);
  const hashParams = new URLSearchParams(url.hash.replace(/^#/, ""));
  return (url.searchParams.get("type") || hashParams.get("type")) === "recovery";
}

/**
 * True while the current page load is an email verification link arriving.
 * Supabase Auth sets type=signup when a user confirms their email address,
 * and automatically signs them in, firing a SIGNED_IN event and setting
 * user.email_confirmed=true.
 */
function isEmailVerificationUrl(): boolean {
  const url = new URL(window.location.href);
  const hashParams = new URLSearchParams(url.hash.replace(/^#/, ""));
  const type = url.searchParams.get("type") || hashParams.get("type");
  // type=signup for initial email confirmation, type=email_change for email updates
  return type === "signup" || type === "email_change";
}

export function useDeskSession(): SessionState {
  const isLocalDevBypass =
    import.meta.env.DEV && import.meta.env.VITE_LOCAL_DEV_AUTH_BYPASS === "1";

  const [state, setState] = useState<SessionState>(() =>
    isLocalDevBypass
      ? { status: "signed-in", userId: "00000000-0000-0000-0000-000000000000", email: "localhost@scholar.ink" }
      : isSupabaseConfigured()
        ? { status: "loading" }
        : { status: "unconfigured" }
  );

  useEffect(() => {
    if (isLocalDevBypass || !isSupabaseConfigured()) return;

    const supabase = getSupabaseClient();
    let active = true;
    // A recovery link makes Supabase establish a real session client-side —
    // that's how AuthFlow's RecoverScreen is able to call updateUser() — but
    // it is not a sign-in. Left unguarded, this gate saw a session with a
    // user on it and swapped straight to the authenticated app, so the
    // set-new-password screen never rendered and the visitor landed back in
    // Desk with their old password still active. Held true from mount until
    // the password is actually changed (USER_UPDATED) or the visitor signs
    // out, so it survives whichever of getSession()/PASSWORD_RECOVERY
    // resolves first.
    let recovering = isPasswordRecoveryUrl();

    // Similar to recovery: email verification signs the user in automatically,
    // but we want to show a success screen before routing to the app. Held true
    // until the user acknowledges the verification or signs out.
    let emailVerified = isEmailVerificationUrl();

    function resolve(session: { user?: { id: string; email?: string | null; user_metadata?: Record<string, unknown> | null } | null } | null | undefined) {
      if (!active) return;
      if (recovering) return setState({ status: "recovery" });
      const user = session?.user;
      const meta = user?.user_metadata;
      const rawName = meta?.full_name ?? meta?.name ?? meta?.display_name;
      const name = typeof rawName === "string" && rawName.trim() ? rawName.trim() : null;
      if (!user) return setState({ status: "signed-out" });
      if (emailVerified) {
        return setState({
          status: "email-verified",
          userId: user.id,
          email: user.email ?? null,
          acknowledge: () => {
            // Clears the closure flag so a later SIGNED_IN (e.g. the
            // eventual token refresh) resolves straight to "signed-in"
            // instead of re-triggering the confirmation screen.
            emailVerified = false;
            if (active) setState({ status: "signed-in", userId: user.id, email: user.email ?? null, name });
          },
        });
      }
      setState({ status: "signed-in", userId: user.id, email: user.email ?? null, name });
      void syncUserPreferences().catch(() => {});
    }

    // Resolve the current session once on mount...
    supabase.auth.getSession().then(({ data }) => resolve(data.session));

    // ...then follow it. This covers sign-out in another tab, token refresh
    // failure, and expiry — without it, the UI would keep showing a signed-in
    // shell whose every request 401s.
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      if (event === "PASSWORD_RECOVERY") recovering = true;
      else if (event === "USER_UPDATED" || event === "SIGNED_OUT") {
        recovering = false;
        emailVerified = false;
      }
      if (event === "SIGNED_IN" && session) {
        void syncUserPreferences().catch(() => {});
      }
      resolve(session);
    });

    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  return state;
}
