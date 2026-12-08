-- Migration: retire the legacy api_credentials table
--
-- public.api_credentials is the pre-Desk key store (supabase/schema.sql): keys
-- encrypted client-side under the old login-passcode scheme. Nothing has
-- written to it since public.user_provider_keys (20261103150000, envelope-
-- encrypted under MASTER_KEY) took over — the only remaining touch is a
-- defensive purge of plaintext rows in saveModelPreferences
-- (src/services/supabaseAuthService.ts), which now tolerates the table's
-- absence. A database dump would still expose those old ciphertexts, and the
-- table's own header documents that its encryption secret once lived beside
-- the ciphertext — the row is dead weight and a leak surface.
--
-- The rows are preserved in a backup table first (the same pattern as
-- 20261126120000's _ai_models_backup note): restore with
--   create table public.api_credentials as table public._api_credentials_backup_20261209;
-- plus the primary key, then re-apply schema.sql's RLS section. Delete the
-- backup once the old ciphertexts are confirmed worthless.

create table if not exists public._api_credentials_backup_20261209 as table public.api_credentials;

drop table if exists public.api_credentials cascade;
