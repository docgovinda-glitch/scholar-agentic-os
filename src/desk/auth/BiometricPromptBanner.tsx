import { useState } from "react";
import { Fingerprint, X } from "lucide-react";
import { isPasskeySupported, registerPasskey } from "../../services/passkeyService";

interface BiometricPromptBannerProps {
  userEmail?: string | null;
}

export default function BiometricPromptBanner({ userEmail }: BiometricPromptBannerProps) {
  const storageKey = userEmail ? `scholar_passkey_prompted_${userEmail}` : null;
  const [dismissed, setDismissed] = useState<boolean>(() => {
    if (!storageKey || typeof window === "undefined") return true;
    return Boolean(localStorage.getItem(storageKey));
  });
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (
    dismissed ||
    !userEmail ||
    userEmail === "localhost@scholar.ink" ||
    !isPasskeySupported()
  ) {
    return null;
  }

  function handleDismiss() {
    if (storageKey) localStorage.setItem(storageKey, "dismissed");
    setDismissed(true);
  }

  async function handleEnable() {
    setBusy(true);
    setError(null);
    try {
      const res = await registerPasskey();
      if (res.success) {
        if (storageKey) localStorage.setItem(storageKey, "enabled");
        setDone(true);
        setTimeout(() => setDismissed(true), 1800);
      } else {
        setError(res.error || "Could not enable biometric sign-in.");
      }
    } catch (e) {
      setError((e as Error).message || "Could not enable biometric sign-in.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed bottom-4 right-4 z-40 max-w-sm rounded-2xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-ink-750 p-3.5 shadow-lg animate-in fade-in slide-in-from-bottom-2 duration-200">
      <div className="flex items-start gap-3">
        <div className="w-9 h-9 rounded-xl bg-neutral-100 dark:bg-white/10 text-neutral-700 dark:text-neutral-200 flex items-center justify-center shrink-0">
          <Fingerprint className="w-4 h-4" aria-hidden="true" />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
            {done ? "Face ID / Fingerprint enabled!" : "Sign in faster next time?"}
          </p>
          <p className="text-[11.5px] text-neutral-500 dark:text-neutral-400 mt-0.5">
            {done
              ? "You can now use biometrics to sign in on this device."
              : "Enable Face ID or Fingerprint for 1-tap sign-in on this device."}
          </p>
          {error && (
            <p className="text-[11px] text-red-600 dark:text-red-400 mt-1">{error}</p>
          )}
          {!done && (
            <div className="flex items-center gap-2 mt-2.5">
              <button
                type="button"
                onClick={handleEnable}
                disabled={busy}
                className="px-3 py-1 rounded-full bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 text-xs font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                {busy ? "Enabling…" : "Enable"}
              </button>
              <button
                type="button"
                onClick={handleDismiss}
                disabled={busy}
                className="px-2.5 py-1 rounded-full text-xs font-medium text-neutral-500 hover:text-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-200 cursor-pointer"
              >
                Not now
              </button>
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Dismiss biometric prompt"
          className="text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-200 p-0.5 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
