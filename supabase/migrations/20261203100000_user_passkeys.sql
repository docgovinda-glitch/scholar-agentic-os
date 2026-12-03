-- WebAuthn / Passkey credentials for biometric (Face ID / Fingerprint) login
CREATE TABLE IF NOT EXISTS public.user_passkeys (
  id TEXT PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  public_key TEXT NOT NULL,
  counter BIGINT NOT NULL DEFAULT 0,
  device_type TEXT,
  backed_up BOOLEAN NOT NULL DEFAULT FALSE,
  transports TEXT[],
  friendly_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_used_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_user_passkeys_user_id ON public.user_passkeys(user_id);

ALTER TABLE public.user_passkeys ENABLE ROW LEVEL SECURITY;

-- Users can view and remove their own registered passkeys; all writes go through service_role
CREATE POLICY "user_passkeys_select_own"
  ON public.user_passkeys
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

CREATE POLICY "user_passkeys_delete_own"
  ON public.user_passkeys
  FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);
