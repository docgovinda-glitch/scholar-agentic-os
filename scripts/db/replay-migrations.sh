#!/usr/bin/env bash
# Builds a fresh local Supabase database from the repo: base schemas, then
# every migration in timestamp order, with the two workarounds the history
# still needs (see PRODUCT_AUDIT / STATUS T9):
#   1. profiles.authentic_id exists in production but no repo SQL creates it;
#      20260811000000 references it.
#   2. 20260812120000 needs premium_requests, which 20260812180000 creates;
#      it is applied right after that migration instead.
# Usage: scripts/db/replay-migrations.sh "postgresql://postgres:postgres@127.0.0.1:54322/postgres"
# Local / CI only. Never point this at production.
set -euo pipefail
DB="${1:?database URL required}"
case "$DB" in *supabase.co*|*pooler.supabase.com*) echo "refusing: looks like a hosted Supabase database" >&2; exit 2;; esac
cd "$(dirname "$0")/../.."
run() { psql "$DB" -q -v ON_ERROR_STOP=1 --single-transaction -f "$1" >/dev/null; echo "ok   $(basename "$1")"; }
for f in supabase/schema.sql supabase/schema_ai_engine.sql supabase/schema_store.sql supabase/schema_user_settings.sql; do run "$f"; done
# Legacy premium/credit stubs. schema_ai_engine.sql was refreshed on
# 2026-12-09 to match production (the premium/credit tables that 20261113000000
# dropped are gone from it), but applied migrations must never be edited and
# 20260811000000 / 20260812180000 / 20261030170000 still reference them. The
# stubs recreate exactly those tables; 20261113000000 drops them again in
# timestamp order, so the final replayed schema ends where production is.
psql "$DB" -q -v ON_ERROR_STOP=1 <<'SQL'
create table if not exists public.platform_provider_credentials (
  id uuid primary key default gen_random_uuid(),
  provider_id text not null references public.ai_providers(id) on delete cascade,
  label text not null default 'default',
  encrypted_cek jsonb not null,
  encrypted_credential jsonb not null,
  masked_preview text not null,
  status text not null default 'active' check (status in ('active', 'disabled', 'error')),
  last_verified_at timestamptz,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.ai_usage_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider_id text references public.ai_providers(id),
  model_id text,
  tier text not null check (tier in ('local', 'free', 'byok', 'premium')),
  task_type text,
  input_tokens integer,
  output_tokens integer,
  provider_cost_usd numeric,
  scholar_credits_charged numeric,
  request_id uuid not null,
  status text not null check (status in ('success', 'error', 'rate_limited', 'quota_exhausted')),
  created_at timestamptz not null default now()
);
create table if not exists public.premium_plans (
  id text primary key,
  name text not null,
  monthly_credits integer not null,
  daily_credits integer,
  per_task_max_credits integer,
  concurrency_limit integer not null default 1,
  model_restrictions jsonb not null default '[]'::jsonb,
  provider_restrictions jsonb not null default '[]'::jsonb,
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.credit_balances (
  user_id uuid primary key references auth.users(id) on delete cascade,
  balance numeric not null default 0,
  daily_used numeric not null default 0,
  daily_reset_at timestamptz not null default now(),
  monthly_used numeric not null default 0,
  monthly_reset_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.credit_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  delta numeric not null,
  reason text not null check (reason in ('usage', 'admin_grant', 'bonus', 'refund', 'expiry', 'plan_allocation')),
  request_id uuid,
  note text,
  created_at timestamptz not null default now()
);
SQL
echo "ok   legacy premium/credit stubs"
for f in supabase/migrations/*.sql; do
  b=$(basename "$f")
  case "$b" in
    20260811000000_code_review_fixes.sql)
      psql "$DB" -q -v ON_ERROR_STOP=1 -c "alter table public.profiles add column if not exists authentic_id text;" ;;
    20260812120000_premium_request_integrity.sql)
      echo "defer $b (applied after 20260812180000)"; continue ;;
  esac
  run "$f"
  if [ "$b" = "20260812180000_two_router_architecture.sql" ]; then run supabase/migrations/20260812120000_premium_request_integrity.sql; fi
done
psql "$DB" -q -c "notify pgrst, 'reload schema';" >/dev/null
echo "replay complete"
