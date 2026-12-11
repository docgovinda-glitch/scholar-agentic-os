#!/usr/bin/env bash
# Build and (re)start the app on the Oracle VM. Run from anywhere; it locates
# the repo checkout, rebuilds the image and waits for /api/health to go green.
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/scholar-agentic-os}"
cd "$APP_DIR"

if [ ! -f .env ]; then
  echo "No .env in $APP_DIR. Copy .env.example and fill it in first." >&2
  exit 1
fi

GIT_COMMIT="$(git rev-parse --short HEAD)"
export GIT_COMMIT

docker compose --env-file .env -f deploy/oracle/docker-compose.yml build
docker compose --env-file .env -f deploy/oracle/docker-compose.yml up -d

echo "Waiting for health check..."
for i in $(seq 1 60); do
  if curl -fsS http://127.0.0.1:3000/api/health >/dev/null 2>&1; then
    echo "Healthy after ${i}0s. Commit $GIT_COMMIT is live."
    docker compose -f deploy/oracle/docker-compose.yml ps
    exit 0
  fi
  sleep 10
done

echo "App did not become healthy within 10 minutes. Logs:" >&2
docker compose -f deploy/oracle/docker-compose.yml logs --tail 100 app >&2
exit 1
