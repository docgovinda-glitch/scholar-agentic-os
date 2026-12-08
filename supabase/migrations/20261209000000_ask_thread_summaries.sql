-- Migration: Ask-thread summaries and tombstone purge
--
-- Audit fix #5. GET /api/ai/threads ships up to 30 complete conversations —
-- every message of every chat — on each app load, only for the sidebar to show
-- titles. Two objects let that listing become metadata-only:
--
--   * message_count — a generated column, so the summary listing can say how
--     long a conversation is without selecting the messages themselves.
--   * purge_old_ask_thread_tombstones — deletes the "this thread was deleted"
--     marker rows that otherwise accumulate forever (nothing else reads them
--     after every device has synced the deletion). Swept by the server's
--     nightly timer, the same arrangement as rollup_old_ai_usage.

alter table public.ask_threads
  add column if not exists message_count integer
  generated always as (jsonb_array_length(messages)) stored;

create or replace function public.purge_old_ask_thread_tombstones(older_than interval default interval '90 days')
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.ask_threads
  where deleted_at is not null
    and deleted_at < now() - older_than;
end;
$$;

revoke all on function public.purge_old_ask_thread_tombstones(interval) from anon, authenticated, public;
grant execute on function public.purge_old_ask_thread_tombstones(interval) to service_role;
