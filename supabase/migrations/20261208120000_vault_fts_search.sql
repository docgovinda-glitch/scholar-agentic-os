-- Migration: Knowledge Vault full-text search
--
-- Foundation for audit fix #2 (slim Vault listing): today listVaultItems
-- selects every column of user_vault_items, including content_text (the full
-- extracted text of every saved source), and search runs in the browser over
-- that download. These objects let the listing stop fetching content_text and
-- let search run inside Postgres instead:
--
--   * content_tsv — a generated tsvector over title, filename and the full
--     content, always in sync with the row (STORED), so nothing the app
--     writes has to change to keep the index current.
--   * search_vault_items(p_query, p_limit) — returns the light metadata
--     columns only (never content_text), scoped to the caller by auth.uid().
--     Plain invoker function, not SECURITY DEFINER: the table's own RLS
--     policies then apply to every row it touches, the same as any query the
--     browser makes directly.
--
-- Nothing switches over in this migration; the client adopts these once the
-- hydration path exists.

alter table public.user_vault_items
  add column if not exists content_tsv tsvector
  generated always as (
    to_tsvector(
      'simple',
      coalesce(title, '') || ' ' || coalesce(filename, '') || ' ' || coalesce(content_text, '')
    )
  ) stored;

create index if not exists idx_user_vault_items_content_tsv
  on public.user_vault_items using gin (content_tsv);

create or replace function public.search_vault_items(
  p_query text,
  p_limit integer default 50
)
returns table (
  id uuid,
  title text,
  source_type text,
  filename text,
  mime_type text,
  external_reference text,
  storage_reference text,
  citation text,
  citation_status text,
  canonical_reference jsonb,
  authors text[],
  year text,
  journal text,
  metadata jsonb,
  created_at timestamptz,
  updated_at timestamptz
)
language sql
stable
set search_path = public
as $$
  select v.id,
         v.title,
         v.source_type,
         v.filename,
         v.mime_type,
         v.external_reference,
         v.storage_reference,
         v.citation,
         v.citation_status,
         v.canonical_reference,
         v.authors,
         v.year,
         v.journal,
         v.metadata,
         v.created_at,
         v.updated_at
  from public.user_vault_items v
  where v.user_id = auth.uid()
    and (
      v.content_tsv @@ plainto_tsquery('simple', p_query)
      or v.title ilike '%' || p_query || '%'
      or coalesce(v.filename, '') ilike '%' || p_query || '%'
      or coalesce(v.external_reference, '') ilike '%' || p_query || '%'
      or coalesce(v.citation, '') ilike '%' || p_query || '%'
    )
  order by ts_rank(v.content_tsv, plainto_tsquery('simple', p_query)) desc,
           v.created_at desc
  limit least(greatest(coalesce(p_limit, 50), 1), 100)
$$;

revoke all on function public.search_vault_items(text, integer) from anon, public;
grant execute on function public.search_vault_items(text, integer) to authenticated;
