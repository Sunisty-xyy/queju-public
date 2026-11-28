import { createHash } from 'node:crypto';
import { readdir, readFile, stat, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const uiRoot = path.join(projectRoot, 'assets', 'art', 'ui');
const output = path.join(uiRoot, 'ui-manifest.json');
const allowed = new Set(['.png', '.webp', '.jpg', '.jpeg', '.avif', '.gif']);

async function walk(directory) {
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
      found.push(...(await walk(full)));
    } else if (entry.isFile() && allowed.has(path.extname(entry.name).toLowerCase())) {
      found.push(path.relative(projectRoot, full).split(path.sep).join('/'));
    }
  }
  return found;
}

const files = (await walk(uiRoot)).sort();
const digest = createHash('sha256');
for (const file of files) {
  digest.update(file);
  digest.update(await readFile(path.join(projectRoot, file)));
}
const payload = {
  version: digest.digest('hex').slice(0, 20),
  count: files.length,
  files,
};
await mkdir(path.dirname(output), { recursive: true });
await writeFile(output, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');

const size = (await stat(output)).size;
console.log(`ui-manifest: ${files.length} asset(s), ${size} bytes`);
