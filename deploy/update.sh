#!/usr/bin/env bash
# Pull the latest pushed code onto the HMI PC, rebuild and restart.
#   sudo bash /opt/hmi/deploy/update.sh
# Keeps server/.env and server/data (users, recipes): neither is in git.
set -euo pipefail
cd /opt/hmi
git pull --ff-only
(cd web && npm ci --no-audit --no-fund && npm run build)
(cd server && npm ci --omit=dev --no-audit --no-fund)
systemctl restart hmi
echo "Updated to $(git log -1 --format='%h %s'). The kiosk reconnects by itself."
