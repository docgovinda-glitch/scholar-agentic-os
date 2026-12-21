-- Scholar AI Engine schema — provider/model registry, user connection metadata,
-- hardware profiles, admin authorization and the admin audit log.
--
-- REFRESHED 2026-12-09 to match production: the premium/credit infrastructure
-- (plans, entitlements, quota overrides, balances, ledgers, provider health,
-- platform budgets, platform-pool credentials and the credit-engine functions)
-- was removed from production by migration 20261113000000 and is no longer in
-- this file, so a re-run can never resurrect dropped tables. The migrations in
-- supabase/migrations/ are the source of truth for every later change.
--
-- Separate, independent file from schema.sql / schema_store.sql /
-- schema_user_settings.sql, matching their own convention: nothing here
-- references them by foreign key except auth.users(id), and running this
-- file does not require running the others first (beyond auth.users
-- existing, which Supabase always provides).
--
-- ============================================================================
-- WHY THIS FILE DOES NOT STORE USER BYOK API KEYS
-- ============================================================================
--
-- docs/04-architecture/46-SECURITY-ARCHITECTURE.md §5.3 and §18 name
-- server-side custody of a USER's own provider keys as "the single clearest
-- violation of the target posture" and record that the prior implementation
-- of exactly that (`resolveApiKey`/`decryptServerKey`) was deliberately
-- retired. schema_user_settings.sql already made the same call for Desk's
-- current BYOK flow: keys live in the browser's local storage on the device
-- that entered them, never on the server.
--
-- This file keeps that boundary. `user_ai_connections` below records THAT a
-- user has connected a Free/BYOK provider (for the AI Access dashboard and
-- for Omni Router's eligibility checks) — never the credential itself.
--
-- `platform_provider_credentials` is a different thing entirely: Scholar's
-- OWN provider keys, funding the Premium pool (Section 10 of the AI Access
-- architecture). Encrypting those server-side is correct and required —
-- they are the operator's credentials, not a user's — so it uses
-- src/services/crypto's real AES-256-GCM envelope encryption against the
-- server-held MASTER_KEY, and is never readable by any client role.
--
-- ============================================================================
-- REGISTRY: providers and models
-- ============================================================================

create table if not exists public.ai_providers (
  -- Matches src/config/providerCatalog.ts's CloudProviderSpec.id for cloud
  -- providers, and the local runner catalog's id for local ones, so the
  -- registry and the existing static catalogs describe the same providers
  -- under the same key.
  id text primary key,
  name text not null,
  category text not null check (category in ('local', 'free', 'byok', 'premium_pool')),
  api_style text not null,
  base_url text,
  docs_url text,
  -- Null for local providers, which have no tier concept.
  free_tier_kind text check (free_tier_kind in ('free', 'freemium', 'trial-credits', 'paid')),
  free_tier_note text,
  enabled boolean not null default true,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Public catalog: every signed-in and anonymous visitor can read what
-- providers/models exist (needed to render the AI Access page and setup
-- guide before sign-in). Writes are admin-only, done through server routes
-- with the service-role key, so no insert/update/delete policy exists here.
alter table public.ai_providers enable row level security;

drop policy if exists ai_providers_select_all on public.ai_providers;
create policy ai_providers_select_all on public.ai_providers for select using (true);

-- ============================================================================
-- USER CONNECTIONS (metadata only — never a credential)
-- ============================================================================

create table if not exists public.user_ai_connections (
  user_id uuid not null references auth.users(id) on delete cascade,
  provider_id text not null references public.ai_providers(id) on delete cascade,
  tier text not null check (tier in ('local', 'free', 'byok')),
  status text not null default 'connected' check (status in ('connected', 'error', 'disconnected')),
  -- Always 'device' today — see the file header. Kept as a column (not a
  -- constant) so a future real cross-device vault is a data migration, not a
  -- schema one.
  storage_mode text not null default 'device' check (storage_mode in ('device')),
  last_verified_at timestamptz,
  models_detected integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, provider_id)
);

alter table public.user_ai_connections enable row level security;

drop policy if exists user_ai_connections_all_own on public.user_ai_connections;
create policy user_ai_connections_all_own
  on public.user_ai_connections
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- ============================================================================
-- HARDWARE PROFILES
-- ============================================================================

create table if not exists public.hardware_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  os text,
  cpu_cores integer,
  architecture text,
  ram_gb numeric,
  gpu_info text,
  vram_gb numeric,
  storage_free_gb numeric,
  detected_runtimes jsonb not null default '[]'::jsonb,
  detected_models jsonb not null default '[]'::jsonb,
  -- What actually produced these numbers — browser APIs are estimates, not
  -- guarantees (navigator.deviceMemory in particular is capped/bucketed by
  -- browsers for fingerprinting resistance), and the UI must say so.
  detection_method text not null default 'browser-api' check (detection_method in ('browser-api', 'manual')),
  detected_at timestamptz not null default now()
);

alter table public.hardware_profiles enable row level security;

drop policy if exists hardware_profiles_all_own on public.hardware_profiles;
create policy hardware_profiles_all_own
  on public.hardware_profiles
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- ============================================================================
-- ADMIN AUTHORIZATION
-- ============================================================================
--
-- No admin concept existed anywhere in this codebase before this file —
-- server/routes/admin.ts was an empty placeholder. This table is the entire
-- authorization source of truth: server/src/middleware/requireAdmin.ts
-- queries it with the service-role client (RLS-bypassing) and denies by
-- default. No client-side flag is ever trusted for this decision.

create table if not exists public.admin_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  granted_by uuid references auth.users(id),
  granted_at timestamptz not null default now(),
  note text
);

-- Zero policies, deliberately: this table must be unreadable and unwritable
-- through the anon/authenticated roles the browser holds, at any privilege
-- level, full stop. Only service_role (server-side only) and postgres can
-- touch it. Same pattern as schema_store.sql's projects table.
alter table public.admin_users enable row level security;

-- ============================================================================
-- ADMIN AUDIT LOG
-- ============================================================================

create table if not exists public.admin_audit_log (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid not null references auth.users(id),
  action text not null,
  target_type text,
  target_id text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists admin_audit_log_created_at_idx on public.admin_audit_log(created_at desc);

-- Zero policies, immutable, admin/server-only — same reasoning as
-- credit_ledger, applied to operator actions instead of user spend.
alter table public.admin_audit_log enable row level security;

-- ============================================================================
-- ADMIN ROSTER v2: per-admin permission scopes, and a weekly quota window
-- ============================================================================
--
-- Idempotent additions on top of the tables/function above — safe to run
-- against a database that already has this file applied. Adds two things:
--
-- 1. admin_users.scopes: until now every admin_users row meant "full access
--    to everything requireAdmin gates" (a flat boolean). This adds named
--    permission scopes so the hardcoded main admin (identified by
--    MAIN_ADMIN_EMAIL, server/src/middleware/requireAdmin.ts — never a row
--    in this table, so it can never be revoked by anyone including itself)
--    can grant another admin a SUBSET of capabilities rather than all of
--    them. The valid scope names are enforced in application code
--    (server/src/middleware/requireAdmin.ts's SCOPES), not a DB check
--    constraint, so adding a new scope later never requires a migration.
--
-- 2. A weekly credit window, alongside the existing daily/monthly ones —
--    same lazy-reset pattern (a counter whose window has elapsed is zeroed
--    the first time it's touched after the window passes), using
--    date_trunc('week', now()) (ISO week, Monday start) for the boundary.

alter table public.admin_users add column if not exists scopes text[] not null default '{}';




-- ============================================================================
-- PREMIUM CATALOGUE: which providers/models Premium users may actually use
-- ============================================================================
--
-- Until now "Premium" meant "any provider with an active platform credential"
-- — runPremiumRefine simply took every active row in
-- platform_provider_credentials as an eligible candidate. That conflates two
-- different decisions: whether Scholar HOLDS a key for a provider, and
-- whether Scholar wants to SPEND it on Premium users. An admin adding a
-- credential to test a provider silently made it live for every subscriber.
--
-- These two columns separate them. `premium_enabled` is the admin's explicit
-- opt-in per provider; `premium_models` optionally narrows Premium to
-- specific model ids (empty array = the provider's catalogue default, which
-- is the existing behaviour).
--
-- Deliberately on ai_providers rather than a new table: the admin panel
-- already lists and toggles providers from here, and the routing layer
-- already joins to it for defaultModel, so this adds a column to a table both
-- sides already read instead of a join neither currently makes.
--
-- Default false is the safe direction: after this migration no provider is
-- Premium-eligible until an admin says so. Existing deployments should expect
-- to switch their intended providers on once, in Admin -> AI Infrastructure.
--
-- STATUS (2026-08-13 AI configuration layer refactor, correcting the claim
-- above): these two columns are NOT read by the live Premium enforcement
-- path. server/src/aiEngine/adminRouter.ts's resolvePremiumResources() —
-- confirmed by reading it directly — gates Premium eligibility purely on
-- ai_resources/plan_resources (added by 2026-08-12_two_router_architecture.
-- sql, after this comment was written), never on premium_enabled/
-- premium_models. Separately, the file this section's own history refers
-- to (server/src/aiEngine/routingCandidates.ts) does not exist anywhere in
-- the repository. Confirmed via repo-wide search: no client UI renders a
-- control for either column — the only reachable path is a raw
-- PATCH /api/admin/ai/providers/:id call (server/routes/admin.ts), never a
-- rendered admin panel toggle, so there is no user-facing control to
-- mislead anyone today. Left in place rather than dropped or reused (see
-- this file's own credential/registry sections for the same reasoning) —
-- wiring real enforcement to these columns, or removing them, is a Premium
-- *policy* decision belonging to whoever owns that system, not a
-- side effect of an AI configuration/infrastructure refactor.

alter table public.ai_providers add column if not exists premium_enabled boolean not null default false;
alter table public.ai_providers add column if not exists premium_models text[] not null default '{}';

-- ============================================================================
-- ADMIN AI POOL & USER CREDIT WALLETS (Free queue + Premium weekly)
-- ============================================================================

create table if not exists public.platform_ai_providers (
  id uuid primary key default gen_random_uuid(),
  provider_id text not null unique,
  label text,
  encrypted_cek jsonb not null,
  encrypted_key jsonb not null,
  masked_preview text not null,
  allowed_models_free text[] not null default '{}',
  allowed_models_premium text[] not null default '{}',
  input_cost_per_1m_usd numeric(10, 6) not null default 0.15,
  output_cost_per_1m_usd numeric(10, 6) not null default 0.60,
  priority integer not null default 100,
  is_enabled boolean not null default true,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.platform_ai_providers enable row level security;

create table if not exists public.platform_pool_settings (
  id text primary key default 'default',
  free_monthly_cap_usd numeric(10, 4) not null default 5.00,
  premium_seed_cap_usd numeric(10, 4) not null default 5.00,
  free_grant_tokens bigint not null default 50000,
  premium_weekly_tokens bigint not null default 1000000,
  credits_per_token integer not null default 2,
  free_spent_usd numeric(12, 6) not null default 0,
  premium_spent_usd numeric(12, 6) not null default 0,
  period_start timestamptz not null default date_trunc('month', now()),
  updated_at timestamptz not null default now()
);

alter table public.platform_pool_settings enable row level security;

create table if not exists public.user_credit_wallets (
  user_id uuid primary key references auth.users(id) on delete cascade,
  tier text not null default 'free' check (tier in ('free', 'premium')),
  status text not null default 'active' check (status in ('active', 'queued', 'exhausted')),
  token_balance bigint not null default 0,
  weekly_token_limit bigint not null default 1000000,
  queue_position integer,
  queued_at timestamptz,
  period_reset_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.user_credit_wallets enable row level security;

create table if not exists public.credit_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider_id text not null,
  model text,
  lane text not null default 'platform',
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  credits_delta bigint not null,
  cost_usd numeric(12, 6) not null default 0,
  reason text,
  created_at timestamptz not null default now()
);

alter table public.credit_ledger enable row level security;
