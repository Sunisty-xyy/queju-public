import { copyFile, cp, mkdir, readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const standaloneRoot = path.join(projectRoot, '.next', 'standalone');

async function ensureDirectory(target) {
  try {
    const info = await stat(target);
    if (!info.isDirectory()) throw new Error(`${target} is not a directory`);
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
    await mkdir(target, { recursive: true });
  }
}

async function replaceDirectory(source, target) {
  await stat(source);
  await rm(target, { recursive: true, force: true });
  await ensureDirectory(path.dirname(target));
  await cp(source, target, { recursive: true, force: true });
}

async function walkFiles(directory) {
  const found = [];
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error?.code === 'ENOENT') return found;
    throw error;
  }
  for (const entry of entries) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      found.push(...(await walkFiles(full)));
    } else if (entry.isFile()) {
      found.push(full);
    }
  }
  return found;
}

// The UI asset editor uploads into public/assets/art/ui. A build mirrors the
// root assets tree over public, so anything uploaded after the previous build
// would be lost. Pull newer public UI files back into the root tree first.
async function pullBackUiAssets() {
  const sourceRoot = path.join(projectRoot, 'public', 'assets', 'art', 'ui');
  const targetRoot = path.join(projectRoot, 'assets', 'art', 'ui');
  const files = await walkFiles(sourceRoot);
  let copied = 0;
  for (const file of files) {
    const relative = path.relative(sourceRoot, file);
    // The manifest is generated from the root art tree during every build.
    // Pulling the previous public copy back here would immediately overwrite
    // its content hash and make code-only deployments invalidate every asset.
    if (relative === 'ui-manifest.json') continue;
    const target = path.join(targetRoot, relative);
    let targetInfo = null;
    try {
      targetInfo = await stat(target);
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
    const sourceInfo = await stat(file);
    const isNewer =
      !targetInfo ||
      sourceInfo.size !== targetInfo.size ||
      sourceInfo.mtimeMs > targetInfo.mtimeMs + 1;
    if (!isNewer) continue;
    await mkdir(path.dirname(target), { recursive: true });
    await copyFile(file, target);
    copied += 1;
  }
  if (copied > 0) {
    console.log(`Pulled ${copied} updated UI asset(s) from public back to assets.`);
  }
}

async function syncBrowserAssets() {
  const publicRoot = path.join(projectRoot, 'public');
  for (const file of ['app.js', 'rules.js', 'styles.css', 'favicon.ico', 'manifest.webmanifest']) {
    await copyFile(path.join(projectRoot, file), path.join(publicRoot, file));
  }
  await copyFile(path.join(projectRoot, 'index.html'), path.join(publicRoot, 'game.html'));
  const publicLibRoot = path.join(publicRoot, 'lib');
  await ensureDirectory(publicLibRoot);
  for (const file of [
    'table-layout.mjs',
    'table-geometry.mjs',
    'table-camera.mjs',
    'bot-exhibition-policy.mjs',
    'rules.js',
  ]) {
    await copyFile(path.join(projectRoot, 'lib', file), path.join(publicLibRoot, file));
  }
  // Mirror the whole art tree so new backgrounds, icons and table art cannot be
  // left behind by a standalone build that only copied a fixed icon list.
  await pullBackUiAssets();
  await replaceDirectory(path.join(projectRoot, 'assets'), path.join(publicRoot, 'assets'));
}

await ensureDirectory(standaloneRoot);
await copyFile(path.join(projectRoot, 'bot-league-ab.json.gz'), path.join(standaloneRoot, 'bot-league-ab.json.gz'));
await syncBrowserAssets();
await replaceDirectory(path.join(projectRoot, 'public'), path.join(standaloneRoot, 'public'));
await replaceDirectory(path.join(projectRoot, '.next', 'static'), path.join(standaloneRoot, '.next', 'static'));

console.log('Prepared standalone runtime assets.');
