#!/bin/sh
# Wdrożenie nowej wersji: build lokalnie, przesłanie plików na VPS (tar przez SSH), restart gry.
# Użycie: deploy/deploy.sh deploy@adres-vps   (albo alias z ~/.ssh/config, np. commander-vps)
# Wymaga jednorazowej instalacji: sudo bash deploy/install-vps.sh na VPS.
# Użytkownik deploy ma zapis tylko do /opt/commander i może jedynie zrestartować grę (sudoers).
# Nowa wersja rozpakowuje się obok starej i zastępuje ją dopiero po pełnym przesłaniu.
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
