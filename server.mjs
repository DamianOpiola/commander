// Entry point used by the systemd service: starts the bundled server (dist-server/server.mjs).
// Build it with `npm run build` (esbuild bundles server/main.ts together with the game engine).
// Usage: node server.mjs [port] [host]   env: COMMANDER_DB=<path to sqlite file>
await import('./dist-server/server.mjs');
