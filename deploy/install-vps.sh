#!/bin/bash
# Jednorazowa instalacja Commandera na VPS (Ubuntu 24.04+). Uruchom: sudo bash install-vps.sh
# Przeczytaj przed uruchomieniem. Skrypt można uruchomić ponownie, nie nadpisuje istniejących ustawień.
#
# Co robi:
#  - instaluje Node.js (>= 22.13), Caddy, rsync, sqlite3
#  - zakłada użytkowników: commander (uruchamia grę, bez logowania) i deploy (wgrywa nowe wersje przez SSH)
#  - deploy może bez hasła tylko: zrestartować grę i zarządzać zaproszeniami (nic więcej z sudo)
#  - konfiguruje Caddy (HTTPS) dla DOMAIN, usługę systemd, kopie zapasowe bazy
#  - w zaporze otwiera tylko 80/tcp, 443/tcp, 443/udp; Tailscale, SSH i reszta reguł bez zmian
set -euo pipefail

DOMAIN="commander.opiola.dev"
DEPLOY_KEY="${1:-}"   # opcjonalnie: publiczny klucz SSH (cała linia "ssh-ed25519 AAAA… komentarz") dla użytkownika deploy
HERE="$(cd "$(dirname "$0")" && pwd)"

[ "$(id -u)" = 0 ] || { echo "Uruchom przez sudo."; exit 1; }
for f in commander.service commander-invite commander.env.example; do
  [ -f "$HERE/$f" ] || { echo "Brak pliku $HERE/$f – skopiuj cały katalog deploy/."; exit 1; }
done
backup() { [ -e "$1" ] && cp -a "$1" "$1.bak-$(date +%Y%m%d-%H%M%S)" || true; }

echo "== 1/7 Pakiety"
apt-get update -q
apt-get install -y -q caddy rsync sqlite3 ca-certificates curl
node_ok() { command -v node >/dev/null && node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)'; }
if ! node_ok; then
  apt-get install -y -q nodejs || true
fi
if ! node_ok; then
  echo "Wersja Node z Ubuntu za stara – instaluję Node 22 z NodeSource"
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y -q nodejs
fi
node_ok || { echo "Nie udało się zainstalować Node >= 22.13"; exit 1; }
echo "Node $(node -v), $(caddy version | head -1)"

echo "== 2/7 Użytkownicy i katalogi"
id commander >/dev/null 2>&1 || useradd --system --home /var/lib/commander --shell /usr/sbin/nologin commander
id deploy >/dev/null 2>&1 || useradd --create-home --shell /bin/bash deploy
install -d -o commander -g commander -m 750 /var/lib/commander
install -d -o deploy -g deploy -m 755 /opt/commander
if [ -n "$DEPLOY_KEY" ]; then
  install -d -o deploy -g deploy -m 700 /home/deploy/.ssh
  touch /home/deploy/.ssh/authorized_keys
  grep -qxF "$DEPLOY_KEY" /home/deploy/.ssh/authorized_keys || echo "$DEPLOY_KEY" >> /home/deploy/.ssh/authorized_keys
  chown deploy:deploy /home/deploy/.ssh/authorized_keys; chmod 600 /home/deploy/.ssh/authorized_keys
  echo "Dodano klucz SSH dla użytkownika deploy."
fi

echo "== 3/7 Ustawienia gry (/etc/commander.env)"
if [ ! -f /etc/commander.env ]; then
  sed "s#https://commander.example.dev#https://$DOMAIN#" "$HERE/commander.env.example" > /etc/commander.env
  chmod 600 /etc/commander.env
else
  echo "Już istnieje – zostawiam bez zmian."
fi

echo "== 4/7 Usługa systemd i polecenie commander-invite"
install -m 644 "$HERE/commander.service" /etc/systemd/system/commander.service
install -m 755 "$HERE/commander-invite" /usr/local/bin/commander-invite
systemctl daemon-reload
systemctl enable commander >/dev/null
cat > /etc/sudoers.d/commander-deploy <<'EOF'
# deploy: tylko restart gry, sprawdzenie stanu i zaproszenia – nic więcej
deploy ALL=(root) NOPASSWD: /usr/bin/systemctl restart commander, /usr/bin/systemctl is-active commander, /usr/local/bin/commander-invite *
EOF
chmod 440 /etc/sudoers.d/commander-deploy
visudo -cf /etc/sudoers.d/commander-deploy >/dev/null

echo "== 5/7 Caddy (HTTPS dla $DOMAIN)"
if ! grep -q "^$DOMAIN" /etc/caddy/Caddyfile 2>/dev/null; then
  backup /etc/caddy/Caddyfile
  if grep -qE '^:80' /etc/caddy/Caddyfile 2>/dev/null; then
    : > /etc/caddy/Caddyfile   # domyślny plik z instalacji (strona powitalna na :80) – zastępuję
  fi
  cat >> /etc/caddy/Caddyfile <<EOF

$DOMAIN {
	encode zstd gzip
	reverse_proxy 127.0.0.1:8090
	header Strict-Transport-Security "max-age=31536000"
}
EOF
fi
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
systemctl enable caddy >/dev/null
systemctl reload caddy || systemctl restart caddy

echo "== 6/7 Zapora: 80/tcp, 443/tcp, 443/udp"
ufw allow 80/tcp comment 'caddy http (certyfikat, przekierowanie)'
ufw allow 443/tcp comment 'caddy https'
ufw allow 443/udp comment 'caddy http3'

echo "== 7/7 Kopia zapasowa bazy (codziennie 3:15, 7 dni wstecz)"
echo '15 3 * * * commander [ -f /var/lib/commander/commander.db ] && sqlite3 /var/lib/commander/commander.db ".backup /var/lib/commander/backup-$(date +\%u).db"' > /etc/cron.d/commander-backup

echo
echo "Gotowe. Następny krok: wgrać grę (deploy/deploy.sh deploy@<adres>), potem: sudo systemctl start commander"
echo "Zaproszenie: sudo commander-invite new \"Dmitry\" 30"
