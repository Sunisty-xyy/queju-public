import { copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicRoot = path.join(root, 'public');
const publicLib = path.join(publicRoot, 'lib');

await mkdir(publicLib, { recursive: true });

for (const file of ['app.js', 'styles.css', 'rules.js', 'favicon.ico', 'manifest.webmanifest']) {
  await copyFile(path.join(root, file), path.join(publicRoot, file));
}
await copyFile(path.join(root, 'index.html'), path.join(publicRoot, 'game.html'));

for (const file of [
  'table-layout.mjs',
  'table-geometry.mjs',
  'table-camera.mjs',
  'bot-exhibition-policy.mjs',
  'rules.js',
]) {
  await copyFile(path.join(root, 'lib', file), path.join(publicLib, file));
}

console.log('public runtime synchronized');
