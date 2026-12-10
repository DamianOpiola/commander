# Wdrożenie Commandera na VPS

Docelowo: `https://commander.<twoja-domena>` na VPS z Ubuntu lub Debianem. Caddy daje HTTPS,
gra działa jako usługa systemd, baza SQLite leży w `/var/lib/commander`.
Przed publicznym startem konta zakłada się **tylko z zaproszeniem**, a strona ma `noindex`.

## 1. DNS
U rejestratora domeny dodaj rekord `A` (i `AAAA`, jeśli VPS ma IPv6):
`commander` → adres IP VPS-a. Sprawdź: `dig +short commander.twoja-domena`.

## 2. Instalacja na VPS (raz)
```sh
# Node 22 LTS (wymagany ≥ 22.13, wbudowany node:sqlite bez flag) i Caddy
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo bash -
sudo apt install -y nodejs caddy rsync
node -v

# użytkownik usługi i katalogi
sudo useradd --system --home /var/lib/commander --shell /usr/sbin/nologin commander
sudo install -d -o commander -g commander -m 750 /var/lib/commander
sudo install -d -m 755 /opt/commander
```

Skopiuj pliki z `deploy/` na VPS (np. `scp deploy/* user@vps:/tmp/`) i rozłóż je:
```sh
sudo install -m 600 /tmp/commander.env.example /etc/commander.env   # potem popraw domenę w środku
sudo install -m 644 /tmp/commander.service /etc/systemd/system/commander.service
sudo install -m 755 /tmp/commander-invite /usr/local/bin/commander-invite
sudo install -m 644 /tmp/Caddyfile /etc/caddy/Caddyfile              # popraw domenę w środku
```

Zapora: otwarte tylko 22, 80 i 443. Port gry 8090 słucha wyłącznie na 127.0.0.1.
```sh
sudo ufw allow OpenSSH && sudo ufw allow 80,443/tcp && sudo ufw enable
```

## 3. Pierwsze wdrożenie
Na swojej maszynie, w katalogu `game/`:
```sh
deploy/deploy.sh user@adres-vps
```
Potem na VPS:
```sh
sudo systemctl enable --now commander
sudo systemctl reload caddy
curl -sI https://commander.twoja-domena | head -5   # oczekiwane: HTTP/2 200 i x-robots-tag: noindex
```
Każda kolejna wersja to znowu `deploy/deploy.sh user@adres-vps`. Baza zostaje nietknięta.

## 4. Zaproszenie dla autora
```sh
sudo commander-invite new "Dmitry" 30
```
Wypisze link `https://…/#zaproszenie=<kod>`. Jest jednorazowy i ważny 30 dni. Autor otwiera link,
wybiera nick i **własne** hasło. Kod jest zapisany w bazie tylko jako skrót SHA-256, a po użyciu przestaje działać.
- `sudo commander-invite list` pokazuje, czy zaproszenie zostało użyte i przez kogo.
- `sudo commander-invite revoke <id>` cofa niewykorzystane zaproszenie.

Swoje konto zakładasz tak samo: `sudo commander-invite new "ja" 1`.

## 5. Publiczny start
W `/etc/commander.env` ustaw `COMMANDER_REGISTRATION=open`, usuń linię `COMMANDER_NOINDEX=1`, a potem:
```sh
sudo systemctl restart commander
```
Adres i konta (także autora) zostają bez zmian.

## 6. Kopia zapasowa bazy
```sh
sudo apt install -y sqlite3
echo '15 3 * * * commander sqlite3 /var/lib/commander/commander.db ".backup /var/lib/commander/backup-$(date +\%u).db"' | sudo tee /etc/cron.d/commander-backup
```
Robi 7 rotowanych kopii (po jednej na dzień tygodnia). Warto je też kopiować poza VPS.

## Diagnostyka
- logi: `journalctl -u commander -f`, `journalctl -u caddy -f`
- stan: `systemctl status commander caddy`
