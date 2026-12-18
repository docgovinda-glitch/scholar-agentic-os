-- Cross-device UI preferences: theme, Ask Scholar citation style/discipline,
-- and any future non-secret user-scoped UI setting that should follow the
-- person across devices.
--
-- Written directly by the browser (RLS: own row only), same pattern as
-- user_ai_settings (20261109120000). Local storage remains the instant
-- cache; this table is the cross-device source of truth. Merge strategy
-- is newest-wins per key, resolved client-side.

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
