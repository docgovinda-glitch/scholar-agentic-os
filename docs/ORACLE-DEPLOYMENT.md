# Oracle Cloud deployment (Always Free)

Run this app on an Oracle Cloud Always Free ARM VM (`VM.Standard.A1.Flex`, up to 4 OCPU / 24 GB RAM, always-on, no cold starts) instead of Render's free plan. Everything in `deploy/oracle/` targets that shape. Render stays as a working fallback: `render.yaml` and `.github/workflows/deploy.yml` are untouched.

The app image itself is host-agnostic ([`DEPLOYMENT.md`](DEPLOYMENT.md) §7): one Docker container serving API + SPA on port 3000, `/api/health` as the health endpoint. Only the surrounding layer changes.

## 1. Files

| File | Purpose |
| :--- | :--- |
| `deploy/oracle/cloud-init.yaml` | Paste at instance launch; installs git, clones the repo, runs bootstrap |
| `deploy/oracle/bootstrap.sh` | Installs Docker + ufw, opens ports 22/80/443, clones the app, stops for `.env` |
| `deploy/oracle/deploy.sh` | Rebuild + restart + wait for health; run for every deploy |
| `deploy/oracle/docker-compose.yml` | App container + Caddy reverse proxy (auto-TLS) |
| `deploy/oracle/Caddyfile` | Domain, Let's Encrypt, security headers |

## 2. Create the VM

1. Sign up at [cloud.oracle.com](https://cloud.oracle.com) (needs a credit card for identity verification; the Always Free resources are not billed).
2. Compute → Create instance:
   - **Image**: Ubuntu 22.04 (or 24.04)
   - **Shape**: VM.Standard.A1.Flex, 4 OCPU, 24 GB (or 1 OCPU / 6 GB to start)
   - **Boot volume**: leave default (up to 200 GB total free)
   - **Paste `cloud-init.yaml` content as user data**
   - Save the SSH key pair; you need it to log in.
3. A1 capacity in popular home regions is often waitlisted; if "Out of capacity" appears, retry later or pick another Always Free-eligible region. **The home region cannot be changed later.**
4. After launch, `ssh ubuntu@<public-ip>` and finish setup: `bash /opt/scholar-agentic-os/deploy/oracle/bootstrap.sh` (safe to re-run if cloud-init already did part of it).

## 3. Networking

- **OCI Security List / NSG** (VCN → Security Groups): allow ingress TCP 22, 80 and 443 from 0.0.0.0/0.
- **ufw**: `bootstrap.sh` enables it with the same three ports.
- Oracle Ubuntu images also ship iptables rules; if the app is unreachable: `sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT` (and 443), then `sudo netfilter-persistent save`.

## 4. Configuration

Fill `/opt/scholar-agentic-os/.env` from `.env.example` — the same secrets the Render service uses (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `CAPTCHA_SECRET_KEY`, `ENCRYPTION_KEY`, `MASTER_KEY`, admin emails, resend, etc.), plus two Oracle-only keys:

```bash
APP_DOMAIN=scholar.example.com   # your domain; omit or leave blank for IP-only
ACME_EMAIL=you@example.com       # Let's Encrypt expiry notices
```

Notes:

- `VITE_*` values are baked in at build time (Vite inlines them), so changing them requires `deploy.sh` again — same as on Render.
- `MAX_UPLOAD_MB` is set to 25 in the compose file (vs 10 on Render): the 512 MB Render RAM ceiling no longer applies on a 24 GB VM. Tune to taste.
- `deploy.sh` exports the short commit SHA as `GIT_COMMIT`, so `/api/health` reports it the same way `RENDER_GIT_COMMIT` did on Render.
- Unlike Render, an Oracle VM has IPv6 egress, so a direct `DATABASE_URL` (pooler host) and `REDIS_URL` from a nearby provider both become viable — both remain optional; Supabase HTTPS Data API is still the primary persistence path.

## 5. DNS and TLS

Caddy obtains and renews a Let's Encrypt certificate automatically on first start.

- **Domain (recommended)**: point an `A` record at the VM's public IPv4 in Cloudflare. Use **DNS-only (gray cloud) at least until the certificate is issued** — HTTP-01 needs direct hits on port 80. After the cert exists you may enable the Cloudflare proxy (orange cloud), but full (strict) TLS works because Caddy's cert is valid either way. Set `APP_DOMAIN` to the hostname.
- **IP-only (temporary)**: leave `APP_DOMAIN` unset; Caddy then serves on `localhost` only. For a quick look, publish the app port directly: add `ports: ["8080:3000"]` under the `app` service and browse `http://<public-ip>:8080` (open 8080 in the security list and ufw too). There is no TLS on this path — do not use it for real users.

## 6. Deploy and verify

```bash
ssh ubuntu@<vm> 'bash /opt/scholar-agentic-os/deploy/oracle/deploy.sh'
```

Then from anywhere:

```bash
curl -s "https://<your-domain>/api/health?deep=1"
```

Expect `status: "healthy"`, `persistenceMode: "supabase-rest"`, `commit` equal to the deployed SHA, and `checks.database: "ok"`.

## 7. Operations

- **Deploys**: `deploy.sh` (build → up → health-wait, ~10 min budget). CI on GitHub still gates `main`; this VM pulls from `main`, so merge PRs first, then run `deploy.sh`.
- **Logs**: `docker compose -f deploy/oracle/docker-compose.yml logs -f app` (add `caddy` for the proxy).
- **Rollback**: `cd /opt/scholar-agentic-os && git checkout <old-sha> && bash deploy/oracle/deploy.sh`.
- **Backups**: nothing stateful lives on the VM (Caddy's cert in the `caddy-data` volume regenerates; data is in Supabase). Rebuilding the VM is a re-run of this page.
- **Stay free**: 4 OCPU/24 GB + 200 GB boot storage are Always Free only within the home region's A1 and storage budgets; watch Billing & Cost Management if you add anything beyond the defaults.

## 8. Switching the live domain

To cut over `scholar.gkshah.com.np` from Render to Oracle: fill `.env`, confirm the Oracle deploy is healthy, then move the Cloudflare `A` record to the VM IP. Render's free service can be deleted once the new origin serves correctly. The `uptime.yml` workflow polls `/api/health?deep=1` on the URL it is given, so it keeps working unchanged.
