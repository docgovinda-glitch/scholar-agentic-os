# Deploying Ask Scholar on Oracle Cloud (always free)

This runbook moves the app server from Render's free plan (512 MB, sleeps after
15 minutes) to an Oracle Cloud **Always Free** ARM VM (Ampere A1: up to 4 OCPU /
24 GB, never sleeps). **Supabase, Cloudflare DNS and the domain do not move** —
only the web server does. Render keeps running until the new host is verified,
so the cutover has zero downtime: the last step is a DNS record change.

What lives where after the migration:

| Piece | Before | After |
| :--- | :--- | :--- |
| Node API + SPA | Render free web service | OCI VM, `docker compose` (this kit) |
| Postgres, Auth, Storage | Supabase | **unchanged** |
| DNS + TLS edge | Cloudflare | **unchanged** (point the record at the VM IP) |
| Deploy on merge | GitHub Actions → Render hook | GitHub Actions → SSH (`deploy-oracle.yml`) |

The kit in `deploy/oracle/`:

```
deploy/oracle/
  docker-compose.yml   app (repo Dockerfile) + Caddy TLS edge
  Caddyfile            askscholar.net + www, automatic Let's Encrypt
  bootstrap.sh         one-time VM setup: Docker, ufw, swap, .env skeleton
scripts/oci/
  retry-instance.sh    the "out of capacity" retry loop, run on YOUR laptop
.github/workflows/deploy-oracle.yml   the SSH deploy pipeline
```

## 0. Credentials and trust — read this first

**Your Oracle Cloud account password never appears anywhere in this setup.**
You log into the OCI console yourself, in your browser. The deploy pipeline
authenticates to the *VM* with an SSH key: you generate the key pair, the
public half goes to the VM, the private half goes into GitHub as an encrypted
repository secret (`OCI_SSH_KEY`) — the same model as `SUPABASE_SERVICE_ROLE_KEY`
today. Nothing in the repo or in CI can log into your Oracle account.

## 1. Create the VM (OCI console)

1. **Region matters and is permanent for the free tier**: if your account's
   home region is a busy one (us-ashburn-1, us-phoenix-1, eu-frankfurt-1),
   ARM capacity is scarce. Smaller regions catch it faster.
2. Compute → Instances → **Create instance**:
   - Name: `askscholar`
   - Image: **Canonical Ubuntu 22.04** (click "Edit" → Ubuntu; the aarch64
     image is picked automatically for the ARM shape)
   - Shape: **VM.Standard.A1.Flex**, 2 OCPUs / 12 GB — *the smaller shape is
     far easier to catch than 4/24 and is still ~24× Render's RAM*
   - Networking: new VCN + public subnet, **Assign a public IPv4 address**
   - SSH key: your public key (paste or generate; this is the key the deploy
     pipeline will use)
3. If it fails with **"Out of host capacity"**: that is the expected lottery —
   every attempt is free and creates nothing. Retry the button, or run the
   loop on your laptop: `scripts/oci/retry-instance.sh` (needs the OCI CLI,
   `oci setup config`; your OCI credentials stay on your machine).
4. Security list (VCN → Subnet → Security List): **Add Ingress Rules** for
   source `0.0.0.0/0` on ports **22, 80, 443** (443 also `UDP` for HTTP/3).

## 2. Bootstrap the VM (once)

```bash
ssh ubuntu@<VM_IP>
sudo apt-get update && sudo apt-get install -y git
git clone https://github.com/docgovinda-glitch/scholar-agentic-os.git /opt/askscholar
# (if /opt is root-owned: sudo mkdir -p /opt/askscholar && sudo chown ubuntu /opt/askscholar)
cd /opt/askscholar
sudo bash deploy/oracle/bootstrap.sh
```

## 3. Fill in `.env` — the one-command way

```bash
RENDER_API_KEY=rnd_xxx RENDER_SERVICE_ID=srv-xxx \
  bash scripts/oci/render-export-env.sh /opt/askscholar/.env
```

That pulls every service variable straight from Render's API (no
dashboard copying, no typos in `SUPABASE_SERVICE_ROLE_KEY` or `MASTER_KEY`),
writes `.env` at mode 600, and prints only the variable *names*. The API key
is used once in that command and stored nowhere. The script skips
`PORT`/`NODE_ENV` (compose sets them).

Prefer doing it by hand? `bootstrap.sh` created `/opt/askscholar/.env` from
`.env.example` (mode 600) — copy every value from the Render dashboard's
Environment tab instead. Either way, make sure `MAX_UPLOAD_MB=10` stays (the
A1 has 12 GB, but the 10 MB ceiling is the product's own limit), and that the
three `VITE_*` values are real (file-type secrets are not returned by the API).

Then start:

```bash
docker compose --env-file .env -f deploy/oracle/docker-compose.yml up -d --build
curl -s http://127.0.0.1:3000/api/health   # on the VM: {"status":"healthy",...}
```

## 4. Cloudflare (TLS)

Caddy obtains a Let's Encrypt certificate for `askscholar.net` automatically
— but only after DNS points here (step 5). Requirements in Cloudflare:

- **SSL/TLS mode: Full (strict)** (never "Flexible": that breaks API auth
  headers and redirects).
- Keep the orange cloud **on** for `askscholar.net` and `www` — the VM's IP
  stays hidden and you keep Cloudflare's DDoS protection.
- Alternative to Let's Encrypt: create a **Cloudflare Origin Certificate**
  and mount it into the caddy service (see the note at the top of the
  `Caddyfile`).

## 5. Deploy pipeline (GitHub)

Add three repository secrets (Settings → Secrets and variables → Actions):

| Secret | Value |
| :--- | :--- |
| `OCI_HOST` | the VM's public IP |
| `OCI_SSH_KEY` | the **private** key file's contents (the one whose public half is on the VM) |
| `OCI_USER` | `ubuntu` |

Then run **Actions → "Deploy to Oracle (askscholar.net)" → Run workflow**.
It SSHes in, pulls `main`, rebuilds, and health-checks `/api/health` until
green. While `on: workflow_dispatch` only (as shipped) you control each
deploy by hand; flip the commented `push: branches: [main]` on when you want
merge-to-deploy automation.

## 6. Cutover (zero downtime)

1. VM is up, workflow health check green (verify in the run's logs).
2. In Cloudflare → DNS: change the `A` record of `askscholar.net` (and `www`)
   from Render's IP to the **VM's IP**. Keep the proxy on.
3. Wait for the Caddy certificate (see `docker compose -f deploy/oracle/docker-compose.yml logs caddy`
   for "certificate obtained"). Ask Cloudflare for the site and check the app
   in a private browser window.
4. Only when everything works: **delete the Render service** and the old
   deploy workflow. Until then Render is your instant rollback — flipping the
   DNS record back is the whole undo.

## Staying alive and safe

- **Idle reclamation**: Oracle reclaims always-free instances that sit at
  ~0% CPU/network for 7 days. A live site never hits this; do not use the
  VM as a parked idle box.
- **Patching**: `bootstrap.sh` installs `unattended-upgrades`; reboot the VM
  after its monthly kernel updates (`sudo reboot` — compose restarts everything).
- **Backups**: the VM holds no data (Supabase owns the database) — the repo
  is the only state, so "rebuild" is always: new VM → bootstrap → `.env` → deploy.
