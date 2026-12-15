#!/usr/bin/env bash
# Generates the VM's .env by pulling the service's variables straight from
# Render's API — no hand-copying values out of the dashboard, no typos in
# SUPABASE_SERVICE_ROLE_KEY or MASTER_KEY.
#
# Run on the VM (or your laptop, then scp the file up). Needs:
#   * a Render API key  (dashboard -> Account Settings -> API Keys)
#   * the service id    (dashboard -> the scholar-agentic-os service ->
#                         the id in the URL, srv-xxxxxxxxxxxx)
#
#   RENDER_API_KEY=rnd_... RENDER_SERVICE_ID=srv_... \
#     bash scripts/oci/render-export-env.sh /opt/askscholar/.env
#
# The key is used once, in this process, and never stored anywhere. Refuses to
# overwrite an existing .env unless you pass --force.

set -euo pipefail

DEST="${1:?usage: render-export-env.sh <path/to/.env> [--force]}"
if [ -f "$DEST" ] && [[ " $* " != *" --force "* ]]; then
  echo "refusing to overwrite existing $DEST (pass --force to replace it)" >&2
  exit 1
fi

: "${RENDER_API_KEY:?set RENDER_API_KEY (dashboard -> Account Settings -> API Keys)}"
: "${RENDER_SERVICE_ID:?set RENDER_SERVICE_ID (srv-..., from the service URL)}"

tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT

# Render paginates env vars; follow until the "next" link is empty.
url="https://api.render.com/v1/services/${RENDER_SERVICE_ID}/env-vars?limit=100"
while [ -n "$url" ]; do
  # -D dumps headers, -o the body: the Link header carries the next page.
  status=$(curl -sS -D "$tmp.headers" -o "$tmp.page" -w '%{http_code}' \
    -H "Authorization: Bearer ${RENDER_API_KEY}" "$url")
  if [ "$status" != "200" ]; then
    echo "Render API answered $status:" >&2; cat "$tmp.page" >&2; exit 1
  fi
  node -e '
    const vars = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    for (const { key, value } of vars) {
      if (key === "PORT" || key === "NODE_ENV") continue; // set by compose
      console.log(`${key}=${value}`);
    }
  ' "$tmp.page" >> "$tmp"
  url=$(grep -i '^link:' "$tmp.headers" | grep -o '<[^>]*>; rel="next"' | sed 's/<//;s/>.*//' || true)
done

# Secret values would leak through a plain `cat`; show only the names.
install -m 600 "$tmp" "$DEST"
echo "wrote $DEST with these variables:"
grep -oE '^[A-Z_]+' "$DEST" | sed 's/^/    /'
echo
echo "If the VITE_* build values were file-type (DIR_) secrets Render would not
return them via the API — check the dashboard once that VITE_SUPABASE_URL,
VITE_SUPABASE_ANON_KEY and VITE_CAPTCHA_SITE_KEY have real values in $DEST."
