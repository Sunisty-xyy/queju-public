import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const artRoot = path.join(projectRoot, 'assets', 'art');
const manifestPath = path.join(artRoot, 'docs', 'asset-manifest.json');

const categories = {
  avatars: '座次徽章',
  backgrounds: '背景',
  center: '桌心',
  docs: '文档',
  effects: '特效',
  preview: '预览',
  shaders: '着色器',
  tables: '可选牌桌',
  tiles: '牌面',
  ui: '界面',
};

function walk(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const absolute = path.join(directory, entry.name);
    return entry.isDirectory() ? walk(absolute) : [absolute];
  });
}

function pngSize(buffer) {
  if (buffer.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return null;
  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
  };
}

function jpegSize(buffer) {
  if (buffer[0] !== 0xff || buffer[1] !== 0xd8) return null;
  let offset = 2;
  while (offset < buffer.length - 8) {
    if (buffer[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = buffer[offset + 1];
    const length = buffer.readUInt16BE(offset + 2);
    if (marker >= 0xc0 && marker <= 0xc3) {
      return {
        width: buffer.readUInt16BE(offset + 7),
        height: buffer.readUInt16BE(offset + 5),
      };
    }
    offset += Math.max(length + 2, 2);
  }
  return null;
}

function webpSize(buffer) {
  if (buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WEBP') {
    return null;
  }
  const chunk = buffer.toString('ascii', 12, 16);
  if (chunk === 'VP8X' && buffer.length >= 30) {
    return {
      width: 1 + buffer.readUIntLE(24, 3),
      height: 1 + buffer.readUIntLE(27, 3),
    };
  }
  if (chunk === 'VP8 ' && buffer.length >= 30) {
    return {
      width: buffer.readUInt16LE(26) & 0x3fff,
      height: buffer.readUInt16LE(28) & 0x3fff,
    };
  }
  if (chunk === 'VP8L' && buffer.length >= 25 && buffer[20] === 0x2f) {
    const bits = buffer.readUInt32LE(21);
    return {
      width: (bits & 0x3fff) + 1,
      height: ((bits >> 14) & 0x3fff) + 1,
    };
  }
  return null;
}

function metadataFor(absolute) {
  const buffer = fs.readFileSync(absolute);
  return pngSize(buffer) || jpegSize(buffer) || webpSize(buffer) || null;
}

const files = walk(artRoot)
  .filter((absolute) => absolute !== manifestPath)
  .map((absolute) => {
    const relative = path.relative(artRoot, absolute).replaceAll(path.sep, '/');
    const root = relative.split('/')[0];
    const category = categories[root] || '文档';
    const dimensions = metadataFor(absolute);
    return {
      path: relative,
      category,
      bytes: fs.statSync(absolute).size,
      ...(dimensions || {}),
    };
  })
  .sort((left, right) => left.path.localeCompare(right.path));

const manifest = {
  pack: 'riichi-mahjong-art',
  version: '2.4.0',
  generated: new Date().toISOString().slice(0, 10),
  count: files.length,
  totalBytes: files.reduce((total, file) => total + file.bytes, 0),
  files,
};

fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
console.log(`Rebuilt art manifest: ${files.length} files`);
