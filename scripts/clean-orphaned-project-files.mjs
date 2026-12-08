#!/usr/bin/env node
/**
 * One-time cleanup: removes `project-files` Storage objects whose project no
 * longer exists. Before the delete route collected storage paths
 * (server/routes/project.ts's DELETE), deleting a project cascaded the
 * `project_files` rows but left the blobs in the bucket forever.
 *
 * Usage:
 *   VITE_SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
 *     node scripts/clean-orphaned-project-files.mjs [--dry-run]
 *
 * `--dry-run` lists what would be removed and deletes nothing.
 * The service-role key bypasses RLS; run this server-side / locally only.
 */

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");

const supabaseUrl = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!supabaseUrl || !serviceKey) {
  console.error("Set VITE_SUPABASE_URL (or SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY first.");
  process.exit(1);
}

const authHeaders = {
  apikey: serviceKey,
  Authorization: `Bearer ${serviceKey}`,
  "Content-Type": "application/json",
};

/** Lists every object in the bucket, paginated, as storage paths. */
async function listAllObjects() {
  const paths = [];
  const pageSize = 100;
  for (let offset = 0; ; offset += pageSize) {
    const res = await fetch(`${supabaseUrl}/storage/v1/object/list/project-files`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ prefix: "", limit: pageSize, offset, sortBy: { column: "name", order: "asc" } }),
    });
    if (!res.ok) throw new Error(`object list failed: ${res.status} ${await res.text()}`);
    const page = await res.json();
    for (const entry of page ?? []) {
      if (entry.name) paths.push(entry.name);
    }
    if (!Array.isArray(page) || page.length < pageSize) return paths;
  }
}

async function projectExists(projectId) {
  const res = await fetch(
    `${supabaseUrl}/rest/v1/projects?project_id=eq.${encodeURIComponent(projectId)}&select=project_id`,
    { headers: authHeaders }
  );
  if (!res.ok) throw new Error(`project lookup failed for ${projectId}: ${res.status} ${await res.text()}`);
  const rows = await res.json();
  return Array.isArray(rows) && rows.length > 0;
}

async function removeObject(path) {
  const res = await fetch(
    `${supabaseUrl}/storage/v1/object/project-files/${path.split("/").map(encodeURIComponent).join("/")}`,
    { method: "DELETE", headers: authHeaders }
  );
  if (!res.ok) throw new Error(`remove failed for ${path}: ${res.status} ${await res.text()}`);
}

const objects = await listAllObjects();

// Group by top-level folder = projectId.
const byProject = new Map();
for (const path of objects) {
  const projectId = path.split("/")[0];
  if (!projectId) continue;
  if (!byProject.has(projectId)) byProject.set(projectId, []);
  byProject.get(projectId).push(path);
}

let removed = 0;
let kept = 0;
for (const [projectId, paths] of byProject) {
  const exists = await projectExists(projectId).catch((err) => {
    console.error(err.message);
    return true; // when in doubt, keep the blobs
  });
  if (exists) {
    kept += paths.length;
    continue;
  }
  console.log(`${dryRun ? "[dry-run] would remove" : "removing"} ${paths.length} object(s) of deleted project ${projectId}`);
  if (dryRun) continue;
  for (const path of paths) {
    await removeObject(path);
    removed++;
  }
}

console.log(`Done: ${removed} removed, ${kept} kept, ${dryRun ? "(dry run)" : "live run"}.`);
