-- Migration: list_project_summaries RPC
--
-- GET /api/projects (server/routes/project.ts) and /api/search
-- (server/routes/search.ts) only ever read the light columns of a project —
-- id, type, answers, authors, gates, and whether a document or journal
-- requirements exist. The Data API list (restProjectStore.listByOwner)
-- selected every column, so every page load decompressed and transferred
-- the full document, evidence ledger and peer-review history of every
-- project the user owns, only for projectView to throw those fields away.
--
-- This function returns exactly the columns those two routes use. The
-- service-role server is the only caller (revoked from anon/authenticated
-- below); until it is deployed, restProjectStore falls back to the full
-- list, so deploying the app before this migration costs nothing.

create or replace function public.list_project_summaries(
  p_owner_id uuid,
  p_limit integer default 500
)
returns table (
  project_id text,
  output_type_id text,
  answers jsonb,
  authors jsonb,
  gates jsonb,
  has_document boolean,
  has_journal_requirements boolean,
  updated_at timestamptz,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select p.project_id,
         p.output_type_id,
         p.answers,
         p.authors,
         p.gates,
         p.document is not null,
         p.journal_requirements is not null,
         p.updated_at,
         p.created_at
  from public.projects p
  where p.owner_id = p_owner_id
  order by p.updated_at desc
  limit least(greatest(coalesce(p_limit, 500), 1), 1000)
$$;

revoke all on function public.list_project_summaries(uuid, integer) from anon, authenticated, public;
