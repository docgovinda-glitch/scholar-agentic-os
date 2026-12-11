#!/usr/bin/env bash
# Oracle Cloud Always Free bootstrap. Run once on a fresh Ubuntu 22.04/24.04
# A1 Flex VM as the ubuntu user (or paste as cloud-init user-data via
# cloud-init.yaml). Idempotent: safe to re-run.
set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/docgovinda-glitch/scholar-agentic-os.git}"
APP_DIR="${APP_DIR:-/opt/scholar-agentic-os}"

echo "== Docker =="
if ! command -v docker >/dev/null 2>&1; then
  sudo apt-get update
  sudo apt-get install -y ca-certificates curl gnupg
  sudo install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg
  sudo chmod a+r /etc/apt/keyrings/docker.gpg
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu $(lsb_release -cs) stable" \
    | sudo tee /etc/apt/sources.list.d/docker.list >/dev/null
  sudo apt-get update
  sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
sudo usermod -aG docker "$USER"

echo "== Firewall =="
sudo apt-get install -y ufw
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw --force enable

echo "== App checkout =="
if [ ! -d "$APP_DIR" ]; then
  sudo mkdir -p "$APP_DIR"
  sudo chown "$USER" "$APP_DIR"
  git clone "$REPO_URL" "$APP_DIR"
fi
cd "$APP_DIR"
git pull --ff-only

if [ ! -f .env ]; then
  cp .env.example .env
  echo ""
  echo "!! Fill in $APP_DIR/.env (Supabase keys, secrets, APP_DOMAIN, ACME_EMAIL), then run:"
  echo "!!   $APP_DIR/deploy/oracle/deploy.sh"
  echo "!! The app is NOT started yet."
  exit 0
fi

echo "== Starting =="
exec "$APP_DIR/deploy/oracle/deploy.sh"
