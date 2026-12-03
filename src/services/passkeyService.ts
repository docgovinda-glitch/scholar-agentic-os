import {
  browserSupportsWebAuthn,
  startRegistration,
  startAuthentication,
} from "@simplewebauthn/browser";
import { getSupabaseClient } from "./supabaseClient";

export function isPasskeySupported(): boolean {
  return typeof window !== "undefined" && browserSupportsWebAuthn();
}

export async function registerPasskey(friendlyName?: string): Promise<{ success: boolean; error?: string }> {
  if (!isPasskeySupported()) {
    return { success: false, error: "Biometric passkeys are not supported on this device/browser." };
  }

  const supabase = getSupabaseClient();
  const { data: sessionData } = await supabase.auth.getSession();
  const accessToken = sessionData.session?.access_token;
  if (!accessToken) {
    return { success: false, error: "You must be signed in to register a passkey." };
  }

  const optRes = await fetch("/api/auth/passkey/register-options", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
  });
  const optData = (await optRes.json()) as { success?: boolean; options?: unknown; error?: string };
  if (!optRes.ok || !optData.success || !optData.options) {
    return { success: false, error: optData.error || "Could not start passkey registration." };
  }

  const rawOptions = optData.options as Parameters<typeof startRegistration>[0]["optionsJSON"];
  const optionsJSON = {
    ...rawOptions,
    authenticatorSelection: {
      ...(rawOptions.authenticatorSelection ?? {}),
      authenticatorAttachment: "platform" as const,
      userVerification: "required" as const,
    },
  };
  const credential = await startRegistration({ optionsJSON });

  const verifyRes = await fetch("/api/auth/passkey/register-verify", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ credential, friendlyName }),
  });
  const verifyData = (await verifyRes.json()) as { success?: boolean; error?: string };
  if (!verifyRes.ok || !verifyData.success) {
    return { success: false, error: verifyData.error || "Passkey registration failed." };
  }

  return { success: true };
}

export async function signInWithPasskey(): Promise<{ success: boolean; error?: string }> {
  if (!isPasskeySupported()) {
    return { success: false, error: "Biometric passkeys are not supported on this device/browser." };
  }

  const optRes = await fetch("/api/auth/passkey/login-options", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
  });
  const optData = (await optRes.json()) as {
    success?: boolean;
    challengeId?: string;
    options?: unknown;
    error?: string;
  };
  if (!optRes.ok || !optData.success || !optData.options || !optData.challengeId) {
    return { success: false, error: optData.error || "Could not start biometric sign-in." };
  }

  const credential = await startAuthentication({
    optionsJSON: optData.options as Parameters<typeof startAuthentication>[0]["optionsJSON"],
  });

  const verifyRes = await fetch("/api/auth/passkey/login-verify", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ challengeId: optData.challengeId, credential }),
  });
  const verifyData = (await verifyRes.json()) as {
    success?: boolean;
    tokenHash?: string;
    error?: string;
  };
  if (!verifyRes.ok || !verifyData.success || !verifyData.tokenHash) {
    return { success: false, error: verifyData.error || "Biometric sign-in failed." };
  }

  const supabase = getSupabaseClient();
  const { error } = await supabase.auth.verifyOtp({
    type: "magiclink",
    token_hash: verifyData.tokenHash,
  });

  if (error) {
    return { success: false, error: error.message };
  }

  return { success: true };
}
