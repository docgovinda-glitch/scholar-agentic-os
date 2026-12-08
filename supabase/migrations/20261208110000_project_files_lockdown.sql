-- Migration: project-files storage lockdown
--
-- The four policies created by 20260820130000_project_files_bucket.sql let
-- ANY authenticated user select, insert, update or delete ANY object in the
-- private `project-files` bucket — there was no ownership check in the
-- policy. Nothing in the app needs them: every upload, download link and
-- delete goes through the server with the service-role key
-- (server/routes/project/files.ts), which enforces project ownership in
-- the route layer first. Only the unguessable UUID in the storage path kept
-- one user from reading another user's uploaded files.
--
-- RLS is enabled on storage.objects by default, so dropping the policies
-- leaves anon/authenticated with no access at all — the same deny-all
-- configuration public.projects uses (see supabase/schema_store.sql's
-- header for the reasoning). service_role bypasses RLS and is unaffected.

drop policy if exists "project_files_insert" on storage.objects;
drop policy if exists "project_files_select" on storage.objects;
drop policy if exists "project_files_update" on storage.objects;
drop policy if exists "project_files_delete" on storage.objects;
