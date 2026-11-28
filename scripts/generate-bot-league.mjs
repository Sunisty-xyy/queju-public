import { availableParallelism } from 'node:os';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { gunzipSync, gzipSync } from 'node:zlib';

if (isMainThread) {
  const total = Number(process.argv[2] ?? 400);
  const bundle = 'bot-league-ab.json.gz';
  const existing = existsSync(bundle) ? JSON.parse(gunzipSync(readFileSync(bundle)).toString('utf8')) : [];
  if (!Number.isSafeInteger(total) || total < 4 || total % 4 || existing.length > total
    || existing.some((record, index) => record.matchNumber !== index + 1 || !record.completed || record.botPolicyVersion !== 4)) {
    throw new Error('Invalid bot league range or existing bundle');
  }
  if (existing.length === total) {
    console.log(`Already completed ${total}/${total}`);
    process.exit(0);
  }
  const start = existing.length + 1;
  console.log(`Retained ${existing.length} matches, generating ${start}-${total}`);
  mkdirSync('work', { recursive: true });
  const scratch = mkdtempSync(path.resolve('work', 'bot-league-'));
  const workers = Math.min(total - existing.length, 8, Math.max(2, availableParallelism() - 1));
  let complete = existing.length;
  const groups = await Promise.all(Array.from({ length: workers }, (_, offset) => new Promise((resolve, reject) => {
    const records = [];
    const worker = new Worker(new URL(import.meta.url), { workerData: { offset, workers, scratch, start, total } });
    worker.on('message', (record) => {
      records.push(record);
      complete += 1;
      if (complete % 5 === 0 || complete === total) console.log(`completed ${complete}/${total}`);
    });
    worker.on('error', reject);
    worker.on('exit', (code) => code === 0 ? resolve(records) : reject(new Error(`Simulation worker exited: ${code}`)));
  })));
  const records = [...existing, ...groups.flat()].sort((a, b) => a.matchNumber - b.matchNumber);
  if (records.length !== total) throw new Error('Incomplete bot league');
  const pending = path.join(scratch, bundle);
  writeFileSync(pending, gzipSync(JSON.stringify(records), { level: 1 }));
  renameSync(pending, bundle);
} else {
  const { scratch, offset, workers, start, total } = workerData;
  process.env.SITE_DATA_DIR = path.join(scratch, String(offset));
  const { simulateBotExhibition } = await import('../lib/riichi-engine.mjs');
  for (let matchNumber = start + offset; matchNumber <= total; matchNumber += workers) {
    const record = simulateBotExhibition({ matchNumber });
    record.matchTotal = total;
    const { completed, botPolicyVersion, players, rounds, ranking, replay } = record;
    if (!completed || !replay.rounds.length || ranking.length !== 4) throw new Error(`Invalid match ${matchNumber}`);
    parentPort.postMessage({ completed, botPolicyVersion, matchNumber, players, rounds, ranking,
      roundCount: replay.rounds.length, payload: gzipSync(JSON.stringify(record), { level: 4 }).toString('base64') });
  }
}
