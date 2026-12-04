-- ai_usage: the server-owned AI usage ledger (plan: docs/records/AI_ROUTING_PLAN_2026-12-04.md §8).
-- One row per executed or failed model attempt, written only by the server (service role) from
-- router events: done / fallback / candidate_skipped / retry / error. No prompt text, no key
-- material (key_alias is "<provider>#<slot>" plus nothing secret). RLS is on with ZERO policies,
-- deliberately: unreadable and unwritable through the anon/authenticated roles, full stop —
-- only service_role (server-side) can touch it, same pattern as schema_ai_engine.sql's
-- admin_users. Reads for the UI go through GET /api/ai/usage, which checks req.user.id itself.
--
-- Retention: 90 days of raw rows; older rows are rolled up into ai_usage_monthly (kept
-- indefinitely) and deleted by public.rollup_old_ai_usage(), which the server's sweeper
-- calls on a daily cadence (AI_USAGE_PURGE_MS).

create table if not exists public.ai_usage (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  request_id uuid not null,
  ts timestamptz not null default now(),
  provider text not null,
  via text not null,
  key_alias text not null,
  key_slot integer not null default 1,
  tier text check (tier in ('free', 'paid', 'local')),
  model text not null,
  task text,
  lane text not null check (lane in ('byok', 'local')),
  outcome text not null,
  http_status integer,
  input_tokens integer,
  output_tokens integer,
  ttft_ms integer,
  duration_ms integer,
  fallback_from text,
  est_cost_usd numeric(12, 6)
);

alter table public.ai_usage enable row level security;

create index if not exists ai_usage_user_ts_idx on public.ai_usage (user_id, ts desc);
create index if not exists ai_usage_request_idx on public.ai_usage (request_id);

create table if not exists public.ai_usage_monthly (
  user_id uuid not null references auth.users(id) on delete cascade,
  month date not null,
  requests bigint not null default 0,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  est_cost_usd numeric(12, 6) not null default 0,
  primary key (user_id, month)
);

alter table public.ai_usage_monthly enable row level security;

-- Rolls rows older than `older_than` into ai_usage_monthly and deletes them.
-- Idempotent: re-running aggregates the same window into the same monthly row.
create or replace function public.rollup_old_ai_usage(older_than interval default interval '90 days')
returns void
language plpgsql
security definer
as $$
begin
  insert into public.ai_usage_monthly (user_id, month, requests, input_tokens, output_tokens, est_cost_usd)
  select user_id,
         date_trunc('month', ts)::date,
         count(*),
         coalesce(sum(input_tokens), 0),
         coalesce(sum(output_tokens), 0),
         coalesce(sum(est_cost_usd), 0)
  from public.ai_usage
  where ts < now() - older_than
  group by user_id, date_trunc('month', ts)
  on conflict (user_id, month) do update set
    requests = public.ai_usage_monthly.requests + excluded.requests,
    input_tokens = public.ai_usage_monthly.input_tokens + excluded.input_tokens,
    output_tokens = public.ai_usage_monthly.output_tokens + excluded.output_tokens,
    est_cost_usd = public.ai_usage_monthly.est_cost_usd + excluded.est_cost_usd;

  delete from public.ai_usage where ts < now() - older_than;
end;
$$;
