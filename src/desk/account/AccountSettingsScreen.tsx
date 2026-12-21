import { useEffect, useState } from "react";
import { getSupabaseClient } from "../../services/supabaseClient";
import { resolveDisplayName } from "../../shared/userIdentity";
import { getProfile, saveProfileFields, updatePassword, type ProfileFields } from "../../services/supabaseAuthService";
import { EDUCATION_LEVELS, USER_TYPES } from "../../config/accountSchema";
import { Field, PhoneField, SelectField } from "../auth/AuthLayout";
import { e164Problem, preferredCountryIso2, findCountry } from "../../config/countries";
import CredentialResetNotice from "../security/CredentialResetNotice";
import { KeyRound, ShieldCheck } from "lucide-react";

export type SettingsTab = "personal" | "security" | "subscription";

/**
 * Strips a duplicated dial code from a phone string if already present,
 * preventing E.164 double-prefixing (e.g. +977 +9779821849301).
 */
 function stripDialCode(dialCode: string, rawPhone: string): string {
  if (!rawPhone) return "";
  let clean = rawPhone.trim();
  if (dialCode && clean.startsWith(dialCode)) {
    clean = clean.slice(dialCode.length).trim();
  } else {
    const digitsOnly = dialCode.replace(/\D/g, "");
    if (digitsOnly && clean.startsWith(digitsOnly) && clean.length > digitsOnly.length + 5) {
      clean = clean.slice(digitsOnly.length).trim();
    }
  }
  return clean;
}

/**
 * Account Settings — Clean, scannable tabbed settings modal inspired by Airbnb & ChatGPT.
 *
 * Tab 1: Personal Info (Account Identity, Full Name, Phone, and Academic Profile).
 * Tab 2: Security (Password management and authentication controls).
 * Tab 3: Subscription (Plan status, conversion & purchasing details).
 */
export default function AccountSettingsScreen({
  onClose,
  initialTab = "personal",
}: {
  onClose: () => void;
  /** Initial active tab. Defaults to 'personal'. */
  initialTab?: SettingsTab;
}) {
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);

  const [profile, setProfile] = useState<ProfileFields | null>(null);
  const [fullName, setFullName] = useState("");
  const [phoneCountryCode, setPhoneCountryCode] = useState("");
  const [phone, setPhone] = useState("");
  const [affiliation, setAffiliation] = useState("");
  const [userType, setUserType] = useState("");
  const [educationLevel, setEducationLevel] = useState("");
  const [loadError, setLoadError] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordSaved, setPasswordSaved] = useState(false);

  const [reloadKey, setReloadKey] = useState(0);
  const [sessionFallback, setSessionFallback] = useState<{ name: string; email: string } | null>(null);

  useEffect(() => {
    let active = true;
    setLoadError(null);
    // Show who is signed in straight away from the cached session.
    try {
      void getSupabaseClient()
        .auth.getSession()
        .then(({ data }) => {
          const user = data?.session?.user;
          if (!active || !user) return;
          const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
          const raw = meta.full_name ?? meta.name;
          setSessionFallback({
            name: (typeof raw === "string" && raw.trim()) || resolveDisplayName({ email: user.email }) || "",
            email: user.email ?? "",
          });
        })
        .catch(() => {});
    } catch {
      /* no session client (tests) */
    }
    const timeout = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("Loading your profile took too long. Check your connection and retry.")), 12000),
    );
    Promise.race([getProfile(), timeout])
      .then((result) => {
        if (!active) return;
        if (result.success) {
          setProfile(result.profile);
          setFullName(result.profile.fullName);
          const dialCode = result.profile.phoneCountryCode || findCountry(preferredCountryIso2())?.dialCode || "+977";
          setPhoneCountryCode(dialCode);
          // Strip duplicate dial code from stored phone
          setPhone(stripDialCode(dialCode, result.profile.phone || ""));
          setAffiliation(result.profile.affiliation);
          setUserType(result.profile.userType);
          setEducationLevel(result.profile.educationLevel);
        } else {
          setLoadError(result.error);
        }
      })
      .catch((e) => {
        if (active) setLoadError((e as Error).message);
      });
    return () => {
      active = false;
    };
  }, [reloadKey]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !e.defaultPrevented) {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  // The mobile number is optional, as at onboarding: only a number that was typed can be wrong, and it is
  // reported once the person has left the field or tried to save.
  const phoneProblem = phone.replace(/\D/g, "") ? e164Problem(phoneCountryCode, phone) : null;
  const [phoneChecked, setPhoneChecked] = useState(false);
  const shownPhoneProblem = phoneChecked ? phoneProblem : null;

  const handlePhoneChange = (val: string) => {
    setPhone(stripDialCode(phoneCountryCode, val));
  };

  async function handleSaveProfile() {
    if (phoneProblem) {
      setPhoneChecked(true);
      return;
    }
    setSaving(true);
    setSaveError(null);
    setSaved(false);
    try {
      const result = await saveProfileFields({
        fullName: fullName.trim(),
        phone: phone.trim(),
        phoneCountryCode,
        affiliation: affiliation.trim(),
        userType,
        educationLevel,
      });
      if (!result.success) {
        setSaveError(result.error ?? "Could not save your changes.");
        return;
      }
      setSaved(true);
    } finally {
      setSaving(false);
    }
  }

  async function handleChangePassword() {
    setPasswordError(null);
    setPasswordSaved(false);
    if (newPassword.length < 8) {
      setPasswordError("Use at least 8 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError("Passwords don't match.");
      return;
    }
    setPasswordBusy(true);
    try {
      const result = await updatePassword(newPassword);
      if (!result.success) {
        setPasswordError(result.error ?? "Could not change your password.");
        return;
      }
      setPasswordSaved(true);
      setNewPassword("");
      setConfirmPassword("");
    } finally {
      setPasswordBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 w-screen h-dvh z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-3 sm:p-6 pb-[max(0.75rem,env(safe-area-inset-bottom))] overflow-y-auto animate-in fade-in duration-200"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-dialog-title"
        className="relative w-full max-w-3xl md:h-[640px] max-h-[90dvh] rounded-2xl border-0 bg-[color:var(--surface-canvas)] shadow-2xl flex flex-col overflow-hidden text-[color:var(--text-primary)] animate-in zoom-in-95 duration-150"
      >
        {/* Modal Header */}
        <header className="flex items-center justify-between px-6 py-4 flex-shrink-0 bg-[color:var(--surface-canvas)]">
          <div className="flex items-center gap-2">
            <h1 id="settings-dialog-title" className="text-base font-semibold tracking-tight text-[color:var(--text-primary)]">
              Account Settings
            </h1>
            <span className="text-xs font-medium text-[color:var(--text-muted)] bg-[color:var(--surface-inset)] border-0 px-2.5 py-0.5 rounded-full">
              Free Plan
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)] hover:text-[color:var(--text-primary)] transition-colors cursor-pointer"
          >
            <span className="sr-only">Close</span>
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </header>

        {/* Affected-user security notice after plaintext credential/token purge (F-11) */}
        <CredentialResetNotice className="mx-6 mt-3" />

        {/* Modal Body: Side Navigation + Content Panel */}
        <div className="flex flex-col md:flex-row flex-1 min-h-0">
          {/* Side Navigation Tabs (Airbnb & ChatGPT Style) */}
          <nav
            role="tablist"
            aria-label="Settings categories"
            className="w-full md:w-56 border-0 p-2 md:p-3 flex md:flex-col gap-1 flex-shrink-0 bg-[color:var(--surface-inset)]/60 overflow-x-auto"
          >
            {/* Tab 1: Personal Info */}
            <button
              type="button"
              role="tab"
              id="tab-personal"
              aria-selected={activeTab === "personal"}
              aria-controls="tabpanel-personal"
              onClick={() => setActiveTab("personal")}
              className={`flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium transition-all cursor-pointer text-left w-full whitespace-nowrap ${
                activeTab === "personal"
                  ? "bg-[color:var(--surface-hover)] text-[color:var(--text-primary)] font-semibold shadow-2xs"
                  : "text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)]/60"
              }`}
            >
              <svg className="w-4 h-4 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5">
                <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 6a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.501 20.118a7.5 7.5 0 0114.998 0A17.933 17.933 0 0112 21.75c-2.676 0-5.216-.584-7.499-1.632z" />
              </svg>
              <span>Personal Info</span>
            </button>

            {/* Tab 2: Security */}
            <button
              type="button"
              role="tab"
              id="tab-security"
              aria-selected={activeTab === "security"}
              aria-controls="tabpanel-security"
              onClick={() => setActiveTab("security")}
              className={`flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium transition-all cursor-pointer text-left w-full whitespace-nowrap ${
                activeTab === "security"
                  ? "bg-[color:var(--surface-hover)] text-[color:var(--text-primary)] font-semibold shadow-2xs"
                  : "text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)]/60"
              }`}
            >
              <svg className="w-4 h-4 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5">
                <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z" />
              </svg>
              <span>Security</span>
            </button>

            {/* Tab 3: Subscription & Plans */}
            <button
              type="button"
              role="tab"
              id="tab-subscription"
              aria-selected={activeTab === "subscription"}
              aria-controls="tabpanel-subscription"
              onClick={() => setActiveTab("subscription")}
              className={`flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium transition-all cursor-pointer text-left w-full whitespace-nowrap ${
                activeTab === "subscription"
                  ? "bg-[color:var(--surface-hover)] text-[color:var(--text-primary)] font-semibold shadow-2xs"
                  : "text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)]/60"
              }`}
            >
              <div className="flex items-center gap-2.5">
                <svg className="w-4 h-4 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09z" />
                </svg>
                <span>Subscription</span>
              </div>
              <span className="text-xs px-1.5 py-0.2 rounded font-semibold bg-[color:var(--surface-raised)] text-[color:var(--text-muted)]">FREE</span>
            </button>

            <div className="hidden md:block md:mt-auto pt-4">
              <div className="rounded-xl border-0 bg-[color:var(--surface-raised)] shadow-[var(--shadow-sm)] p-3 space-y-1.5">
                <div className="flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-[color:var(--text-primary)] flex-shrink-0" aria-hidden="true" />
                  <span className="text-[11px] font-semibold text-[color:var(--text-primary)]">Authentication & Sessions</span>
                </div>
                <p className="text-[11px] text-[color:var(--text-muted)] leading-relaxed">
                  Encrypted JWT tokens stored locally in your browser.
                </p>
              </div>
            </div>
          </nav>

          {/* Tab Content & Action Wrapper */}
          <div className="flex-1 flex flex-col min-h-0 bg-[color:var(--surface-canvas)]">
            <div className="flex-1 p-5 md:p-6 overflow-y-auto scholar-scrollbar">
              {loadError && (
                <p role="alert" className="mb-4 rounded-[var(--radius-md)] border-0 bg-[color:var(--state-danger-subtle)] px-3.5 py-2.5 text-sm text-[color:var(--state-danger)]">
                  {loadError}
                </p>
              )}

              {/* Tab 1: Personal Info */}
              <div
                role="tabpanel"
                id="tabpanel-personal"
                aria-labelledby="tab-personal"
                className={activeTab === "personal" ? "space-y-5 animate-in fade-in duration-150" : "hidden"}
              >
                <div>
                  <h2 className="text-base font-semibold text-[color:var(--text-primary)]">Personal Info</h2>
                  <p className="mt-1 text-xs text-[color:var(--text-muted)]">
                    Manage your academic identity, institution, and contact details.
                  </p>
                </div>

                {profile && (
                  <form
                    id="account-profile-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleSaveProfile();
                    }}
                    className="space-y-4"
                  >
                    {/* Account Identity Card (Username & Email - declared once in a clean unified card) */}
                    <div className="rounded-[var(--radius-md)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)]/50 p-3.5">
                      <span className="block mb-2.5 text-xs font-semibold text-[color:var(--text-secondary)] uppercase tracking-wider">
                        Account Identity
                      </span>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {/* Username - Strictly Read-only / Disabled */}
                        <div className="flex flex-col gap-1">
                          <label className="text-xs font-medium text-[color:var(--text-secondary)]" htmlFor="account-username">
                            Username
                          </label>
                          <input
                            id="account-username"
                            value={profile.username}
                            name="username"
                            disabled
                            readOnly
                            aria-readonly="true"
                            className="w-full rounded-[var(--radius-sm)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-inset)] px-3 py-2 text-xs font-mono text-[color:var(--text-muted)] cursor-not-allowed opacity-80"
                          />
                        </div>

                        {/* Email - System Controlled */}
                        <div className="flex flex-col gap-1">
                          <label className="text-xs font-medium text-[color:var(--text-secondary)]" htmlFor="account-email">
                            Email
                          </label>
                          <input
                            id="account-email"
                            value={profile.email}
                            name="email"
                            disabled
                            readOnly
                            aria-readonly="true"
                            className="w-full rounded-[var(--radius-sm)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-inset)] px-3 py-2 text-xs font-mono text-[color:var(--text-muted)] cursor-not-allowed opacity-80"
                          />
                        </div>
                      </div>
                      <p
                        data-testid="profile-update-disabled-notice"
                        className="mt-2.5 text-xs text-[color:var(--text-muted)] border-t border-[color:var(--border-subtle)] pt-2"
                      >
                        <span>Username cannot be changed.</span> <span>Email changes are paused for now.</span>
                      </p>
                    </div>

                    {/* Profile Fields Section */}
                    <div className="space-y-3.5">
                      {/* Full Name - User Editable */}
                      <Field id="account-full-name" label="Full name" value={fullName} onChange={setFullName} />

                      {/* Phone - Dial Code Deduplication prevents invalid error */}
                      <PhoneField
                        idPrefix="account-phone"
                        countryCode={phoneCountryCode}
                        onCountryCodeChange={(code) => {
                          setPhoneCountryCode(code);
                          setPhone(stripDialCode(code, phone));
                        }}
                        number={phone}
                        onNumberChange={handlePhoneChange}
                        error={shownPhoneProblem}
                        onBlur={() => setPhoneChecked(true)}
                        label="Phone"
                        required={false}
                        hint="Optional. Used for SMS recovery."
                      />

                      {/* Institution */}
                      <Field id="account-affiliation" label="Institution" value={affiliation} onChange={setAffiliation} required={false} />

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                        {/* User Type */}
                        <SelectField id="account-userType" label="User Type" value={userType} onChange={setUserType} options={USER_TYPES} />

                        {/* Level of Education */}
                        <SelectField
                          id="account-educationLevel"
                          label="Level of Education"
                          value={educationLevel}
                          onChange={setEducationLevel}
                          options={EDUCATION_LEVELS}
                        />
                      </div>
                    </div>

                  </form>
                )}

                {!profile && loadError && (
                  <div className="mt-4 rounded-xl border-0 bg-[color:var(--surface-raised)] shadow-[var(--shadow-sm)] p-4 space-y-3 text-sm text-[color:var(--text-secondary)]">
                    {sessionFallback ? (
                      <p>
                        Signed in as <strong>{sessionFallback.name || sessionFallback.email}</strong>
                        {sessionFallback.name && sessionFallback.email ? ` (${sessionFallback.email})` : ""}
                      </p>
                    ) : (
                      <p className="text-xs text-[color:var(--text-muted)]">
                        Sign in to view and edit your academic profile.
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-2">
                      {!sessionFallback && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            window.location.assign("/signin");
                          }}
                          className="px-3.5 py-1.5 rounded-[var(--radius-md)] border-0 bg-[color:var(--accent-solid)] text-[color:var(--text-inverse)] text-xs font-semibold cursor-pointer hover:opacity-90 transition-opacity"
                        >
                          Sign in
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setReloadKey((k) => k + 1)}
                        className="px-3 py-1.5 rounded-[var(--radius-md)] border-0 bg-[color:var(--surface-inset)] hover:bg-[color:var(--surface-hover)] text-[color:var(--text-primary)] text-xs font-semibold cursor-pointer transition-colors"
                      >
                        Retry
                      </button>
                    </div>
                  </div>
                )}

                {!profile && !loadError && (
                  <div className="mt-4 flex items-center gap-2 text-sm text-[color:var(--text-muted)]">
                    <span className="w-3.5 h-3.5 border-2 border-[color:var(--accent)] border-t-transparent rounded-full animate-spin" />
                    <span>{sessionFallback ? `Loading profile for ${sessionFallback.name || sessionFallback.email}…` : "Loading profile…"}</span>
                  </div>
                )}
              </div>

            {/* Tab 2: Security */}
            <div
              role="tabpanel"
              id="tabpanel-security"
              aria-labelledby="tab-security"
              className={activeTab === "security" ? "space-y-6 animate-in fade-in duration-150" : "hidden"}
            >
              <div>
                <h2 className="text-base font-semibold text-[color:var(--text-primary)]">Security</h2>
                <p className="mt-1 text-xs text-[color:var(--text-muted)]">
                  Manage your password, authentication, and session credentials.
                </p>
              </div>

              <section className="rounded-xl border-0 bg-[color:var(--surface-raised)] shadow-[var(--shadow-sm)] overflow-hidden">
                <div className="px-4 py-3.5 sm:px-5 flex items-center gap-2.5">
                  <KeyRound className="w-4 h-4 text-[color:var(--text-muted)]" aria-hidden="true" />
                  <h3 className="text-sm font-semibold text-[color:var(--text-primary)]">Password</h3>
                </div>
                <div className="px-4 pb-4 sm:px-5 sm:pb-5 space-y-4">
                  {!profile && !sessionFallback && (
                    <p className="rounded-lg bg-[color:var(--surface-inset)] px-3 py-2 text-xs text-[color:var(--text-muted)]">
                      Sign in to manage or update your password.
                    </p>
                  )}
                  <fieldset disabled={!profile && !sessionFallback} className={`space-y-4 ${!profile && !sessionFallback ? "opacity-50 pointer-events-none" : ""}`}>
                    <Field
                      id="account-new-password"
                      label="New password"
                      type="password"
                      autoComplete="new-password"
                      value={newPassword}
                      onChange={setNewPassword}
                      required={false}
                      showPasswordToggle
                    />
                    <Field
                      id="account-confirm-password"
                      label="Confirm new password"
                      type="password"
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={setConfirmPassword}
                      required={false}
                      showPasswordToggle
                    />
                  </fieldset>
                  {passwordError && (
                    <p role="alert" className="text-xs font-medium text-[color:var(--state-danger)] rounded-lg bg-[color:var(--state-danger-subtle)] px-3 py-2">
                      {passwordError}
                    </p>
                  )}
                  {passwordSaved && (
                    <p role="status" className="text-xs font-medium text-[color:var(--state-success)] rounded-lg bg-[color:var(--state-success-subtle)] px-3 py-2">
                      Password changed.
                    </p>
                  )}
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => void handleChangePassword()}
                      disabled={(!profile && !sessionFallback) || passwordBusy || !newPassword || !confirmPassword}
                      aria-busy={passwordBusy}
                      className="w-full sm:w-auto rounded-full border-0 bg-[color:var(--surface-inset)] px-4 py-2 text-xs font-semibold text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)] disabled:opacity-50 cursor-pointer inline-flex items-center justify-center gap-2 transition-colors"
                    >
                      {passwordBusy ? (
                        <>
                          <span className="w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin flex-shrink-0" />
                          <span>Updating…</span>
                        </>
                      ) : (
                        "Update password"
                      )}
                    </button>
                  </div>
                </div>
              </section>
            </div>

            {/* Tab 3: Subscription & Plans (Strategically Highlighted for Visibility & Conversion) */}
            <div
              role="tabpanel"
              id="tabpanel-subscription"
              aria-labelledby="tab-subscription"
              className={activeTab === "subscription" ? "space-y-6 animate-in fade-in duration-150" : "hidden"}
            >
              <div>
                <h2 className="text-base font-semibold text-[color:var(--text-primary)]">Subscription & Plan</h2>
                <p className="mt-1 text-xs text-[color:var(--text-muted)]">
                  Manage your academic plan, AI compute allowance, and editorial access.
                </p>
              </div>

              <div className="rounded-2xl border-0 bg-[color:var(--surface-raised)] shadow-[var(--shadow-sm)] p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-lg font-bold text-[color:var(--text-primary)]">Ask Scholar Credits & Premium</h3>
                  <span className="inline-flex text-xs font-semibold px-3 py-1 rounded-full bg-[color:var(--accent-subtle)] text-[color:var(--text-primary)]">$1 / week</span>
                </div>
                <p className="text-xs text-[color:var(--text-muted)] leading-relaxed">
                  Start with 100,000 Free Demo Credits, connect your own API key (BYOK) or local model, or upgrade to Premium (2,000,000 Credits/week) via Khalti or eSewa.
                </p>
                <a
                  href="/ai-access/subscription"
                  onClick={() => onClose()}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[color:var(--accent-solid)] px-4 py-2 text-xs font-semibold text-[color:var(--text-inverse)] hover:opacity-90 transition-opacity"
                >
                  Manage Credits & Premium
                </a>
                <div className="pt-2 flex flex-wrap gap-4 text-xs text-[color:var(--text-muted)]">
                  <a href="/privacy" onClick={() => onClose()} className="underline hover:text-[color:var(--text-primary)]">Privacy Policy</a>
                  <a href="/terms" onClick={() => onClose()} className="underline hover:text-[color:var(--text-primary)]">Terms &amp; Conditions</a>
                </div>
              </div>
            </div>
          </div>

          {/* Pinned Sticky Modal Footer for Personal Info */}
          {activeTab === "personal" && profile && (
              <footer className="flex items-center justify-between px-6 py-3.5 bg-[color:var(--surface-canvas)] flex-shrink-0">
                <div className="flex items-center gap-2 min-h-[22px]">
                  {saveError && (
                    <p role="alert" className="text-xs text-[color:var(--state-danger)] flex items-center gap-1.5">
                      <svg className="w-3.5 h-3.5 flex-shrink-0" fill="currentColor" viewBox="0 0 20 20">
                        <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z" clipRule="evenodd" />
                      </svg>
                      <span>{saveError}</span>
                    </p>
                  )}
                  {saved && (
                    <p role="status" className="text-xs text-[color:var(--state-success)] font-medium flex items-center gap-1.5">
                      <svg className="w-3.5 h-3.5 flex-shrink-0" fill="currentColor" viewBox="0 0 20 20">
                        <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                      </svg>
                      <span>Saved.</span>
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={onClose}
                    className="rounded-[var(--radius-md)] px-3 py-1.5 text-xs font-medium text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)] transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    form="account-profile-form"
                    disabled={saving || shownPhoneProblem !== null}
                    aria-busy={saving}
                    className="rounded-[var(--radius-md)] bg-[color:var(--accent-solid)] px-4 py-1.5 text-xs font-semibold text-[color:var(--text-inverse)] hover:bg-[color:var(--accent-hover)] disabled:opacity-60 cursor-pointer inline-flex items-center justify-center gap-2 shadow-xs transition-colors"
                  >
                    {saving ? (
                      <>
                        <span className="w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin flex-shrink-0" />
                        <span>Saving…</span>
                      </>
                    ) : (
                      "Save changes"
                    )}
                  </button>
                </div>
              </footer>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

