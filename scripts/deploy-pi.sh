#!/bin/bash
# Push the working tree to the test Raspberry Pi and restart the service.
# Leaves the Pi's .env, database, uploads and reports untouched.
# Override the target with DEPLOY_HOST=user@host.
set -euo pipefail

HOST="${DEPLOY_HOST:-pcm@pcm-checkout.local}"
DEST=/opt/equipment-checkout
cd "$(dirname "$0")/.."

rsync -az --delete --rsync-path="sudo rsync" \
  --exclude node_modules --exclude .git --exclude .env \
  --exclude 'db/*.sqlite3*' --exclude 'db/backup-*' \
  --exclude public/uploads --exclude reports --exclude docs \
  --exclude '*.xlsx' --exclude .DS_Store --exclude scripts \
  ./ "$HOST:$DEST/"

ssh "$HOST" "set -e
  sudo chown -R checkout:checkout $DEST
  cd $DEST
  sudo -u checkout npm install --omit=dev --no-audit --no-fund
  sudo systemctl restart equipment-checkout
  sleep 3
  systemctl is-active equipment-checkout"
echo "Deployed to $HOST"
