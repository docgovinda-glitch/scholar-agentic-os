# Credential Rotation Status (F-01)

> **Dated record** — point in time, not kept in sync with code.

**Date**: 2026-12-18 (stack-recommendations branch audit pass)
**Status**: **STILL OPEN — top outstanding security item.**

## Verified this pass

- `ROTATION_RUNBOOK.md` (278 lines) is complete and current: it inventories all 8 leaked credential classes from commits `01f851f` / `28cfaa5` (service-role key, Postgres password/`DATABASE_URL`, `ENCRYPTION_KEY`/`MASTER_KEY`, GitHub PAT, Cloudflare API key, Resend key, Render deploy key, anon key), documents the `sb_secret_...` zero-downtime rotation path with the legacy-JWT caution, and includes the history-scrub procedure.
- The 7 secrets remain reachable in git history of this **public** repository; anyone with the `SUPABASE_SERVICE_ROLE_KEY` or Postgres password bypasses RLS and every app-level authorization fix until rotation completes.
- No code change in this branch can substitute for rotation.

## Required operator actions (in order)

1. Execute `ROTATION_RUNBOOK.md` §2–§8: rotate all leaked credentials in their dashboards, update Render/GitHub/Supabase env, verify old keys return 401.
2. Scrub history (`git filter-repo --invert-paths --path INFRASTRUCTURE_REFERENCE.md --path scripts/setup-infrastructure.md`) after rotation, with force-push approval and GitHub cache purge.
3. Record completion here and in `STATUS.md`.
