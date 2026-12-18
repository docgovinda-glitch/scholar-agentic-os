# Database & Storage Scaling Path

Current state on `main`, and the plan for when the free tiers stop fitting.
Paths relative to the repository root.

## 1. What exists today

- **pgvector is enabled explicitly**: `supabase/migrations/20260819160000_vector_rag.sql` runs `CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions`, adds `project_evidence.embedding extensions.vector(768)` with an HNSW cosine index, and defines the `match_project_evidence()` RPC. The `20261126120000_drop_unused_tables.sql` migration deliberately **kept** that function for a separate decision.
- **No application code calls the vector RPC today.** Retrieval is BM25/TF-IDF computed in memory by `server/src/services/semanticRagEngine.ts` (300-word chunks, k1=1.5, b=0.75), so the pgvector path costs nothing at runtime while it stays unused. If vector RAG is re-enabled, `match_project_evidence()` is the ready-made entry point.
- **Persistence**: projects go through the Supabase HTTPS Data API (`src/services/store/restProjectStore.ts`), with direct Postgres (`pgProjectStore.ts`) as an optional fallback and a disk store for local dev (`src/services/store/projectStore.ts` → `describePersistence()`).

## 2. Free-tier ceilings (Supabase Free + Render Free) and measured footprint

| Resource | Free ceiling | Current footprint | Headroom |
| :--- | :--- | :--- | :--- |
| Postgres DB | 500 MB | projects JSONB + relational state (claims, evidence, activity, vault, decks) | Tight — manuscript/evidence growth is the driver |
| Storage | 1 GB | `project-files` and `vault-files` buckets (both private; see `supabase/migrations/20261208110000_project_files_lockdown.sql`) | ~100 × 10 MB uploads exhausts it |
| Egress | 5 GB/month uncached | file downloads, API traffic | Moderate |
| Backups | **None** (Pro $25/mo required) | — | Zero automated restore path |
| Compute | Render free: 512 MB, 15-min spin-down | ~188 MiB idle, ~360 MiB peak on a 10 MB parse | Tight but workable |
| Availability | Supabase pauses after 7 days idle | — | Manual resume in dashboard |

## 3. Upgrade triggers and order

1. **First trigger — backups**: the day real user data exists, upgrade **Supabase to Pro ($25/mo)** for daily backups and 8 GB DB. This is the single highest-ROI change; there is currently no automated restore path. See `docs/records/AUDIT.md` §8 (F-18).
2. **Second trigger — storage**: at ~700 MB of uploaded files, either move large files to an object store (S3/R2) behind signed URLs, or upgrade Supabase storage.
3. **Third trigger — vector RAG**: if `match_project_evidence()` is re-enabled, each 768-dim embedding is ~3.1 KB. ~100k evidence rows ≈ 310 MB of the 500 MB free DB — upgrade to Pro (8 GB) **before** enabling, or move embeddings to a dedicated vector DB (pgvector on a larger instance, Qdrant, or Pinecone).
4. **Compute**: if concurrent 10 MB parses/exports cause OOM on Render free, move to Render Starter ($7/mo, no spin-down) or keep the primary on Cloud Run (`askscholar.net`) and treat Render as the backup, which is already the topology (`docs/DEPLOYMENT.md`).

## 4. When to leave Supabase entirely

Consider a dedicated Postgres (Neon/Supabase Pro/Aurora) plus object storage only when: (a) RLS policy complexity grows beyond what the current server-owned-table model expresses, or (b) multi-region latency matters. Neither is true today — the Data API + service-role-key model in `server/src/supabaseRest.ts` is simple and auditable; don't add a second database layer without a measured need.
