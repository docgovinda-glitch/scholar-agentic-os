#!/usr/bin/env bash
# One-time bootstrap for an Oracle Cloud always-free VM (Ubuntu 22.04/24.04,
# user "ubuntu"). Run as that user:
#
#   sudo bash deploy/oracle/bootstrap.sh
#
# What it does — and deliberately does NOT do:
#   * installs Docker Engine + the compose plugin (from get.docker.com)
#   * opens the host firewall (ufw) for SSH/HTTP/HTTPS only
#   * adds 2 GB of swap (the A1 micro images ship with none)
#   * creates the repo-root .env from .env.example if it is not there yet
#   * installs unattended-upgrades so the OS patches itself
#
# It does NOT start the app: fill in .env first (the values are in your Render
# dashboard + docs/DEPLOYMENT-ORACLE.md), then run:
#   docker compose --env-file .env -f deploy/oracle/docker-compose.yml up -d --build
#
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then echo "run with sudo (as the VM's ubuntu user)" >&2; exit 1; fi
if ! command -v docker >/dev/null 2>&1; then
  echo "==> installing Docker"
  curl -fsSL https://get.docker.com | sh
  usermod -aG docker "${SUDO_USER:-ubuntu}"
fi
systemctl enable --now docker

echo "==> host firewall (SSH/HTTP/HTTPS only)"
apt-get update -qq
DEBIAN_FRONTEND=noninteractive apt-get install -y -qq ufw unattended-upgrades >/dev/null
ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp   # HTTP/3
ufw --force enable

echo "==> 2 GB swapfile"
if [ ! -f /swapfile ]; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile >/dev/null
  swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

echo "==> .env skeleton"
REPO_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
if [ ! -f "$REPO_DIR/.env" ]; then
  cp "$REPO_DIR/.env.example" "$REPO_DIR/.env"
  chmod 600 "$REPO_DIR/.env"
  echo "    created $REPO_DIR/.env — fill it in before starting the app"
else
  echo "    $REPO_DIR/.env already exists, left untouched"
fi

echo "==> done. Next:"
echo "    1. fill in $REPO_DIR/.env"
echo "    2. docker compose --env-file .env -f deploy/oracle/docker-compose.yml up -d --build"
echo "    3. (new login needed for docker group membership: ssh back in)"
