// Post-build: stamp the service worker cache name with a build id (forces clients to pick up the new version).
import fs from 'node:fs';
import path from 'node:path';

const dist = path.resolve('dist');
const build = Date.now().toString(36);
const swPath = path.join(dist, 'sw.js');
fs.writeFileSync(swPath, fs.readFileSync(swPath, 'utf8').replace('__BUILD__', build));

console.log(`postbuild: sw cache commander-${build}`);
