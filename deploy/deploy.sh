#!/bin/sh
# Deploy a new version: build locally, send the files to the VPS (tar over SSH), restart the game.
# Usage: deploy/deploy.sh deploy@vps-address   (or an alias from ~/.ssh/config, e.g. commander-vps)
# Wymaga jednorazowej instalacji: sudo bash deploy/install-vps.sh na VPS.
# The deploy user can write only to /opt/commander and can only restart the game (sudoers).
# The new version is unpacked next to the old one and replaces it only after the transfer is complete.
set -eu
TARGET="${1:?Podaj cel, np. deploy/deploy.sh commander-vps}"
cd "$(dirname "$0")/.."
npm run build
tar czf - dist dist-server server.mjs | ssh "$TARGET" '
  set -e; cd /opt/commander
  rm -rf .new .old; mkdir .new .old
  tar xzf - -C .new
  for x in dist dist-server server.mjs; do [ -e "$x" ] && mv "$x" .old/; mv ".new/$x" .; done
  rm -rf .new .old
  sudo /usr/bin/systemctl restart commander && sleep 2 && sudo /usr/bin/systemctl is-active commander'
echo "Wdrożono na $TARGET"
