# Commander

A turn-based strategy game for the browser: run a country's economy, invest in science, hire commanders
and wage war on a procedurally generated map. Play against the computer or with friends online,
on a desktop or a phone.

**Live:** <https://commander.opiola.dev> (private preview: registration by invitation only)

Commander is a fan-made browser version of the Windows game **“General” (General 4.6)**. See
[Credits](#credits): it is published with the permission of the original author.

![Yearly report and the operations map](docs/screenshots/report-and-map.png)

## Features

- Single-player games against computer opponents with three difficulty levels
- Online games: invite friends, everyone plays their turn at the same time, the server resolves the year
- Economy (population, harvest, wages, grain trade), six sciences, commanders with skills and battle orders
- Procedurally generated maps from 5 to 80 countries; yearly reports with battle logs; end-of-game summary
- Accounts with a profile and statistics; games are stored on the server and can be continued on any device
- Installable as a PWA; layouts for phone, tablet and desktop
- Polish and English, chosen from the browser's language or switched in the game

## Screenshots

| Army: attack plan with a battle forecast | Science: six research fields |
|---|---|
| ![Army tab with an attack plan and the chance of victory](docs/screenshots/army-forecast.png) | ![Science tab with research progress](docs/screenshots/science.png) |

| Phone: operations map | Phone: army |
|---|---|
| <img src="docs/screenshots/phone-map.png" alt="Operations map on a phone" width="295"> | <img src="docs/screenshots/phone-army.png" alt="Army tab on a phone" width="295"> |

The map shows only your country and its neighbours; the rest stays dark until you border it.

## Architecture

```
src/engine/   game rules – pure TypeScript, no DOM, deterministic (seeded RNG)
src/ui/       browser client – plain DOM, no UI framework
src/i18n/     translations – typed Polish/English dictionaries shared by client and server
server/       HTTP API + static files – Node 22, built-in node:sqlite
tests/        Vitest: formulas, map generation, long simulations
deploy/       Caddy, systemd unit, VPS installer, deploy script
```

- **One engine, two places.** The same engine module runs on the server, which is authoritative for every
  game, and in the browser, which uses it for instant previews of your orders. esbuild bundles it into the
  server; Vite bundles it into the client. Battle forecasts run on the server, because they need the full
  state of the game.
- **Deterministic.** All randomness comes from a seeded linear congruential generator, so a game state plus
  the players' commands always produce the same year. The tests rely on this.
- **No peeking.** The server sends each player only what their country's intelligence would show: other
  countries' money, armies and commanders never reach the browser while the game is running.
- **Small surface.** No runtime dependencies on the server (Node's built-in `node:sqlite` and `node:http`),
  no framework in the client. Sessions use HttpOnly cookies, passwords are hashed with scrypt, and logins
  are rate-limited.

## Running locally

Requires Node.js 22 or newer.

```sh
npm ci
npm run build              # typecheck, client (dist/) and server (dist-server/)
node server.mjs 8090 127.0.0.1
```

Open <http://127.0.0.1:8090>. The database is created in `data/commander.db`.
Environment variables (registration mode, reverse proxy, debug panel, …) are documented at the top of
[`server/main.ts`](server/main.ts).

## Tests

```sh
npm run typecheck
npm test                   # unit tests and long simulations (Vitest)
```

`scripts/` contains end-to-end checks that drive real browsers with Playwright against a running server
(`scripts/e2e-online.mjs`, `scripts/api-test.mjs`).

## Deployment

Production runs on a small VPS: Caddy (automatic HTTPS) → Node service under systemd → SQLite, with a daily
backup of the database. Every merge to `main` is tested again and deployed by GitHub Actions
([`deploy.yml`](.github/workflows/deploy.yml)); the runner reaches the server over a private Tailscale network,
and SSH is not exposed to the internet. Manual installation steps are in [`deploy/`](deploy/).

## Credits

Commander re-creates the rules, formulas and algorithms of the game **“General” (General 4.6)**.
The code is written from scratch; it contains no files, graphics or texts of the original game.
A few parts that could not be reproduced exactly are filled in with assumptions, and the computer
difficulty levels are an addition of this version.

Authors of the original game, the studio NewGame Software, as listed in its help:

- Dmitry Gusarov: idea and first versions
- Anton Chivchalov: texts
- Natalia Beletskaya: English translation
- Alexander Kozlov: versions up to 4.5h
- Maxim Shalumov: General Online server
- Dmitry M. aka Soub: version 4.6

Website of the original game: <http://akasoft.genliga.ru/>.
Download it for Windows: <https://soub.itch.io/general-46>.

This browser version is published with the permission of the author of General 4.6. Thank you!

## Author

Damian Opiola: <https://opiola.dev>

## License

The code of this repository is licensed under the [PolyForm Noncommercial License 1.0.0](LICENSE):
you may read, run, modify and share it for any noncommercial purpose. The rules and design of the game
belong to the authors of the original game “General”.

Fonts in `public/fonts/` are licensed under the SIL Open Font License (see the files next to them).
