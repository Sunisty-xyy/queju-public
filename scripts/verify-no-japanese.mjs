import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const skipDirectories = new Set(['.next', 'node_modules', 'data', 'assets', 'work', '.git']);
const checkedExtensions = new Set([
  '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx',
  '.html', '.htm', '.css', '.json', '.webmanifest', '.md',
]);
const japanesePattern = /[\u3040-\u30ff\u6e80]/;
const failures = [];

function inspect(filePath) {
  const extension = path.extname(filePath).toLowerCase();
  if (!checkedExtensions.has(extension)) return;
  const source = fs.readFileSync(filePath, 'utf8');
  const lines = source.split(/\r?\n/);
  lines.forEach((line, index) => {
    const match = line.match(japanesePattern);
    if (!match) return;
    failures.push({
      file: path.relative(root, filePath).replaceAll('\\', '/'),
      line: index + 1,
      glyph: match[0],
      text: line.trim().slice(0, 120),
    });
  });
}

function walk(directory) {
  if (!fs.existsSync(directory)) return;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (skipDirectories.has(entry.name)) continue;
      walk(path.join(directory, entry.name));
      continue;
    }
    if (entry.name.endsWith('.bak')) continue;
    inspect(path.join(directory, entry.name));
  }
}

for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
  if (entry.isDirectory()) {
    if (skipDirectories.has(entry.name)) continue;
    walk(path.join(root, entry.name));
  } else if (!entry.name.endsWith('.bak')) {
    inspect(path.join(root, entry.name));
  }
}

if (failures.length > 0) {
  console.error('发现日文字符，构建已终止：');
  for (const failure of failures.slice(0, 30)) {
    console.error(`  ${failure.file}:${failure.line}  ${failure.glyph}  ${failure.text}`);
  }
  if (failures.length > 30) console.error(`  另有 ${failures.length - 30} 处未显示`);
  process.exit(1);
}

console.log('no-japanese-check: ok');
