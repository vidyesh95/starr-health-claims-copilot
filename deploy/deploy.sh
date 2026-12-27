#!/usr/bin/env bash
# Ships the committed HEAD to the server and rebuilds there. Usage: DEPLOY_HOST=ubuntu@host deploy/deploy.sh
set -euo pipefail
cd "$(dirname "$0")/.."
: "${DEPLOY_HOST:?set DEPLOY_HOST}"
key="${DEPLOY_KEY:-$HOME/.ssh/starr_claims_ed25519}"
remote() { ssh -i "$key" -o BatchMode=yes "$DEPLOY_HOST" "$@"; }
# A fresh source tree each time, so deleted files do not linger; .env stays in place.
git archive HEAD | remote 'set -e; mkdir -p /opt/starr/src.new; tar x -C /opt/starr/src.new; cd /opt/starr; rm -rf src.old; [ ! -d src ] || mv src src.old; mv src.new src; ln -s ../.env src/.env'
remote 'cd /opt/starr/src && docker compose up -d --build --remove-orphans > ../deploy.log 2>&1 || { tail -40 ../deploy.log; exit 1; }; docker compose ps --format "{{.Service}} {{.Status}}"'
