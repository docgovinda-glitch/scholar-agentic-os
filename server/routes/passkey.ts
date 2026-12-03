import { Router, type Request, type Response } from "express";
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
  type AuthenticatorTransport,
} from "@simplewebauthn/server";

const router = Router();

// In-memory challenge store with 5-minute TTL (safe fallback when Redis is not configured)
const challengeStore = new Map<string, { challenge: string; userId?: string; expiresAt: number }>();

function setChallenge(key: string, challenge: string, userId?: string) {
  const now = Date.now();
  for (const [k, v] of challengeStore.entries()) {
    if (v.expiresAt < now) challengeStore.delete(k);
  }
  challengeStore.set(key, { challenge, userId, expiresAt: now + 5 * 60 * 1000 });
}

function consumeChallenge(key: string) {
  const entry = challengeStore.get(key);
  challengeStore.delete(key);
  if (!entry || entry.expiresAt < Date.now()) return null;
  return entry;
}

function getSupabaseConfig() {
  const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey) return null;
  return { supabaseUrl: supabaseUrl.replace(/\/$/, ""), serviceRoleKey };
}

function getRpConfig(req: Request) {
  const host = req.get("host") || "localhost";
  const hostname = host.split(":")[0];
  const protocol = req.protocol === "https" || req.get("x-forwarded-proto") === "https" ? "https" : "http";
  const origin = process.env.WEBAUTHN_ORIGIN || `${protocol}://${host}`;
  const rpID = process.env.WEBAUTHN_RP_ID || hostname;
  return { rpName: "Scholar Core", rpID, origin };
}

async function getAuthenticatedUser(req: Request, supabaseUrl: string, serviceRoleKey: string) {
  const authHeader = req.get("authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) return null;

  const res = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: {
      Authorization: `Bearer ${token}`,
      apikey: serviceRoleKey,
    },
  });
  if (!res.ok) return null;
  return (await res.json()) as { id: string; email?: string };
}

interface PasskeyRow {
  id: string;
  user_id: string;
  public_key: string;
  counter: number;
  device_type?: string | null;
  backed_up?: boolean;
  transports?: AuthenticatorTransport[] | null;
}

router.post("/register-options", async (req: Request, res: Response) => {
  const authHeader = req.get("authorization") || "";
  if (!authHeader.startsWith("Bearer ") || !authHeader.slice(7).trim()) {
    return res.status(401).json({ success: false, error: "Authentication required." });
  }
  const config = getSupabaseConfig();
  if (!config) return res.status(503).json({ success: false, error: "Auth service not configured." });

  const user = await getAuthenticatedUser(req, config.supabaseUrl, config.serviceRoleKey);
  if (!user) return res.status(401).json({ success: false, error: "Authentication required." });

  const { rpName, rpID } = getRpConfig(req);

  const existingRes = await fetch(
    `${config.supabaseUrl}/rest/v1/user_passkeys?user_id=eq.${encodeURIComponent(user.id)}&select=id,transports`,
    {
      headers: {
        apikey: config.serviceRoleKey,
        Authorization: `Bearer ${config.serviceRoleKey}`,
      },
    }
  );
  const existing = existingRes.ok ? ((await existingRes.json()) as Pick<PasskeyRow, "id" | "transports">[]) : [];

  const options = await generateRegistrationOptions({
    rpName,
    rpID,
    userName: user.email || user.id,
    attestationType: "none",
    excludeCredentials: existing.map((cred) => ({
      id: cred.id,
      transports: cred.transports ?? undefined,
    })),
    authenticatorSelection: {
      residentKey: "preferred",
      userVerification: "preferred",
    },
  });

  setChallenge(`reg:${user.id}`, options.challenge, user.id);
  return res.json({ success: true, options });
});

router.post("/register-verify", async (req: Request, res: Response) => {
  const authHeader = req.get("authorization") || "";
  if (!authHeader.startsWith("Bearer ") || !authHeader.slice(7).trim()) {
    return res.status(401).json({ success: false, error: "Authentication required." });
  }
  const config = getSupabaseConfig();
  if (!config) return res.status(503).json({ success: false, error: "Auth service not configured." });

  const user = await getAuthenticatedUser(req, config.supabaseUrl, config.serviceRoleKey);
  if (!user) return res.status(401).json({ success: false, error: "Authentication required." });

  const stored = consumeChallenge(`reg:${user.id}`);
  if (!stored) return res.status(400).json({ success: false, error: "Registration challenge expired." });

  const { rpID, origin } = getRpConfig(req);
  const verification = await verifyRegistrationResponse({
    response: req.body.credential,
    expectedChallenge: stored.challenge,
    expectedOrigin: origin,
    expectedRPID: rpID,
  });

  if (!verification.verified || !verification.registrationInfo) {
    return res.status(400).json({ success: false, error: "Passkey verification failed." });
  }

  const { credential, credentialDeviceType, credentialBackedUp } = verification.registrationInfo;
  const publicKeyBase64 = Buffer.from(credential.publicKey).toString("base64url");

  const insertRes = await fetch(`${config.supabaseUrl}/rest/v1/user_passkeys`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: config.serviceRoleKey,
      Authorization: `Bearer ${config.serviceRoleKey}`,
    },
    body: JSON.stringify({
      id: credential.id,
      user_id: user.id,
      public_key: publicKeyBase64,
      counter: credential.counter,
      device_type: credentialDeviceType,
      backed_up: credentialBackedUp,
      transports: req.body.credential?.response?.transports ?? null,
      friendly_name: req.body.friendlyName || "Biometric Passkey",
    }),
  });

  if (!insertRes.ok) {
    return res.status(500).json({ success: false, error: "Failed to save passkey." });
  }

  return res.json({ success: true });
});

router.post("/login-options", async (req: Request, res: Response) => {
  const { rpID } = getRpConfig(req);
  const options = await generateAuthenticationOptions({
    rpID,
    userVerification: "preferred",
  });

  const challengeId = crypto.randomUUID();
  setChallenge(`auth:${challengeId}`, options.challenge);
  return res.json({ success: true, challengeId, options });
});

router.post("/login-verify", async (req: Request, res: Response) => {
  const config = getSupabaseConfig();
  if (!config) return res.status(503).json({ success: false, error: "Auth service not configured." });

  const { challengeId, credential } = req.body as { challengeId?: string; credential?: { id?: string } };
  if (!challengeId || !credential?.id) {
    return res.status(400).json({ success: false, error: "Missing challenge or credential." });
  }

  const stored = consumeChallenge(`auth:${challengeId}`);
  if (!stored) return res.status(400).json({ success: false, error: "Sign-in challenge expired. Please try again." });

  const credRes = await fetch(
    `${config.supabaseUrl}/rest/v1/user_passkeys?id=eq.${encodeURIComponent(credential.id)}&select=*`,
    {
      headers: {
        apikey: config.serviceRoleKey,
        Authorization: `Bearer ${config.serviceRoleKey}`,
      },
    }
  );
  const rows = credRes.ok ? ((await credRes.json()) as PasskeyRow[]) : [];
  const passkey = rows[0];
  if (!passkey) {
    return res.status(401).json({ success: false, error: "Passkey not recognized." });
  }

  const { rpID, origin } = getRpConfig(req);
  const verification = await verifyAuthenticationResponse({
    response: req.body.credential,
    expectedChallenge: stored.challenge,
    expectedOrigin: origin,
    expectedRPID: rpID,
    credential: {
      id: passkey.id,
      publicKey: Buffer.from(passkey.public_key, "base64url"),
      counter: passkey.counter,
      transports: passkey.transports ?? undefined,
    },
  });

  if (!verification.verified) {
    return res.status(401).json({ success: false, error: "Biometric verification failed." });
  }

  // Update counter and last_used_at
  await fetch(`${config.supabaseUrl}/rest/v1/user_passkeys?id=eq.${encodeURIComponent(passkey.id)}`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      apikey: config.serviceRoleKey,
      Authorization: `Bearer ${config.serviceRoleKey}`,
    },
    body: JSON.stringify({
      counter: verification.authenticationInfo.newCounter,
      last_used_at: new Date().toISOString(),
    }),
  });

  // Look up user email and generate a one-time magiclink token for Supabase session creation
  const userRes = await fetch(`${config.supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(passkey.user_id)}`, {
    headers: {
      apikey: config.serviceRoleKey,
      Authorization: `Bearer ${config.serviceRoleKey}`,
    },
  });
  if (!userRes.ok) {
    return res.status(401).json({ success: false, error: "User account not found." });
  }
  const user = (await userRes.json()) as { email?: string };
  if (!user.email) {
    return res.status(400).json({ success: false, error: "User email is required for passkey sign-in." });
  }

  const linkRes = await fetch(`${config.supabaseUrl}/auth/v1/admin/generate_link`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: config.serviceRoleKey,
      Authorization: `Bearer ${config.serviceRoleKey}`,
    },
    body: JSON.stringify({
      type: "magiclink",
      email: user.email,
    }),
  });

  if (!linkRes.ok) {
    return res.status(500).json({ success: false, error: "Failed to create session." });
  }

  const linkData = (await linkRes.json()) as { properties?: { hashed_token?: string } };
  const tokenHash = linkData.properties?.hashed_token;
  if (!tokenHash) {
    return res.status(500).json({ success: false, error: "Failed to issue session token." });
  }

  return res.json({ success: true, tokenHash, email: user.email });
});

export default router;
