-- Admin-managed AI provider pool & user credit wallets (Free queue + Premium weekly)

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

insert into public.platform_pool_settings (id)
values ('default')
on conflict (id) do nothing;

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
create index if not exists idx_user_credit_wallets_queue
  on public.user_credit_wallets (status, queued_at)
  where status = 'queued';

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
create index if not exists idx_credit_ledger_user_created
  on public.credit_ledger (user_id, created_at desc);
