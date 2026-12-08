-- Migration: align user_cloud_integrations' provider check with what the app accepts
--
-- The check created in 20260825_universal_vault_v2 allows ('google_drive',
-- 'onedrive', 'dropbox', 'box'), but the route (server/routes/vault.ts,
-- POST /api/vault/cloud/connections) accepts google_drive, onedrive, dropbox,
-- zotero and mendeley — 'box' is dead (nothing offers it) and 'zotero'/
-- 'mendeley' rows would be rejected by the database. One check, the same
-- list both places.

alter table public.user_cloud_integrations
  drop constraint if exists user_cloud_integrations_provider_check;

alter table public.user_cloud_integrations
  add constraint user_cloud_integrations_provider_check
  check (provider in ('google_drive', 'onedrive', 'dropbox', 'zotero', 'mendeley'));
