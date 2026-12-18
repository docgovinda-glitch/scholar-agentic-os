-- User-scoped AI configuration for the Desk client.
--
-- Separate from supabase/schema.sql and schema_store.sql, and independent of
-- both: nothing here references them, and running one does not require another.
--
-- ============================================================================
-- WHY THIS TABLE HOLDS NO SECRETS
-- ============================================================================
--
-- API keys are NOT stored in user_ai_settings. They are stored encrypted in
-- public.user_provider_keys (migration 20261103150000) and synced across
-- devices via src/services/accountKeySync.ts, so keys follow the user.
-- Each device re-encrypts under its own non-extractable WebCrypto CryptoKey
-- (IndexedDB), so a database compromise alone yields nothing without
-- MASTER_KEY, and a device compromise alone yields nothing without the
-- device's CryptoKey.
--
-- This table holds only which provider and model they chose (non-secret),
-- which the server reads so any device uses those choices.

create table if not exists public.user_ai_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  -- Active provider id, matching CLOUD_PROVIDERS[].id in
  -- src/config/providerCatalog.ts.
  provider text not null default 'gemini',
  -- Non-secret preferences only: chosen model names, custom base URLs for the
  -- providers that need one. Anything that would be damaging to disclose
  -- belongs on the device, not in this column.
  preferences jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- Unlike public.projects — which is server-only and therefore denies every
-- browser-reachable role — this table IS written directly by the browser, so
-- it needs a policy rather than a deny-all.
--
-- `for all` covers select/insert/update/delete. Postgres defaults `with check`
-- to the `using` expression when it is omitted, so an insert cannot set
-- user_id to somebody else's id; it is written out explicitly anyway, because
-- relying on that default is exactly the kind of thing a later edit breaks
-- without noticing.
alter table public.user_ai_settings enable row level security;

drop policy if exists user_ai_settings_all_own on public.user_ai_settings;
create policy user_ai_settings_all_own
  on public.user_ai_settings
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- ============================================================================
-- user_vaults: the Knowledge Vault's existence and metadata. NO SECRETS.
-- ============================================================================
--
-- Doc 25 §6.3 specifies the Recovery Kit wording verbatim, and it is a promise
-- this schema has to keep:
--
--   "If you forget your passphrase, this code is the only way to open your
--    Vault again. We do not have a copy. We cannot reset it."
--
-- So neither the passphrase nor the recovery code is stored here, in any form
-- — not encrypted, not hashed. A hash would still be a copy for the purpose
-- that sentence is making a promise about, and would let a future feature
-- quietly turn into "reset your Vault", which is exactly what the wording
-- rules out.
--
-- What this table records is that a Vault exists and when it was made, so the
-- onboarding stage is not re-offered to someone who already has one and so
-- Desk can show it in the workspace. Everything secret lives on the device.
create table if not exists public.user_vaults (
  user_id uuid primary key references auth.users(id) on delete cascade,
  label text not null default 'My Knowledge Vault',
  created_at timestamptz not null default now()
);

alter table public.user_vaults enable row level security;

drop policy if exists user_vaults_all_own on public.user_vaults;
create policy user_vaults_all_own
  on public.user_vaults
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- ============================================================================
-- user_preferences: cross-device UI preferences (theme, citation style, etc.)
-- ============================================================================
-- Non-secret, user-scoped UI settings that follow the person across devices.
-- Written directly by the browser (RLS: own row only); localStorage remains
-- the instant cache. See migration 20261210000000 for details.
create table if not exists public.user_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  preferences jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.user_preferences enable row level security;

drop policy if exists user_preferences_all_own on public.user_preferences;
create policy user_preferences_all_own
  on public.user_preferences
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
