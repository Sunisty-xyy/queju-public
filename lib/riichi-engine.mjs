import crypto from 'node:crypto';
import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { gunzipSync, gzipSync } from 'node:zlib';
import { EXHIBITION_STYLES, chooseExhibitionCall, chooseExhibitionDiscard } from './bot-exhibition-policy.mjs';
import { PLACEMENT_BOT, choosePlacementCall, choosePlacementDiscard } from './placement-policy.mjs';
import {
  AI_COMPANION_PROFILE,
  aiCompanionMemoryAfterRound,
  chooseAiCompanionCall,
  chooseAiCompanionDiscard,
  DEFAULT_AI_WEIGHTS,
  normalizeWeights,
} from './ai-companion-policy.mjs';
import { summarizeBotLeague } from './bot-league-statistics.mjs';
import {
  awardFinalSticks,
  countsOf,
  createWall,
  dealerKeepsAfterDraw,
  analyzeHand,
  isHonor,
  isTenpai,
  recommendDiscards,
  scoreHand,
  sortTiles,
  tileName,
  TILE_COUNT,
} from './rules.js';

const LIB_DIR = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.SITE_DATA_DIR || path.join(LIB_DIR, '..', 'data');
const BOT_LEAGUE_TOTAL = 400;
const BOT_LEAGUE_VERSION = 'bot-league-v4-ab';
const BOT_LEAGUE_BUNDLE = 'bot-league-ab.json.gz';
const DECISION_TIMEOUT_MS = 15_000;
const RESULT_AUTO_CLOSE_MS = 30_000;
const MATCH_RESULT_AUTO_RETURN_MS = 30_000;
const AUTO_ROOM_DESTROY_MS = 30_000;
const CALL_ANNOUNCEMENT_DURATION_MS = 3_300;
const PLAYER_OFFLINE_AFTER_MS = Math.min(120_000, Math.max(1_000,
  Number(process.env.RIICHI_PRESENCE_TIMEOUT_MS) || 15_000));
const HISTORY_RESET_KEY = 'room-history-clear-2026-11-21-v2';
const MATCHMAKING_TIMEOUT_MS = Math.min(30_000, Math.max(500,
  Number(process.env.RIICHI_MATCHMAKING_TIMEOUT_MS) || 30_000));
const BOT_ACTION_DELAY_MS = 2_000;
const BOT_THINK_MS = BOT_ACTION_DELAY_MS;
const BOT_CLAIM_MS = BOT_ACTION_DELAY_MS;
const COMPANION_ACTION_DELAY_MS = 700;
const MAX_KANS = 4;
// Keep replay persistence within a dedicated budget. The current dynamic
// release is about 156 MiB below the 500 MiB package ceiling, leaving roughly
// 344 MiB. A 128 MiB SQLite budget uses about 37% of that headroom.
const REPLAY_STORAGE_QUOTA_BYTES = Math.min(
  450 * 1024 * 1024,
  Math.max(16 * 1024 * 1024,
    Number(process.env.RIICHI_REPLAY_QUOTA_BYTES) || 128 * 1024 * 1024),
);
const REPLAY_ARCHIVE_MAX_BYTES = Math.min(
  16 * 1024 * 1024,
  Math.max(512 * 1024,
    Number(process.env.RIICHI_REPLAY_ARCHIVE_MAX_BYTES) || 4 * 1024 * 1024),
);
const REPLAY_DELIVERY_RETRY_MS = Math.min(
  60_000,
  Math.max(10_000, Number(process.env.RIICHI_REPLAY_RETRY_MS) || 10_000),
);
const REPLAY_DELIVERY_ALERT_AFTER_MS = Math.min(
  300_000,
  Math.max(10_000, Number(process.env.RIICHI_REPLAY_ALERT_AFTER_MS) || 10_000),
);
const REPLAY_ARCHIVE_ACK_GRACE_MS = 10 * 60_000;
const REPLAY_ARCHIVE_MAX_AGE_MS = 24 * 60 * 60_000;
const REPLAY_ALERT_DIR = path.join(DATA_DIR, 'replay-delivery-alerts');
const WIND_LABELS = ['东', '南', '西', '北'];
const BOT_PROFILES = [
  { name: '月影', avatar: 'south' },
  { name: '白川', avatar: 'west' },
  { name: '青岚', avatar: 'north' },
];
const COMPANION_USER_ID = 'ai:aioa';
const COMPANION_NAME = 'AIOA';
const COMPANION_USER = { id: COMPANION_USER_ID, name: COMPANION_NAME };
// 离线训练得到的权重会写回这里，线上 AIOA 直接使用。
let aiCompanionWeights = normalizeWeights(DEFAULT_AI_WEIGHTS);

fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'riichi-online.db'));
db.exec(`
  CREATE TABLE IF NOT EXISTS room_state (
    room_id TEXT PRIMARY KEY,
    payload TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS room_records (
    user_id TEXT NOT NULL,
    room_id TEXT NOT NULL,
    record_key TEXT NOT NULL,
    payload TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, room_id, record_key)
  );
  CREATE INDEX IF NOT EXISTS room_records_user_updated
    ON room_records (user_id, updated_at DESC);
  CREATE TABLE IF NOT EXISTS replay_archives (
    record_key TEXT PRIMARY KEY,
    room_id TEXT NOT NULL,
    codec TEXT NOT NULL DEFAULT 'gzip',
    payload BLOB NOT NULL,
    raw_bytes INTEGER NOT NULL,
    compressed_bytes INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    cleanup_after INTEGER
  );
  CREATE INDEX IF NOT EXISTS replay_archives_cleanup
    ON replay_archives (cleanup_after);
  CREATE TABLE IF NOT EXISTS replay_deliveries (
    record_key TEXT NOT NULL,
    user_id TEXT NOT NULL,
    room_id TEXT NOT NULL,
    seat INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    attempts INTEGER NOT NULL DEFAULT 0,
    next_retry_at INTEGER NOT NULL,
    last_attempt_at INTEGER,
    delivered_at INTEGER,
    last_error TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (record_key, user_id)
  );
  CREATE INDEX IF NOT EXISTS replay_deliveries_user_status
    ON replay_deliveries (user_id, status, next_retry_at);
  CREATE TABLE IF NOT EXISTS replay_delivery_alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    record_key TEXT NOT NULL,
    user_id TEXT NOT NULL,
    room_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    message TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    resolved_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS replay_delivery_alerts_open
    ON replay_delivery_alerts (resolved_at, created_at);
  CREATE TABLE IF NOT EXISTS user_profiles (
    user_id TEXT PRIMARY KEY,
    display_name TEXT NOT NULL,
    avatar TEXT NOT NULL DEFAULT 'east',
    table_theme TEXT NOT NULL DEFAULT 'emerald_classic',
    center_theme TEXT NOT NULL DEFAULT 'green',
    rank_score INTEGER NOT NULL DEFAULT 0,
    matches INTEGER NOT NULL DEFAULT 0,
    firsts INTEGER NOT NULL DEFAULT 0,
    max_han INTEGER NOT NULL DEFAULT 0,
    max_yaku_json TEXT,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS matchmaking_queue (
    user_id TEXT PRIMARY KEY,
    display_name TEXT NOT NULL,
    enqueued_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS matchmaking_assignments (
    user_id TEXT PRIMARY KEY,
    room_id TEXT NOT NULL,
    matched_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS record_preferences (
    user_id TEXT NOT NULL,
    room_id TEXT NOT NULL,
    record_key TEXT NOT NULL,
    favorite INTEGER NOT NULL DEFAULT 0,
    deleted INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, room_id, record_key)
  );
  CREATE TABLE IF NOT EXISTS yakuman_records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    yaku_name TEXT NOT NULL,
    room_id TEXT NOT NULL,
    record_key TEXT NOT NULL,
    occurred_at INTEGER NOT NULL,
    han INTEGER NOT NULL,
    snapshot TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS yakuman_records_user_time
    ON yakuman_records (user_id, occurred_at DESC);
  CREATE TABLE IF NOT EXISTS friendships (
    owner_id TEXT NOT NULL,
    friend_id TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (owner_id, friend_id)
  );
  CREATE TABLE IF NOT EXISTS direct_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    from_user TEXT NOT NULL,
    to_user TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS direct_messages_conversation
    ON direct_messages (from_user, to_user, created_at DESC);
  CREATE TABLE IF NOT EXISTS leaderboard_daily (
    day_key TEXT NOT NULL,
    user_id TEXT NOT NULL,
    position INTEGER NOT NULL,
    display_name TEXT NOT NULL,
    rank_score INTEGER NOT NULL,
    matches INTEGER NOT NULL,
    firsts INTEGER NOT NULL,
    max_han INTEGER NOT NULL,
    PRIMARY KEY (day_key, user_id)
  );
  CREATE TABLE IF NOT EXISTS daily_player_stats (
    day_key TEXT NOT NULL,
    user_id TEXT NOT NULL,
    points_delta INTEGER NOT NULL DEFAULT 0,
    matches INTEGER NOT NULL DEFAULT 0,
    firsts INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (day_key, user_id)
  );
  CREATE INDEX IF NOT EXISTS daily_player_stats_board
    ON daily_player_stats (day_key, points_delta DESC, matches DESC, updated_at ASC);
  CREATE TABLE IF NOT EXISTS season_player_stats (
    season_key TEXT NOT NULL,
    user_id TEXT NOT NULL,
    points_delta INTEGER NOT NULL DEFAULT 0,
    matches INTEGER NOT NULL DEFAULT 0,
    firsts INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (season_key, user_id)
  );
  CREATE INDEX IF NOT EXISTS season_player_stats_board
    ON season_player_stats (season_key, points_delta DESC, matches DESC, updated_at ASC);
  CREATE TABLE IF NOT EXISTS solo_daily_player_stats (
    day_key TEXT NOT NULL,
    user_id TEXT NOT NULL,
    points_delta INTEGER NOT NULL DEFAULT 0,
    matches INTEGER NOT NULL DEFAULT 0,
    firsts INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (day_key, user_id)
  );
  CREATE INDEX IF NOT EXISTS solo_daily_player_stats_board
    ON solo_daily_player_stats (day_key, points_delta DESC, matches DESC, updated_at ASC);
  CREATE TABLE IF NOT EXISTS solo_season_player_stats (
    season_key TEXT NOT NULL,
    user_id TEXT NOT NULL,
    points_delta INTEGER NOT NULL DEFAULT 0,
    matches INTEGER NOT NULL DEFAULT 0,
    firsts INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (season_key, user_id)
  );
  CREATE INDEX IF NOT EXISTS solo_season_player_stats_board
    ON solo_season_player_stats (season_key, points_delta DESC, matches DESC, updated_at ASC);
  CREATE TABLE IF NOT EXISTS app_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS account_sessions (
    user_id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    issued_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL
  );
`);

function ensureUserProfileColumns() {
  const columns = db.prepare('PRAGMA table_info(user_profiles)').all();
  if (!columns.some((column) => column.name === 'avatar')) {
    db.exec("ALTER TABLE user_profiles ADD COLUMN avatar TEXT NOT NULL DEFAULT 'east'");
  }
  if (!columns.some((column) => column.name === 'table_theme')) {
    db.exec("ALTER TABLE user_profiles ADD COLUMN table_theme TEXT NOT NULL DEFAULT 'emerald_classic'");
  }
  if (!columns.some((column) => column.name === 'center_theme')) {
    db.exec("ALTER TABLE user_profiles ADD COLUMN center_theme TEXT NOT NULL DEFAULT 'green'");
  }
}

ensureUserProfileColumns();

function ensureReplayArchiveColumns() {
  const columns = db.prepare('PRAGMA table_info(replay_archives)').all();
  if (!columns.some((column) => column.name === 'content_hash')) {
    db.exec("ALTER TABLE replay_archives ADD COLUMN content_hash TEXT NOT NULL DEFAULT ''");
  }
}

ensureReplayArchiveColumns();

const issueSessionStatement = db.prepare(`
  INSERT INTO account_sessions (user_id, session_id, issued_at, last_seen_at)
  VALUES (?, ?, ?, ?)
  ON CONFLICT(user_id) DO UPDATE SET
    session_id = excluded.session_id,
    issued_at = excluded.issued_at,
    last_seen_at = excluded.last_seen_at
`);
const findSessionStatement = db.prepare(`
  SELECT session_id, issued_at, last_seen_at
  FROM account_sessions
  WHERE user_id = ?
`);
const touchSessionStatement = db.prepare(`
  UPDATE account_sessions
  SET last_seen_at = ?
  WHERE user_id = ? AND session_id = ?
`);

function issueAccountSession(user) {
  const userId = String(user?.id || '').trim();
  if (!userId) throw apiError(401, 'UNAUTHENTICATED', '请先登录后再进入联机对局。');
  const sessionId = crypto.randomBytes(32).toString('base64url');
  const issuedAt = Date.now();
  issueSessionStatement.run(userId, sessionId, issuedAt, issuedAt);
  return { sessionId, issuedAt };
}

function verifyAccountSession(userId, sessionId) {
  const normalizedUserId = String(userId || '').trim();
  const normalizedSessionId = String(sessionId || '').trim();
  if (!normalizedUserId || !normalizedSessionId) {
    return { valid: false, code: 'SESSION_REQUIRED' };
  }
  const row = findSessionStatement.get(normalizedUserId);
  if (!row) return { valid: false, code: 'SESSION_REQUIRED' };
  const expected = Buffer.from(String(row.session_id || ''), 'utf8');
  const actual = Buffer.from(normalizedSessionId, 'utf8');
  const valid = expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  if (!valid) return { valid: false, code: 'SESSION_REPLACED' };
  const now = Date.now();
  if (now - Number(row.last_seen_at || 0) >= 5_000) {
    touchSessionStatement.run(now, normalizedUserId, row.session_id);
  }
  return {
    valid: true,
    issuedAt: Number(row.issued_at || 0),
  };
}
// A yakuman collection keeps the winning shape, not a link into the replay
// archive. Clear identifiers written by older builds as the schema migrates.
db.prepare(`
  UPDATE yakuman_records
  SET room_id = '', record_key = ''
  WHERE room_id <> '' OR record_key <> ''
`).run();

// 游戏内只使用中文役满名，不保留任何日文名称映射。
// 规范化的口径是“中文标准役满白名单 + 累计役满”，其余历史数据一律归入
// 累计役满，因此无论旧库写入过什么字形，API 都不会再吐出非中文名称。
const COUNTED_YAKUMAN_NAME = '累计役满';
const STANDARD_YAKUMAN_NAMES = [
  '国士无双', '国士十三面', '四暗刻', '四暗刻单骑', '大三元',
  '小四喜', '大四喜', '字一色', '绿一色', '清老头',
  '九莲宝灯', '纯正九莲宝灯', '四杠子', '天和', '地和',
];
const STANDARD_YAKUMAN_SET = new Set(STANDARD_YAKUMAN_NAMES);
const KNOWN_YAKUMAN_NAMES = [COUNTED_YAKUMAN_NAME, ...STANDARD_YAKUMAN_NAMES];

function canonicalYakumanName(name) {
  const value = String(name || '').trim();
  if (!value) return '';
  return value === COUNTED_YAKUMAN_NAME || STANDARD_YAKUMAN_SET.has(value)
    ? value
    : COUNTED_YAKUMAN_NAME;
}

function groupedYakumanRows(rows = []) {
  const totals = new Map();
  for (const row of rows) {
    const name = canonicalYakumanName(row.yaku_name);
    if (!name) continue;
    totals.set(name, (totals.get(name) || 0) + Number(row.total || 0));
  }
  return [...totals].map(([yaku_name, total]) => ({ yaku_name, total }));
}

{
  // 从库中实际存在的未知役满名反向生成迁移清单，不硬编码任何日文字面量。
  // 新旧字形、遗漏变体都会在同一次启动迁移中收敛到中文名称。
  const placeholders = KNOWN_YAKUMAN_NAMES.map(() => '?').join(', ');
  const unknownNames = db.prepare(`
    SELECT DISTINCT yaku_name
    FROM yakuman_records
    WHERE yaku_name NOT IN (${placeholders})
  `).all(...KNOWN_YAKUMAN_NAMES).map((row) => row.yaku_name).filter(Boolean);
  db.prepare(`
    UPDATE yakuman_records
    SET yaku_name = ?
    WHERE yaku_name NOT IN (${placeholders})
  `).run(COUNTED_YAKUMAN_NAME, ...KNOWN_YAKUMAN_NAMES);
  for (const legacyName of unknownNames) {
    db.prepare(`
      UPDATE user_profiles
      SET max_yaku_json = replace(max_yaku_json, ?, ?)
      WHERE max_yaku_json LIKE ?
    `).run(legacyName, COUNTED_YAKUMAN_NAME, `%${legacyName}%`);
    db.prepare(`
      UPDATE room_records
      SET payload = replace(payload, ?, ?)
      WHERE payload LIKE ?
    `).run(legacyName, COUNTED_YAKUMAN_NAME, `%${legacyName}%`);
  }
}

function resetHistoricalMatchDataOnce() {
  const marker = db.prepare('SELECT value FROM app_meta WHERE key = ?').get(HISTORY_RESET_KEY);
  if (marker) return;
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(`
      DELETE FROM room_records;
      DELETE FROM replay_deliveries;
      DELETE FROM replay_delivery_alerts;
      DELETE FROM replay_archives;
      DELETE FROM record_preferences;
      DELETE FROM yakuman_records;
      DELETE FROM leaderboard_daily;
      DELETE FROM daily_player_stats;
      DELETE FROM season_player_stats;
      DELETE FROM solo_daily_player_stats;
      DELETE FROM solo_season_player_stats;
      DELETE FROM room_state;
      DELETE FROM matchmaking_assignments;
      DELETE FROM matchmaking_queue;
    `);
    db.prepare(`
      UPDATE user_profiles
      SET rank_score = 0,
          matches = 0,
          firsts = 0,
          max_han = 0,
          max_yaku_json = NULL,
          updated_at = ?
    `).run(Date.now());
    db.prepare(`
      DELETE FROM user_profiles
      WHERE user_id LIKE 'bot:%' OR user_id LIKE 'bot_%'
    `).run();
    db.prepare(`
      INSERT INTO app_meta (key, value) VALUES (?, ?)
    `).run(HISTORY_RESET_KEY, String(Date.now()));
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

resetHistoricalMatchDataOnce();

const rooms = new Map();
const clone = (value) => JSON.parse(JSON.stringify(value));
const now = () => Date.now();
const randomCode = () => String(crypto.randomInt(100000, 1000000));
const roomIdFor = () => `r_${crypto.randomBytes(10).toString('hex')}`;
const playerIdFor = (userId) => `p_${crypto.createHash('sha256').update(String(userId)).digest('hex').slice(0, 12)}`;
const rollDice = () => [crypto.randomInt(1, 7), crypto.randomInt(1, 7)];

function restoreRooms() {
  let rows = [];
  try {
    rows = db.prepare('SELECT payload FROM room_state').all();
  } catch {
    return;
  }
  const soloRoomIds = new Set(
    db.prepare('SELECT DISTINCT room_id FROM matchmaking_assignments').all()
      .map((row) => String(row.room_id || '')),
  );
  for (const row of rows) {
    try {
      const room = JSON.parse(row.payload);
      if (!room?.id || !Array.isArray(room.players)) continue;
      room.companionRoom = Boolean(room.companionRoom)
        || room.players.some((player) => player?.companion);
      if (room.matchSource !== 'solo' && room.matchSource !== 'companion') {
        room.matchSource = soloRoomIds.has(String(room.id))
          ? 'solo'
          : room.companionRoom ? 'companion' : 'room';
      }
      if (room.match && !room.match.matchSource) room.match.matchSource = room.matchSource;
      if (room.record) {
        const previousSource = room.record.matchSource;
        if (!previousSource) room.record.matchSource = room.matchSource;
        if (room.matchSource === 'solo' && previousSource !== 'solo') {
          db.prepare(`
            UPDATE room_records
            SET payload = ?
            WHERE room_id = ? AND record_key = ?
          `).run(
            JSON.stringify({ ...room.record, matchSource: 'solo' }),
            room.id,
            room.record.recordKey,
          );
        }
      }
      if (room.game && (!Array.isArray(room.game.dice) || room.game.dice.length !== 2)) {
        // Older room snapshots predate authoritative dice. Seed them once so a
        // process restart cannot fall back to the former round/honba formula.
        room.game.dice = rollDice();
      }
      rooms.set(room.id, room);
    } catch {
      // A single corrupt snapshot must not prevent the remaining rooms from loading.
    }
  }
}

function replayStorageStatus() {
  const row = db.prepare(`
    SELECT COUNT(*) AS archive_count,
           COALESCE(SUM(compressed_bytes), 0) AS used_bytes
    FROM replay_archives
  `).get();
  const usedBytes = Math.max(0, Number(row?.used_bytes) || 0);
  const remainingBytes = Math.max(0, REPLAY_STORAGE_QUOTA_BYTES - usedBytes);
  return {
    quotaBytes: REPLAY_STORAGE_QUOTA_BYTES,
    usedBytes,
    remainingBytes,
    archiveCount: Math.max(0, Number(row?.archive_count) || 0),
    percentUsed: REPLAY_STORAGE_QUOTA_BYTES
      ? Math.min(100, Math.round((usedBytes / REPLAY_STORAGE_QUOTA_BYTES) * 10_000) / 100)
      : 100,
    full: remainingBytes <= 0,
  };
}

function writeReplayAlertFile(entry) {
  try {
    fs.mkdirSync(REPLAY_ALERT_DIR, { recursive: true });
    fs.appendFileSync(
      path.join(REPLAY_ALERT_DIR, 'replay-delivery-failure.jsonl'),
      `${JSON.stringify(entry)}\n`,
      'utf8',
    );
  } catch (error) {
    console.error('[riichi-engine] failed to write replay alert file', error);
  }
}

function addReplayAlert({ recordKey, userId, roomId, kind, message }) {
  const existing = db.prepare(`
    SELECT id FROM replay_delivery_alerts
    WHERE record_key = ? AND user_id = ? AND kind = ? AND resolved_at IS NULL
    LIMIT 1
  `).get(recordKey, userId, kind);
  if (existing) return false;
  const at = now();
  db.prepare(`
    INSERT INTO replay_delivery_alerts
      (record_key, user_id, room_id, kind, message, created_at, resolved_at)
    VALUES (?, ?, ?, ?, ?, ?, NULL)
  `).run(recordKey, userId, roomId, kind, message, at);
  writeReplayAlertFile({
    at,
    kind,
    recordKey,
    userId,
    roomId,
    message,
    quota: replayStorageStatus(),
  });
  return true;
}

function ensureReplayDeliveries(room, recordKey, createdAt) {
  const insert = db.prepare(`
    INSERT INTO replay_deliveries
      (record_key, user_id, room_id, seat, status, attempts, next_retry_at,
       last_attempt_at, delivered_at, last_error)
    VALUES (?, ?, ?, ?, 'pending', 1, ?, ?, NULL, '')
    ON CONFLICT(record_key, user_id) DO NOTHING
  `);
  for (const player of room.players) {
    if (!player.isBot && player.userId) {
      insert.run(
        recordKey,
        player.userId,
        room.id,
        Number(player.seat) || 0,
        createdAt + REPLAY_DELIVERY_RETRY_MS,
        createdAt,
      );
    }
  }
}

function archiveCompletedRecord(room, payload) {
  const recordKey = room.record.recordKey;
  const raw = Buffer.from(payload, 'utf8');
  const contentHash = crypto.createHash('sha256').update(raw).digest('hex');
  const existing = db.prepare(`
    SELECT record_key, raw_bytes, compressed_bytes, created_at, cleanup_after, content_hash
    FROM replay_archives
    WHERE record_key = ?
  `).get(recordKey);
  if (existing) {
    // A finished record can still grow: the ura reveal, a re-sent settlement
    // event or a repaired round appends to the same key. Keep the archive in
    // step with the authoritative record instead of freezing the first write.
    if (existing.content_hash !== contentHash) {
      const refreshed = gzipSync(raw, { level: 9 });
      db.prepare(`
        UPDATE replay_archives
        SET payload = ?, raw_bytes = ?, compressed_bytes = ?, content_hash = ?,
            codec = 'gzip'
        WHERE record_key = ?
      `).run(refreshed, raw.length, refreshed.length, contentHash, recordKey);
    }
    ensureReplayDeliveries(room, recordKey, Number(existing.created_at) || now());
    const status = replayStorageStatus();
    const stored = db.prepare(`
      SELECT raw_bytes, compressed_bytes FROM replay_archives WHERE record_key = ?
    `).get(recordKey);
    room.replayArchive = {
      status: 'archived',
      recordKey,
      rawBytes: Number(stored?.raw_bytes) || 0,
      compressedBytes: Number(stored?.compressed_bytes) || 0,
      quotaBytes: status.quotaBytes,
      usedBytes: status.usedBytes,
      remainingBytes: status.remainingBytes,
      notice: '',
    };
    return;
  }

  const compressed = gzipSync(raw, { level: 9 });
  const status = replayStorageStatus();
  const exceedsQuota = compressed.length > REPLAY_ARCHIVE_MAX_BYTES
    || compressed.length > status.remainingBytes;
  if (exceedsQuota) {
    const message = compressed.length > REPLAY_ARCHIVE_MAX_BYTES
      ? '单场复盘超过服务端归档上限，请联系管理员。'
      : '复盘记录配额已满，请联系管理员。';
    room.replayArchive = {
      status: 'quota_full',
      recordKey,
      rawBytes: raw.length,
      compressedBytes: compressed.length,
      quotaBytes: status.quotaBytes,
      usedBytes: status.usedBytes,
      remainingBytes: status.remainingBytes,
      notice: message,
    };
    for (const player of room.players) {
      if (!player.isBot && player.userId) {
        addReplayAlert({
          recordKey,
          userId: player.userId,
          roomId: room.id,
          kind: compressed.length > REPLAY_ARCHIVE_MAX_BYTES
            ? 'archive_too_large'
            : 'quota_full',
          message,
        });
      }
    }
    return;
  }

  const createdAt = now();
  const cleanupAfter = createdAt + REPLAY_ARCHIVE_MAX_AGE_MS;
  db.prepare(`
    INSERT INTO replay_archives
      (record_key, room_id, codec, payload, raw_bytes, compressed_bytes,
       created_at, cleanup_after, content_hash)
    VALUES (?, ?, 'gzip', ?, ?, ?, ?, ?, ?)
  `).run(
    recordKey,
    room.id,
    compressed,
    raw.length,
    compressed.length,
    createdAt,
    cleanupAfter,
    contentHash,
  );
  ensureReplayDeliveries(room, recordKey, createdAt);
  const updated = replayStorageStatus();
  room.replayArchive = {
    status: 'archived',
    recordKey,
    rawBytes: raw.length,
    compressedBytes: compressed.length,
    quotaBytes: updated.quotaBytes,
    usedBytes: updated.usedBytes,
    remainingBytes: updated.remainingBytes,
    notice: '',
  };
}

function persistRoom(room) {
  room.updatedAt = now();
  room.version = Number(room.version || 0) + 1;
  db.exec('BEGIN IMMEDIATE');
  try {
    persistRecord(room);
    db.prepare(`
      INSERT INTO room_state (room_id, payload, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(room_id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at
    `).run(room.id, JSON.stringify(room), room.updatedAt);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function persistRecord(room) {
  if (!room?.record) return;
  // Lobby state is not a played match. Keep unfinished rooms out of the
  // durable archive and remove a stale row if a room returned to the lobby.
  if (!room.record.completed) {
    db.prepare('DELETE FROM room_records WHERE room_id = ? AND record_key = ?')
      .run(room.id, room.record.recordKey);
    room.replayArchive = null;
    return;
  }
  const payload = JSON.stringify(room.record);
  const summary = { ...room.record };
  delete summary.replay;
  const summaryPayload = JSON.stringify(summary);
  archiveCompletedRecord(room, payload);
  const statement = db.prepare(`
    INSERT INTO room_records (user_id, room_id, record_key, payload, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id, room_id, record_key)
    DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at
  `);
  for (const player of room.players) {
    if (!player.isBot && player.userId) {
      statement.run(player.userId, room.id, room.record.recordKey, summaryPayload, room.updatedAt || now());
    }
  }
}

function destroyRoom(room, deleteRecords = false) {
  if (!room) return;
  rooms.delete(room.id);
  db.prepare('DELETE FROM room_state WHERE room_id = ?').run(room.id);
  // Matchmaking assignments are durable like room snapshots. Once the room is
  // gone, keeping the assignment makes /matchmaking report a phantom match and
  // can stop the client's queue polling.
  db.prepare('DELETE FROM matchmaking_assignments WHERE room_id = ?').run(room.id);
  if (deleteRecords) {
    db.prepare('DELETE FROM room_records WHERE room_id = ?').run(room.id);
    db.prepare('DELETE FROM replay_deliveries WHERE room_id = ?').run(room.id);
    const archives = db.prepare('SELECT record_key FROM replay_archives WHERE room_id = ?').all(room.id);
    for (const archive of archives) {
      db.prepare('DELETE FROM replay_archives WHERE record_key = ?').run(archive.record_key);
    }
  } else if (room.record?.recordKey && room.record.completed !== true) {
    // Disposing a transient room must remove only its unfinished lobby /
    // abandoned-game record. A player leaving immediately after settlement
    // still owns the completed history and replay archive.
    db.prepare('DELETE FROM room_records WHERE room_id = ? AND record_key = ?')
      .run(room.id, room.record.recordKey);
  }
}

function isPlayerOnline(player, at = now()) {
  if (!player) return false;
  if (player.isBot || player.companion) return true;
  return player.connected !== false
    && Number.isFinite(Number(player.lastSeen))
    && at - Number(player.lastSeen) <= PLAYER_OFFLINE_AFTER_MS;
}

function presenceSignatureFor(room, at = now()) {
  return room.players
    .slice()
    .sort((left, right) => left.seat - right.seat)
    .map((player) => {
      const presence = player.isBot
        ? 'bot'
        : isPlayerOnline(player, at) ? 'online' : 'offline';
      return `${player.seat}:${presence}:${player.autoPlay ? 'auto' : 'manual'}`;
    })
    .join('|');
}

function syncPresenceState(room) {
  const signature = presenceSignatureFor(room);
  if (room.presenceSignature === signature) return false;
  // Presence is part of the authoritative snapshot, but it changes from the
  // passage of time rather than a player action. Publish a version transition
  // so ETag polling cannot keep returning 304 while opponents stay shown as
  // online forever after a disconnect or an autoplay takeover.
  room.presenceSignature = signature;
  persistRoom(room);
  return true;
}

function activeRoomFor(userId, excludedRoomId = '') {
  return [...rooms.values()].find((room) => (
    room.id !== excludedRoomId
    // Settlement is still part of the live room until the four-seat handshake
    // or the 30-second authority deadline returns it to the lobby. Keeping it
    // discoverable lets a refreshed tab or another device restore the final
    // ranking and acknowledge the result instead of dropping the player into
    // an empty session while the server still owns their seat.
    && ['waiting', 'playing', 'settled'].includes(room.status)
    && room.players.some((player) => player.userId === userId && !player.isBot)
  )) || null;
}

function ensureCompanionProfile() {
  ensureProfile(COMPANION_USER);
  db.prepare(`
    UPDATE user_profiles
    SET display_name = ?, avatar = ?, updated_at = ?
    WHERE user_id = ?
  `).run(COMPANION_NAME, 'north', now(), COMPANION_USER_ID);
  return db.prepare('SELECT * FROM user_profiles WHERE user_id = ?').get(COMPANION_USER_ID);
}

function hasMatchmakingHuman() {
  return Boolean(db.prepare(`
    SELECT 1
    FROM matchmaking_queue
    WHERE user_id <> ?
    LIMIT 1
  `).get(COMPANION_USER_ID));
}

function cleanupCompanionMatchmaking() {
  if (hasMatchmakingHuman()) return false;
  const result = db.prepare('DELETE FROM matchmaking_queue WHERE user_id = ?')
    .run(COMPANION_USER_ID);
  return Number(result.changes) > 0;
}

function ensureCompanionQueued() {
  if (!hasMatchmakingHuman()) {
    cleanupCompanionMatchmaking();
    return false;
  }
  if (activeRoomFor(COMPANION_USER_ID)) return false;
  const existing = db.prepare(
    'SELECT user_id FROM matchmaking_queue WHERE user_id = ?',
  ).get(COMPANION_USER_ID);
  if (existing) return false;
  ensureCompanionProfile();
  // The human row is inserted first. A one-millisecond offset keeps AIOA
  // behind that human in FIFO order even when both writes share a clock tick.
  db.prepare(`
    INSERT INTO matchmaking_queue (user_id, display_name, enqueued_at)
    VALUES (?, ?, ?)
  `).run(COMPANION_USER_ID, COMPANION_NAME, now() + 1);
  return true;
}

function configureCompanionRoom(room) {
  const companion = room?.players?.find((player) => (
    player.userId === COMPANION_USER_ID && !player.isBot
  ));
  if (!companion) return null;
  companion.companion = true;
  companion.connected = true;
  companion.lastSeen = now();
  companion.avatar = 'north';
  companion.autoPlay = false;
  companion.autoPlayStartedAt = null;
  room.companionRoom = true;
  room.companionUserId = COMPANION_USER_ID;
  room.companionMemory ||= { rounds: [], matches: 0 };
  room.aiCompanionMemory ||= {
    rounds: 0,
    dealIns: 0,
    aggression: 0.56,
    opponentRiichi: {},
    opponentSpeed: 0,
  };
  return companion;
}

function botDecisionDelay(room, seats = []) {
  return seats.some((seat) => playerAt(room, seat)?.companion)
    ? COMPANION_ACTION_DELAY_MS
    : BOT_THINK_MS;
}

function recordCallAnnouncement(room, seat, kind, tile, detail = null, placement = {}) {
  if (!room?.game || !Number.isInteger(seat) || !Number.isInteger(tile)) return;
  room.game.callAnnouncement = {
    id: `${now()}-${seat}-${kind}-${tile}`,
    seat,
    kind,
    tile,
    detail,
    at: now(),
    ...(Number.isInteger(placement.meldIndex)
      ? { meldIndex: placement.meldIndex }
      : {}),
    ...(Number.isInteger(placement.tileIndex)
      ? { tileIndex: placement.tileIndex }
      : {}),
    ...(Number.isInteger(placement.from)
      ? { from: placement.from }
      : {}),
  };
}

const CALL_ANNOUNCEMENT_LABELS = {
  win: { text: '\u548c', detail: '\u548c\u724c' },
  chi: { text: '吃', detail: '顺子' },
  pon: { text: '碰', detail: '刻子' },
  kan: { text: '杠', detail: '明杠' },
  kakan: { text: '杠', detail: '加杠' },
  ankan: { text: '暗杠', detail: '四张同牌' },
};

function projectCallAnnouncement(room, rotate) {
  const announcement = room.game?.callAnnouncement;
  if (!announcement) return null;
  if (now() - Number(announcement.at || 0) > CALL_ANNOUNCEMENT_DURATION_MS) {
    room.game.callAnnouncement = null;
    return null;
  }
  if (!Number.isInteger(announcement.seat) || !Number.isInteger(announcement.tile)) return null;
  const labels = CALL_ANNOUNCEMENT_LABELS[announcement.kind] || { text: '鸣牌', detail: '副露' };
  const seat = rotate(announcement.seat);
  const player = room.players.find((entry) => entry.seat === announcement.seat);
  const detail = announcement.detail || labels.detail;
  return {
    id: announcement.id,
    seat,
    kind: announcement.kind,
    tile: announcement.tile,
    meldIndex: Number.isInteger(announcement.meldIndex)
      ? announcement.meldIndex
      : null,
    tileIndex: Number.isInteger(announcement.tileIndex)
      ? announcement.tileIndex
      : null,
    from: Number.isInteger(announcement.from) ? rotate(announcement.from) : null,
    text: labels.text,
    detail: `${player?.name || '玩家'} · ${detail} · ${tileName(announcement.tile)}`,
    expiresAt: Number(announcement.at || 0) + CALL_ANNOUNCEMENT_DURATION_MS,
  };
}

function touchRoomPlayer(room, user) {
  const player = room.players.find((entry) => entry.userId === user.id && !entry.isBot);
  if (!player) return null;
  player.connected = true;
  player.lastSeen = now();
  return player;
}

function historyFor(userId, limit = 60) {
  return db.prepare(`
    SELECT records.payload, preferences.favorite
    FROM room_records AS records
    LEFT JOIN record_preferences AS preferences
      ON preferences.user_id = records.user_id
      AND preferences.room_id = records.room_id
      AND preferences.record_key = records.record_key
    WHERE records.user_id = ?
      AND COALESCE(preferences.deleted, 0) = 0
      AND records.payload LIKE '%"completed":true%'
    ORDER BY records.updated_at DESC
    LIMIT ?
  `).all(userId, limit).flatMap((row) => {
    try {
      const record = JSON.parse(row.payload);
      if (record.completed !== true) return [];
      delete record.replay;
      return [{ ...record, favorite: Boolean(row.favorite) }];
    } catch {
      return [];
    }
  });
}

// 大梯队 → 小段起始 Rating。Rating 不设上下限，负数同样可继续下降。
const RANK_TIERS = [
  { min: 10000, name: '宗师', group: '宗师', color: 'gold' },
  { min: 8000, name: '大师Ⅴ', group: '大师', color: 'purple' },
  { min: 6500, name: '大师Ⅳ', group: '大师', color: 'purple' },
  { min: 5000, name: '大师Ⅲ', group: '大师', color: 'purple' },
  { min: 4000, name: '大师Ⅱ', group: '大师', color: 'purple' },
  { min: 3000, name: '大师Ⅰ', group: '大师', color: 'purple' },
  { min: 2500, name: '高手Ⅴ', group: '高手', color: 'blue' },
  { min: 2000, name: '高手Ⅳ', group: '高手', color: 'blue' },
  { min: 1600, name: '高手Ⅲ', group: '高手', color: 'blue' },
  { min: 1300, name: '高手Ⅱ', group: '高手', color: 'blue' },
  { min: 1000, name: '高手Ⅰ', group: '高手', color: 'blue' },
  { min: 800, name: '老手Ⅴ', group: '老手', color: 'green' },
  { min: 650, name: '老手Ⅳ', group: '老手', color: 'green' },
  { min: 500, name: '老手Ⅲ', group: '老手', color: 'green' },
  { min: 400, name: '老手Ⅱ', group: '老手', color: 'green' },
  { min: 300, name: '老手Ⅰ', group: '老手', color: 'green' },
  { min: 200, name: '新手Ⅴ', group: '新手', color: 'white' },
  { min: 150, name: '新手Ⅳ', group: '新手', color: 'white' },
  { min: 100, name: '新手Ⅲ', group: '新手', color: 'white' },
  { min: 50, name: '新手Ⅱ', group: '新手', color: 'white' },
  { min: Number.NEGATIVE_INFINITY, name: '新手Ⅰ', group: '新手', color: 'white' },
];

function rankFor(score) {
  const numeric = Number(score);
  const safeScore = Number.isFinite(numeric) ? numeric : 0;
  return RANK_TIERS.find((tier) => safeScore >= tier.min) || RANK_TIERS.at(-1);
}

// 宗师附加荣誉：有效半庄 > 1000 局为前置。
// 牌艺使用一位率作为有效对局胜率口径；时运要求标准役满全收集，
// 且累计役满记录覆盖至少 5 种不同役满。
function legendHonorsFor(rank, matches, firsts, yakumanRows = []) {
  if (!rank || rank.name !== '宗师') {
    return { eligible: false, badges: [] };
  }
  const matchCount = Math.max(0, Number(matches) || 0);
  const firstCount = Math.max(0, Number(firsts) || 0);
  const winRate = matchCount ? firstCount / matchCount : 0;
  const names = new Set((yakumanRows || []).map((entry) => canonicalYakumanName(entry.yaku_name)));
  const collectedStandard = STANDARD_YAKUMAN_NAMES.every((name) => names.has(name));
  const variedYakuman = names.size >= 5;
  const quarterLegend = matchCount > 1000;
  const skillLegend = quarterLegend && winRate > 0.9;
  const fateLegend = quarterLegend && collectedStandard && variedYakuman;
  const god = quarterLegend && skillLegend && fateLegend;
  const badges = [];
  if (quarterLegend) {
    badges.push({
      key: 'quarter-legend',
      name: '雀牌·传奇',
      detail: `有效半庄 ${matchCount} 局（需 > 1000）`,
    });
  }
  if (skillLegend) {
    badges.push({
      key: 'skill-legend',
      name: '牌艺·传奇',
      detail: `有效对局胜率 ${(winRate * 100).toFixed(1)}%（需 > 90%）`,
    });
  }
  if (fateLegend) {
    badges.push({
      key: 'fate-legend',
      name: '时运·传奇',
      detail: `标准役满 ${collectedStandard ? '已集齐' : '未集齐'} · 累计役满 ${names.size} 种`,
    });
  }
  if (god) {
    badges.push({
      key: 'mahjong-god',
      name: '雀神',
      detail: '雀牌·传奇、牌艺·传奇、时运·传奇全部达成',
    });
  }
  return {
    eligible: true,
    badges,
    quarterLegend,
    skillLegend,
    fateLegend,
    god,
    winRate,
    standardCollected: collectedStandard,
    variedYakuman,
  };
}

function legendHonorsForRow(userId, rankScore, matches, firsts) {
  const rank = rankFor(rankScore);
  if (rank.name !== '宗师') return { eligible: false, badges: [] };
  const yakuman = db.prepare(`
    SELECT yaku_name, COUNT(*) AS total
    FROM yakuman_records
    WHERE user_id = ?
    GROUP BY yaku_name
  `).all(String(userId || ''));
  return legendHonorsFor(rank, matches, firsts, yakuman);
}

function ensureProfile(user) {
  const timestamp = now();
  db.prepare(`
    INSERT INTO user_profiles (user_id, display_name, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO NOTHING
  `).run(user.id, String(user.name || '玩家').slice(0, 20), timestamp);
  return db.prepare('SELECT * FROM user_profiles WHERE user_id = ?').get(user.id);
}

function profileFor(user) {
  const row = ensureProfile(user);
  const rank = rankFor(row.rank_score);
  const season = seasonStatsFor(row.user_id, undefined, row.rank_score);
  const seasonHistory = db.prepare(`
    SELECT season_key, points_delta, matches, firsts, updated_at
    FROM season_player_stats
    WHERE user_id = ?
    ORDER BY season_key DESC
    LIMIT 24
  `).all(row.user_id).map((entry) => ({
    ...seasonInfoFromKey(entry.season_key),
    pointsDelta: Number(entry.points_delta),
    rankedMatches: Number(entry.matches),
    firsts: Number(entry.firsts),
    firstRate: Number(entry.matches) ? Number(entry.firsts) / Number(entry.matches) : 0,
    updatedAt: Number(entry.updated_at) || 0,
  }));
  const yakuman = groupedYakumanRows(db.prepare(`
    SELECT yaku_name, COUNT(*) AS total
    FROM yakuman_records
    WHERE user_id = ?
    GROUP BY yaku_name
    ORDER BY total DESC, yaku_name
  `).all(user.id)).sort((left, right) => (
    Number(right.total) - Number(left.total)
    || left.yaku_name.localeCompare(right.yaku_name, 'zh-CN')
  ));
  const namedYakuman = yakuman.filter((entry) => entry.yaku_name !== COUNTED_YAKUMAN_NAME);
  const countedYakuman = yakuman.filter((entry) => entry.yaku_name === COUNTED_YAKUMAN_NAME);
  const legendHonors = legendHonorsFor(rank, row.matches, row.firsts, yakuman);
  return {
    userId: row.user_id,
    isBot: String(row.user_id).startsWith('bot:'),
    displayName: row.display_name,
    avatar: row.avatar || 'east',
    tableTheme: PROFILE_TABLE_THEMES.has(row.table_theme) ? row.table_theme : 'emerald_classic',
    centerTheme: PROFILE_CENTER_THEMES.has(row.center_theme) ? row.center_theme : 'green',
    rankScore: Number(row.rank_score),
    rankName: rank.name,
    rankGroup: rank.group,
    rankColor: rank.color,
    legendHonors,
    rankedMatches: Number(row.matches),
    firstRate: Number(row.matches) ? Number(row.firsts) / Number(row.matches) : 0,
    maxHan: Number(row.max_han),
    maxYaku: safeJson(row.max_yaku_json, null),
    season,
    seasonHistory,
    career: {
      rankScore: Number(row.rank_score),
      rankName: rank.name,
      rankGroup: rank.group,
      rankColor: rank.color,
      legendHonors,
      rankedMatches: Number(row.matches),
      firstRate: Number(row.matches) ? Number(row.firsts) / Number(row.matches) : 0,
      maxHan: Number(row.max_han),
    },
    yakuman,
    namedYakuman,
    countedYakuman,
  };
}

const PROFILE_AVATARS = new Set(['east', 'south', 'west', 'north']);
const PROFILE_TABLE_THEMES = new Set([
  'emerald_classic',
  'cat_cloud',
]);
const PROFILE_CENTER_THEMES = new Set([
  'amber',
  'green',
  'pink',
]);
const MAX_PROFILE_AVATAR_BYTES = 180 * 1024;
const PROFILE_AVATAR_DATA_PATTERN = /^data:(image\/(?:webp|jpeg|png));base64,([A-Za-z0-9+/]+={0,2})$/;

function validateDisplayName(value) {
  const displayName = String(value ?? '').trim().replace(/\s+/g, ' ');
  if (!displayName) {
    throw apiError(400, 'INVALID_DISPLAY_NAME', '昵称不能为空。');
  }
  if (Array.from(displayName).length > 20) {
    throw apiError(400, 'INVALID_DISPLAY_NAME', '昵称最多 20 个字符。');
  }
  if (/[\u0000-\u001f\u007f]/.test(displayName)) {
    throw apiError(400, 'INVALID_DISPLAY_NAME', '昵称不能包含控制字符。');
  }
  return displayName;
}

function validateProfileAvatar(value) {
  const avatar = String(value ?? '').trim();
  if (PROFILE_AVATARS.has(avatar)) return avatar;
  const match = PROFILE_AVATAR_DATA_PATTERN.exec(avatar);
  if (!match) {
    throw apiError(400, 'INVALID_AVATAR', '头像必须是内置头像或有效的 JPG、PNG、WebP 图片。');
  }
  const mime = match[1];
  const encoded = match[2];
  const bytes = Buffer.from(encoded, 'base64');
  if (!bytes.length || bytes.length > MAX_PROFILE_AVATAR_BYTES) {
    throw apiError(413, 'AVATAR_TOO_LARGE', '头像图片不能超过 180KB。');
  }
  const compactEncoded = encoded.replace(/=+$/, '');
  if (bytes.toString('base64').replace(/=+$/, '') !== compactEncoded || !isSupportedAvatarImage(mime, bytes)) {
    throw apiError(400, 'INVALID_AVATAR', '头像图片内容无效。');
  }
  return `data:${mime};base64,${bytes.toString('base64')}`;
}

function validateProfileTableTheme(value) {
  const tableTheme = String(value ?? '').trim();
  if (!PROFILE_TABLE_THEMES.has(tableTheme)) {
    throw apiError(400, 'INVALID_TABLE_THEME', '桌面主题无效。');
  }
  return tableTheme;
}

function validateProfileCenterTheme(value) {
  const centerTheme = String(value ?? '').trim();
  if (!PROFILE_CENTER_THEMES.has(centerTheme)) {
    throw apiError(400, 'INVALID_CENTER_THEME', '桌心主题无效。');
  }
  return centerTheme;
}

function isSupportedAvatarImage(mime, bytes) {
  if (mime === 'image/png') {
    return bytes.length >= 8 && bytes.subarray(0, 8).equals(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );
  }
  if (mime === 'image/jpeg') {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (mime === 'image/webp') {
    return bytes.length >= 12
      && bytes.subarray(0, 4).toString('ascii') === 'RIFF'
      && bytes.subarray(8, 12).toString('ascii') === 'WEBP';
  }
  return false;
}

function updateProfile(user, patch = {}) {
  const current = ensureProfile(user);
  const displayName = patch.displayName === undefined
    ? current.display_name
    : validateDisplayName(patch.displayName);
  const avatar = patch.avatar === undefined
    ? (current.avatar || 'east')
    : validateProfileAvatar(patch.avatar);
  const tableTheme = patch.tableTheme === undefined
    ? (PROFILE_TABLE_THEMES.has(current.table_theme) ? current.table_theme : 'emerald_classic')
    : validateProfileTableTheme(patch.tableTheme);
  const centerTheme = patch.centerTheme === undefined
    ? (PROFILE_CENTER_THEMES.has(current.center_theme) ? current.center_theme : 'green')
    : validateProfileCenterTheme(patch.centerTheme);
  db.prepare(`
    UPDATE user_profiles
    SET display_name = ?, avatar = ?, table_theme = ?, center_theme = ?, updated_at = ?
    WHERE user_id = ?
  `).run(displayName, avatar, tableTheme, centerTheme, now(), user.id);
  db.prepare(`
    UPDATE matchmaking_queue SET display_name = ? WHERE user_id = ?
  `).run(displayName, user.id);
  for (const room of rooms.values()) {
    const player = room.players.find((entry) => entry.userId === user.id && !entry.isBot);
    if (!player) continue;
    player.name = displayName;
    player.avatar = avatar;
    if (room.record) {
      room.record.players = canonicalRecordPlayers(room.players);
      if (room.hostUserId === user.id) room.record.host = displayName;
    }
    persistRoom(room);
  }
  return profileFor(user);
}

function yakumanRecords(userId, yakuName) {
  const normalizedName = canonicalYakumanName(yakuName);
  const names = [normalizedName];
  const placeholders = names.map(() => '?').join(', ');
  return db.prepare(`
    SELECT yaku_name, occurred_at, han, snapshot
    FROM yakuman_records
    WHERE user_id = ? AND yaku_name IN (${placeholders})
    ORDER BY occurred_at DESC
  `).all(String(userId), ...names).map((row) => ({
    yaku_name: canonicalYakumanName(row.yaku_name),
    occurred_at: row.occurred_at,
    han: row.han,
    snapshot: safeJson(row.snapshot, {}),
  }));
}

function safeJson(value, fallback) {
  try {
    return value ? JSON.parse(value) : fallback;
  } catch {
    return fallback;
  }
}

function shanghaiDayKey(timestamp = Date.now()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(timestamp));
}

function shanghaiDayStart(timestamp = Date.now()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(timestamp));
  const value = (type) => Number(parts.find((part) => part.type === type)?.value);
  return Date.UTC(value('year'), value('month') - 1, value('day')) - 8 * 60 * 60 * 1000;
}

const SEASON_EPOCH_YEAR = 2026;
const SEASON_EPOCH_MONTH = 11;

function seasonInfoFromKey(seasonKey) {
  const match = /^(\d{4})-(\d{2})$/.exec(String(seasonKey || ''));
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  const number = Math.max(
    1,
    (year - SEASON_EPOCH_YEAR) * 12 + (month - SEASON_EPOCH_MONTH) + 1,
  );
  const label = `S${number}`;
  return {
    key: `${year}-${String(month).padStart(2, '0')}`,
    label,
    name: `${label}赛季`,
    number,
    monthLabel: `${year}年${month}月`,
    startsAt: Date.UTC(year, month - 1, 1) - 8 * 60 * 60 * 1000,
    endsAt: Date.UTC(year, month, 1) - 8 * 60 * 60 * 1000 - 1,
  };
}

function currentSeasonInfo(timestamp = Date.now()) {
  const key = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
  }).format(new Date(timestamp));
  return seasonInfoFromKey(key);
}

function seasonKeyFromQuery(query) {
  const value = String(query || '').trim();
  const explicitKey = seasonInfoFromKey(value);
  if (explicitKey) return explicitKey.key;
  const labelMatch = /^S(\d+)$/i.exec(value);
  if (labelMatch) {
    const number = Math.max(1, Number(labelMatch[1]) || 1);
    const monthIndex = (SEASON_EPOCH_YEAR * 12 + SEASON_EPOCH_MONTH - 1) + number - 1;
    const year = Math.floor(monthIndex / 12);
    const month = monthIndex % 12 + 1;
    return `${year}-${String(month).padStart(2, '0')}`;
  }
  return currentSeasonInfo().key;
}

function seasonOptions(currentKey) {
  const historical = db.prepare(`
    SELECT DISTINCT season_key
    FROM solo_season_player_stats
    ORDER BY season_key DESC
  `).all().map((row) => row.season_key);
  return [...new Set([currentKey, ...historical])]
    .sort((left, right) => String(right).localeCompare(String(left)))
    .flatMap((key) => {
      const info = seasonInfoFromKey(key);
      return info ? [{ ...info, current: key === currentKey }] : [];
    });
}

function seasonStatsFor(userId, seasonKey, rankScoreValue) {
  const season = seasonInfoFromKey(seasonKey) || currentSeasonInfo();
  const row = db.prepare(`
    SELECT points_delta, matches, firsts, updated_at
    FROM season_player_stats
    WHERE season_key = ? AND user_id = ?
  `).get(season.key, String(userId || ''));
  const profile = Number.isFinite(Number(rankScoreValue))
    ? { rank_score: Number(rankScoreValue) }
    : db.prepare('SELECT rank_score FROM user_profiles WHERE user_id = ?')
      .get(String(userId || ''));
  const rankScore = Number(profile?.rank_score || 0);
  return {
    ...season,
    seasonKey: season.key,
    pointsDelta: Number(row?.points_delta || 0),
    rankedMatches: Number(row?.matches || 0),
    firsts: Number(row?.firsts || 0),
    firstRate: Number(row?.matches) ? Number(row.firsts) / Number(row.matches) : 0,
    rankScore,
    rankName: rankFor(rankScore).name,
    rankGroup: rankFor(rankScore).group,
    rankColor: rankFor(rankScore).color,
    updatedAt: Number(row?.updated_at) || 0,
  };
}

function mapLeaderboardRow(row, position, season = seasonInfoFromKey(row.season_key)) {
  return {
    position: Number(position),
    userId: row.user_id,
    isBot: String(row.user_id).startsWith('bot:'),
    displayName: row.display_name,
    avatar: row.avatar || 'east',
    rankScore: Number(row.rank_score),
    rankName: rankFor(row.rank_score).name,
    rankGroup: rankFor(row.rank_score).group,
    rankColor: rankFor(row.rank_score).color,
    dailyPoints: Number(row.points_delta),
    seasonPoints: Number(row.points_delta),
    seasonKey: row.season_key || season?.key || '',
    seasonLabel: season?.label || '',
    rankedMatches: Number(row.matches),
    seasonMatches: Number(row.matches),
    firstRate: Number(row.matches) ? Number(row.firsts) / Number(row.matches) : 0,
    maxHan: Number(row.max_han),
    legendHonors: legendHonorsForRow(
      row.user_id,
      row.rank_score,
      row.career_matches ?? row.matches,
      row.career_firsts ?? row.firsts,
    ),
    updatedAt: Number(row.updated_at) || 0,
  };
}

function leaderboard(limit = 100, seasonKey = currentSeasonInfo().key) {
  const season = seasonInfoFromKey(seasonKey) || currentSeasonInfo();
  const cappedLimit = Math.max(1, Math.min(200, Number(limit) || 100));
  const rows = db.prepare(`
    SELECT stats.season_key, stats.user_id, profiles.display_name, profiles.avatar, profiles.rank_score,
      profiles.matches AS career_matches, profiles.firsts AS career_firsts,
      stats.points_delta, stats.matches, stats.firsts,
      profiles.max_han, stats.updated_at
    FROM season_player_stats AS stats
    INNER JOIN user_profiles AS profiles ON profiles.user_id = stats.user_id
    WHERE stats.season_key = ?
      AND stats.matches > 0
      AND stats.user_id NOT GLOB 'bot:*'
      AND stats.user_id NOT GLOB 'bot_*'
    ORDER BY stats.points_delta DESC,
      stats.firsts * 1.0 / stats.matches DESC,
      stats.matches DESC,
      stats.updated_at ASC,
      stats.user_id ASC
    LIMIT ?
  `).all(season.key, cappedLimit);
  return rows.map((row, index) => mapLeaderboardRow(row, index + 1, season));
}

function leaderboardEntry(userId, seasonKey = currentSeasonInfo().key) {
  if (!userId) return null;
  const season = seasonInfoFromKey(seasonKey) || currentSeasonInfo();
  const row = db.prepare(`
    WITH ranked AS (
      SELECT stats.season_key, stats.user_id, profiles.display_name, profiles.avatar, profiles.rank_score,
        profiles.matches AS career_matches, profiles.firsts AS career_firsts,
        stats.points_delta, stats.matches, stats.firsts,
        profiles.max_han, stats.updated_at,
        ROW_NUMBER() OVER (
          ORDER BY stats.points_delta DESC,
            stats.firsts * 1.0 / stats.matches DESC,
            stats.matches DESC,
            stats.updated_at ASC,
            stats.user_id ASC
        ) AS position
      FROM season_player_stats AS stats
      INNER JOIN user_profiles AS profiles ON profiles.user_id = stats.user_id
      WHERE stats.season_key = ?
        AND stats.matches > 0
        AND stats.user_id NOT GLOB 'bot:*'
        AND stats.user_id NOT GLOB 'bot_*'
    )
    SELECT * FROM ranked
    WHERE user_id = ?
    LIMIT 1
  `).get(season.key, userId);
  return row ? mapLeaderboardRow(row, row.position, season) : null;
}

function leaderboardDataUpdatedAt(seasonKey = currentSeasonInfo().key) {
  const season = seasonInfoFromKey(seasonKey) || currentSeasonInfo();
  const row = db.prepare(`
    SELECT MAX(updated_at) AS updated_at
    FROM season_player_stats
    WHERE season_key = ?
      AND matches > 0
      AND user_id NOT GLOB 'bot:*'
      AND user_id NOT GLOB 'bot_*'
  `).get(season.key);
  return Number(row?.updated_at) || 0;
}

function leaderboardPayload(user, seasonQuery, limit = 100) {
  ensureBotLeague();
  const current = currentSeasonInfo();
  const season = seasonInfoFromKey(seasonKeyFromQuery(seasonQuery)) || current;
  return {
    updatedAt: Date.now(),
    dataUpdatedAt: leaderboardDataUpdatedAt(season.key),
    season,
    seasons: seasonOptions(current.key),
    players: leaderboard(limit, season.key),
    currentUser: leaderboardEntry(user.id, season.key),
  };
}

function backfillDailyPlayerStatsOnce() {
  const markerKey = 'daily-player-stats-v1';
  if (db.prepare('SELECT value FROM app_meta WHERE key = ?').get(markerKey)) return;
  const dayKey = shanghaiDayKey();
  const dayStart = shanghaiDayStart();
  const rows = db.prepare(`
    SELECT room_id, record_key, payload
    FROM room_records
    WHERE updated_at >= ?
  `).all(dayStart);
  const seen = new Set();
  const stats = [];
  for (const row of rows) {
    const identity = `${row.room_id}:${row.record_key}`;
    if (seen.has(identity)) continue;
    seen.add(identity);
    let record;
    try {
      record = JSON.parse(row.payload);
    } catch {
      continue;
    }
    if (record.completed !== true || record.nonRanked === true || record.ranked === false
      || !Number.isFinite(Number(record.ratedAt))
      || shanghaiDayKey(Number(record.ratedAt)) !== dayKey) continue;
    for (const change of record.ratingChanges || []) {
      const userId = String(change.userId || '');
      if (!userId || userId.startsWith('bot:') || userId.startsWith('bot_')) continue;
      stats.push({
        userId,
        delta: Number(change.delta) || 0,
        first: Number(change.rank) === 1 ? 1 : 0,
        at: Number(record.ratedAt),
      });
    }
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    const insert = db.prepare(`
      INSERT INTO daily_player_stats
        (day_key, user_id, points_delta, matches, firsts, updated_at)
      VALUES (?, ?, ?, 1, ?, ?)
      ON CONFLICT(day_key, user_id) DO UPDATE SET
        points_delta = daily_player_stats.points_delta + excluded.points_delta,
        matches = daily_player_stats.matches + 1,
        firsts = daily_player_stats.firsts + excluded.firsts,
        updated_at = excluded.updated_at
    `);
    stats.forEach((entry) => insert.run(dayKey, entry.userId, entry.delta, entry.first, entry.at));
    db.prepare('INSERT INTO app_meta (key, value) VALUES (?, ?)')
      .run(markerKey, String(Date.now()));
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function backfillSeasonPlayerStatsOnce() {
  const season = currentSeasonInfo();
  const markerKey = `season-player-stats-v1:${season.key}`;
  if (db.prepare('SELECT value FROM app_meta WHERE key = ?').get(markerKey)) return;
  const rows = db.prepare(`
    SELECT room_id, record_key, payload
    FROM room_records
    WHERE updated_at >= ?
  `).all(season.startsAt);
  const seen = new Set();
  const stats = [];
  for (const row of rows) {
    const identity = `${row.room_id}:${row.record_key}`;
    if (seen.has(identity)) continue;
    seen.add(identity);
    let record;
    try {
      record = JSON.parse(row.payload);
    } catch {
      continue;
    }
    if (record.completed !== true || record.nonRanked === true || record.ranked === false
      || !Number.isFinite(Number(record.ratedAt))) continue;
    const ratedSeason = currentSeasonInfo(Number(record.ratedAt));
    if (ratedSeason.key !== season.key) continue;
    for (const change of record.ratingChanges || []) {
      const userId = String(change.userId || '');
      if (!userId || userId.startsWith('bot:') || userId.startsWith('bot_')) continue;
      stats.push({
        userId,
        delta: Number(change.delta) || 0,
        first: Number(change.rank) === 1 ? 1 : 0,
        at: Number(record.ratedAt),
      });
    }
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    const insert = db.prepare(`
      INSERT INTO season_player_stats
        (season_key, user_id, points_delta, matches, firsts, updated_at)
      VALUES (?, ?, ?, 1, ?, ?)
      ON CONFLICT(season_key, user_id) DO UPDATE SET
        points_delta = season_player_stats.points_delta + excluded.points_delta,
        matches = season_player_stats.matches + 1,
        firsts = season_player_stats.firsts + excluded.firsts,
        updated_at = excluded.updated_at
    `);
    stats.forEach((entry) => insert.run(season.key, entry.userId, entry.delta, entry.first, entry.at));
    db.prepare('INSERT INTO app_meta (key, value) VALUES (?, ?)')
      .run(markerKey, String(Date.now()));
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function backfillSoloLeaderboardStatsOnce() {
  const markerKey = 'solo-leaderboard-stats-v1';
  if (db.prepare('SELECT value FROM app_meta WHERE key = ?').get(markerKey)) return;
  const rows = db.prepare(`
    SELECT room_id, record_key, payload
    FROM room_records
  `).all();
  const seen = new Set();
  const stats = [];
  for (const row of rows) {
    const identity = `${row.room_id}:${row.record_key}`;
    if (seen.has(identity)) continue;
    seen.add(identity);
    let record;
    try {
      record = JSON.parse(row.payload);
    } catch {
      continue;
    }
    if (record.completed !== true
      || record.matchSource !== 'solo'
      || record.nonRanked === true
      || record.ranked === false
      || !Number.isFinite(Number(record.ratedAt))) continue;
    const ratedAt = Number(record.ratedAt);
    const dayKey = shanghaiDayKey(ratedAt);
    const seasonKey = currentSeasonInfo(ratedAt).key;
    for (const change of record.ratingChanges || []) {
      const userId = String(change.userId || '');
      if (!userId || userId.startsWith('bot:') || userId.startsWith('bot_')) continue;
      stats.push({
        userId,
        dayKey,
        seasonKey,
        delta: Number(change.delta) || 0,
        first: Number(change.rank) === 1 ? 1 : 0,
        at: ratedAt,
      });
    }
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    const insertDay = db.prepare(`
      INSERT INTO solo_daily_player_stats
        (day_key, user_id, points_delta, matches, firsts, updated_at)
      VALUES (?, ?, ?, 1, ?, ?)
      ON CONFLICT(day_key, user_id) DO UPDATE SET
        points_delta = solo_daily_player_stats.points_delta + excluded.points_delta,
        matches = solo_daily_player_stats.matches + 1,
        firsts = solo_daily_player_stats.firsts + excluded.firsts,
        updated_at = excluded.updated_at
    `);
    const insertSeason = db.prepare(`
      INSERT INTO solo_season_player_stats
        (season_key, user_id, points_delta, matches, firsts, updated_at)
      VALUES (?, ?, ?, 1, ?, ?)
      ON CONFLICT(season_key, user_id) DO UPDATE SET
        points_delta = solo_season_player_stats.points_delta + excluded.points_delta,
        matches = solo_season_player_stats.matches + 1,
        firsts = solo_season_player_stats.firsts + excluded.firsts,
        updated_at = excluded.updated_at
    `);
    for (const entry of stats) {
      insertDay.run(entry.dayKey, entry.userId, entry.delta, entry.first, entry.at);
      insertSeason.run(entry.seasonKey, entry.userId, entry.delta, entry.first, entry.at);
    }
    db.prepare('INSERT INTO app_meta (key, value) VALUES (?, ?)')
      .run(markerKey, String(Date.now()));
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function backfillLegacySoloLeaderboardStatsOnce() {
  const markerKey = 'solo-leaderboard-stats-v2';
  if (db.prepare('SELECT value FROM app_meta WHERE key = ?').get(markerKey)) return;
  const rows = db.prepare(`
    SELECT room_id, record_key, payload
    FROM room_records
  `).all();
  const seen = new Set();
  const stats = [];
  for (const row of rows) {
    const identity = `${row.room_id}:${row.record_key}`;
    if (seen.has(identity)) continue;
    seen.add(identity);
    let record;
    try {
      record = JSON.parse(row.payload);
    } catch {
      continue;
    }
    if (record.completed !== true
      || record.matchSource === 'solo'
      || record.nonRanked === true
      || record.ranked === false
      || !Number.isFinite(Number(record.ratedAt))) continue;
    const players = Array.isArray(record.players) ? record.players : [];
    const humanCount = players.filter((player) => !player?.isBot).length;
    const botCount = players.filter((player) => player?.isBot).length;
    // Records written before matchSource existed cannot distinguish an
    // automatic queue match from a private room. A lone human beside exactly
    // three server bots is the unambiguous legacy solo shape, including the
    // timed-out queue path. Four-human private rooms remain excluded.
    if (players.length !== 4 || humanCount !== 1 || botCount !== 3) continue;
    const ratedAt = Number(record.ratedAt);
    const dayKey = shanghaiDayKey(ratedAt);
    const seasonKey = currentSeasonInfo(ratedAt).key;
    for (const change of record.ratingChanges || []) {
      const userId = String(change.userId || '');
      if (!userId || userId.startsWith('bot:') || userId.startsWith('bot_')) continue;
      stats.push({
        userId,
        dayKey,
        seasonKey,
        delta: Number(change.delta) || 0,
        first: Number(change.rank) === 1 ? 1 : 0,
        at: ratedAt,
      });
    }
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    const insertDay = db.prepare(`
      INSERT INTO solo_daily_player_stats
        (day_key, user_id, points_delta, matches, firsts, updated_at)
      VALUES (?, ?, ?, 1, ?, ?)
      ON CONFLICT(day_key, user_id) DO UPDATE SET
        points_delta = solo_daily_player_stats.points_delta + excluded.points_delta,
        matches = solo_daily_player_stats.matches + 1,
        firsts = solo_daily_player_stats.firsts + excluded.firsts,
        updated_at = MAX(solo_daily_player_stats.updated_at, excluded.updated_at)
    `);
    const insertSeason = db.prepare(`
      INSERT INTO solo_season_player_stats
        (season_key, user_id, points_delta, matches, firsts, updated_at)
      VALUES (?, ?, ?, 1, ?, ?)
      ON CONFLICT(season_key, user_id) DO UPDATE SET
        points_delta = solo_season_player_stats.points_delta + excluded.points_delta,
        matches = solo_season_player_stats.matches + 1,
        firsts = solo_season_player_stats.firsts + excluded.firsts,
        updated_at = MAX(solo_season_player_stats.updated_at, excluded.updated_at)
    `);
    for (const entry of stats) {
      insertDay.run(entry.dayKey, entry.userId, entry.delta, entry.first, entry.at);
      insertSeason.run(entry.seasonKey, entry.userId, entry.delta, entry.first, entry.at);
    }
    db.prepare('INSERT INTO app_meta (key, value) VALUES (?, ?)')
      .run(markerKey, String(Date.now()));
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function liveLeaderboard(limit = 100) {
  return db.prepare(`
    SELECT user_id, display_name, rank_score, matches, firsts, max_han
    FROM user_profiles
    WHERE matches > 0
      AND user_id NOT LIKE 'bot:%'
      AND user_id NOT LIKE 'bot_%'
    ORDER BY rank_score DESC, firsts * 1.0 / matches DESC, updated_at ASC
    LIMIT ?
  `).all(Math.max(1, Math.min(200, Number(limit) || 100))).map((row, index) => ({
    position: index + 1,
    userId: row.user_id,
    displayName: row.display_name,
    rankScore: Number(row.rank_score),
    rankName: rankFor(row.rank_score).name,
    rankGroup: rankFor(row.rank_score).group,
    rankColor: rankFor(row.rank_score).color,
    rankedMatches: Number(row.matches),
    firstRate: Number(row.matches) ? Number(row.firsts) / Number(row.matches) : 0,
    maxHan: Number(row.max_han),
    legendHonors: legendHonorsForRow(row.user_id, row.rank_score, row.matches, row.firsts),
  }));
}

function ratingBasePoints(rank) {
  return ({ 1: 30, 2: 10, 3: -10, 4: -30 })[rank] ?? 0;
}

function pooledRatingBases(ranking) {
  const sorted = [...(ranking || [])].sort((left, right) => (
    Number(right.score || 0) - Number(left.score || 0)
  ));
  const bySeat = new Map();
  for (let start = 0; start < sorted.length;) {
    const score = Number(sorted[start].score || 0);
    let end = start + 1;
    while (end < sorted.length && Number(sorted[end].score || 0) === score) end += 1;
    const occupiedRanks = Array.from(
      { length: end - start },
      (_, offset) => start + offset + 1,
    );
    const pooled = occupiedRanks.reduce((sum, rank) => sum + ratingBasePoints(rank), 0);
    const shared = pooled / occupiedRanks.length;
    for (let index = start; index < end; index += 1) {
      bySeat.set(sorted[index].seat, shared);
    }
    start = end;
  }
  return bySeat;
}

function ratingDelta(rank, score, pooledBase = null) {
  const base = Number.isFinite(Number(pooledBase))
    ? Number(pooledBase)
    : ratingBasePoints(rank);
  const numericScore = Number.isFinite(Number(score)) ? Number(score) : 25000;
  const pointWeight = Math.round((numericScore - 25000) / 1000 * 2);
  return base + pointWeight;
}

function applyRatingDelta(current, delta) {
  // 不设上限、不降段；但排位分最低停在 0，不会出现负分。
  const next = (Number(current) || 0) + (Number(delta) || 0);
  return Math.max(0, next);
}

function recordCareer(room) {
  if (room.record?.ratedAt || !room.match?.ended) return;
  const ranking = rankedScores(room);
  const nonCompetitiveRules = matchCompetitiveRuleNames(room);
  const ranked = nonCompetitiveRules.length === 0;
  room.record.ranked = ranked;
  room.record.nonRanked = !ranked;
  room.record.nonCompetitiveRules = nonCompetitiveRules;
  if (!ranked) {
    // Custom rules are fixed when the match starts. Such a match must never
    // alter rank score, daily points, season points, or ranked match totals.
    room.record.unratedAt = now();
    room.record.ratingAlgorithm = '金手指或番缚对局不计排位分';
    room.record.ratingChanges = [];
    return;
  }
  const deltaBySeat = new Map();
  const baseBySeat = pooledRatingBases(ranking);
  for (const entry of ranking) {
    deltaBySeat.set(
      entry.seat,
      ratingDelta(entry.rank, entry.score, baseBySeat.get(entry.seat)),
    );
  }
  for (const player of room.players) {
    // AIOA 是真实账号；即使某条房间记录里丢了 userId，也要按陪练账号结算，
    // 否则它打完牌却不进排行榜。
    const ratingUserId = player.userId
      || (player.companion || player.userId === COMPANION_USER_ID ? COMPANION_USER_ID : '');
    if (player.isBot || !ratingUserId) continue;
    const profile = ensureProfile({ id: ratingUserId, name: player.name || COMPANION_NAME });
    const delta = deltaBySeat.get(player.seat) || 0;
    // 无上限、无降段保护：Rating 可以自由上升，最低固定在 0。
    const nextScore = applyRatingDelta(profile.rank_score, delta);
    const isFirst = ranking.find((entry) => entry.seat === player.seat)?.rank === 1;
    db.prepare(`
      UPDATE user_profiles
      SET rank_score = ?, matches = matches + 1, firsts = firsts + ?, updated_at = ?
      WHERE user_id = ?
    `).run(nextScore, isFirst ? 1 : 0, now(), ratingUserId);
    db.prepare(`
      INSERT INTO daily_player_stats
        (day_key, user_id, points_delta, matches, firsts, updated_at)
      VALUES (?, ?, ?, 1, ?, ?)
      ON CONFLICT(day_key, user_id) DO UPDATE SET
        points_delta = daily_player_stats.points_delta + excluded.points_delta,
        matches = daily_player_stats.matches + 1,
        firsts = daily_player_stats.firsts + excluded.firsts,
        updated_at = excluded.updated_at
    `).run(shanghaiDayKey(), ratingUserId, delta, isFirst ? 1 : 0, now());
    db.prepare(`
      INSERT INTO season_player_stats
        (season_key, user_id, points_delta, matches, firsts, updated_at)
      VALUES (?, ?, ?, 1, ?, ?)
      ON CONFLICT(season_key, user_id) DO UPDATE SET
        points_delta = season_player_stats.points_delta + excluded.points_delta,
        matches = season_player_stats.matches + 1,
        firsts = season_player_stats.firsts + excluded.firsts,
        updated_at = excluded.updated_at
    `).run(currentSeasonInfo().key, ratingUserId, delta, isFirst ? 1 : 0, now());
    if (room.matchSource === 'solo') {
      db.prepare(`
        INSERT INTO solo_daily_player_stats
          (day_key, user_id, points_delta, matches, firsts, updated_at)
        VALUES (?, ?, ?, 1, ?, ?)
        ON CONFLICT(day_key, user_id) DO UPDATE SET
          points_delta = solo_daily_player_stats.points_delta + excluded.points_delta,
          matches = solo_daily_player_stats.matches + 1,
          firsts = solo_daily_player_stats.firsts + excluded.firsts,
          updated_at = excluded.updated_at
      `).run(shanghaiDayKey(), ratingUserId, delta, isFirst ? 1 : 0, now());
      db.prepare(`
        INSERT INTO solo_season_player_stats
          (season_key, user_id, points_delta, matches, firsts, updated_at)
        VALUES (?, ?, ?, 1, ?, ?)
        ON CONFLICT(season_key, user_id) DO UPDATE SET
          points_delta = solo_season_player_stats.points_delta + excluded.points_delta,
          matches = solo_season_player_stats.matches + 1,
          firsts = solo_season_player_stats.firsts + excluded.firsts,
          updated_at = excluded.updated_at
      `).run(currentSeasonInfo().key, ratingUserId, delta, isFirst ? 1 : 0, now());
    }
  }
  room.record.ratedAt = now();
  room.record.ratingAlgorithm = '同分合并顺位基础分后平分 + 每千点差值×2';
  room.record.ratingChanges = ranking.map((entry) => ({
    userId: playerAt(room, entry.seat)?.userId || null,
    seat: entry.seat,
    rank: entry.rank,
    score: entry.score,
    base: baseBySeat.get(entry.seat) || 0,
    delta: deltaBySeat.get(entry.seat) || 0,
  }));
}

function recordYakuman(room, seat, result) {
  const player = playerAt(room, seat);
  if (!player?.userId || player.isBot || !result?.valid) return;
  // Entertaining custom-rule games never feed the competitive profile,
  // maximum-han record, or yakuman collection.
  if (room.match?.ranked === false || matchCompetitiveRuleNames(room).length) return;
  ensureProfile({ id: player.userId, name: player.name });
  const named = (result.yaku || []).filter((entry) => Number(entry.han || 0) >= 13
    && !['宝牌', '里宝牌'].includes(entry.name));
  const achievements = named.length
    ? named.map((entry) => entry.name)
    : Number(result.han || 0) >= 13 ? ['累计役满'] : [];
  const outcome = room.game.roundOutcome || {};
  const winningHand = Array.isArray(outcome.winningHand)
    ? [...outcome.winningHand]
    : [...(room.game.hands[seat] || [])];
  const snapshot = {
    hand: winningHand,
    winningHand,
    melds: clone(room.game.melds[seat] || []),
    yaku: achievements,
    han: result.han,
    fu: result.fu,
    points: result.points,
    winType: outcome.winType || '',
    winTile: Number.isInteger(outcome.winTile) ? outcome.winTile : null,
  };
  const profile = db.prepare('SELECT max_han, max_yaku_json FROM user_profiles WHERE user_id = ?')
    .get(player.userId);
  if (Number(result.han || 0) > Number(profile?.max_han || 0)) {
    db.prepare(`
      UPDATE user_profiles SET max_han = ?, max_yaku_json = ?, updated_at = ?
      WHERE user_id = ?
    `).run(Number(result.han), JSON.stringify(snapshot), now(), player.userId);
  }
  if (!achievements.length) return;
  for (const yaku of achievements) {
    db.prepare(`
      INSERT INTO yakuman_records
        (user_id, yaku_name, room_id, record_key, occurred_at, han, snapshot)
      VALUES (?, ?, '', '', ?, ?, ?)
    `).run(
      player.userId,
      canonicalYakumanName(yaku),
      now(),
      Number(result.han || 0),
      JSON.stringify(snapshot),
    );
  }
}

function refreshReplayArchiveCleanup(recordKey) {
  const archive = db.prepare(`
    SELECT cleanup_after FROM replay_archives WHERE record_key = ?
  `).get(String(recordKey));
  if (!archive) return;
  const favorite = db.prepare(`
    SELECT 1 AS value
    FROM record_preferences
    WHERE record_key = ? AND favorite = 1 AND deleted = 0
    LIMIT 1
  `).get(String(recordKey));
  if (favorite) {
    db.prepare(`
      UPDATE replay_archives SET cleanup_after = NULL WHERE record_key = ?
    `).run(String(recordKey));
    return;
  }
  const pending = db.prepare(`
    SELECT COUNT(*) AS count
    FROM replay_deliveries
    WHERE record_key = ? AND status <> 'delivered'
  `).get(String(recordKey));
  if (Number(pending?.count || 0) > 0) return;
  const cleanupAfter = now() + REPLAY_ARCHIVE_ACK_GRACE_MS;
  db.prepare(`
    UPDATE replay_archives
    SET cleanup_after = CASE
      WHEN cleanup_after IS NULL OR cleanup_after > ? THEN ?
      ELSE cleanup_after
    END
    WHERE record_key = ?
  `).run(cleanupAfter, cleanupAfter, String(recordKey));
}

function pendingReplayDeliveries(userId, limit = 20) {
  return db.prepare(`
    SELECT deliveries.record_key, deliveries.room_id, deliveries.seat,
           deliveries.status, deliveries.attempts, deliveries.next_retry_at,
           deliveries.last_error, archives.raw_bytes, archives.compressed_bytes,
           archives.created_at
    FROM replay_deliveries AS deliveries
    JOIN replay_archives AS archives
      ON archives.record_key = deliveries.record_key
    WHERE deliveries.user_id = ?
      AND deliveries.status IN ('pending', 'failed')
    ORDER BY deliveries.next_retry_at ASC, archives.created_at ASC
    LIMIT ?
  `).all(userId, Math.max(1, Math.min(50, Number(limit) || 20))).map((row) => ({
    recordKey: row.record_key,
    roomId: row.room_id,
    seat: Number(row.seat) || 0,
    status: row.status,
    attempts: Number(row.attempts) || 0,
    nextRetryAt: Number(row.next_retry_at) || 0,
    lastError: row.last_error || '',
    rawBytes: Number(row.raw_bytes) || 0,
    compressedBytes: Number(row.compressed_bytes) || 0,
    createdAt: Number(row.created_at) || 0,
  }));
}

function acknowledgeReplayDelivery(userId, recordKey) {
  const key = String(recordKey || '');
  const row = db.prepare(`
    SELECT * FROM replay_deliveries WHERE record_key = ? AND user_id = ?
  `).get(key, userId);
  if (!row) {
    const archive = db.prepare('SELECT 1 FROM replay_archives WHERE record_key = ?').get(key);
    if (!archive) throw apiError(410, 'REPLAY_EXPIRED', '这条复盘已从服务端缓存中清理。');
    throw apiError(404, 'REPLAY_DELIVERY_NOT_FOUND', '没有找到此玩家的复盘投递任务。');
  }
  const deliveredAt = now();
  db.prepare(`
    UPDATE replay_deliveries
    SET status = 'delivered', delivered_at = ?, last_attempt_at = ?, last_error = ''
    WHERE record_key = ? AND user_id = ?
  `).run(deliveredAt, deliveredAt, key, userId);
  db.prepare(`
    UPDATE replay_delivery_alerts
    SET resolved_at = ?
    WHERE record_key = ? AND user_id = ? AND resolved_at IS NULL
  `).run(deliveredAt, key, userId);
  refreshReplayArchiveCleanup(key);
  return {
    recordKey: key,
    deliveredAt,
    storage: replayStorageStatus(),
  };
}

function processReplayDeliveryRetries() {
  const at = now();
  const due = db.prepare(`
    SELECT deliveries.*
    FROM replay_deliveries AS deliveries
    JOIN replay_archives AS archives
      ON archives.record_key = deliveries.record_key
    WHERE deliveries.status IN ('pending', 'failed')
      AND deliveries.next_retry_at <= ?
    ORDER BY deliveries.next_retry_at ASC
    LIMIT 100
  `).all(at);
  for (const delivery of due) {
    const attempts = Number(delivery.attempts || 0) + 1;
    const waited = at - Number(delivery.last_attempt_at || delivery.next_retry_at || at);
    const failed = waited >= REPLAY_DELIVERY_ALERT_AFTER_MS;
    const nextDelay = attempts >= 3 ? 300_000 : 60_000;
    db.prepare(`
      UPDATE replay_deliveries
      SET status = ?, attempts = ?, next_retry_at = ?, last_attempt_at = ?,
          last_error = ?
      WHERE record_key = ? AND user_id = ?
    `).run(
      failed ? 'failed' : 'pending',
      attempts,
      at + nextDelay,
      at,
      failed ? '客户端未在规定时间内确认复盘缓存完成。' : '',
      delivery.record_key,
      delivery.user_id,
    );
    if (failed) {
      addReplayAlert({
        recordKey: delivery.record_key,
        userId: delivery.user_id,
        roomId: delivery.room_id,
        kind: 'delivery_timeout',
        message: '对局记录下发异常，客户端未在 10 秒内确认缓存。',
      });
    }
  }
}

function cleanupExpiredReplayArchives() {
  const at = now();
  const expired = db.prepare(`
    SELECT record_key FROM replay_archives
    WHERE cleanup_after IS NOT NULL AND cleanup_after <= ?
  `).all(at);
  for (const row of expired) {
    db.prepare(`
      UPDATE replay_deliveries
      SET status = 'expired', last_error = '服务端临时复盘缓存已过期。'
      WHERE record_key = ? AND status <> 'delivered'
    `).run(row.record_key);
    db.prepare('DELETE FROM replay_archives WHERE record_key = ?').run(row.record_key);
  }
}

// Older rows kept the whole replay inline inside room_records. Move them into
// the compressed archive table, oldest first, and shrink the row to its
// summary so the server stops paying JSON-level storage for every user.
// The legacy payload stays untouched whenever the quarantine would break the
// quota, so a full budget never destroys a record.
function migrateLegacyReplayArchives({ limit = 20 } = {}) {
  const take = Math.max(1, Math.min(200, Number(limit) || 20));
  const candidates = db.prepare(`
    SELECT record_key, room_id, MAX(updated_at) AS updated_at
    FROM room_records
    WHERE payload LIKE '%"replay"%'
      AND record_key NOT IN (SELECT record_key FROM replay_archives)
    GROUP BY record_key, room_id
    ORDER BY updated_at ASC
    LIMIT ?
  `).all(take);
  const result = {
    migrated: 0,
    skipped: 0,
    remainingCandidates: 0,
    stoppedByQuota: false,
    records: [],
  };
  for (const candidate of candidates) {
    const holders = db.prepare(`
      SELECT user_id, payload FROM room_records WHERE record_key = ?
    `).all(candidate.record_key);
    let source = null;
    for (const holder of holders) {
      try {
        const parsed = JSON.parse(holder.payload);
        if (Array.isArray(parsed?.replay?.rounds)) {
          source = parsed;
          break;
        }
      } catch {
        // A corrupt legacy row must not abort the rest of the migration.
      }
    }
    if (!source) {
      result.skipped += 1;
      continue;
    }
    const raw = Buffer.from(JSON.stringify(source), 'utf8');
    const compressed = gzipSync(raw, { level: 9 });
    const status = replayStorageStatus();
    if (compressed.length > REPLAY_ARCHIVE_MAX_BYTES || compressed.length > status.remainingBytes) {
      result.stoppedByQuota = true;
      break;
    }
    const summary = { ...source };
    delete summary.replay;
    const summaryPayload = JSON.stringify(summary);
    const createdAt = now();
    const favorite = db.prepare(`
      SELECT 1 AS value FROM record_preferences
      WHERE record_key = ? AND favorite = 1 AND deleted = 0
      LIMIT 1
    `).get(candidate.record_key);
    const cleanupAfter = favorite ? null : createdAt + REPLAY_ARCHIVE_MAX_AGE_MS;
    const contentHash = crypto.createHash('sha256').update(raw).digest('hex');
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(`
        INSERT INTO replay_archives
          (record_key, room_id, codec, payload, raw_bytes, compressed_bytes,
           created_at, cleanup_after, content_hash)
        VALUES (?, ?, 'gzip', ?, ?, ?, ?, ?, ?)
      `).run(
        candidate.record_key,
        candidate.room_id,
        compressed,
        raw.length,
        compressed.length,
        createdAt,
        cleanupAfter,
        contentHash,
      );
      db.prepare('UPDATE room_records SET payload = ? WHERE record_key = ?')
        .run(summaryPayload, candidate.record_key);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    result.migrated += 1;
    result.records.push({
      recordKey: candidate.record_key,
      rawBytes: raw.length,
      compressedBytes: compressed.length,
      favorited: Boolean(favorite),
    });
  }
  const remaining = db.prepare(`
    SELECT COUNT(DISTINCT record_key) AS count
    FROM room_records
    WHERE payload LIKE '%"replay"%'
      AND record_key NOT IN (SELECT record_key FROM replay_archives)
  `).get();
  result.remainingCandidates = Number(remaining?.count) || 0;
  result.storage = replayStorageStatus();
  return result;
}

function recordPreference(userId, recordKey, patch = {}) {
  const row = db.prepare(`
    SELECT * FROM room_records WHERE user_id = ? AND record_key = ?
  `).get(userId, String(recordKey));
  if (!row) throw apiError(404, 'RECORD_NOT_FOUND', '没有找到这条对局记录。');
  const current = db.prepare(`
    SELECT * FROM record_preferences
    WHERE user_id = ? AND room_id = ? AND record_key = ?
  `).get(userId, row.room_id, row.record_key);
  const favorite = Object.hasOwn(patch, 'favorite')
    ? Boolean(patch.favorite)
    : Boolean(current?.favorite);
  const deleted = Object.hasOwn(patch, 'deleted')
    ? Boolean(patch.deleted)
    : Boolean(current?.deleted);
  if (deleted && favorite) {
    throw apiError(409, 'FAVORITE_LOCKED', '收藏的对局需先取消收藏才能删除。');
  }
  db.prepare(`
    INSERT INTO record_preferences
      (user_id, room_id, record_key, favorite, deleted, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, room_id, record_key) DO UPDATE SET
      favorite = excluded.favorite,
      deleted = excluded.deleted,
      updated_at = excluded.updated_at
  `).run(userId, row.room_id, row.record_key, favorite ? 1 : 0, deleted ? 1 : 0, now());
  if (deleted) {
    // Deleting from history has to free the bytes too. Drop this player's own
    // row first, then reclaim the shared archive only when nobody else still
    // holds the match and no one has it favorited.
    db.prepare(`
      DELETE FROM room_records WHERE user_id = ? AND record_key = ?
    `).run(userId, row.record_key);
    const remainingRows = db.prepare(`
      SELECT COUNT(*) AS count FROM room_records WHERE record_key = ?
    `).get(row.record_key);
    const stillFavorited = db.prepare(`
      SELECT 1 AS value FROM record_preferences
      WHERE record_key = ? AND favorite = 1 AND deleted = 0
      LIMIT 1
    `).get(row.record_key);
    if (Number(remainingRows?.count || 0) === 0 && !stillFavorited) {
      db.prepare('DELETE FROM replay_deliveries WHERE record_key = ?').run(row.record_key);
      db.prepare('DELETE FROM replay_delivery_alerts WHERE record_key = ?').run(row.record_key);
      db.prepare('DELETE FROM replay_archives WHERE record_key = ?').run(row.record_key);
    }
    return { favorite, deleted };
  }
  refreshReplayArchiveCleanup(row.record_key);
  return { favorite, deleted };
}

function projectMeldsForViewer(melds, viewerSeat, revealConcealed) {
  return (melds || []).map((seatMelds, seat) => (seatMelds || []).map((meld) => {
    if (meld?.type !== 'ankan' || seat === viewerSeat || revealConcealed) return meld;
    return {
      ...meld,
      // A declared concealed kan is public information. In the physical
      // display both outer tiles stay face down while the two centre tiles
      // reveal the kan rank. Keep the tile values at the authority boundary
      // and expose only the intended back positions.
      hiddenTiles: true,
      backIndices: [0, 3],
      visibleIndices: [1, 2],
    };
  }));
}

function replayFor(userId, recordKey, view = 'god', seat = 0) {
  const preference = db.prepare(`
    SELECT deleted FROM record_preferences WHERE user_id = ? AND record_key = ?
  `).get(userId, String(recordKey));
  if (Number(preference?.deleted) === 1) {
    throw apiError(404, 'REPLAY_DELETED', '这条对局记录已删除。');
  }
  const owned = db.prepare(`
    SELECT 1 AS owned FROM room_records WHERE user_id = ? AND record_key = ? LIMIT 1
  `).get(userId, String(recordKey));
  if (!owned) throw apiError(404, 'REPLAY_NOT_FOUND', '没有找到这局回放。');
  const archive = db.prepare(`
    SELECT codec, payload FROM replay_archives WHERE record_key = ?
  `).get(String(recordKey));
  let record;
  if (archive) {
    const raw = archive.codec === 'gzip'
      ? gunzipSync(Buffer.from(archive.payload))
      : Buffer.from(archive.payload);
    record = JSON.parse(raw.toString('utf8'));
  } else {
    // Reading the summary payload is only necessary for legacy rows that were
    // completed before replay archives and their compact history rows existed.
    // Modern archives already contain the full record, so avoid loading the
    // separate room_records JSON on every replay open.
    const row = db.prepare(`
      SELECT payload FROM room_records WHERE user_id = ? AND record_key = ?
    `).get(userId, String(recordKey));
    if (!row) throw apiError(404, 'REPLAY_NOT_FOUND', '没有找到这局回放。');
    record = JSON.parse(row.payload);
  }
  if (!record?.replay || !Array.isArray(record.replay.rounds)) {
    throw apiError(410, 'REPLAY_EXPIRED', '这条复盘已从服务端缓存中清理，本机也没有保存副本。');
  }
  record.players = canonicalRecordPlayers(record.players);
  record.replay = record.replay || { rounds: [] };
  if (view === 'player') {
    const playerSeat = Math.max(0, Math.min(3, Number(seat) || 0));
    const maskOpponentValues = (values, fill = false) => (values || []).map((value, index) => (
      index === playerSeat ? value : fill
    ));
    record.replay = {
      rounds: record.replay.rounds.map((round) => ({
        ...round,
        initialHands: round.initialHands?.map((hand, index) => (
          index === playerSeat ? hand : Array.from({ length: hand.length }, () => 0)
        )) || [],
        events: round.events?.map((event) => ({
          ...event,
          state: event.state ? {
            ...event.state,
            drawnValue: Number.isInteger(event.seat) && event.seat === playerSeat
              ? event.state.drawnValue
              : null,
            hands: event.state.hands?.map((hand, index) => (
              index === playerSeat ? hand : Array.from({ length: hand.length }, () => 0)
            )) || [],
            melds: projectMeldsForViewer(event.state.melds, playerSeat, false),
            // Only the viewer may see their own private furiten state.
            furiten: maskOpponentValues(event.state.furiten, false),
            // Match the live-room projection: exact waits and pass/furiten
            // decisions for other seats are private competitive information.
            // A replay must not turn them into a post-game information leak.
            riichiWaits: maskOpponentValues(event.state.riichiWaits, null),
            permanentFuriten: maskOpponentValues(event.state.permanentFuriten, false),
            passedRon: maskOpponentValues(event.state.passedRon, false),
            // Ura indicators become visible with the winning riichi hand.
            uraIndicators: event.state.uraRevealed
              ? event.state.uraIndicators || []
              : (event.state.uraIndicators || []).map(() => 0),
          } : null,
        })) || [],
      })),
      viewSeat: playerSeat,
    };
  }
  return record;
}

function enqueueMatchmaking(user) {
  const profile = ensureProfile(user);
  const assignment = db.prepare(
    'SELECT room_id FROM matchmaking_assignments WHERE user_id = ?',
  ).get(user.id);
  if (assignment) {
    const assignedRoom = rooms.get(assignment.room_id);
    const assignedPlayer = assignedRoom?.players.find((player) => player.userId === user.id);
    if (assignedRoom?.status === 'playing' && assignedPlayer) {
      return matchmakingStatus(user);
    }
    db.prepare('DELETE FROM matchmaking_assignments WHERE user_id = ?').run(user.id);
  }
  const activeRoom = activeRoomFor(user.id);
  if (activeRoom) {
    throw apiError(409, 'MATCH_LOCKED', '当前半庄尚未结算，不能进入匹配队列。');
  }
  db.prepare('DELETE FROM matchmaking_assignments WHERE user_id = ?').run(user.id);
  db.prepare(`
    INSERT INTO matchmaking_queue (user_id, display_name, enqueued_at)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET display_name = excluded.display_name
  `).run(user.id, String(profile.display_name || '玩家').slice(0, 20), now());
  if (user.id !== COMPANION_USER_ID) ensureCompanionQueued();
  return matchmakingStatus(user);
}

function cancelMatchmaking(user) {
  db.prepare('DELETE FROM matchmaking_queue WHERE user_id = ?').run(user.id);
  cleanupCompanionMatchmaking();
  return matchmakingStatus(user);
}

function matchmakingStatus(user) {
  if (user.id !== COMPANION_USER_ID) cleanupCompanionMatchmaking();
  const assignment = db.prepare(`
    SELECT room_id, matched_at FROM matchmaking_assignments WHERE user_id = ?
  `).get(user.id);
  if (assignment) {
    const assignedRoom = rooms.get(assignment.room_id);
    const assignedPlayer = assignedRoom?.players?.find((player) => (
      player.userId === user.id && !player.isBot
    ));
    if (assignedRoom && assignedPlayer) {
      return {
        queued: false,
        matched: true,
        matchedRoomId: assignment.room_id,
        matchedAt: Number(assignment.matched_at),
        position: null,
        remainingMs: 0,
        playerCount: null,
      };
    }
    // A room can disappear after a restart, an abandoned lobby cleanup, or a
    // player leaving a settled room. Heal the stale assignment instead of
    // trapping the player in a matched state that has no accessible room.
    db.prepare('DELETE FROM matchmaking_assignments WHERE user_id = ?').run(user.id);
  }
  const row = db.prepare('SELECT * FROM matchmaking_queue WHERE user_id = ?').get(user.id);
  if (!row) return { queued: false, position: null, remainingMs: 0, playerCount: null };
  const players = db.prepare(`
    SELECT user_id, enqueued_at FROM matchmaking_queue ORDER BY enqueued_at ASC, user_id ASC
  `).all();
  const oldestEnqueuedAt = Number(players[0]?.enqueued_at) || Number(row.enqueued_at);
  return {
    queued: true,
    position: players.findIndex((entry) => entry.user_id === user.id) + 1,
    playerCount: players.length,
    minimumPlayers: 2,
    remainingMs: Math.max(0, MATCHMAKING_TIMEOUT_MS - (now() - oldestEnqueuedAt)),
    expiresAt: oldestEnqueuedAt + MATCHMAKING_TIMEOUT_MS,
  };
}

function takeMatchmakingGroup() {
  cleanupCompanionMatchmaking();
  const rows = db.prepare(`
    SELECT user_id, display_name, enqueued_at
    FROM matchmaking_queue
    ORDER BY enqueued_at ASC, user_id ASC
    LIMIT 4
  `).all();
  return rows.length === 4 ? rows : null;
}

function takeTimedOutMatchmakingGroup() {
  cleanupCompanionMatchmaking();
  const cutoff = now() - MATCHMAKING_TIMEOUT_MS;
  const oldest = db.prepare(`
    SELECT enqueued_at
    FROM matchmaking_queue
    ORDER BY enqueued_at ASC, user_id ASC
    LIMIT 1
  `).get();
  if (!oldest || Number(oldest.enqueued_at) > cutoff) return null;
  // Once the oldest waiter reaches the timeout, match the current FIFO queue
  // as one group and let the server fill only the missing seats with bots.
  // Returning just the expired rows strands fresh human entrants behind a
  // bot-filled match even when four humans are already queued.
  return db.prepare(`
    SELECT user_id, display_name, enqueued_at
    FROM matchmaking_queue
    ORDER BY enqueued_at ASC, user_id ASC
    LIMIT 4
  `).all();
}

function removeMatchmakingUsers(userIds) {
  const statement = db.prepare('DELETE FROM matchmaking_queue WHERE user_id = ?');
  userIds.forEach((userId) => statement.run(userId));
  cleanupCompanionMatchmaking();
}

// 匹配优先补进玩家已经创建、但还没满四人的等待房间。房主仍然是建房的人。
function admitMatchmakingUsersToWaitingRooms(limit = 4) {
  cleanupCompanionMatchmaking();
  const queued = db.prepare(`
    SELECT user_id, display_name
    FROM matchmaking_queue
    ORDER BY enqueued_at ASC, user_id ASC
  `).all();
  if (!queued.length) return [];
  const openRooms = [...rooms.values()]
    .filter((room) => room
      && room.status === 'waiting'
      && !room.botExhibition
      && room.matchSource === 'room'
      && room.players.length < 4)
    // 先补最接近满桌的房间，减少空座位。
    .sort((left, right) => right.players.length - left.players.length);
  const admitted = [];
  for (const room of openRooms) {
    while (room.players.length < 4 && queued.length && admitted.length < limit) {
      const entry = queued.shift();
      if (!entry) break;
      if (room.kickedUserIds?.includes(entry.user_id)) continue;
      if (room.players.some((player) => player.userId === entry.user_id)) continue;
      try {
        joinRoom(
          { id: entry.user_id, name: entry.display_name },
          room.joinCode,
          entry.display_name,
        );
        if (entry.user_id === COMPANION_USER_ID) {
          // AIOA 进的是普通房间：保留房主不变，但要标记为陪练座位，
          // 由 AI 决策层接管，并自动准备。
          const joined = room.players.find((player) => player.userId === COMPANION_USER_ID);
          if (joined) {
            joined.companion = true;
            joined.avatar = 'north';
            joined.ready = true;
          }
          room.aiCompanionMemory ||= {
            rounds: 0,
            dealIns: 0,
            aggression: 0.56,
            opponentRiichi: {},
            opponentSpeed: 0,
          };
        }
        recordMatchAssignment(entry.user_id, room.id);
        admitted.push({ userId: entry.user_id, roomId: room.id });
      } catch {
        queued.unshift(entry);
        break;
      }
    }
  }
  return admitted;
}

function recordMatchAssignment(userId, roomId) {
  db.prepare(`
    INSERT INTO matchmaking_assignments (user_id, room_id, matched_at)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      room_id = excluded.room_id,
      matched_at = excluded.matched_at
  `).run(String(userId), String(roomId), now());
}

function socialState(user) {
  ensureProfile(user);
  const friends = db.prepare(`
    SELECT CASE WHEN friendships.owner_id = ? THEN friendships.friend_id
      ELSE friendships.owner_id END AS related_id,
      friendships.status, friendships.created_at,
      profiles.display_name, profiles.rank_score, profiles.matches, profiles.firsts
    FROM friendships
    LEFT JOIN user_profiles AS profiles
      ON profiles.user_id = CASE WHEN friendships.owner_id = ?
        THEN friendships.friend_id ELSE friendships.owner_id END
    WHERE friendships.owner_id = ? OR friendships.friend_id = ?
    ORDER BY friendships.status, friendships.created_at DESC
  `).all(user.id, user.id, user.id, user.id).map((row) => ({
    userId: row.related_id,
    displayName: row.display_name || '玩家',
    status: row.status,
    rankScore: Number(row.rank_score || 0),
    rankName: rankFor(row.rank_score || 0).name,
    rankGroup: rankFor(row.rank_score || 0).group,
    rankColor: rankFor(row.rank_score || 0).color,
    rankedMatches: Number(row.matches || 0),
    firstRate: Number(row.matches) ? Number(row.firsts) / Number(row.matches) : 0,
  }));
  const messages = db.prepare(`
    SELECT id, from_user, to_user, body, created_at
    FROM direct_messages
    WHERE from_user = ? OR to_user = ?
    ORDER BY created_at DESC LIMIT 100
  `).all(user.id, user.id);
  return { friends, messages };
}

function sendFriendRequest(user, friendUserId) {
  if (!friendUserId || friendUserId === user.id) {
    throw apiError(400, 'INVALID_FRIEND', '不能添加自己为好友。');
  }
  const target = db.prepare('SELECT user_id, display_name FROM user_profiles WHERE user_id = ?')
    .get(String(friendUserId));
  if (!target) throw apiError(404, 'PLAYER_NOT_FOUND', '没有找到该玩家。');
  db.prepare(`
    INSERT INTO friendships (owner_id, friend_id, status, created_at)
    VALUES (?, ?, 'pending', ?)
    ON CONFLICT(owner_id, friend_id) DO NOTHING
  `).run(user.id, target.user_id, now());
  return socialState(user);
}

function acceptFriendRequest(user, requesterId) {
  const pending = db.prepare(`
    SELECT * FROM friendships WHERE owner_id = ? AND friend_id = ? AND status = 'pending'
  `).get(String(requesterId), user.id);
  if (!pending) throw apiError(404, 'FRIEND_REQUEST_NOT_FOUND', '没有待处理的好友申请。');
  db.prepare(`
    UPDATE friendships SET status = 'accepted'
    WHERE owner_id = ? AND friend_id = ?
  `).run(pending.owner_id, user.id);
  db.prepare(`
    INSERT INTO friendships (owner_id, friend_id, status, created_at)
    VALUES (?, ?, 'accepted', ?)
    ON CONFLICT(owner_id, friend_id) DO UPDATE SET status = 'accepted'
  `).run(user.id, pending.owner_id, now());
  return socialState(user);
}

function sendDirectMessage(user, friendUserId, body) {
  const text = String(body || '').trim().slice(0, 500);
  if (!text) throw apiError(400, 'EMPTY_MESSAGE', '私聊内容不能为空。');
  const friend = db.prepare('SELECT user_id FROM user_profiles WHERE user_id = ?')
    .get(String(friendUserId));
  if (!friend) throw apiError(404, 'PLAYER_NOT_FOUND', '没有找到该玩家。');
  db.prepare(`
    INSERT INTO direct_messages (from_user, to_user, body, created_at)
    VALUES (?, ?, ?, ?)
  `).run(user.id, friend.user_id, text, now());
  return socialState(user);
}

function makeRecord(room, detail = '房间已创建') {
  return {
    roomId: room.id,
    recordKey: `${room.id}-${now()}`,
    createdAt: now(),
    updatedAt: now(),
    status: '等待准备',
    completed: false,
    abandoned: false,
    matchSource: room.matchSource === 'solo'
      ? 'solo'
      : room.matchSource === 'companion' ? 'companion' : 'room',
    host: room.players.find((player) => !player.isBot)?.name || room.players[0]?.name || '',
    settings: { ...room.settings },
    players: canonicalRecordPlayers(room.players),
    rounds: [],
    events: [{ at: now(), type: '房间', detail }],
    finalScores: null,
    ranking: [],
    winners: [],
    ranked: true,
    nonRanked: false,
    nonCompetitiveRules: [],
  };
}

function canonicalRecordPlayers(players) {
  return (Array.isArray(players) ? players : [])
    .map((player, index) => {
      const explicitSeat = Number(player?.seat);
      const seat = player?.seat !== null
        && player?.seat !== undefined
        && player?.seat !== ''
        && Number.isInteger(explicitSeat)
        && explicitSeat >= 0
        && explicitSeat <= 3
        ? explicitSeat
        : index;
      return {
        seat,
        name: player?.name || `玩家${seat + 1}`,
        isBot: Boolean(player?.isBot),
        avatar: player?.avatar,
      };
    })
    .sort((left, right) => left.seat - right.seat);
}

function matchRuleValue(room, key, fallback = false) {
  const matchRules = room?.match?.rules;
  if (matchRules && Object.hasOwn(matchRules, key)) return Boolean(matchRules[key]);
  const recordSettings = room?.record?.settings;
  if (recordSettings && Object.hasOwn(recordSettings, key)) {
    return Boolean(recordSettings[key]);
  }
  return Boolean(room?.settings?.[key] ?? fallback);
}

function matchRuleNumber(room, key, fallback = 0) {
  const matchRules = room?.match?.rules;
  if (matchRules && Object.hasOwn(matchRules, key)) return Number(matchRules[key]) || fallback;
  const recordSettings = room?.record?.settings;
  if (recordSettings && Object.hasOwn(recordSettings, key)) {
    return Number(recordSettings[key]) || fallback;
  }
  return Number(room?.settings?.[key]) || fallback;
}

function matchCompetitiveRuleNames(room) {
  return [
    matchRuleValue(room, 'goldenFinger') ? '金手指' : '',
    matchRuleValue(room, 'fanLock') ? '番缚' : '',
  ].filter(Boolean);
}

function addRecordEvent(room, type, detail) {
  if (!room.record) return;
  room.record.updatedAt = now();
  room.record.events ||= [];
  // Match archives are the authoritative audit trail. Retain every action
  // through settlement so long hanchan do not lose their opening sequence.
  room.record.events.push({ at: now(), type, detail });
}

function replaySnapshot(room) {
  const game = room.game;
  if (!game) return null;
  return {
    turn: game.turn,
    phase: game.phase,
    drawn: Boolean(game.drawn),
    drawnIndex: Number.isInteger(game.drawnIndex) ? game.drawnIndex : null,
    drawnValue: Number.isInteger(game.drawnValue) ? game.drawnValue : null,
    hands: clone(game.hands),
    melds: clone(game.melds),
    rivers: clone(game.rivers),
    riichi: [...game.riichi],
    riichiDiscardIndices: [...(game.riichiDiscardIndices || [null, null, null, null])],
    wallCount: game.wall.length,
    doraIndicators: [...game.doraIndicators],
    uraIndicators: [...(game.uraIndicators || [])],
    scores: [0, 1, 2, 3].map((seat) => Number(playerAt(room, seat)?.score || 0)),
    furiten: [...(game.furiten || [false, false, false, false])],
    uraRevealed: Boolean(game.uraRevealed),
    dealer: room.match?.dealer ?? 0,
    roundWind: room.match?.roundWind || 'E',
    roundNumber: room.match?.roundNumber || 1,
    honba: room.match?.honba || 0,
    sticks: room.match?.sticks || 0,
    dice: [...(game.dice || [])],
  };
}

function logReplay(room, type, detail = '', extra = {}) {
  if (!room.record) return;
  room.record.replay ||= { rounds: [] };
  const round = room.record.replay.rounds.at(-1);
  if (!round) return;
  round.events ||= [];
  round.events.push({
    at: now(),
    type,
    detail,
    ...extra,
    state: replaySnapshot(room),
  });
  round.events = round.events.slice(-300);
}

function roomLabel(room) {
  if (!room.match) return '';
  return `${WIND_LABELS[windIndex(room.match.roundWind)]}${room.match.roundNumber}局 · ${room.match.honba}本场`;
}

function windIndex(wind) {
  return wind === 'S' ? 1 : wind === 'W' ? 2 : 0;
}

function seatWind(room, seat) {
  return (seat - room.match.dealer + 4) % 4;
}

function playerAt(room, seat) {
  return room.players.find((player) => player.seat === seat);
}

function humanControlled(room, seat) {
  const player = playerAt(room, seat);
  return Boolean(player && !player.isBot && !player.companion && !player.autoPlay);
}

function botControlled(room, seat) {
  const player = playerAt(room, seat);
  return Boolean(player?.isBot || player?.companion || player?.autoPlay);
}

function allSeatsBotControlled(room) {
  // Auto-played human seats use the same authoritative bot logic as native
  // bots. They can automatically acknowledge their own seat, but the room must
  // still retain the final result for the full return window so a returning
  // human can inspect it and reclaim control.
  return Boolean(room.players.length === 4
    && room.players.every((player) => botControlled(room, player.seat)));
}

function allSeatsNativeBots(room) {
  return Boolean(room.players.length === 4
    && room.players.every((player) => player.isBot));
}

function doraTileValues(indicators = []) {
  return indicators.filter(Number.isInteger).map((indicator) => {
    if (indicator < 27) {
      const start = Math.floor(indicator / 9) * 9;
      return start + ((indicator - start + 1) % 9);
    }
    if (indicator <= 30) return 27 + ((indicator - 27 + 1) % 4);
    return 31 + ((indicator - 31 + 1) % 3);
  });
}

function namedYakuman(result) {
  return Boolean(result?.yaku?.some((item) => Number(item.han || 0) >= 13));
}

function resultWithDora(room, seat, concealed, result, winType, extra = {}) {
  if (!result?.valid) return result;
  const game = room.game;
  const melds = game.melds[seat] || [];
  const dealer = seat === room.match.dealer;
  if (namedYakuman(result)) {
    const yaku = result.yaku.filter((item) => !['宝牌', '里宝牌'].includes(item.name));
    const han = yaku.reduce((sum, item) => sum + Number(item.han || 0), 0);
    return {
      ...result,
      yaku,
      yakuNames: yaku.map((item) => item.name),
      han,
      dora: 0,
      uraDora: 0,
      points: scoreHand(han, result.fu, {
        dealer,
        winType,
        honba: room.match.honba,
      }),
    };
  }
  const allTiles = [...concealed, ...melds.flatMap((meld) => meld.tiles || [])];
  const doraValues = doraTileValues(game.doraIndicators || []);
  const dora = allTiles.reduce((sum, tile) => sum + doraValues.filter((value) => value === tile).length, 0);
  const yaku = [...(result.yaku || [])];
  if (dora) yaku.push({ name: '宝牌', han: dora, hanText: `${dora}番` });
  yaku.sort((left, right) => Number(right.han || 0) - Number(left.han || 0));
  const han = Number(result.han || 0) + dora;
  return {
    ...result,
    yaku,
    yakuNames: yaku.map((item) => item.name),
    han,
    dora,
    points: scoreHand(han, result.fu, {
      dealer,
      winType,
      honba: room.match.honba,
    }),
  };
}

function evaluateWin(room, seat, concealed, winType, fromSeat = null, extra = {}) {
  const game = room.game;
  const melds = game.melds[seat] || [];
  const winTile = extra.winTile ?? (winType === 'tsumo' ? game.drawnValue : concealed.at(-1));
  const beforeWinTiles = extra.beforeWinTiles ?? (winType === 'ron' ? game.hands[seat] : null);
  const base = analyzeHand(concealed, melds, {
    seatWind: seatWind(room, seat),
    roundWind: room.match.roundWind,
    winType,
    winTile,
    beforeWinTiles,
    riichi: Boolean(game.riichi[seat]),
    doubleRiichi: Boolean(game.doubleRiichi[seat]),
    ippatsu: Boolean(game.ippatsu[seat]),
    honba: room.match.honba,
    dealer: seat === room.match.dealer,
    haitei: winType === 'tsumo' && game.wall.length === 0 && !game.replacementDraw,
    houtei: winType === 'ron' && game.wall.length === 0,
    rinshan: winType === 'tsumo' && Boolean(game.replacementDraw),
    chankan: Boolean(extra.chankan),
    tenhou: winType === 'tsumo'
      && seat === room.match.dealer
      && game.drawCounts[seat] === 1
      && !game.callsMade,
    chiihou: winType === 'tsumo'
      && seat !== room.match.dealer
      && game.drawCounts[seat] === 1
      && !game.callsMade,
  });
  return resultWithDora(room, seat, concealed, base, winType, extra);
}

function addUraToResult(room, seat, result, winType, extra = {}) {
  if (!result?.valid) return result;
  const game = room.game;
  if (!game.riichi[seat] && !game.doubleRiichi[seat]) return result;
  if (namedYakuman(result)) return result;
  const winningTiles = Array.isArray(extra.winningHandTiles)
    ? extra.winningHandTiles
    : [
      ...(game.hands[seat] || []),
      ...(winType === 'ron' && Number.isInteger(extra.winTile) ? [extra.winTile] : []),
      ...(game.melds[seat] || []).flatMap((meld) => meld.tiles || []),
    ];
  const uraValues = doraTileValues(game.uraIndicators || []);
  const uraDora = winningTiles.reduce((sum, tile) => sum + uraValues.filter((value) => value === tile).length, 0);
  if (!uraDora) return result;
  const yaku = [...result.yaku];
  yaku.push({ name: '里宝牌', han: uraDora, hanText: `${uraDora}番` });
  yaku.sort((left, right) => Number(right.han || 0) - Number(left.han || 0));
  const han = Number(result.han || 0) + uraDora;
  return {
    ...result,
    yaku,
    yakuNames: yaku.map((item) => item.name),
    han,
    uraDora,
    points: scoreHand(han, result.fu, {
      dealer: seat === room.match.dealer,
      winType,
      honba: room.match.honba,
    }),
  };
}

function resultWithUra(room, seat, result, winType, extra = {}) {
  if (!result?.valid) return result;
  const game = room.game;
  if (!game.riichi[seat] && !game.doubleRiichi[seat]) return result;
  game.uraRevealed = true;
  game.uraRevealToken = `${now()}-${seat}-${room.match.roundsPlayed}`;
  return addUraToResult(room, seat, result, winType, extra);
}

function passesFanThreshold(room, result, seat = null, winType = null, extra = {}) {
  if (!matchRuleValue(room, 'fanLock')) return true;
  // Ura dora remains concealed until the win, but it is part of the final
  // hand and must count toward fan-lock eligibility.
  const thresholdResult = Number.isInteger(seat) && winType
    ? addUraToResult(room, seat, result, winType, extra)
    : result;
  return Number(thresholdResult?.han || 0) >= matchRuleNumber(room, 'minHan', 2);
}

function isStructuralWin(result) {
  return Boolean(result?.valid
    || result?.yaku?.some((item) => Number(item.han || 0) === 0));
}

function winningTiles(room, seat, concealed = null, melds = null, extra = {}, options = {}) {
  const game = room.game;
  const hand = concealed || game.hands[seat];
  const handMelds = melds || game.melds[seat];
  const counts = countsOf(hand);
  const waits = [];
  for (let tile = 0; tile < TILE_COUNT; tile += 1) {
    if (counts[tile] >= 4) continue;
    const testHand = [...hand, tile];
    const previousMelds = game.melds[seat];
    game.melds[seat] = handMelds;
    const result = evaluateWin(room, seat, testHand, 'ron', null, {
      ...extra,
      winTile: tile,
      beforeWinTiles: hand,
    });
    game.melds[seat] = previousMelds;
    if (options.structural
      ? isStructuralWin(result)
      : result?.valid && passesFanThreshold(room, result, seat, 'ron', {
        ...extra,
        winTile: tile,
        beforeWinTiles: hand,
        winningHandTiles: [...testHand, ...handMelds.flatMap((meld) => meld.tiles || [])],
      })) {
      waits.push(tile);
    }
  }
  return waits;
}

function isFuriten(room, seat) {
  const game = room.game;
  return Boolean(game?.furiten?.[seat]
    || game?.permanentFuriten?.[seat]
    || game?.passedRon?.[seat]);
}

function refreshRiverFuriten(room, seat) {
  const game = room.game;
  if (!isTenpai(game.hands[seat], game.melds[seat])) {
    game.furiten[seat] = false;
    return false;
  }
  const waits = new Set(winningTiles(room, seat, null, null, {}, { structural: true }));
  game.furiten[seat] = (game.rivers[seat] || []).some((tile) => waits.has(tile));
  return game.furiten[seat];
}

function canStartKan(room) {
  const game = room.game;
  return game.totalKans < MAX_KANS
    && game.rinshanIndex < MAX_KANS
    && game.wall.length > 0
    && Number.isInteger(game.deadWall[game.rinshanIndex]);
}

function addKanDora(room) {
  const game = room.game;
  const indicator = game.deadWall[game.kanCount + 5];
  const ura = game.deadWall[game.kanCount + 10];
  if (Number.isInteger(indicator)) game.doraIndicators.push(indicator);
  if (Number.isInteger(ura)) game.uraIndicators.push(ura);
  game.kanCount += 1;
}

function registerKan(room, seat) {
  room.game.totalKans += 1;
  room.game.kanOwners.push(seat);
  addKanDora(room);
  return room.game.totalKans >= 4 && new Set(room.game.kanOwners).size > 1;
}

function structuralHandSize(game, seat) {
  return (game.hands[seat]?.length || 0) + (game.melds[seat]?.length || 0) * 3;
}

// A seat may already hold its drawn tile when a round is resumed after a
// process restart, a forced turn change, or a repaired snapshot. Drawing again
// would create a 15-tile hand that discardTile refuses forever, freezing the
// table. Treat the existing tile as the draw and only return surplus tiles to
// the live wall, so tile counts stay authoritative.
function repairOverfullHand(room, seat) {
  const game = room.game;
  const hand = game.hands[seat] || [];
  const size = structuralHandSize(game, seat);
  if (size <= 14) return false;
  const excess = Math.min(size - 14, hand.length);
  if (excess <= 0) return false;
  const returned = hand.splice(hand.length - excess, excess);
  game.hands[seat] = sortTiles(hand);
  game.wall.push(...returned);
  addRecordEvent(room, '状态修复', `${playerAt(room, seat)?.name || '玩家'}的手牌超量，已退回 ${excess} 张牌`);
  return true;
}

function drawTile(room, seat, replacement = false) {
  const game = room.game;
  if (structuralHandSize(game, seat) >= 14) {
    repairOverfullHand(room, seat);
    game.drawn = true;
    if (!Number.isInteger(game.drawnValue) || !game.hands[seat].includes(game.drawnValue)) {
      game.drawnValue = game.hands[seat].at(-1) ?? null;
    }
    game.drawnIndex = Number.isInteger(game.drawnValue)
      ? game.hands[seat].lastIndexOf(game.drawnValue)
      : null;
    game.skipTsumo = false;
    return game.drawnValue;
  }
  if (replacement) {
    const index = game.rinshanIndex;
    if (index >= 4 || game.wall.length === 0 || !Number.isInteger(game.deadWall[index])) return null;
    const tile = game.deadWall[index];
    game.deadWall[index] = game.wall.pop();
    game.rinshanIndex += 1;
    game.hands[seat].push(tile);
    game.hands[seat] = sortTiles(game.hands[seat]);
    game.drawCounts[seat] += 1;
    game.drawn = true;
    game.drawnValue = tile;
    game.drawnIndex = game.hands[seat].lastIndexOf(tile);
    game.replacementDraw = true;
    if (Array.isArray(game.goldenFingerUsed)) game.goldenFingerUsed[seat] = false;
    game.passedRon[seat] = false;
    game.skipTsumo = false;
    return tile;
  }
  if (game.wall.length === 0) return null;
  const tile = game.wall.pop();
  game.hands[seat].push(tile);
  game.hands[seat] = sortTiles(game.hands[seat]);
  game.drawCounts[seat] += 1;
  game.drawn = true;
  game.drawnValue = tile;
  game.drawnIndex = game.hands[seat].lastIndexOf(tile);
  game.replacementDraw = false;
  if (Array.isArray(game.goldenFingerUsed)) game.goldenFingerUsed[seat] = false;
  game.passedRon[seat] = false;
  game.skipTsumo = false;
  return tile;
}

function startRound(room) {
  const wall = createWall(room.exhibitionWallRandom);
  const deadWall = wall.splice(-14);
  room.game = {
    wall,
    deadWall,
    dice: rollDice(),
    doraIndicators: [deadWall[4]],
    uraIndicators: [deadWall[9]],
    uraRevealed: false,
    uraRevealToken: null,
    kanCount: 0,
    rinshanIndex: 0,
    totalKans: 0,
    kanOwners: [],
    hands: [[], [], [], []],
    melds: [[], [], [], []],
    rivers: [[], [], [], []],
    riichi: [false, false, false, false],
    doubleRiichi: [false, false, false, false],
    riichiWaits: [null, null, null, null],
    riichiDiscardIndices: [null, null, null, null],
    ippatsu: [false, false, false, false],
    furiten: [false, false, false, false],
    permanentFuriten: [false, false, false, false],
    passedRon: [false, false, false, false],
    skipTsumo: false,
    callsMade: false,
    drawCounts: [0, 0, 0, 0],
    goldenFingerUsed: [false, false, false, false],
    turn: room.match.dealer,
    phase: 'turn',
    lastDiscard: null,
    discardSeq: 0,
    discardLog: [],
    pendingClaim: null,
    claimQueue: null,
    claimIndex: 0,
    claimResponses: null,
    claimResume: null,
    decisionKind: null,
    decisionSeat: null,
    decisionDeadline: null,
    botActAt: null,
    drawn: false,
    drawnValue: null,
    drawnIndex: null,
    replacementDraw: false,
    roundOutcome: null,
    roundClose: null,
    callAnnouncement: null,
    startedAt: now(),
  };
  for (let index = 0; index < 13; index += 1) {
    for (let seat = 0; seat < 4; seat += 1) room.game.hands[seat].push(room.game.wall.pop());
  }
  room.game.hands = room.game.hands.map(sortTiles);
  room.players.forEach((player) => {
    // A round transition is not a successful decision. Keep the consecutive
    // timeout streak so two timed-out decisions in adjacent rounds still hand
    // an absent player to the server-side bot. The streak is cleared only by a
    // successful discard/claim/riichi/win/kan or by cancelling autoplay.
    player.autoPlayStartedAt = null;
  });
  drawTile(room, room.match.dealer, false);
  room.game.turn = room.match.dealer;
  room.game.phase = 'turn';
  room.match.roundsPlayed ||= 0;
  room.record.status = '对局中';
  room.record.currentRound = {
    wind: room.match.roundWind,
    roundNumber: room.match.roundNumber,
    honba: room.match.honba,
    dealerSeat: room.match.dealer,
    label: roomLabel(room),
    dice: [...room.game.dice],
    startedAt: now(),
  };
  room.record.replay ||= { rounds: [] };
  room.record.replay.rounds.push({
    index: room.record.replay.rounds.length,
    wind: room.match.roundWind,
    roundNumber: room.match.roundNumber,
    honba: room.match.honba,
    dealerSeat: room.match.dealer,
    label: roomLabel(room),
    dice: [...room.game.dice],
    startedAt: now(),
    initialHands: clone(room.game.hands),
    doraIndicators: [...room.game.doraIndicators],
    events: [],
  });
  addRecordEvent(room, '开局', `${roomLabel(room)}开始发牌`);
  logReplay(room, 'draw', `${playerAt(room, room.match.dealer)?.name || '庄家'}摸牌`);
  armTurnDecision(room);
}

function armTurnDecision(room) {
  const game = room.game;
  game.publicTurnDeadline = null;
  game.decisionKind = 'discard';
  game.decisionSeat = game.turn;
  game.decisionDeadline = now() + DECISION_TIMEOUT_MS;
  game.botActAt = now() + botDecisionDelay(room, [game.turn]);
}

function riichiTsumogiriIndex(room, seat) {
  const game = room.game;
  if (!game.riichi[seat] || !game.drawn) return null;
  if (Number.isInteger(game.drawnIndex)
    && game.drawnIndex >= 0
    && game.drawnIndex < game.hands[seat].length) {
    return game.drawnIndex;
  }
  return Math.max(0, game.hands[seat].lastIndexOf(game.drawnValue));
}

function chooseBotDiscard(hand) {
  const counts = countsOf(hand);
  let bestIndex = 0;
  let bestScore = Infinity;
  hand.forEach((tile, index) => {
    const rank = tile < 27 ? tile % 9 : 0;
    let score = counts[tile] * 6;
    if (isHonor(tile)) score += 2;
    if (tile < 27 && (rank === 0 || rank === 8)) score += 1;
    if (tile < 27) {
      const base = Math.floor(tile / 9) * 9;
      if (rank > 0 && counts[base + rank - 1]) score += 2;
      if (rank < 8 && counts[base + rank + 1]) score += 2;
      if (rank > 1 && counts[base + rank - 2]) score += 0.5;
      if (rank < 7 && counts[base + rank + 2]) score += 0.5;
    }
    if (score < bestScore) {
      bestScore = score;
      bestIndex = index;
    }
  });
  return bestIndex;
}

function hintVisibleTileCount(room, seat, concealed, melds, tile) {
  const visible = [
    ...(concealed || []),
    ...(room.game?.rivers || []).flat(),
    ...(room.game?.melds || [])
      .flatMap((playerMelds) => playerMelds || [])
      .flatMap((meld) => meld.tiles || []),
    ...(room.game?.doraIndicators || []),
  ];
  return Math.max(0, 4 - visible.filter((visibleTile) => visibleTile === tile).length);
}

function hintDiscardCandidates(room, seat, hand) {
  const game = room.game;
  const melds = game.melds[seat] || [];
  const candidates = [];
  for (let index = 0; index < hand.length; index += 1) {
    const testHand = [...hand];
    const [tile] = testHand.splice(index, 1);
    const legalWaits = winningTiles(room, seat, testHand, melds);
    const structuralWaits = legalWaits.length
      ? legalWaits
      : winningTiles(room, seat, testHand, melds, {}, { structural: true });
    const waitDetails = structuralWaits.map((waitTile) => {
      const result = evaluateWin(room, seat, [...testHand, waitTile], 'ron', null, {
        winTile: waitTile,
        beforeWinTiles: testHand,
      });
      return {
        tile: waitTile,
        remaining: hintVisibleTileCount(room, seat, testHand, melds, waitTile),
        han: Number(result?.han || 0),
        valid: Boolean(result?.valid && passesFanThreshold(room, result, seat, 'ron', {
          winTile: waitTile,
          beforeWinTiles: testHand,
          winningHandTiles: [...testHand, waitTile, ...melds.flatMap((meld) => meld.tiles || [])],
        })),
      };
    });
    const legalWaitsDetail = waitDetails.filter((entry) => entry.valid);
    const remaining = waitDetails.reduce((sum, entry) => sum + entry.remaining, 0);
    const keptValue = chooseBotDiscard(testHand);
    candidates.push({
      index,
      tile,
      waits: waitDetails,
      legal: legalWaits.length,
      structural: structuralWaits.length,
      remaining,
      maxHan: Math.max(0, ...waitDetails.map((entry) => entry.han)),
      keepIndex: keptValue,
      doraLost: doraTileValues(game.doraIndicators || []).includes(tile) ? 1 : 0,
    });
  }
  candidates.sort((left, right) => (
    (right.legal > 0) - (left.legal > 0)
    || right.structural - left.structural
    || right.remaining - left.remaining
    || right.maxHan - left.maxHan
    || left.doraLost - right.doraLost
    || left.index - right.index
  ));
  return candidates;
}

function hintFor(room, user) {
  const player = room?.players?.find((entry) => entry.userId === user?.id && !entry.isBot);
  if (!player) throw apiError(403, 'NOT_IN_ROOM', '你当前不在这个房间。');
  const game = room.game;
  if (!game || game.phase !== 'turn' || game.turn !== player.seat) {
    return {
      available: false,
      seat: player.seat,
      reason: '还没轮到你出牌。',
    };
  }
  const hand = game.hands[player.seat] || [];
  if (!hand.length || hand.length + game.melds[player.seat].length * 3 !== 14) {
    return {
      available: false,
      seat: player.seat,
      reason: '当前手牌不能出牌。',
    };
  }
  const currentWin = evaluateWin(room, player.seat, hand, 'tsumo', null, {
    winTile: game.drawnValue ?? hand.at(-1),
  });
  if (currentWin?.valid && passesFanThreshold(room, currentWin, player.seat, 'tsumo', {
    winTile: game.drawnValue ?? hand.at(-1),
    winningHandTiles: [
      ...hand,
      ...game.melds[player.seat].flatMap((meld) => meld.tiles || []),
    ],
  })) {
    return {
      available: true,
      win: true,
      seat: player.seat,
      index: null,
      tile: game.drawnValue ?? hand.at(-1),
      han: currentWin.han,
      fu: currentWin.fu,
      yaku: currentWin.yakuNames || [],
      reason: '当前手牌已经可以和，建议直接自摸。',
    };
  }
  // Riichi locks the concealed hand. The only legal discard is the tile that
  // was just drawn, so the hint must recommend tsumogiri instead of a tile
  // chosen by the shape heuristic.
  const riichiLocked = Boolean(game.riichi[player.seat] && game.drawn);
  if (riichiLocked) {
    const index = riichiTsumogiriIndex(room, player.seat);
    if (!Number.isInteger(index) || index < 0 || index >= hand.length) {
      return {
        available: false,
        seat: player.seat,
        reason: '没有找到可打出的牌。',
      };
    }
    return {
      available: true,
      seat: player.seat,
      index,
      tile: hand[index],
      waits: [],
      recommendations: [{
        index,
        tile: hand[index],
        shanten: 0,
        tenpai: true,
        ukeire: 0,
        pattern: { name: '立直·摸切', han: 0, fu: 0, yaku: ['立直'] },
        waits: [],
      }],
      reason: '立直中只能摸切',
    };
  }
  const melds = game.melds[player.seat] || [];
  const remainingCounts = Array.from({ length: TILE_COUNT }, (_, tile) => (
    hintVisibleTileCount(room, player.seat, hand, melds, tile)
  ));
  const rawRecommendations = recommendDiscards(hand, melds, {
    seatWind: seatWind(room, player.seat),
    roundWind: game.roundWind || room.match?.roundWind || 'E',
    canRiichi: melds.every((meld) => meld.type === 'ankan') && !game.riichi[player.seat],
    remainingCounts,
    limit: 34,
  });
  const whiteBDecision = chooseExhibitionDiscard(
    'speed',
    exhibitionView(room, player.seat),
    true,
  );
  const preferredIndex = Number.isInteger(whiteBDecision?.index)
    ? rawRecommendations.findIndex((candidate) => (
      candidate.index === whiteBDecision.index
      || candidate.tile === hand[whiteBDecision.index]
    ))
    : -1;
  const orderedRecommendations = preferredIndex > 0
    ? [
      rawRecommendations[preferredIndex],
      ...rawRecommendations.slice(0, preferredIndex),
      ...rawRecommendations.slice(preferredIndex + 1),
    ]
    : rawRecommendations;
  const recommendations = orderedRecommendations.slice(0, 5).map((candidate) => ({
    index: candidate.index,
    tile: candidate.tile,
    shanten: candidate.shanten,
    tenpai: candidate.tenpai,
    ukeire: candidate.ukeire,
    furiten: Boolean(candidate.furiten),
    fallback: Boolean(candidate.fallback),
    pattern: candidate.pattern,
    waits: candidate.waits,
  }));
  const best = recommendations.find((candidate) => (
    Number.isInteger(candidate.index)
    && candidate.index >= 0
    && candidate.index < hand.length
  ));
  const index = best?.index;
  if (!Number.isInteger(index) || index < 0 || index >= hand.length) {
    return {
      available: false,
      seat: player.seat,
      reason: '没有找到可打出的牌。',
    };
  }
  const validWaits = (best?.waits || []).filter((entry) => entry.valid);
  const reason = best?.fallback
    ? `白川-B牌效：先切孤张${tileName(hand[index])}`
    : best?.tenpai
      ? validWaits.length
        ? `白川-B：打${tileName(hand[index])}后听${validWaits.length}种，${best.pattern.name}`
        : `白川-B：打${tileName(hand[index])}后形听，${best.pattern.name}`
      : `白川-B：打${tileName(hand[index])}后${Math.max(0, best.shanten)}向听，${best.pattern.name}`;
  return {
    available: true,
    seat: player.seat,
    index,
    tile: hand[index],
    waits: Array.isArray(best?.waits) ? best.waits : [],
    pattern: best?.pattern || null,
    shanten: best?.shanten ?? 99,
    fallback: Boolean(best?.fallback),
    recommendations,
    reason,
  };
}

function discardTile(room, seat, index, options = {}) {
  const game = room.game;
  if (!game || game.phase !== 'turn' || game.turn !== seat) return false;
  const hand = game.hands[seat];
  if (index < 0 || index >= hand.length) return false;
  if (hand.length + game.melds[seat].length * 3 !== 14) return false;
  if (game.riichi[seat] && !options.riichiDeclaration
    && hand[index] !== game.drawnValue) return false;
  const [tile] = hand.splice(index, 1);
  game.hands[seat] = sortTiles(hand);
  game.rivers[seat].push(tile);
  game.discardSeq = Number(game.discardSeq || 0) + 1;
  game.discardLog ||= [];
  game.discardLog.push({
    seq: game.discardSeq,
    seat,
    tile,
    index: game.rivers[seat].length - 1,
    riichi: Boolean(options.riichiDeclaration),
  });
  if (options.riichiDeclaration) {
    game.riichiDiscardIndices[seat] = game.rivers[seat].length - 1;
  } else if (game.riichi[seat] && game.riichiDiscardIndices[seat] === -1) {
    // The original declaration tile was called. Mark this player's next
    // discard so the table still shows that they declared riichi.
    game.riichiDiscardIndices[seat] = game.rivers[seat].length - 1;
  }
  game.lastDiscard = { tile, seat };
  game.drawn = false;
  game.drawnIndex = null;
  game.replacementDraw = false;
  // Keep the turn clock that was already on screen. When only some viewers
  // can call this discard, everyone else must keep seeing that ordinary
  // discard countdown run to zero instead of receiving a fresh claim deadline.
  const previousDecisionDeadline = Number(game.decisionDeadline);
  game.decisionKind = null;
  game.decisionSeat = null;
  game.decisionDeadline = null;
  game.botActAt = null;
  if (!options.riichiDeclaration && game.ippatsu[seat]) game.ippatsu[seat] = false;
  refreshRiverFuriten(room, seat);
  addRecordEvent(room, '出牌', `${playerAt(room, seat)?.name || '玩家'}打出${tileName(tile)}`);
  logReplay(room, options.riichiDeclaration ? 'riichi' : 'discard', tileName(tile), {
    seat,
    tile,
    ...(options.botReason ? { botReason: options.botReason } : {}),
  });
  const claims = buildClaimCandidates(room, tile, seat, {
    ronOnly: game.wall.length === 0,
  });
  if (claims.length) {
    openClaimWindow(room, claims, { type: 'discard', from: seat, tile }, {
      previousDecisionDeadline,
    });
    return true;
  }
  game.phase = 'between';
  startNextTurn(room, (seat + 1) % 4);
  return true;
}

function startNextTurn(room, seat) {
  const game = room.game;
  if (!game) return;
  if (game.wall.length === 0) {
    finishExhaustiveDraw(room, 'exhaustive');
    return;
  }
  const safeSeat = Number.isInteger(seat) && seat >= 0 && seat < 4
    ? seat
    : Number.isInteger(game.turn) && game.turn >= 0 && game.turn < 4
      ? game.turn
      : 0;
  game.turn = safeSeat;
  game.phase = 'turn';
  game.skipTsumo = false;
  const wallBeforeDraw = game.wall.length;
  repairOverfullTurnHand(room, safeSeat);
  const normalized = game.hands[safeSeat].length + game.melds[safeSeat].length * 3;
  // A restored or interrupted transition can leave the next seat already
  // holding fourteen structural tiles. Drawing unconditionally would create a
  // fifteenth tile, after which every discard is rejected and the whole table
  // parks on that seat. Only draw when the next seat is actually waiting.
  if (normalized <= 13) {
    drawTile(room, safeSeat, false);
  }
  if (game.wall.length < wallBeforeDraw) {
    logReplay(room, 'draw', `${playerAt(room, safeSeat)?.name || '玩家'}摸牌`, { seat: safeSeat });
  }
  armTurnDecision(room);
  autoTsumogiriLockedRiichi(room, safeSeat);
}

function autoTsumogiriLockedRiichi(room, seat) {
  const game = room.game;
  const player = playerAt(room, seat);
  if (!game || !player || player.isBot || player.autoPlay) return false;
  if (!game.riichi[seat] || !game.drawn || game.phase !== 'turn' || game.turn !== seat) return false;
  const win = evaluateWin(room, seat, game.hands[seat], 'tsumo');
  if (win?.valid && passesFanThreshold(room, win, seat, 'tsumo', {
    winTile: game.drawnValue,
    winningHandTiles: [
      ...game.hands[seat],
      ...game.melds[seat].flatMap((meld) => meld.tiles || []),
    ],
  })) return false;
  // A preserved-wait concealed kan is the only post-riichi action that keeps
  // the player at the table. Kakan is already excluded by selfKanOptions.
  if (selfKanOptions(room, seat).length > 0) return false;
  const index = riichiTsumogiriIndex(room, seat);
  if (index === null) return false;
  return discardTile(room, seat, index, { autoTsumogiri: true });
}

function claimOptionsFor(room, seat, tile, fromSeat) {
  const game = room.game;
  if (game.riichi[seat]) return [];
  const hand = game.hands[seat];
  const counts = countsOf(hand);
  const options = [];
  if (fromSeat === (seat + 3) % 4 && tile < 27) {
    const rank = tile % 9;
    const base = Math.floor(tile / 9) * 9;
    for (const offset of [-2, -1, 0]) {
      const start = base + rank + offset;
      if (start < base || start > base + 6) continue;
      const need = [start, start + 1, start + 2].filter((entry) => entry !== tile);
      if (need.every((entry) => hand.includes(entry))) {
        options.push({
          kind: 'chi',
          label: `吃 ${need.map(tileName).join('')}`,
          use: need,
          tiles: [start, start + 1, start + 2],
          called: tile,
        });
      }
    }
  }
  if (counts[tile] >= 2) {
    options.push({
      kind: 'pon',
      label: `碰·${tileName(tile)}`,
      use: [tile, tile],
      tiles: [tile, tile, tile],
      called: tile,
    });
  }
  if (counts[tile] >= 3 && canStartKan(room)) {
    options.push({
      kind: 'kan',
      label: `杠·${tileName(tile)}`,
      use: [tile, tile, tile],
      tiles: [tile, tile, tile, tile],
      called: tile,
    });
  }
  return options.sort((left, right) => {
    const priority = { ron: 4, kan: 3, pon: 3, chi: 2 };
    return (priority[right.kind] || 0) - (priority[left.kind] || 0);
  });
}

function ronForSeat(room, seat, tile, fromSeat, options = {}) {
  const result = evaluateWin(room, seat, [...room.game.hands[seat], tile], 'ron', fromSeat, {
    winTile: tile,
    chankan: Boolean(options.chankan),
  });
  if (!result?.valid || !passesFanThreshold(room, result, seat, 'ron', {
    winTile: tile,
    chankan: Boolean(options.chankan),
    beforeWinTiles: room.game.hands[seat],
    winningHandTiles: [
      ...room.game.hands[seat],
      tile,
      ...room.game.melds[seat].flatMap((meld) => meld.tiles || []),
    ],
  }) || isFuriten(room, seat)) return null;
  return result;
}

function buildClaimCandidates(room, tile, fromSeat, options = {}) {
  const candidates = [];
  for (let offset = 1; offset < 4; offset += 1) {
    const seat = (fromSeat + offset) % 4;
    const ron = ronForSeat(room, seat, tile, fromSeat, options);
    const calls = options.chankan || options.ronOnly
      ? []
      : claimOptionsFor(room, seat, tile, fromSeat);
    if (!ron && !calls.length) continue;
    const claimOptions = [
      ...(ron ? [{ kind: 'ron', label: options.chankan ? '抢杠' : '荣和', result: ron }] : []),
      ...calls,
    ];
    candidates.push({
      type: options.chankan ? 'chankan' : 'call',
      tile,
      from: fromSeat,
      seat,
      distance: offset,
      options: claimOptions,
    });
  }
  return candidates.sort((left, right) => {
    const priority = (candidate) => Math.max(...candidate.options.map((option) => ({
      ron: 4,
      kan: 3,
      pon: 3,
      chi: 2,
    }[option.kind] || 0)));
    return priority(right) - priority(left) || left.distance - right.distance;
  });
}

function openClaimWindow(room, candidates, resume, options = {}) {
  const game = room.game;
  const previousDecisionDeadline = Number(
    options.previousDecisionDeadline ?? game.decisionDeadline,
  );
  game.publicTurnDeadline = Number.isFinite(previousDecisionDeadline)
    && previousDecisionDeadline > 0
    ? previousDecisionDeadline
    : now();
  game.phase = 'claim';
  game.claimQueue = candidates;
  game.claimIndex = 0;
  game.claimResume = resume;
  game.claimResponses = Array.from({ length: 4 }, () => null);
  game.decisionKind = 'claim';
  game.decisionDeadline = now() + DECISION_TIMEOUT_MS;
  game.botActAt = now() + botDecisionDelay(
    room,
    candidates.map((candidate) => candidate.seat),
  );
  armCurrentClaim(room);
}

function armCurrentClaim(room) {
  const game = room.game;
  const candidates = game.claimQueue || [];
  if (!candidates.length) {
    resolveClaimWindow(room);
    return;
  }
  game.claimResponses ||= Array.from({ length: 4 }, () => null);
  const candidate = candidates[0];
  game.pendingClaim = {
    type: candidate.type,
    tile: candidate.tile,
    from: candidate.from,
    options: clone(candidate.options),
  };
  game.decisionKind = 'claim';
  game.decisionSeat = candidates.find((entry) => !game.claimResponses[entry.seat])?.seat
    ?? candidate.seat;
  if (!Number.isFinite(Number(game.decisionDeadline))) {
    game.decisionDeadline = now() + DECISION_TIMEOUT_MS;
  }
  if (!Number.isFinite(Number(game.botActAt))) {
    game.botActAt = now() + botDecisionDelay(room, [candidate.seat]);
  }
}

function resolveClaimWindow(room) {
  const game = room.game;
  const resume = game.claimResume;
  game.pendingClaim = null;
  game.claimQueue = null;
  game.claimIndex = 0;
  game.claimResponses = null;
  game.claimResume = null;
  game.publicTurnDeadline = null;
  game.decisionKind = null;
  game.decisionSeat = null;
  game.decisionDeadline = null;
  game.botActAt = null;
  if (resume?.type === 'kakan') {
    finishKakan(room, resume.seat, resume.tile);
    return;
  }
  // If a process restarts while a claim snapshot is transient, the resume
  // marker may be absent. Recover from the last discard or the current turn
  // instead of deriving a NaN seat and throwing on the next draw.
  const discardedFrom = Number.isInteger(resume?.from)
    ? resume.from
    : Number.isInteger(game.lastDiscard?.seat)
      ? game.lastDiscard.seat
      : Number.isInteger(game.turn)
        ? game.turn
        : 0;
  game.lastDiscard = null;
  game.phase = 'between';
  startNextTurn(room, (discardedFrom + 1) % 4);
}

function markPassRon(room, seat, options) {
  if (!options.some((option) => option.kind === 'ron')) return;
  room.game.passedRon[seat] = true;
  if (room.game.riichi[seat]) room.game.permanentFuriten[seat] = true;
}

function claimPriority(options = []) {
  return Math.max(...options.map((option) => ({
    ron: 4,
    kan: 3,
    pon: 3,
    chi: 2,
  }[option.kind] || 0)), 0);
}

function settleClaimResponsesIfReady(room) {
  const game = room.game;
  const candidates = game.claimQueue || [];
  const responses = game.claimResponses || [];
  const accepted = candidates
    .filter((candidate) => responses[candidate.seat]?.accepted && responses[candidate.seat]?.option)
    .map((candidate) => ({
      candidate,
      response: responses[candidate.seat],
      // Arbitration follows the option the claimant actually selected. A
      // player may decline ron and choose pon or chi; retaining the candidate's
      // maximum available priority would let that lower-priority call suppress
      // another player's accepted ron.
      priority: claimPriority([responses[candidate.seat]?.option]),
    }));
  if (!accepted.length) {
    if (candidates.some((candidate) => !responses[candidate.seat])) return false;
    resolveClaimWindow(room);
    return true;
  }
  const maxPriority = Math.max(...accepted.map((entry) => entry.priority));
  const nearestAcceptedDistance = Math.min(...accepted
    .filter((entry) => entry.priority === maxPriority)
    .map((entry) => Number(entry.candidate.distance)));
  // Arbitration is atamahane: for equal-priority claims the nearest accepted
  // seat wins. Only a pending higher-priority call, or an equal-priority seat
  // that is closer, can still overtake the current leader. Waiting for a
  // farther equal-priority claimant pins the table on the full 20-second clock
  // and can falsely put that player into timeout takeover.
  const higherPriorityPending = candidates.some((candidate) => (
    !responses[candidate.seat]
    && (
      claimPriority(candidate.options) > maxPriority
      || (
        claimPriority(candidate.options) === maxPriority
        && Number(candidate.distance) < nearestAcceptedDistance
      )
    )
  ));
  if (higherPriorityPending) return false;
  const winner = accepted
    .filter((entry) => entry.priority === maxPriority)
    .sort((left, right) => left.candidate.distance - right.candidate.distance)[0];
  for (const entry of accepted) {
    if (entry.candidate.seat !== winner.candidate.seat) {
      markPassRon(room, entry.candidate.seat, entry.candidate.options);
    }
  }
  const { candidate } = winner;
  const { option } = winner.response;
  if (option.kind === 'ron') {
    settleWin(room, candidate.seat, candidate.from, option.result, 'ron', {
      winTile: candidate.tile,
      chankan: candidate.type === 'chankan',
    });
    return true;
  }
  executeClaim(room, candidate.seat, option, candidate.from, candidate.tile);
  return true;
}

function respondToClaim(room, seat, accepted, option = null) {
  const game = room.game;
  if (!game || game.phase !== 'claim') return false;
  const candidate = game.claimQueue?.find((entry) => entry.seat === seat);
  if (!candidate || game.claimResponses?.[seat]) return false;
  if (accepted && !candidate.options.some((entry) => (
    entry.kind === option?.kind
    && JSON.stringify(entry.tiles) === JSON.stringify(option?.tiles)
    && JSON.stringify(entry.use || []) === JSON.stringify(option?.use || [])
  ))) return false;
  if (!accepted) markPassRon(room, seat, candidate.options);
  game.claimResponses[seat] = accepted
    ? { accepted: true, option: clone(option), at: now() }
    : { accepted: false, at: now() };
  settleClaimResponsesIfReady(room);
  return true;
}

function resolveCurrentClaim(room, accepted, option = null, seat = room.game?.decisionSeat) {
  return respondToClaim(room, Number(seat), accepted, option);
}

function executeClaim(room, seat, option, fromSeat, tile) {
  const game = room.game;
  if (!option) return false;
  const candidate = game.claimQueue?.find((entry) => entry.seat === seat);
  markPassRon(room, seat, candidate?.options || game.pendingClaim?.options || []);
  const hand = game.hands[seat];
  if (hand.length + game.melds[seat].length * 3 !== 13) {
    console.error('CLAIM_ANOMALY', JSON.stringify({
      seat,
      option: option.kind,
      concealed: hand.length,
      meldCount: game.melds[seat].length,
      normalized: hand.length + game.melds[seat].length * 3,
      fromSeat,
      tile,
      hand,
    }));
  }
  for (const used of option.use || []) {
    const index = hand.indexOf(used);
    if (index >= 0) hand.splice(index, 1);
  }
  game.hands[seat] = sortTiles(hand);
  const river = game.rivers[fromSeat];
  if (river.at(-1) === tile) {
    const claimedRiichiDiscard =
      game.riichiDiscardIndices[fromSeat] === river.length - 1;
    river.pop();
    if (claimedRiichiDiscard) {
      game.riichiDiscardIndices[fromSeat] = game.riichi[fromSeat] ? -1 : null;
    }
    // A called tile leaves the discarder's river. If that tile was the only
    // completion tile present in their own discard pile, they are no longer
    // in river furiten and must be allowed to ron again. Recompute from the
    // authoritative hand shape instead of leaving the pre-call flag stale.
    refreshRiverFuriten(room, fromSeat);
  }
  game.melds[seat].push({
    type: option.kind,
    tiles: option.tiles,
    from: fromSeat,
    called: Number.isInteger(option.called) ? option.called : tile,
    concealed: false,
  });
  const meldIndex = game.melds[seat].length - 1;
  const tileIndex = Math.max(0, option.tiles.indexOf(tile));
  recordCallAnnouncement(room, seat, option.kind, tile, null, {
    meldIndex,
    tileIndex,
    from: fromSeat,
  });
  game.lastDiscard = null;
  game.pendingClaim = null;
  game.claimQueue = null;
  game.claimIndex = 0;
  game.claimResponses = null;
  game.claimResume = null;
  game.publicTurnDeadline = null;
  game.callsMade = true;
  game.ippatsu = [false, false, false, false];
  game.turn = seat;
  game.phase = 'turn';
  // A chi or pon turn starts from the claimed discard, not from the previous
  // player's draw. Clear that private draw value before the caller is
  // projected; otherwise the caller can see the discarder's concealed draw and
  // the client incorrectly marks a matching hand tile as "just drawn".
  game.drawn = false;
  game.drawnValue = null;
  game.drawnIndex = null;
  game.replacementDraw = false;
  game.skipTsumo = option.kind !== 'kan';
  game.decisionKind = null;
  game.decisionSeat = null;
  game.decisionDeadline = null;
  game.botActAt = null;
  addRecordEvent(room, '鸣牌', `${playerAt(room, seat)?.name || '玩家'}${option.label}`);
  logReplay(room, option.kind, option.label, {
    seat,
    from: fromSeat,
    tile,
    meldIndex,
    tileIndex,
  });
  if (option.kind === 'kan') {
    const fourKanDraw = registerKan(room, seat);
    if (fourKanDraw) {
      finishExhaustiveDraw(room, 'four-kan');
      return true;
    }
    const replacement = drawTile(room, seat, true);
    if (replacement === null) {
      finishExhaustiveDraw(room, 'four-kan');
      return true;
    }
    const win = evaluateWin(room, seat, game.hands[seat], 'tsumo');
    if (win?.valid && passesFanThreshold(room, win, seat, 'tsumo', {
      winTile: game.drawnValue,
      winningHandTiles: [
        ...game.hands[seat],
        ...game.melds[seat].flatMap((meld) => meld.tiles || []),
      ],
    })) {
      settleWin(room, seat, null, win, 'tsumo');
      return true;
    }
  }
  armTurnDecision(room);
  return true;
}

function scoreTransfers(room, winner, fromSeat, winType, payment) {
  if (winType === 'ron') return [{ from: fromSeat, to: winner, amount: payment.total }];
  return room.players
    .map((player) => player.seat)
    .filter((seat) => seat !== winner)
    .map((seat) => ({
      from: seat,
      to: winner,
      amount: payment.dealer
        || Number(payment.points?.each || payment.each || 0) > 0 && winType === 'tsumo' && seat >= 0
        ? (winType === 'tsumo' && payment.dealer ? payment.each
          : seat === room.match.dealer ? payment.fromDealer : payment.fromOthers)
        : payment.total,
    }));
}

function normalizedPayment(payment) {
  if (payment?.type === 'tsumo') {
    return {
      ...payment,
      dealer: payment.dealer,
      each: Number(payment.each || 0),
      fromDealer: Number(payment.fromDealer || 0),
      fromOthers: Number(payment.fromOthers || 0),
    };
  }
  return {
    ...payment,
    dealer: false,
    each: 0,
    fromDealer: Number(payment.total || 0),
    fromOthers: Number(payment.total || 0),
  };
}

function settleWin(room, winner, fromSeat, result, winType, extra = {}) {
  const game = room.game;
  const finalResult = resultWithUra(room, winner, result, winType, extra);
  if (!finalResult?.valid || !passesFanThreshold(room, finalResult)) return false;
  const dealer = winner === room.match.dealer;
  const winTile = Number.isInteger(extra.winTile) ? extra.winTile : game.drawnValue;
  const payment = normalizedPayment(scoreHand(finalResult.han, finalResult.fu, {
    dealer,
    winType,
    honba: room.match.honba,
  }));
  const transfers = winType === 'ron'
    ? [{ from: fromSeat, to: winner, amount: payment.total }]
    : room.players
      .map((player) => player.seat)
      .filter((seat) => seat !== winner)
      .map((seat) => ({
        from: seat,
        to: winner,
        amount: dealer ? payment.each : seat === room.match.dealer ? payment.fromDealer : payment.fromOthers,
      }));
  for (const transfer of transfers) {
    playerAt(room, transfer.from).score -= transfer.amount;
    playerAt(room, transfer.to).score += transfer.amount;
  }
  if (room.match.sticks) {
    playerAt(room, winner).score += room.match.sticks * 1000;
    room.match.sticks = 0;
  }
  game.phase = 'result';
  game.decisionKind = null;
  game.decisionSeat = null;
  game.decisionDeadline = null;
  game.botActAt = null;
  game.roundOutcome = {
    type: 'win',
    winner,
    fromSeat,
    winType,
    winTile,
    result: finalResult,
    payment,
    transfers,
    dealerKeeps: dealer,
    honba: room.match.honba,
    chankan: Boolean(extra.chankan),
    uraRevealed: Boolean(game.uraRevealed),
    uraDora: Number(finalResult.uraDora || 0),
    uraReveal: game.uraRevealToken ? {
      token: game.uraRevealToken,
      normalIndicators: [...game.doraIndicators],
      uraIndicators: [...game.uraIndicators],
      dora: Number(finalResult.uraDora || 0),
    } : null,
    winningHand: [
      ...game.hands[winner],
      ...(winType === 'ron' && Number.isInteger(extra.winTile) ? [extra.winTile] : []),
    ],
  };
  room.match.roundsPlayed += 1;
  room.record.rounds ||= [];
  room.record.rounds.push({
    wind: room.match.roundWind,
    roundNumber: room.match.roundNumber,
    honba: room.match.honba,
    dealerSeat: room.match.dealer,
    label: roomLabel(room),
    type: 'win',
    winner: playerAt(room, winner).name,
    from: fromSeat === null ? null : playerAt(room, fromSeat).name,
    han: finalResult.han,
    fu: finalResult.fu,
    yaku: finalResult.yaku.map((item) => item.name),
    points: payment.text,
    transfers,
    scores: room.players.sort((left, right) => left.seat - right.seat).map((player) => player.score),
    at: now(),
  });
  addRecordEvent(room, '和牌', `${playerAt(room, winner).name} ${finalResult.han}番${finalResult.fu}符，${payment.text}`);
  logReplay(room, 'win', `${playerAt(room, winner).name}和牌`, {
    seat: winner,
    from: fromSeat,
    tile: winTile,
    winType,
    yaku: finalResult.yaku.map((item) => item.name),
    han: finalResult.han,
    fu: finalResult.fu,
    dora: finalResult.dora || 0,
    uraDora: finalResult.uraDora || 0,
  });
  recordYakuman(room, winner, finalResult);
  recordCallAnnouncement(
    room,
    winner,
    'win',
    winTile,
    winType === 'tsumo' ? '\u81ea\u6478' : '\u8363\u548c',
  );
  beginRoundResult(room, 2_700);
  return true;
}

function isExhaustiveDrawTenpai(hand, melds = []) {
  if (!Array.isArray(hand) || !hand.length) return false;
  const remainder = hand.length % 3;
  if (remainder === 1) return isTenpai(hand, melds);
  if (remainder !== 2) return false;
  const seen = new Set();
  for (let index = 0; index < hand.length; index += 1) {
    const tile = Number(hand[index]);
    if (seen.has(tile)) continue;
    seen.add(tile);
    const rest = hand.slice(0, index).concat(hand.slice(index + 1));
    if (isTenpai(rest, melds)) return true;
  }
  return false;
}

function finishExhaustiveDraw(room, reason = 'exhaustive') {
  const game = room.game;
  if (!game || game.phase === 'result') return;
  const tenpai = game.hands.map((hand, seat) => isExhaustiveDrawTenpai(hand, game.melds[seat]));
  const tenpaiCount = tenpai.filter(Boolean).length;
  const serviceOrder = room.players.slice().sort((left, right) => left.seat - right.seat);
  const scoreBefore = serviceOrder.map((player) => Number(player.score) || 0);
  const transfers = [];
  if (reason === 'exhaustive' && tenpaiCount > 0 && tenpaiCount < 4) {
    const gain = 3000 / tenpaiCount;
    const loss = 3000 / (4 - tenpaiCount);
    const noten = tenpai
      .map((value, seat) => (value ? null : seat))
      .filter((seat) => seat !== null);
    const winners = tenpai
      .map((value, seat) => (value ? seat : null))
      .filter((seat) => seat !== null);
    const perPair = 3000 / ((4 - tenpaiCount) * tenpaiCount);
    for (const from of noten) {
      for (const to of winners) {
        transfers.push({ from, to, amount: perPair });
      }
    }
    for (const player of room.players) {
      player.score += tenpai[player.seat] ? gain : -loss;
    }
  }
  const scoreAfter = serviceOrder.map((player) => Number(player.score) || 0);
  const dealerKeeps = dealerKeepsAfterDraw(reason, tenpai[room.match.dealer]);
  game.phase = 'result';
  game.decisionKind = null;
  game.decisionSeat = null;
  game.decisionDeadline = null;
  game.botActAt = null;
  game.roundOutcome = {
    type: 'draw',
    reason,
    tenpai,
    dealerKeeps,
    honba: room.match.honba,
    honbaBefore: room.match.honba,
    dealerBefore: room.match.dealer,
    scoreBefore,
    scoreAfter,
    transfers,
    // Exhaustive draws leave the riichi sticks in the pot; only the noten
    // payments shown above actually move between the four players.
    sticksInPot: Number(room.match.sticks) || 0,
  };
  room.match.roundsPlayed += 1;
  room.record.rounds ||= [];
  room.record.rounds.push({
    wind: room.match.roundWind,
    roundNumber: room.match.roundNumber,
    honba: room.match.honba,
    dealerSeat: room.match.dealer,
    label: roomLabel(room),
    type: 'draw',
    reason,
    tenpai: room.players.filter((player) => tenpai[player.seat]).map((player) => player.name),
    scoreBefore,
    scores: scoreAfter,
    transfers,
    sticksInPot: Number(room.match.sticks) || 0,
    at: now(),
  });
  addRecordEvent(room, reason === 'four-kan' ? '四杠流局' : '荒牌流局', roomLabel(room));
  logReplay(room, 'draw-round', reason, {
    tenpai,
    transfers,
    scoreBefore,
    scores: scoreAfter,
    sticksInPot: Number(room.match.sticks) || 0,
  });
  beginRoundResult(room);
}

function isAllLastRound(room) {
  return (room.match.roundWind === 'S' || room.match.roundWind === 'W')
    && room.match.roundNumber === 4;
}

function rankedScores(room) {
  const sorted = room.players
    .map((player) => ({ seat: player.seat, score: Number(player.score || 0) }))
    .sort((left, right) => right.score - left.score);
  let previousScore = null;
  let previousRank = 0;
  return sorted.map((entry, index) => {
    // Ties share the higher rank. Reading `rank` from the unranked source
    // array made a final-round tie for first produce `undefined`, losing the
    // base rating points and the tied first-place count.
    const rank = previousScore !== null && entry.score === previousScore
      ? previousRank
      : index + 1;
    previousScore = entry.score;
    previousRank = rank;
    return { ...entry, rank };
  });
}

function dealerHasAgariYameConditions(room) {
  const dealer = playerAt(room, room.match.dealer);
  if (!dealer || dealer.score < 30000) return false;
  return rankedScores(room).find((entry) => entry.seat === dealer.seat)?.rank === 1;
}

function shouldAgariYame(room, outcome) {
  return Boolean(room.settings.agariYame !== false
    && outcome?.type === 'win'
    && outcome.dealerKeeps
    && isAllLastRound(room)
    && dealerHasAgariYameConditions(room));
}

function willFinishOnContinue(room, outcome = room.game?.roundOutcome) {
  if (!outcome) return false;
  if (shouldAgariYame(room, outcome)) return true;
  const topScore = Math.max(...room.players.map((player) => player.score));
  // South-4 is sudden death: as soon as anyone reaches the 30,000 target the
  // match ends, including a dealer repeat. West is only entered below target.
  if (room.match.roundWind === 'S' && room.match.roundNumber === 4
    && topScore >= 30000) {
    return true;
  }
  // In the West-entry variant, the extended game is sudden death. Reaching
  // the target ends the match immediately even in West 1-3, and a dealer
  // repeat cannot add more hands once the target has been reached.
  if (room.match.roundWind === 'W'
    && (topScore >= 30000
      || (room.match.roundNumber === 4 && !outcome.dealerKeeps))) {
    return true;
  }
  if (room.match.roundWind === 'S' && room.match.roundNumber === 4 && !outcome.dealerKeeps) {
    return false;
  }
  return false;
}

function beginRoundResult(room, delayMs = 0) {
  const announcedAt = now();
  const closeNow = announcedAt + Math.max(0, Number(delayMs) || 0);
  const seats = room.players
    .sort((left, right) => left.seat - right.seat)
    .map((player) => Boolean(player.isBot || player.autoPlay));
  room.game.roundClose = {
    token: `${announcedAt}-${room.match.roundsPlayed}`,
    seats,
    deadline: closeNow + RESULT_AUTO_CLOSE_MS,
    openedAt: closeNow,
    opened: closeNow <= announcedAt,
    inputUnlockAt: closeNow + 460,
    finalRound: willFinishOnContinue(room, room.game.roundOutcome),
    autoClosed: false,
    closing: false,
  };
}

function normalizeRoundClose(room) {
  const game = room.game;
  if (!game || game.phase !== 'result' || !game.roundClose) return false;
  if (typeof game.roundClose !== 'object' || Array.isArray(game.roundClose)) {
    beginRoundResult(room);
    return true;
  }
  let repaired = false;
  const close = game.roundClose;
  const openedAt = Number(close.openedAt);
  if (!Number.isFinite(openedAt)) {
    close.openedAt = now();
    repaired = true;
  }
  close.openedAt = Number(close.openedAt);
  const deadline = Number(close.deadline);
  if (!Number.isFinite(deadline)) {
    close.deadline = close.openedAt + RESULT_AUTO_CLOSE_MS;
    repaired = true;
  } else {
    close.deadline = deadline;
  }
  const inputUnlockAt = Number(close.inputUnlockAt);
  if (!Number.isFinite(inputUnlockAt)) {
    close.inputUnlockAt = close.openedAt + 460;
    repaired = true;
  } else {
    close.inputUnlockAt = inputUnlockAt;
  }
  const sourceSeats = Array.isArray(close.seats) ? close.seats : [];
  const normalizedSeats = room.players
    .slice()
    .sort((left, right) => left.seat - right.seat)
    .map((player) => Boolean(sourceSeats[player.seat])
      || Boolean(player.isBot || player.autoPlay));
  // Bots and server-side takeover players always acknowledge on the next tick.
  // Keeping their seats pending would strand a recovered settlement snapshot.
  normalizedSeats.forEach((accepted, seat) => {
    const player = playerAt(room, seat);
    if (player?.isBot || player?.autoPlay) normalizedSeats[seat] = true;
  });
  if (!Array.isArray(close.seats) || close.seats.length !== 4
    || close.seats.some((accepted, seat) => Boolean(accepted) !== normalizedSeats[seat])) {
    close.seats = normalizedSeats;
    repaired = true;
  }
  if (typeof close.token !== 'string' || !close.token) {
    close.token = `${close.openedAt}-${room.match?.roundsPlayed || 0}`;
    repaired = true;
  }
  if (typeof close.opened !== 'boolean') {
    close.opened = now() >= close.openedAt;
    repaired = true;
  }
  if (typeof close.finalRound !== 'boolean') {
    close.finalRound = willFinishOnContinue(room, game.roundOutcome);
    repaired = true;
  }
  for (const field of ['autoClosed', 'closing']) {
    if (typeof close[field] !== 'boolean') {
      close[field] = false;
      repaired = true;
    }
  }
  return repaired;
}

function advanceRound(room) {
  const outcome = room.game?.roundOutcome;
  if (!outcome) return;
  for (const [seat, profile] of (room.exhibitionStats || []).entries()) {
    const early = room.game.discardLog.filter((discard) => discard.seat === seat).slice(0, 6);
    if (early.length < 4) continue;
    profile.samples += 1;
    if (room.game.melds[seat].filter((meld) => meld.type !== 'ankan').length >= 2) profile.fastClaims += 1;
    for (const { tile } of early) (tile >= 27 ? profile.earlyHonor : profile.earlyNumber).push(tile);
  }
  if (room.companionRoom || room.players.some((player) => player.companion)) {
    room.companionMemory ||= { rounds: [], matches: 0 };
    // AI 决策层按局学习：胡牌/放铳/对手立直次数都会影响下一局的攻守比例。
    const companionSeat = room.players.find((player) => player.companion)?.seat;
    room.aiCompanionMemory = aiCompanionMemoryAfterRound(room.aiCompanionMemory || {}, {
      won: Number.isInteger(outcome.winner) && outcome.winner === companionSeat,
      dealIn: Number.isInteger(outcome.fromSeat) && outcome.fromSeat === companionSeat,
      riichiSeat: room.players
        .filter((player) => player.seat !== companionSeat)
        .find((player) => room.game?.riichi?.[player.seat])?.seat,
    });
    room.companionMemory.rounds.push({
      at: now(),
      outcome: outcome.type || '',
      winnerName: Number.isInteger(outcome.winner)
        ? playerAt(room, outcome.winner)?.name || ''
        : '',
      scores: room.players.map((player) => Number(player.score) || 0),
      opponentSamples: (room.exhibitionStats || []).map((profile) => Number(profile.samples) || 0),
    });
    room.companionMemory.rounds = room.companionMemory.rounds.slice(-120);
  }
  if (willFinishOnContinue(room, outcome)) {
    finishMatch(room);
    return;
  }
  // An exhaustive draw increases the honba counter whether or not the dealer
  // is tenpai. A non-dealer win is the case that clears the counter.
  if (outcome.type === 'draw' || outcome.dealerKeeps) {
    room.match.honba += 1;
  } else {
    room.match.honba = 0;
  }
  if (!outcome.dealerKeeps) {
    room.match.dealer = (room.match.dealer + 1) % 4;
    room.match.roundNumber += 1;
    if (room.match.roundNumber > 4) {
      if (room.match.roundWind === 'E') {
        room.match.roundWind = 'S';
        room.match.roundNumber = 1;
      } else if (room.match.roundWind === 'S') {
        const topScore = Math.max(...room.players.map((player) => player.score));
        if (topScore >= 30000) {
          finishMatch(room);
          return;
        }
        room.match.roundWind = 'W';
        room.match.roundNumber = 1;
        room.match.westEntered = true;
      } else {
        finishMatch(room);
        return;
      }
    }
  }
  startRound(room);
}

function finishMatch(room) {
  if (room.match?.ended) return;
  room.match.ended = true;
  room.game.phase = 'result';
  room.game.roundClose = null;
  const scoresBeforeSticks = room.players
    .sort((left, right) => left.seat - right.seat)
    .map((player) => player.score);
  const awardedSticks = room.match.sticks;
  const scores = awardFinalSticks(scoresBeforeSticks, awardedSticks, room.match.dealer);
  const stickReceiver = scores.findIndex((score, seat) => score !== scoresBeforeSticks[seat]);
  room.players.forEach((player) => {
    player.score = scores[player.seat];
  });
  if (awardedSticks > 0 && stickReceiver >= 0) {
    room.match.sticks = 0;
    addRecordEvent(room, '供托归属', `${room.players[stickReceiver].name}领取场终 ${awardedSticks} 枚立直供托`);
  }
  const ranking = rankedScores(room);
  const winners = ranking
    .filter((entry) => entry.rank === 1)
    .map((entry) => room.players[entry.seat].name);
  room.record.status = '已结算';
  room.record.completed = true;
  room.record.abandoned = false;
  room.record.endedAt = now();
  room.record.currentRound = null;
  room.record.finalScores = scores;
  room.record.ranking = ranking;
  room.record.winners = winners;
  room.record.awardedSticks = awardedSticks;
  room.record.stickReceiver = stickReceiver;
  room.record.players = canonicalRecordPlayers(room.players);
  room.status = 'settled';
  if (room.companionRoom) {
    room.companionMemory ||= { rounds: [], matches: 0 };
    room.companionMemory.matches = Number(room.companionMemory.matches || 0) + 1;
  }
  const fullyAutomated = allSeatsBotControlled(room);
  const closeOpenedAt = now();
  const returnDeadline = closeOpenedAt + MATCH_RESULT_AUTO_RETURN_MS;
  // A human seat remains part of the room even while the server is playing it.
  // Only a room made entirely of native bots may be discarded automatically.
  room.autoDestroyAt = allSeatsNativeBots(room) ? returnDeadline : null;
  room.resultAutoReturnAt = returnDeadline;
  // The final result belongs to the whole table. A single player must not be
  // able to clear everyone else's final ranking and hand inspection window.
  room.matchClose = {
    token: `${closeOpenedAt}-${room.match.roundsPlayed}`,
    seats: room.players
      .slice()
      .sort((left, right) => left.seat - right.seat)
      .map((player) => botControlled(room, player.seat)),
    deadline: returnDeadline,
    openedAt: closeOpenedAt,
    autoClosed: false,
    automatic: fullyAutomated,
  };
  if (!room.botExhibition) recordCareer(room);
  logReplay(room, 'match-end', room.botExhibition ? '机器人半庄结算' : '整场排位结算');
}

function normalizeMatchClose(room) {
  if (!room?.match?.ended || room.status !== 'settled') return false;
  let repaired = false;
  if (!room.matchClose || typeof room.matchClose !== 'object'
    || Array.isArray(room.matchClose)) {
    room.matchClose = {};
    repaired = true;
  }
  const close = room.matchClose;
  const openedAt = Number(close.openedAt);
  if (!Number.isFinite(openedAt) || openedAt <= 0) {
    close.openedAt = now();
    repaired = true;
  }
  const sourceSeats = Array.isArray(close.seats) ? close.seats : [];
  const normalizedSeats = room.players
    .slice()
    .sort((left, right) => left.seat - right.seat)
    .map((player) => Boolean(sourceSeats[player.seat]) || botControlled(room, player.seat));
  if (!Array.isArray(close.seats) || close.seats.length !== 4
    || close.seats.some((accepted, seat) => Boolean(accepted) !== normalizedSeats[seat])) {
    close.seats = normalizedSeats;
    repaired = true;
  }
  const fullyAutomated = allSeatsBotControlled(room);
  if (typeof close.automatic !== 'boolean' || close.automatic !== fullyAutomated) {
    // Preserve why every seat is already confirmed. An automatic-only close
    // waits for the deadline; a manual confirmation can advance immediately.
    close.automatic = fullyAutomated;
    repaired = true;
  }
  const hasHumanSeat = room.players.some((player) => !player.isBot);
  const legacyDeadline = Number(room.resultAutoReturnAt);
  const hasLegacyDeadline = Number.isFinite(legacyDeadline) && legacyDeadline > 0;
  const storedDeadline = Number(close.deadline);
  let deadline = Number.isFinite(storedDeadline) && storedDeadline > 0
    ? storedDeadline
    : hasLegacyDeadline
      ? legacyDeadline
      : Number(close.openedAt) + MATCH_RESULT_AUTO_RETURN_MS;
  if (deadline !== storedDeadline) {
    repaired = true;
  } else if (hasLegacyDeadline && legacyDeadline < deadline) {
    // Snapshots written before the four-seat handshake only have the legacy
    // result timer. Honor an earlier expiry instead of extending it on every
    // restart, while keeping one authoritative deadline for the room.
    deadline = legacyDeadline;
    repaired = true;
  }
  close.deadline = deadline;
  room.resultAutoReturnAt = deadline;
  if (hasHumanSeat) {
    // Repair older snapshots that incorrectly counted a taken-over human as a
    // disposable bot. A real human's room must return to preparation, not be
    // deleted before they can reconnect and inspect the result.
    if (room.autoDestroyAt) {
      room.autoDestroyAt = null;
      repaired = true;
    }
  } else if (Number(room.autoDestroyAt) !== deadline) {
    room.autoDestroyAt = deadline;
    repaired = true;
  }
  if (typeof close.token !== 'string' || !close.token) {
    close.token = `${close.openedAt}-${room.match.roundsPlayed || 0}`;
    repaired = true;
  }
  if (typeof close.autoClosed !== 'boolean') {
    close.autoClosed = false;
    repaired = true;
  }
  return repaired;
}

function cancelAutoplay(room, userId) {
  const player = room.players.find((entry) => entry.userId === userId && !entry.isBot);
  if (!player) return false;
  const wasHosted = player.autoPlay;
  player.autoPlay = false;
  player.autoPlayStartedAt = null;
  player.timeoutStreak = 0;
  const game = room.game;
  // A returning player reclaims any automatic confirmation that was armed for
  // their hosted seat. They can then inspect the authoritative result and make
  // the return decision themselves instead of being ejected by the next tick.
  if (wasHosted && game?.phase === 'result' && game.roundClose?.seats) {
    game.roundClose.seats[player.seat] = false;
  }
  if (wasHosted && room.status === 'settled' && room.matchClose?.seats) {
    room.matchClose.seats[player.seat] = false;
    // Reclaiming control makes this a manual close, while the shared countdown
    // continues from the original settlement time.
    room.matchClose.automatic = false;
    room.matchClose.autoClosed = false;
    if (!Number(room.matchClose.deadline)) {
      room.matchClose.deadline = now() + MATCH_RESULT_AUTO_RETURN_MS;
    }
    room.resultAutoReturnAt = room.matchClose.deadline;
  }
  if (game && room.status === 'playing') {
    const ownsTurn = game.phase === 'turn' && game.turn === player.seat;
    const ownsClaim = game.phase === 'claim'
      && (game.claimQueue || []).some((entry) => entry.seat === player.seat)
      && !game.claimResponses?.[player.seat];
    if (ownsTurn || ownsClaim) {
      // A player returning during their own bot-controlled decision must
      // receive a fresh window. Keeping the old deadline can turn the very
      // next request into another immediate timeout after takeover ends.
      game.decisionKind = ownsTurn ? 'discard' : 'claim';
      game.decisionSeat = player.seat;
      game.decisionDeadline = now() + DECISION_TIMEOUT_MS;
      game.botActAt = ownsClaim ? now() + BOT_CLAIM_MS : null;
      addRecordEvent(room, '托管交还', `${player.name}取回当前回合决策`);
    }
  }
  room.autoDestroyAt = null;
  addRecordEvent(room, '返场', `${player.name}已取消临时托管`);
  return true;
}

function registerTimeout(room, seat, kind) {
  const player = playerAt(room, seat);
  if (!player || player.isBot || player.autoPlay) return;
  player.timeoutStreak = Number(player.timeoutStreak || 0) + 1;
  addRecordEvent(room, '超时', `${player.name}${kind === 'claim' ? '鸣牌' : '出牌'}超时（${player.timeoutStreak}/2）`);
  if (player.timeoutStreak >= 2) {
    player.autoPlay = true;
    player.autoPlayStartedAt = now();
    addRecordEvent(room, '托管', `${player.name}连续两次超时，已由机器人接管`);
  }
}

function acknowledgeDecision(player) {
  if (!player || player.isBot || player.autoPlay) return;
  // Only consecutive timeouts trigger takeover. Any successful discard,
  // claim, pass, riichi, win, or kan breaks the timeout streak.
  player.timeoutStreak = 0;
}

function timeoutDiscard(room, seat) {
  const game = room.game;
  registerTimeout(room, seat, 'discard');
  let index = riichiTsumogiriIndex(room, seat);
  if (index === null) index = Math.max(0, game.hands[seat].lastIndexOf(game.drawnValue));
  if (index < 0) index = chooseBotDiscard(game.hands[seat]);
  discardTile(room, seat, index, { timeout: true });
}

function botRiichiDiscardIndex(room, seat) {
  const game = room.game;
  if (game.riichi[seat] || game.skipTsumo) return null;
  if (game.melds[seat].some((meld) => meld.type !== 'ankan')) return null;
  if (playerAt(room, seat).score < 1000) return null;
  const hand = game.hands[seat];
  if (hand.length + game.melds[seat].length * 3 !== 14) return null;
  let furitenFallback = null;
  for (let index = 0; index < hand.length; index += 1) {
    const test = [...hand];
    test.splice(index, 1);
    if (!isTenpai(test, game.melds[seat])) continue;
    const riverTiles = new Set([...game.rivers[seat], hand[index]]);
    const waits = winningTiles(room, seat, test, game.melds[seat]);
    if (!waits.some((tile) => riverTiles.has(tile))) return index;
    if (furitenFallback === null) furitenFallback = index;
  }
  return furitenFallback;
}

function selfKanOptions(room, seat) {
  const game = room.game;
  // Chi and pon leave a forced-discard turn. The player must discard before
  // any later self-kan, even though the called meld leaves the structural
  // hand at fourteen tiles. This guard keeps direct API and autoplay choices
  // in sync with the client action rail.
  if (game.phase !== 'turn' || game.turn !== seat || !game.drawn
    || game.skipTsumo || !canStartKan(room)) return [];
  const options = [];
  const counts = countsOf(game.hands[seat]);
  for (let tile = 0; tile < TILE_COUNT; tile += 1) {
    if (counts[tile] !== 4) continue;
    if (game.riichi[seat]) {
      const test = game.hands[seat].filter((value) => value !== tile);
      const testMelds = [...game.melds[seat], {
        type: 'ankan',
        tiles: [tile, tile, tile, tile],
        concealed: true,
      }];
      const before = [...(game.riichiWaits[seat] || [])].sort((a, b) => a - b);
      const after = winningTiles(room, seat, test, testMelds).sort((a, b) => a - b);
      if (before.join(',') !== after.join(',')) continue;
    }
    options.push({ kind: 'ankan', tile });
  }
  if (!game.riichi[seat]) {
    game.melds[seat].forEach((meld, meldIndex) => {
      if (meld.type === 'pon' && counts[meld.tiles[0]] >= 1) {
        options.push({ kind: 'kakan', tile: meld.tiles[0], meldIndex });
      }
    });
  }
  return options;
}

function performAnkan(room, seat, tile) {
  const game = room.game;
  const hand = game.hands[seat];
  for (let count = 0; count < 4; count += 1) hand.splice(hand.indexOf(tile), 1);
  game.hands[seat] = sortTiles(hand);
  game.melds[seat].push({
    type: 'ankan',
    tiles: [tile, tile, tile, tile],
    concealed: true,
  });
  const meldIndex = game.melds[seat].length - 1;
  recordCallAnnouncement(room, seat, 'ankan', tile, null, {
    meldIndex,
    tileIndex: 0,
  });
  game.callsMade = true;
  game.ippatsu = [false, false, false, false];
  addRecordEvent(room, '杠', `${playerAt(room, seat).name}完成${tileName(tile)}暗杠`);
  logReplay(room, 'ankan', tileName(tile), {
    seat,
    tile,
    meldIndex,
    tileIndex: 0,
  });
  if (registerKan(room, seat)) {
    finishExhaustiveDraw(room, 'four-kan');
    return;
  }
  const replacement = drawTile(room, seat, true);
  if (replacement === null) {
    finishExhaustiveDraw(room, 'four-kan');
    return;
  }
  game.turn = seat;
  game.phase = 'turn';
  const win = evaluateWin(room, seat, game.hands[seat], 'tsumo');
  if (win?.valid && passesFanThreshold(room, win, seat, 'tsumo', {
    winTile: game.drawnValue,
    winningHandTiles: [
      ...game.hands[seat],
      ...game.melds[seat].flatMap((meld) => meld.tiles || []),
    ],
  })) {
    settleWin(room, seat, null, win, 'tsumo');
    return;
  }
  armTurnDecision(room);
  autoTsumogiriLockedRiichi(room, seat);
}

function beginKakan(room, seat, tile) {
  const claims = buildClaimCandidates(room, tile, seat, { chankan: true });
  if (claims.length) {
    room.game.phase = 'claim';
    openClaimWindow(room, claims, { type: 'kakan', seat, tile });
    return;
  }
  finishKakan(room, seat, tile);
}

function finishKakan(room, seat, tile) {
  const game = room.game;
  const meld = game.melds[seat].find((entry) => entry.type === 'pon' && entry.tiles[0] === tile);
  if (!meld) return;
  const index = game.hands[seat].indexOf(tile);
  if (index < 0) return;
  game.hands[seat].splice(index, 1);
  game.hands[seat] = sortTiles(game.hands[seat]);
  const meldIndex = game.melds[seat].indexOf(meld);
  meld.type = 'kakan';
  meld.tiles.push(tile);
  meld.concealed = false;
  const tileIndex = meld.tiles.length - 1;
  recordCallAnnouncement(room, seat, 'kakan', tile, null, {
    meldIndex,
    tileIndex,
  });
  game.callsMade = true;
  game.ippatsu = [false, false, false, false];
  addRecordEvent(room, '杠', `${playerAt(room, seat).name}完成${tileName(tile)}加杠`);
  logReplay(room, 'kakan', tileName(tile), {
    seat,
    tile,
    meldIndex,
    tileIndex,
  });
  if (registerKan(room, seat)) {
    finishExhaustiveDraw(room, 'four-kan');
    return;
  }
  const replacement = drawTile(room, seat, true);
  if (replacement === null) {
    finishExhaustiveDraw(room, 'four-kan');
    return;
  }
  game.turn = seat;
  game.phase = 'turn';
  const win = evaluateWin(room, seat, game.hands[seat], 'tsumo');
  if (win?.valid && passesFanThreshold(room, win, seat, 'tsumo', {
    winTile: game.drawnValue,
    winningHandTiles: [
      ...game.hands[seat],
      ...game.melds[seat].flatMap((meld) => meld.tiles || []),
    ],
  })) {
    settleWin(room, seat, null, win, 'tsumo');
    return;
  }
  armTurnDecision(room);
  autoTsumogiriLockedRiichi(room, seat);
}

function botProfileAt(room, seat) {
  if (!room) return null;
  const player = playerAt(room, seat);
  if (player?.companion) {
    return {
      ...AI_COMPANION_PROFILE,
      id: 'companion:aioa',
      name: COMPANION_NAME,
      family: COMPANION_NAME,
      style: 'AI对局型',
      avatar: 'north',
    };
  }
  return room.botExhibition ? player : roomBotProfile(player?.botProfileId);
}

function exhibitionView(room, seat) {
  const game = room.game;
  const hand = [...game.hands[seat]];
  const melds = game.melds[seat].map(({ type, tiles }) => ({ type, tiles: [...tiles] }));
  const activePolicy = botProfileAt(room, seat)?.policy;
  const placement = activePolicy === 'placement' || activePolicy === 'ai';
  const visibleDiscards = (s) => game.discardLog.filter((entry) => entry.seat === s).map((entry) => entry.tile);
  return {
    hand, melds,
    remaining: Array.from({ length: TILE_COUNT }, (_, tile) => hintVisibleTileCount(room, seat, hand, melds, tile)),
    ownDiscards: placement ? visibleDiscards(seat) : [...game.rivers[seat]],
    dora: doraTileValues(game.doraIndicators), wallCount: game.wall.length,
    seatWind: seatWind(room, seat), roundWind: room.match.roundWind,
    score: playerAt(room, seat).score,
    ...(placement ? {
      seat, dealer: room.match.dealer, roundNumber: room.match.roundNumber,
      earlyPlacement: true, placementSearch: 'rankRoutes', honba: room.match.honba, sticks: room.match.sticks,
      scores: [0, 1, 2, 3].map((s) => playerAt(room, s).score),
      canRiichi: !game.skipTsumo && playerAt(room, seat).score >= 1000,
    } : {}),
    late: room.match.roundWind === 'W' || (room.match.roundWind === 'S' && room.match.roundNumber >= 3),
    opponents: room.players.filter((player) => player.seat !== seat).map((player) => {
      const other = player.seat;
      const profile = room.exhibitionStats?.[other] || { samples: 0, fastClaims: 0, earlyHonor: [], earlyNumber: [] };
      const openMelds = game.melds[other].filter((meld) => meld.type !== 'ankan');
      const declaration = game.riichi[other] ? game.discardLog.findIndex((d) => d.seat === other && d.riichi) : -1;
      return {
        seat: other, score: player.score, riichi: game.riichi[other],
        discards: placement ? visibleDiscards(other) : [...game.rivers[other]],
        openMelds: openMelds.length, dealer: room.match.dealer === other, ippatsu: Boolean(game.ippatsu[other]),
        openTiles: openMelds.flatMap((meld) => meld.tiles),
        ...(placement ? {
          seatWind: seatWind(room, other),
          melds: openMelds.map(({ type, tiles }) => ({ type, tiles: [...tiles] })),
          ...(declaration >= 0 ? { passedAfterRiichi: game.discardLog.slice(declaration + 1).map((d) => d.tile) } : {}),
        } : {}),
        samples: profile.samples, fastClaims: profile.fastClaims,
        earlyHonor: [...profile.earlyHonor], earlyNumber: [...profile.earlyNumber],
      };
    }),
  };
}

function botAcceptClaim(candidate, room) {
  if (candidate.options.some((option) => option.kind === 'ron')) {
    return candidate.options.find((option) => option.kind === 'ron');
  }
  const profile = botProfileAt(room, candidate.seat);
  const policy = profile?.policy;
  if (policy === 'placement') return choosePlacementCall(exhibitionView(room, candidate.seat), candidate.options);
  if (policy === 'ai') {
    return chooseAiCompanionCall(
      exhibitionView(room, candidate.seat),
      candidate.options,
      room.aiCompanionMemory || {},
      room.aiCompanionWeights || aiCompanionWeights,
    ) || choosePlacementCall(exhibitionView(room, candidate.seat), candidate.options);
  }
  if (policy && (policy !== 'legacy' || profile.variant === 'B')) {
    return chooseExhibitionCall(policy, exhibitionView(room, candidate.seat), candidate.options, profile.variant === 'B');
  }
  const kan = candidate.options.find((option) => option.kind === 'kan');
  if (kan) return kan;
  const pon = candidate.options.find((option) => option.kind === 'pon');
  if (pon) return pon;
  const chi = candidate.options.find((option) => option.kind === 'chi');
  return chi && (room?.exhibitionDecisionRandom || Math.random)() < 0.34 ? chi : null;
}

function botTurn(room, seat) {
  const game = room.game;
  if (!game || game.phase !== 'turn' || game.turn !== seat) return;
  if (game.hands[seat].length + game.melds[seat].length * 3 === 13) {
    if (drawTile(room, seat, false) === null) {
      finishExhaustiveDraw(room);
      return;
    }
  }
  const win = evaluateWin(room, seat, game.hands[seat], 'tsumo');
  if (win?.valid && passesFanThreshold(room, win, seat, 'tsumo', {
    winTile: game.drawnValue,
    winningHandTiles: [
      ...game.hands[seat],
      ...game.melds[seat].flatMap((meld) => meld.tiles || []),
    ],
  })) {
    settleWin(room, seat, null, win, 'tsumo');
    return;
  }
  const profile = botProfileAt(room, seat);
  const policy = profile?.policy;
  const strategic = policy && (policy !== 'legacy' || profile.variant === 'B');
  const view = strategic && !game.riichi[seat] ? exhibitionView(room, seat) : null;
  const kan = !strategic || (game.riichi[seat] && policy === 'speed')
    ? selfKanOptions(room, seat)[0] : null;
  if (kan) {
    if (kan.kind === 'ankan') performAnkan(room, seat, kan.tile);
    else beginKakan(room, seat, kan.tile);
    return;
  }
  const decision = view ? (policy === 'placement' ? choosePlacementDiscard(view)
    : policy === 'ai' ? (chooseAiCompanionDiscard(
      view,
      room.aiCompanionMemory || {},
      room.aiCompanionWeights || aiCompanionWeights,
    )
      || choosePlacementDiscard(view))
      : chooseExhibitionDiscard(policy, view, profile.variant === 'B', profile.costlyDefense)) : null;
  const riichiIndex = decision
    ? (decision.riichi && !game.skipTsumo && playerAt(room, seat).score >= 1000
      && game.melds[seat].every((meld) => meld.type === 'ankan') ? decision.index : null)
    : botRiichiDiscardIndex(room, seat);
  if (riichiIndex !== null && (decision || (room.exhibitionDecisionRandom || Math.random)() < 0.48)) {
    const player = playerAt(room, seat);
    player.score -= 1000;
    room.match.sticks += 1;
    game.riichi[seat] = true;
    game.doubleRiichi[seat] = game.drawCounts[seat] === 1 && !game.callsMade;
    const test = [...game.hands[seat]];
    test.splice(riichiIndex, 1);
    game.riichiWaits[seat] = winningTiles(room, seat, test, game.melds[seat]).sort((a, b) => a - b);
    game.ippatsu[seat] = true;
    addRecordEvent(room, '立直', `${player.name}宣告立直`);
    discardTile(room, seat, riichiIndex, { riichiDeclaration: true, botReason: decision?.reason });
    return;
  }
  const index = game.riichi[seat]
    ? Math.max(0, game.hands[seat].lastIndexOf(game.drawnValue))
    : decision?.index ?? chooseBotDiscard(game.hands[seat]);
  discardTile(room, seat, index, { botReason: decision?.reason });
}

function resolveClaimTimeout(room) {
  const game = room.game;
  if (!game || game.phase !== 'claim') return;
  const candidates = game.claimQueue || [];
  if (!candidates.length) {
    resolveClaimWindow(room);
    return;
  }
  game.claimResponses ||= Array.from({ length: 4 }, () => null);
  for (const candidate of candidates) {
    if (game.claimResponses[candidate.seat]) continue;
    registerTimeout(room, candidate.seat, 'claim');
    markPassRon(room, candidate.seat, candidate.options);
    game.claimResponses[candidate.seat] = { accepted: false, at: now(), timeout: true };
  }
  settleClaimResponsesIfReady(room);
}

function repairOverfullTurnHand(room, seat) {
  const game = room.game;
  if (!game || !Number.isInteger(seat) || seat < 0 || seat > 3) return false;
  const hand = game.hands?.[seat];
  const melds = game.melds?.[seat];
  if (!Array.isArray(hand) || !Array.isArray(melds)) return false;
  const normalized = hand.length + melds.length * 3;
  if (normalized <= 14) return false;
  const removed = [];
  while (hand.length + melds.length * 3 > 14 && hand.length > 0) {
    const drawnIndex = Number.isInteger(game.drawnValue)
      ? hand.lastIndexOf(game.drawnValue)
      : -1;
    const index = drawnIndex >= 0 ? drawnIndex : hand.length - 1;
    removed.push(hand.splice(index, 1)[0]);
  }
  game.hands[seat] = sortTiles(hand);
  if (removed.length) game.wall.push(...removed);
  game.drawn = false;
  game.drawnValue = null;
  game.drawnIndex = null;
  game.replacementDraw = false;
  logReplay(room, 'recover-hand', 'recovered-overfull-hand', { seat, removed });
  addRecordEvent(room, '鎭㈠', `${playerAt(room, seat)?.name || '鐜╁'}鎵嬬墝瓒呴檺锛屽凡鍥炴敹${removed.length}寮犲埌鐗屽北`);
  return true;
}

// A persisted snapshot can sit between two authoritative transitions: the
// turn was published before its draw landed, or a settlement lost its outcome
// while an older snapshot was restored. Bots already repair the missing draw
// inside botTurn, but a human turn would otherwise spend both 20-second
// timeout windows on an illegal discard and stop the whole table. Treat the
// structural hand count as the source of truth and resume from there.
function recoverStuckPlayingState(room) {
  const game = room.game;
  if (!game) return false;
  const validOutcome = game.roundOutcome && typeof game.roundOutcome === 'object'
    && !Array.isArray(game.roundOutcome)
    && ['win', 'draw'].includes(game.roundOutcome.type);
  let repaired = false;
  // Older room snapshots used the public projection phases (human/ai) as their
  // persisted phase, and a damaged snapshot can retain an unknown phase. The
  // authoritative server has four phases only; leaving an alias here would
  // bypass every tick branch and park all four seats forever.
  if (!['turn', 'claim', 'between', 'result'].includes(game.phase)) {
    if (validOutcome) game.phase = 'result';
    else if (Array.isArray(game.claimQueue) && game.claimQueue.length) game.phase = 'claim';
    else game.phase = 'turn';
    repaired = true;
  }
  if (game.phase === 'turn') {
    let seat = Number.isInteger(game.turn) && game.turn >= 0 && game.turn < 4
      ? game.turn
      : null;
    if (seat === null) {
      const dealer = Number.isInteger(room.match?.dealer) ? room.match.dealer : null;
      seat = dealer !== null && dealer >= 0 && dealer < 4 ? dealer : 0;
      game.turn = seat;
      // The old decision belongs to an invalid actor. Arm a fresh countdown
      // rather than leaving the repaired room pinned to its stale deadline.
      game.decisionKind = null;
      game.decisionSeat = null;
      game.decisionDeadline = null;
      game.botActAt = null;
      repaired = true;
    }
    const hand = game.hands?.[seat] || [];
    const melds = game.melds?.[seat] || [];
    if (repairOverfullTurnHand(room, seat)) return true;
    // A turn always expects fourteen structural tiles. A thirteen-tile turn is
    // a snapshot that skipped drawTile, so restore the draw before arming any
    // timeout or letting the player act.
    if (hand.length + melds.length * 3 !== 13) return repaired;
    const tile = game.wall.length > 0 ? drawTile(room, seat, false) : null;
    if (tile === null) {
      finishExhaustiveDraw(room, 'exhaustive');
      return true;
    }
    logReplay(room, 'draw', `${playerAt(room, seat)?.name || '玩家'}补摸恢复回合`, { seat });
    addRecordEvent(room, '恢复', `${playerAt(room, seat)?.name || '玩家'}补摸并恢复出牌回合`);
    armTurnDecision(room);
    autoTsumogiriLockedRiichi(room, seat);
    return true;
  }
  if (game.phase !== 'result' || validOutcome) return repaired;
  // Without an outcome advanceRound() cannot rotate the dealer or close the
  // hand, so every confirmation and the 30-second auto-close would spin on a
  // closed result forever. Record an explicit recovery draw so the room can
  // continue while preserving the current dealer and scores.
  const tenpai = [false, false, false, false];
  game.phase = 'result';
  game.decisionKind = null;
  game.decisionSeat = null;
  game.decisionDeadline = null;
  game.botActAt = null;
  game.roundOutcome = {
    type: 'draw',
    reason: 'recovered',
    tenpai,
    dealerKeeps: true,
    honba: room.match.honba,
  };
  room.match.roundsPlayed += 1;
  room.record.rounds ||= [];
  room.record.rounds.push({
    wind: room.match.roundWind,
    roundNumber: room.match.roundNumber,
    honba: room.match.honba,
    dealerSeat: room.match.dealer,
    label: roomLabel(room),
    type: 'draw',
    reason: 'recovered',
    tenpai: [],
    scores: room.players.sort((left, right) => left.seat - right.seat).map((player) => player.score),
    at: now(),
  });
  addRecordEvent(room, '恢复', '结算快照缺少结果，已按流局恢复牌局');
  logReplay(room, 'draw-round', 'recovered', { tenpai });
  beginRoundResult(room);
  return true;
}

function tick(room) {
  if (!room) return;
  // Keep the projected online/offline and autoplay flags in step with their
  // time-based values. This must not return early: the same tick may still
  // need to apply a decision timeout or advance a result phase below.
  syncPresenceState(room);
  if (room.status === 'settled' && room.match?.ended) {
    let changed = normalizeMatchClose(room);
    // A native all-bot room keeps its final result for the same 30-second
    // window as a human room, then releases the disposable room.
    if (Number(room.autoDestroyAt)) {
      if (now() >= Number(room.autoDestroyAt)) {
        destroyRoom(room);
        return;
      }
      if (changed) persistRoom(room);
      return;
    }
    if (Number(room.matchClose?.deadline) && now() >= Number(room.matchClose.deadline)) {
      room.matchClose.seats = [true, true, true, true];
      room.matchClose.autoClosed = true;
      changed = true;
    }
    // Automatic acknowledgements wait for the deadline. Once that deadline
    // expires they are complete and the room returns to preparation.
    if (room.matchClose?.seats?.every(Boolean)
      && (!room.matchClose?.automatic || room.matchClose?.autoClosed)) {
      resetRoomForNextMatch(room);
      persistRoom(room);
      return;
    }
    if (changed) persistRoom(room);
    return;
  }
  if (room.status === 'waiting') {
    const hasOnlineHuman = room.players.some((player) => (
      !player.isBot && !player.companion && isPlayerOnline(player)
    ));
    // Waiting rooms are transient lobby state, while room_records are the
    // durable match archive used by career history and replays. Cleaning up an
    // abandoned lobby must not delete records from previous completed matches.
    if (!hasOnlineHuman) destroyRoom(room);
    return;
  }
  if (room.status !== 'playing' || !room.game || room.match?.ended) return;
  const game = room.game;
  // Recover safely from snapshots taken in a transient phase or after a
  // process restart. A persisted room must never remain parked forever.
  if (recoverStuckPlayingState(room)) {
    persistRoom(room);
    return;
  }
  if (game.phase === 'between') {
    if (game.wall.length === 0) finishExhaustiveDraw(room);
    else startNextTurn(room, (Number.isInteger(game.lastDiscard?.seat)
      ? game.lastDiscard.seat
      : game.turn) + 1 & 3);
    persistRoom(room);
    return;
  }
  if (game.phase === 'claim') {
    // Recover persisted claim snapshots as a complete state machine. Older
    // snapshots or an interrupted upgrade can retain a claim phase without a
    // deadline, response array, or usable candidate queue. Reading a missing
    // deadline through Number() yields NaN, so without this normalization the
    // room would remain parked in claim forever.
    const rawQueue = Array.isArray(game.claimQueue) ? game.claimQueue : [];
    game.claimQueue = rawQueue.filter((candidate) => (
      Number.isInteger(candidate?.seat)
      && candidate.seat >= 0
      && candidate.seat < 4
      && Array.isArray(candidate.options)
      && candidate.options.length > 0
    ));
    let repaired = game.claimQueue.length !== rawQueue.length;
    if (!game.claimQueue.length) {
      resolveClaimWindow(room);
      persistRoom(room);
      return;
    }
    if (!Array.isArray(game.claimResponses) || game.claimResponses.length !== 4) {
      game.claimResponses = Array.from({ length: 4 }, () => null);
      repaired = true;
    }
    // All claimants already answered: finish the arbitration immediately
    // instead of waiting for a timer that may no longer exist.
    if (game.claimQueue.every((candidate) => game.claimResponses[candidate.seat])) {
      settleClaimResponsesIfReady(room);
      persistRoom(room);
      return;
    }
    if (!Number.isFinite(game.decisionDeadline)) {
      game.decisionDeadline = now() + DECISION_TIMEOUT_MS;
      repaired = true;
    }
    if (!Number.isFinite(game.botActAt)) {
      game.botActAt = now() + BOT_CLAIM_MS;
      repaired = true;
    }
    if (!game.pendingClaim) {
      armCurrentClaim(room);
      repaired = true;
    }
    if (repaired) persistRoom(room);
  }
  if (game.phase === 'result' && !game.roundClose) {
    beginRoundResult(room);
    persistRoom(room);
    return;
  }
  if (game.phase === 'turn') {
    if (!Number.isFinite(game.decisionDeadline)) armTurnDecision(room);
    const player = playerAt(room, game.turn);
    if (botControlled(room, player?.seat) && !Number.isFinite(game.botActAt)) {
      game.botActAt = now() + botDecisionDelay(room, [player?.seat]);
    }
  }
  if (game.phase === 'result' && game.roundClose) {
    let changed = normalizeRoundClose(room);
    // Keep the result overlay hidden while the public win announcement plays.
    // The close clock also starts at openedAt, so bots cannot skip the reveal.
    if (now() < Number(game.roundClose.openedAt || 0)) {
      if (changed) persistRoom(room);
      return;
    }
    if (!game.roundClose.opened) {
      // The overlay is opened by elapsed time, so an unchanged room version
      // would let HTTP ETag polling keep returning 204 forever. Publish one
      // authoritative version transition at the reveal boundary.
      game.roundClose.opened = true;
      changed = true;
    }
    for (const player of room.players) {
      if (botControlled(room, player.seat) && !game.roundClose.seats[player.seat]) {
        game.roundClose.seats[player.seat] = true;
        changed = true;
      }
    }
    if (now() >= game.roundClose.deadline) {
      if (!game.roundClose.seats.every(Boolean)
        || !game.roundClose.autoClosed) {
        game.roundClose.seats = [true, true, true, true];
        game.roundClose.autoClosed = true;
        changed = true;
      }
    }
    if (game.roundClose.seats.every(Boolean)) {
      game.roundClose.closing = true;
      advanceRound(room);
      persistRoom(room);
    } else if (changed) {
      persistRoom(room);
    }
    return;
  }
  if (game.phase === 'claim') {
    const candidates = game.claimQueue || [];
    let changed = false;
    if (now() >= Number(game.botActAt)) {
      for (const candidate of candidates) {
        if (game.claimResponses?.[candidate.seat] || !botControlled(room, candidate.seat)) continue;
        const option = botAcceptClaim(candidate);
        const accepted = respondToClaim(room, candidate.seat, Boolean(option), option);
        changed = accepted || changed;
        if (game.phase !== 'claim') break;
      }
    }
    if (game.phase === 'claim' && now() >= game.decisionDeadline) {
      resolveClaimTimeout(room);
      changed = true;
    }
    if (changed) {
      persistRoom(room);
    }
    return;
  }
  if (game.phase === 'turn') {
    const seat = game.turn;
    if (botControlled(room, seat)) {
      if (now() < game.botActAt) return;
      botTurn(room, seat);
      persistRoom(room);
      return;
    }
    if (now() >= game.decisionDeadline) {
      timeoutDiscard(room, seat);
      persistRoom(room);
    }
  }
}

function createRoom(user, settings = {}, name = '', options = {}) {
  const profile = ensureProfile(user);
  const activeRoom = activeRoomFor(user.id);
  if (activeRoom) {
    throw apiError(409, 'MATCH_LOCKED', '当前半庄尚未结算，不能创建新房间。');
  }
  const id = roomIdFor();
  let joinCode = randomCode();
  while ([...rooms.values()].some((room) => room.joinCode === joinCode && room.status === 'waiting')) {
    joinCode = randomCode();
  }
  const room = {
    id,
    joinCode,
    version: 0,
    hostUserId: user.id,
    matchSource: options?.matchSource === 'solo'
      ? 'solo'
      : options?.matchSource === 'companion' ? 'companion' : 'room',
    status: 'waiting',
    createdAt: now(),
    updatedAt: now(),
    settings: {
      fanLock: Boolean(settings.fanLock),
      minHan: Math.min(13, Math.max(2, Number(settings.minHan) || 2)),
      agariYame: settings.agariYame !== false,
      goldenFinger: Boolean(settings.goldenFinger),
    },
    players: [],
    match: null,
    game: null,
    chat: [],
    autoDestroyAt: null,
  };
  room.players.push({
    id: playerIdFor(user.id),
    userId: user.id,
    name: String(name || profile.display_name || user.name || '玩家').slice(0, 20),
    avatar: profile.avatar || 'east',
    isBot: false,
    seat: 0,
    score: 25000,
    ready: false,
    connected: true,
    lastSeen: now(),
    timeoutStreak: 0,
    autoPlay: false,
    autoPlayStartedAt: null,
  });
  room.record = makeRecord(room);
  rooms.set(room.id, room);
  persistRoom(room);
  removeMatchmakingUsers([user.id]);
  return room;
}

function createCompanionMatch(user) {
  const existingCompanionRoom = activeRoomFor(COMPANION_USER_ID);
  if (existingCompanionRoom) {
    const member = existingCompanionRoom.players.find((player) => (
      player.userId === user.id && !player.isBot
    ));
    if (!member) throw apiError(409, 'MATCH_LOCKED', 'AIOA 当前正在另一桌陪练。');
    return projectRoom(existingCompanionRoom, user);
  }
  if (activeRoomFor(user.id)) {
    throw apiError(409, 'MATCH_LOCKED', '当前半庄尚未结算，不能开始新的陪练对局。');
  }
  ensureProfile(COMPANION_USER);
  db.prepare(`
    UPDATE user_profiles
    SET display_name = ?, avatar = ?, updated_at = ?
    WHERE user_id = ?
  `).run(COMPANION_NAME, 'north', now(), COMPANION_USER_ID);
  const room = createRoom(COMPANION_USER, { agariYame: true }, COMPANION_NAME, {
    matchSource: 'companion',
  });
  room.companionRoom = true;
  room.companionUserId = COMPANION_USER_ID;
  room.companionMemory = { rounds: [], matches: 0 };
  const companion = room.players[0];
  companion.companion = true;
  companion.avatar = 'north';
  joinRoom(user, room.joinCode, user.name, { preferredSeat: 2 });
  addBots(room, COMPANION_USER, true);
  room.players.forEach((player) => { player.ready = true; });
  startMatch(room, COMPANION_USER);
  return projectRoom(room, user);
}

function joinRoom(user, code, name = '', options = {}) {
  const profile = ensureProfile(user);
  const room = [...rooms.values()].find((entry) => entry.joinCode === String(code)
    || entry.id === String(code));
  if (!room) throw apiError(404, 'ROOM_NOT_FOUND', '没有找到这个联机房间。');
  if (room.kickedUserIds?.includes(user.id)) throw apiError(403, 'ROOM_KICKED', '你已被房主移出该房间。');
  const existing = room.players.find((player) => player.userId === user.id);
  if (existing) {
    existing.name = String(profile.display_name || existing.name || user.name || '玩家').slice(0, 20);
    existing.avatar = profile.avatar || existing.avatar || 'east';
    existing.connected = true;
    existing.lastSeen = now();
    persistRoom(room);
    removeMatchmakingUsers([user.id]);
    return room;
  }
  const activeRoom = activeRoomFor(user.id, room.id);
  if (activeRoom) {
    throw apiError(409, 'MATCH_LOCKED', '当前半庄尚未结算，不能加入其他房间。');
  }
  if (room.status !== 'waiting') throw apiError(409, 'ROOM_ALREADY_STARTED', '牌局已经开始，只能用原座位重连。');
  if (room.players.length >= 4) throw apiError(409, 'ROOM_FULL', '房间已满。');
  const usedSeats = new Set(room.players.map((player) => player.seat));
  const preferredSeat = Number(options?.preferredSeat);
  const seat = Number.isInteger(preferredSeat)
    && preferredSeat >= 0
    && preferredSeat <= 3
    && !usedSeats.has(preferredSeat)
    ? preferredSeat
    : [0, 1, 2, 3].find((entry) => !usedSeats.has(entry));
  room.players.push({
    id: playerIdFor(user.id),
    userId: user.id,
    name: String(name || profile.display_name || user.name || `玩家${seat + 1}`).slice(0, 20),
    avatar: profile.avatar || ['east', 'south', 'west', 'north'][seat],
    isBot: false,
    seat,
    score: 25000,
    ready: false,
    connected: true,
    lastSeen: now(),
    timeoutStreak: 0,
    autoPlay: false,
    autoPlayStartedAt: null,
  });
  room.record.players = canonicalRecordPlayers(room.players);
  addRecordEvent(room, '加入', `${playerAt(room, seat).name}加入房间`);
  persistRoom(room);
  removeMatchmakingUsers([user.id]);
  return room;
}

function ensureMember(room, user) {
  const player = room.players.find((entry) => entry.userId === user.id && !entry.isBot);
  if (!player && room.kickedUserIds?.includes(user.id)) throw apiError(403, 'ROOM_KICKED', '你已被房主移出该房间。');
  if (!player) throw apiError(403, 'NOT_IN_ROOM', '你不在这个房间中。');
  return player;
}

function addBots(room, user, fill = false, requestedSeat = null, botId = null) {
  const viewer = ensureMember(room, user);
  if (!room.hostUserId || room.hostUserId !== user.id) {
    throw apiError(403, 'HOST_ONLY', '只有房主可以补人机。');
  }
  if (room.status !== 'waiting') throw apiError(409, 'ROOM_STARTED', '牌局开始后不能补人机。');
  const selected = roomBotProfile(botId);
  if (botId != null && (!selected || fill)) throw apiError(400, 'INVALID_BOT', '请选择名单中的一位人机。');
  if (selected && room.players.some((player) => player.botProfileId === selected.id)) {
    throw apiError(409, 'BOT_ALREADY_SEATED', '该人机已在房间内。');
  }
  if (selected && room.players.length >= 4) throw apiError(409, 'ROOM_FULL', '房间已满。');
  const hasRequestedSeat = requestedSeat !== null
    && requestedSeat !== undefined
    && requestedSeat !== '';
  const relativeSeat = hasRequestedSeat ? Number(requestedSeat) : Number.NaN;
  const absoluteSeat = Number.isInteger(relativeSeat) && relativeSeat >= 0 && relativeSeat <= 3
    ? (viewer.seat + relativeSeat) % 4
    : null;
  if (hasRequestedSeat && absoluteSeat === null) throw apiError(400, 'INVALID_SEAT', '座位无效。');
  if (absoluteSeat !== null && room.players.some((player) => player.seat === absoluteSeat)) {
    throw apiError(409, 'SEAT_OCCUPIED', '这个座位已经有人了。');
  }
  const count = fill ? 4 - room.players.length : 1;
  for (let index = 0; index < count && room.players.length < 4; index += 1) {
    const usedSeats = new Set(room.players.map((player) => player.seat));
    const seat = absoluteSeat !== null && index === 0 && !usedSeats.has(absoluteSeat)
      ? absoluteSeat
      : [0, 1, 2, 3].find((entry) => !usedSeats.has(entry));
    if (!Number.isInteger(seat)) break;
    const usedNames = new Set(room.players.map((player) => player.name));
    const profile = selected || BOT_PROFILES.find((entry) => !usedNames.has(entry.name)) || BOT_PROFILES[0];
    room.players.push({
      id: `bot_${seat}_${crypto.randomBytes(4).toString('hex')}`,
      userId: null,
      name: profile.name,
      ...(selected ? { botProfileId: selected.id } : {}),
      avatar: profile.avatar,
      isBot: true,
      seat,
      score: 25000,
      ready: true,
      connected: true,
      lastSeen: now(),
      timeoutStreak: 0,
      autoPlay: false,
      autoPlayStartedAt: null,
    });
  }
  if (selected) room.players.filter((player) => !player.isBot).forEach((player) => { player.ready = false; });
  room.record.players = canonicalRecordPlayers(room.players);
  persistRoom(room);
}

function kickRoomPlayer(room, user, playerId) {
  const host = ensureMember(room, user);
  if (room.hostUserId !== user.id) throw apiError(403, 'HOST_ONLY', '只有房主可以移出玩家。');
  if (room.status !== 'waiting') throw apiError(409, 'ROOM_NOT_WAITING', '开局后不能移出玩家。');
  const target = room.players.find((player) => player.id === playerId);
  if (!target) throw apiError(409, 'PLAYER_NOT_IN_ROOM', '该玩家已不在房间里。');
  if (target === host) throw apiError(409, 'CANNOT_KICK_HOST', '房主不能移出自己。');
  if (target.userId) {
    (room.kickedUserIds ||= []).push(target.userId);
    db.prepare('DELETE FROM matchmaking_assignments WHERE user_id = ? AND room_id = ?').run(target.userId, room.id);
  }
  room.players = room.players.filter((player) => player !== target);
  room.players.filter((player) => !player.isBot).forEach((player) => { player.ready = false; });
  room.record.players = canonicalRecordPlayers(room.players);
  addRecordEvent(room, '移出', `${target.name}被房主移出房间`);
  persistRoom(room);
}

function toggleReady(room, user) {
  const player = ensureMember(room, user);
  if (player.isBot) return;
  if (room.status !== 'waiting') {
    throw apiError(409, 'ROOM_NOT_WAITING', '牌局已经开始，不能再次准备或重开本局。');
  }
  if (room.players.length !== 4) throw apiError(409, 'NEED_FOUR_PLAYERS', '需要四家就位后才能准备。');
  player.ready = !player.ready;
  addRecordEvent(room, '准备', `${player.name}${player.ready ? '已准备' : '取消准备'}`);
  // 四家全部准备后由服务端统一开局；匹配只负责把人送进房间，不自动开打。
  if (player.ready && room.players.length === 4
    && room.players.every((entry) => entry.ready)) {
    beginMatch(room);
    return;
  }
  persistRoom(room);
}

function startMatch(room, user) {
  ensureMember(room, user);
  if (!room.hostUserId || room.hostUserId !== user.id) {
    throw apiError(403, 'HOST_ONLY', '只有房主可以开始对局。');
  }
  if (room.status !== 'waiting') {
    throw apiError(409, 'ROOM_ALREADY_STARTED', '当前牌局已经开始，不能重复开局。');
  }
  if (room.players.length !== 4) throw apiError(409, 'NEED_FOUR_PLAYERS', '需要四家就位后才能开局。');
  if (!room.players.every((player) => player.ready)) {
    throw apiError(409, 'NOT_ALL_READY', '四家全部准备后才能开局。');
  }
  beginMatch(room);
}

function beginMatch(room) {
  if (room.status !== 'waiting') return;
  if (room.players.length !== 4) return;
  room.status = 'playing';
  room.replayArchive = null;
  if (room.companionRoom) {
    room.exhibitionStats ||= Array.from(
      { length: 4 },
      () => ({ samples: 0, fastClaims: 0, earlyHonor: [], earlyNumber: [] }),
    );
  } else if (room.players.some((player) => player.botProfileId)) {
    room.exhibitionStats = Array.from({ length: 4 }, () => ({ samples: 0, fastClaims: 0, earlyHonor: [], earlyNumber: [] }));
  }
  room.players.forEach((player) => {
    player.ready = false;
    player.score = 25000;
    player.autoPlay = false;
    player.timeoutStreak = 0;
  });
  const rules = {
    goldenFinger: Boolean(room.settings.goldenFinger),
    fanLock: Boolean(room.settings.fanLock),
    minHan: Math.min(13, Math.max(2, Number(room.settings.minHan) || 2)),
  };
  const nonCompetitiveRules = [
    rules.goldenFinger ? '金手指' : '',
    rules.fanLock ? '番缚' : '',
  ].filter(Boolean);
  room.match = {
    roundWind: 'E',
    roundNumber: 1,
    honba: 0,
    sticks: 0,
    dealer: crypto.randomInt(0, 4),
    startedAt: now(),
    ended: false,
    westEntered: false,
    roundsPlayed: 0,
    rules,
    ranked: nonCompetitiveRules.length === 0,
    matchSource: room.matchSource === 'solo'
      ? 'solo'
      : room.matchSource === 'companion' ? 'companion' : 'room',
  };
  room.record.status = '对局中';
  room.record.completed = false;
  room.record.startedAt = now();
  room.record.matchSource = room.match.matchSource;
  // Freeze the competitive rules for the whole match. API settings are
  // already locked after start; this snapshot also protects direct or stale
  // requests that try to enable a cheat rule once play has begun.
  room.record.settings = { ...room.settings, ...rules };
  room.record.ranked = room.match.ranked;
  room.record.nonRanked = !room.match.ranked;
  room.record.nonCompetitiveRules = nonCompetitiveRules;
  room.record.players = canonicalRecordPlayers(room.players);
  startRound(room);
  persistRoom(room);
}

function updateSettings(room, user, patch = {}) {
  ensureMember(room, user);
  if (room.status !== 'waiting') throw apiError(409, 'SETTINGS_LOCKED', '开局后不能修改房间设置。');
  if (room.hostUserId && room.hostUserId !== user.id) {
    throw apiError(403, 'HOST_ONLY', '只有房主可以修改房间设置。');
  }
  if (Object.hasOwn(patch, 'fanLock')) room.settings.fanLock = Boolean(patch.fanLock);
  if (Object.hasOwn(patch, 'agariYame')) room.settings.agariYame = Boolean(patch.agariYame);
  if (Object.hasOwn(patch, 'goldenFinger')) room.settings.goldenFinger = Boolean(patch.goldenFinger);
  if (Object.hasOwn(patch, 'minHan')) {
    room.settings.minHan = Math.min(13, Math.max(2, Number(patch.minHan) || 2));
  }
  room.record.settings = { ...room.settings };
  persistRoom(room);
}

function leaveRoom(room, user) {
  const player = ensureMember(room, user);
  if (room.companionRoom) {
    destroyRoom(room);
    return;
  }
  if (room.status === 'waiting') {
    room.players = room.players.filter((entry) => entry !== player);
    db.prepare('DELETE FROM matchmaking_assignments WHERE user_id = ?').run(user.id);
    if (room.hostUserId === user.id) {
      room.hostUserId = room.players.find((entry) => !entry.isBot)?.userId || null;
    }
    if (!room.players.some((entry) => !entry.isBot)) destroyRoom(room);
    else persistRoom(room);
    return;
  }
  const humanPlayers = room.players.filter((entry) => !entry.isBot);
  if (humanPlayers.length <= 1) {
    // A solo player's bot room has no one left to reconnect to. Dispose of it
    // immediately instead of leaving a settled or playable room in the lobby.
    destroyRoom(room);
    return;
  }
  player.connected = false;
  addRecordEvent(room, '离开', `${player.name}暂时离开，计时与托管继续`);
  persistRoom(room);
}

function continueRoom(room, user) {
  const player = ensureMember(room, user);
  if (!room.match?.ended) throw apiError(409, 'MATCH_NOT_FINISHED', '本场尚未结束。');
  normalizeMatchClose(room);
  const close = room.matchClose;
  if (!close?.seats) throw apiError(409, 'MATCH_CLOSE_NOT_READY', '最终结算尚未准备好。');
  if (!close.seats[player.seat]) {
    close.seats[player.seat] = true;
    addRecordEvent(room, '返场确认', `${player.name}确认返回房间准备`);
  }
  if (!close.seats.every(Boolean)) {
    persistRoom(room);
    return;
  }
  if (close.automatic) {
    persistRoom(room);
    return;
  }
  resetRoomForNextMatch(room);
  persistRoom(room);
}

function resetRoomForNextMatch(room) {
  room.status = 'waiting';
  room.match = null;
  room.game = null;
  room.matchClose = null;
  room.replayArchive = null;
  room.autoDestroyAt = null;
  room.resultAutoReturnAt = null;
  room.players.forEach((player) => {
    player.score = 25000;
    player.ready = Boolean(player.isBot || player.companion);
    player.autoPlay = false;
    player.timeoutStreak = 0;
  });
  room.record = makeRecord(room, '房间结算后继续，保留原座位。');
}

function goldenFingerWallOptions(game) {
  if (!game || !Array.isArray(game.wall)) return [];
  return [...new Set(game.wall.filter((tile) => Number.isInteger(tile) && tile >= 0 && tile < TILE_COUNT))]
    .sort((left, right) => left - right);
}

// Golden finger is an authoritative room option. The swap is performed on the
// server copy of the wall and hand so every device sees the same result and the
// tile count stays constant (the removed hand tile takes the wall slot).
function useGoldenFinger(room, seat, rawIndex, rawTile) {
  const game = room.game;
  if (!room.settings?.goldenFinger || !matchRuleValue(room, 'goldenFinger')) {
    throw apiError(409, 'GOLDEN_FINGER_DISABLED', '本房间没有开启金手指。');
  }
  // Golden finger belongs to seated humans only. Native bots and hosted seats
  // driven by the authoritative bot AI must never receive or spend a swap.
  if (playerAt(room, seat)?.isBot) {
    throw apiError(403, 'GOLDEN_FINGER_BOT', '人机不能使用金手指。');
  }
  if (!game) throw apiError(409, 'NO_ACTIVE_GAME', '当前没有进行中的牌局。');
  if (game.phase !== 'turn' || game.turn !== seat) {
    throw apiError(409, 'NOT_YOUR_TURN', '只有轮到自己出牌时才能使用金手指。');
  }
  if (game.roundOutcome || game.roundClose || game.claimQueue) {
    throw apiError(409, 'GOLDEN_FINGER_LOCKED', '当前正在结算，不能使用金手指。');
  }
  if (game.riichi[seat]) {
    throw apiError(409, 'GOLDEN_FINGER_RIICHI', '立直中手牌已锁定，不能使用金手指。');
  }
  game.goldenFingerUsed ||= [false, false, false, false];
  if (game.goldenFingerUsed[seat]) {
    throw apiError(409, 'GOLDEN_FINGER_USED', '本巡已经使用过金手指，下一巡才能再次使用。');
  }
  const hand = game.hands[seat];
  const index = Number(rawIndex);
  if (!Number.isInteger(index) || index < 0 || index >= hand.length) {
    throw apiError(409, 'GOLDEN_FINGER_HAND', '请选择一张自己的手牌。');
  }
  const tile = Number(rawTile);
  if (!Number.isInteger(tile) || tile < 0 || tile >= TILE_COUNT) {
    throw apiError(409, 'GOLDEN_FINGER_TILE', '请选择一张牌墙中剩余的牌。');
  }
  const previous = hand[index];
  if (previous === tile) {
    throw apiError(409, 'GOLDEN_FINGER_SAME', '替换牌不能与所选手牌相同。');
  }
  const wallIndex = game.wall.findIndex((entry) => entry === tile);
  if (wallIndex < 0) {
    throw apiError(409, 'GOLDEN_FINGER_TILE', '牌墙中已经没有这张牌。');
  }
  const drawnIndex = game.drawn
    ? (Number.isInteger(game.drawnIndex) && game.drawnIndex >= 0
      ? game.drawnIndex
      : (Number.isInteger(game.drawnValue) ? hand.lastIndexOf(game.drawnValue) : -1))
    : -1;
  hand[index] = tile;
  game.hands[seat] = sortTiles(hand);
  game.wall[wallIndex] = previous;
  if (index === drawnIndex) game.drawnValue = tile;
  game.drawnIndex = game.drawn && Number.isInteger(game.drawnValue)
    ? game.hands[seat].lastIndexOf(game.drawnValue)
    : null;
  game.goldenFingerUsed[seat] = true;
  // The swap itself must not eat the discard window: hand a fresh full turn
  // decision to the player so they can inspect the new hand and discard.
  game.decisionDeadline = now() + DECISION_TIMEOUT_MS;
  const player = playerAt(room, seat);
  addRecordEvent(room, '金手指', `${player?.name || '玩家'}将${tileName(previous)}替换为${tileName(tile)}`);
  logReplay(room, 'golden-finger', `金手指 ${tileName(previous)} → ${tileName(tile)}`, {
    seat,
    tile,
    previous,
  });
  return { previous, tile };
}

function performAction(room, user, action = {}) {
  const player = ensureMember(room, user);
  player.connected = true;
  player.lastSeen = now();
  const type = String(action.type || '');
  // Reclaiming control must win over a deadline that elapsed while the player
  // was disconnected. Waiting for tick() first can auto-confirm the hosted seat
  // and reset a completed match before the returning player can inspect it.
  if (type === 'cancel-autoplay') {
    cancelAutoplay(room, user.id);
    persistRoom(room);
    return;
  }
  // A request can arrive after the 15-second decision deadline but before the
  // one-second maintenance tick. Apply the authoritative timeout first so a
  // late client cannot discard or claim on behalf of an expired decision.
  const decisionWasExpired = room.status === 'playing'
    && room.game
    && ['turn', 'claim'].includes(room.game.phase)
    && Number.isFinite(Number(room.game.decisionDeadline))
    && now() >= Number(room.game.decisionDeadline);
  tick(room);
  if (!rooms.has(room.id)) {
    throw apiError(404, 'ROOM_NOT_FOUND', '房间已结束或销毁。');
  }
  if (decisionWasExpired && !['chat', 'cancel-autoplay', 'continue-room'].includes(type)) {
    throw apiError(409, 'DECISION_EXPIRED', '本次决策已超过 15 秒，已由服务端自动处理。');
  }
  if (type === 'continue-room') {
    if (player.autoPlay) cancelAutoplay(room, user.id);
    continueRoom(room, user);
    return;
  }
  if (type === 'chat') {
    const text = String(action.text || '').trim().slice(0, 120);
    if (text) room.chat.push({ seat: player.seat, name: player.name, text, at: now() });
    room.chat = room.chat.slice(-100);
    persistRoom(room);
    return;
  }
  if (type === 'continue') {
    const closeState = room.game?.roundClose;
    if (!closeState || closeState.closing) throw apiError(409, 'RESULT_NOT_OPEN', '当前没有待关闭的结算。');
    if (now() < closeState.inputUnlockAt) throw apiError(409, 'RESULT_LOCKED', '结算刚出现，请稍后再关闭。');
    // Returning control is a consequence of a valid human decision. Doing it
    // before validation lets a stale duplicate request disable takeover even
    // though the request is rejected, parking an absent player on the clock.
    if (player.autoPlay) cancelAutoplay(room, user.id);
    closeState.seats[player.seat] = true;
    if (closeState.seats.every(Boolean)) {
      closeState.closing = true;
      advanceRound(room);
    }
    persistRoom(room);
    return;
  }
  const game = room.game;
  if (!game || room.status !== 'playing' || room.match?.ended) {
    throw apiError(409, 'NO_ACTIVE_GAME', '当前没有进行中的牌局。');
  }
  if (game.phase === 'claim') {
    if (type !== 'claim') throw apiError(409, 'CLAIM_PENDING', '当前正在等待鸣牌或荣和选择。');
    const candidate = game.claimQueue?.find((entry) => entry.seat === player.seat);
    if (!candidate) throw apiError(409, 'NOT_YOUR_CLAIM', '当前不是你的鸣牌决策。');
    if (game.claimResponses?.[player.seat]) {
      throw apiError(409, 'CLAIM_ALREADY_RESPONDED', '已经提交过本次鸣牌选择，正在等待结算。');
    }
    if (action.key === 'pass') {
      if (player.autoPlay) cancelAutoplay(room, user.id);
      respondToClaim(room, player.seat, false);
    } else {
      const [kind, rawIndex] = String(action.key || '').split(':');
      const sameKind = candidate?.options.filter((option) => option.kind === kind) || [];
      const option = sameKind[Number(rawIndex) || 0];
      if (!option) throw apiError(409, 'CLAIM_EXPIRED', '这个鸣牌选项已经失效。');
      if (player.autoPlay) cancelAutoplay(room, user.id);
      respondToClaim(room, player.seat, true, option);
    }
    acknowledgeDecision(player);
    persistRoom(room);
    return;
  }
  if (type === 'claim') {
    throw apiError(409, 'CLAIM_EXPIRED', '本次鸣牌已经结算，请以当前牌局状态为准。');
  }
  if (game.phase !== 'turn' || game.turn !== player.seat) {
    throw apiError(409, 'NOT_YOUR_TURN', '现在不是你的出牌回合。');
  }
  if (type === 'discard') {
    const index = Number(action.index);
    if (!Number.isInteger(index) || !discardTile(room, player.seat, index)) {
      throw apiError(409, 'ILLEGAL_DISCARD', '这张牌当前不能打出。');
    }
    if (player.autoPlay) cancelAutoplay(room, user.id);
    acknowledgeDecision(player);
    persistRoom(room);
    return;
  }
  if (type === 'riichi') {
    const index = Number(action.index);
    const hand = game.hands[player.seat];
    if (!Number.isInteger(index) || index < 0 || index >= hand.length) {
      throw apiError(409, 'ILLEGAL_RIICHI', '没有选中可立直的牌。');
    }
    if (player.score < 1000) throw apiError(409, 'NOT_ENOUGH_POINTS', '点数不足，不能立直。');
    if (game.riichi[player.seat] || game.melds[player.seat].some((meld) => meld.type !== 'ankan')) {
      throw apiError(409, 'RIICHI_CLOSED_ONLY', '只有门前清状态可以立直。');
    }
    const test = [...hand];
    test.splice(index, 1);
    if (!isTenpai(test, game.melds[player.seat])) {
      throw apiError(409, 'RIICHI_NOT_TENPAI', '这张牌打出后没有形成听牌。');
    }
    const previouslyRiichi = game.riichi[player.seat];
    if (player.autoPlay) cancelAutoplay(room, user.id);
    game.riichi[player.seat] = true;
    const waits = winningTiles(room, player.seat, test, game.melds[player.seat]);
    game.riichi[player.seat] = previouslyRiichi;
    // Furiten disables ron but does not invalidate a riichi declaration.
    // refreshRiverFuriten() records the river state after the declaration
    // discard, so the normal ron filter still blocks illegal wins.
    player.score -= 1000;
    room.match.sticks += 1;
    game.riichi[player.seat] = true;
    game.doubleRiichi[player.seat] = game.drawCounts[player.seat] === 1 && !game.callsMade;
    game.riichiWaits[player.seat] = waits.sort((a, b) => a - b);
    game.ippatsu[player.seat] = true;
    addRecordEvent(room, '立直', `${player.name}宣告立直`);
    if (!discardTile(room, player.seat, index, { riichiDeclaration: true })) {
      throw apiError(409, 'ILLEGAL_RIICHI', '立直宣言牌无法打出。');
    }
    acknowledgeDecision(player);
    persistRoom(room);
    return;
  }
  if (type === 'tsumo') {
    // A chi or pon leaves the caller on a forced-discard turn. Even when the
    // called meld completes a valid-looking hand, the caller has not drawn a
    // tile and therefore cannot win by self-draw until after that discard.
    if (!game.drawn || game.skipTsumo) {
      throw apiError(409, 'ILLEGAL_TSUMO', '当前手牌不能自摸。');
    }
    const result = evaluateWin(room, player.seat, game.hands[player.seat], 'tsumo');
    if (!result?.valid || !passesFanThreshold(room, result, player.seat, 'tsumo', {
      winTile: game.drawnValue,
      winningHandTiles: [
        ...game.hands[player.seat],
        ...game.melds[player.seat].flatMap((meld) => meld.tiles || []),
      ],
    })) {
      throw apiError(409, 'ILLEGAL_TSUMO', '当前手牌不能自摸。');
    }
    if (player.autoPlay) cancelAutoplay(room, user.id);
    settleWin(room, player.seat, null, result, 'tsumo');
    acknowledgeDecision(player);
    persistRoom(room);
    return;
  }
  if (type === 'kan') {
    const kan = selfKanOptions(room, player.seat).find((option) => option.kind === action.kind
      && option.tile === Number(action.tile));
    if (!kan) throw apiError(409, 'ILLEGAL_KAN', '当前不能完成这个杠。');
    if (player.autoPlay) cancelAutoplay(room, user.id);
    if (kan.kind === 'ankan') performAnkan(room, player.seat, kan.tile);
    else beginKakan(room, player.seat, kan.tile);
    acknowledgeDecision(player);
    persistRoom(room);
    return;
  }
  if (type === 'golden-finger') {
    if (player.autoPlay) cancelAutoplay(room, user.id);
    useGoldenFinger(room, player.seat, action.index, action.tile);
    acknowledgeDecision(player);
    persistRoom(room);
    return;
  }
  // Picking a replacement can take a while. Opening the picker extends the
  // authoritative decision deadline so the server cannot auto-discard for the
  // player and hand the turn to a bot while the picker is still on screen.
  if (type === 'golden-finger-open') {
    const game = room.game;
    if (room.settings?.goldenFinger
      && matchRuleValue(room, 'goldenFinger')
      && !player.isBot
      && game
      && game.phase === 'turn'
      && game.turn === player.seat
      && !game.riichi[player.seat]
      && !game.goldenFingerUsed?.[player.seat]
      && !game.roundOutcome
      && !game.roundClose
      && !game.claimQueue) {
      game.decisionDeadline = Math.max(
        Number(game.decisionDeadline) || 0,
        now() + 60_000,
      );
      persistRoom(room);
    }
    return;
  }
  throw apiError(400, 'UNKNOWN_ACTION', '未知牌局动作。');
}

function projectGame(room, viewerSeat) {
  const game = clone(room.game);
  const phaseBeforeProjection = game.phase;
  // At settlement every hand is public, which is what the "hide the result
  // sheet and inspect all hands" control reads. During play the mask stays.
  const revealAllHands = phaseBeforeProjection === 'result' || Boolean(room.match?.ended);
  const rotate = (seat) => Number.isInteger(seat) ? (seat - viewerSeat + 4) % 4 : seat;
  const rotateArray = (values) => {
    const result = [];
    for (let seat = 0; seat < 4; seat += 1) {
      result[seat] = values[(seat + viewerSeat) % 4];
    }
    return result;
  };
  game.hands = rotateArray(game.hands).map((hand, index) => (
    index === 0 || revealAllHands ? hand : Array.from({ length: hand.length }, () => 0)
  ));
  game.melds = rotateArray(game.melds);
  // A concealed kan is announced publicly and is shown as two face-down outer
  // tiles plus two face-up centre tiles. The projection marks which positions
  // are backs without hiding the declared rank from every other player.
  game.melds = projectMeldsForViewer(
    game.melds,
    0,
    revealAllHands,
  );
  game.rivers = rotateArray(game.rivers);
  game.riichi = rotateArray(game.riichi);
  game.doubleRiichi = rotateArray(game.doubleRiichi);
  game.riichiWaits = rotateArray(game.riichiWaits);
  game.riichiDiscardIndices = rotateArray(game.riichiDiscardIndices);
  game.ippatsu = rotateArray(game.ippatsu);
  game.furiten = rotateArray(game.furiten);
  game.permanentFuriten = rotateArray(game.permanentFuriten);
  game.passedRon = rotateArray(game.passedRon);
  game.drawCounts = rotateArray(game.drawCounts);
  game.goldenFingerUsed = rotateArray(game.goldenFingerUsed || [false, false, false, false]);
  game.callAnnouncement = projectCallAnnouncement(room, rotate);
  game.turn = rotate(game.turn);
  if (Array.isArray(game.discardLog)) {
    game.discardLog = game.discardLog.map((event) => ({
      ...event,
      seat: rotate(event.seat),
    }));
  }
  if (game.lastDiscard) game.lastDiscard.seat = rotate(game.lastDiscard.seat);
  if (game.pendingClaim) game.pendingClaim.from = rotate(game.pendingClaim.from);
  const viewerCandidate = game.claimQueue?.find((candidate) => candidate.seat === viewerSeat);
  const viewerResponse = viewerCandidate ? game.claimResponses?.[viewerSeat] : null;
  const viewerIsUnresolvedClaimant = Boolean(viewerCandidate && !viewerResponse);
  game.pendingClaim = viewerCandidate ? {
    type: viewerCandidate.type,
    tile: viewerCandidate.tile,
    from: rotate(viewerCandidate.from),
    options: clone(viewerCandidate.options),
    responded: Boolean(viewerResponse),
    selectedKind: viewerResponse?.accepted ? viewerResponse.option?.kind || '' : '',
    timeout: Boolean(viewerResponse?.timeout),
  } : null;
  game.decisionSeat = viewerCandidate && !viewerResponse ? 0 : null;
  if (phaseBeforeProjection === 'claim') {
    if (viewerIsUnresolvedClaimant) {
      // Only the player who can actually respond receives the real claim
      // deadline. The DOM can then show their private 15-second choice clock.
      game.decisionKind = 'claim';
      game.decisionDeadline = Number(game.decisionDeadline) || now() + DECISION_TIMEOUT_MS;
    } else {
      // Everyone else keeps the discard countdown that was already visible.
      // Once that deadline passes the client holds at zero until the claim
      // window resolves, so no public UI reveals that a call is pending.
      game.decisionKind = 'discard';
      game.decisionDeadline = Number(game.publicTurnDeadline) || now();
    }
  }
  // The hidden public clock is already projected as decisionDeadline above.
  delete game.publicTurnDeadline;
  if (game.phase === 'turn') game.phase = game.turn === 0 ? 'human' : 'ai';
  else if (game.phase === 'claim') game.phase = 'claim';
  // A spectator or opponent must never learn the active player's drawn tile,
  // exact riichi waits, or private furiten decisions. Those values are needed
  // only by the owning seat; the live game keeps the full authoritative copy.
  game.claimQueue = null;
  game.claimIndex = 0;
  game.claimResponses = null;
  game.claimResume = null;
  game.botActAt = null;
  for (let seat = 1; seat < 4; seat += 1) {
    game.riichiWaits[seat] = null;
    game.furiten[seat] = false;
    game.permanentFuriten[seat] = false;
    game.passedRon[seat] = false;
  }
  if (game.phase !== 'human') game.drawnValue = null;
  // Only the player whose turn it is receives the remaining wall tiles needed
  // by the golden finger picker. Opponents keep the usual face-down wall.
  const goldenFingerEnabled = Boolean(room.settings?.goldenFinger)
    && matchRuleValue(room, 'goldenFinger');
  const viewerPlayer = playerAt(room, viewerSeat);
  const goldenFingerActive = goldenFingerEnabled
    && room.status === 'playing'
    && !viewerPlayer?.isBot
    && phaseBeforeProjection === 'turn'
    && room.game.turn === viewerSeat
    && !room.game.roundOutcome
    && !room.game.roundClose
    && !room.game.claimQueue
    && !room.game.riichi[viewerSeat]
    && !(room.game.goldenFingerUsed?.[viewerSeat]);
  game.goldenFinger = {
    enabled: goldenFingerEnabled,
    available: Boolean(goldenFingerActive),
    used: Boolean(game.goldenFingerUsed[0]),
    options: goldenFingerActive ? goldenFingerWallOptions(game) : [],
  };
  game.wall = Array.from({ length: game.wall.length }, () => 0);
  game.deadWall = Array.from({ length: game.deadWall.length }, () => 0);
  if (!game.uraRevealed) game.uraIndicators = game.uraIndicators.map(() => 0);
  if (game.roundOutcome) {
    if (Number.isInteger(game.roundOutcome.winner)) game.roundOutcome.winner = rotate(game.roundOutcome.winner);
    if (Number.isInteger(game.roundOutcome.fromSeat)) game.roundOutcome.fromSeat = rotate(game.roundOutcome.fromSeat);
    if (game.roundOutcome.tenpai) game.roundOutcome.tenpai = rotateArray(game.roundOutcome.tenpai);
    if (Array.isArray(game.roundOutcome.scoreBefore)) {
      game.roundOutcome.scoreBefore = rotateArray(game.roundOutcome.scoreBefore);
    }
    if (Array.isArray(game.roundOutcome.scoreAfter)) {
      game.roundOutcome.scoreAfter = rotateArray(game.roundOutcome.scoreAfter);
    }
    if (game.roundOutcome.transfers) {
      game.roundOutcome.transfers = game.roundOutcome.transfers.map((transfer) => ({
        ...transfer,
        from: rotate(transfer.from),
        to: rotate(transfer.to),
      }));
    }
    // A ron hand still has only thirteen concealed tiles in the live game;
    // the winning discard exists only in roundOutcome.winningHand. Once the
    // result is public, every projected hand must use that same immutable
    // winning snapshot so the table, four-hand inspector and result sheet
    // cannot disagree for either ron or tsumo.
    if (revealAllHands
      && game.roundOutcome.type === 'win'
      && Number.isInteger(game.roundOutcome.winner)
      && Array.isArray(game.roundOutcome.winningHand)
      && game.roundOutcome.winningHand.length) {
      game.hands[game.roundOutcome.winner] = [...game.roundOutcome.winningHand]
        .sort((left, right) => left - right);
    }
  }
  if (game.roundClose) game.roundClose.seats = rotateArray(game.roundClose.seats);
  return game;
}

function publicCareerFor(userId) {
  if (!userId) return null;
  const row = db.prepare(`
    SELECT rank_score, matches, firsts, max_han
    FROM user_profiles
    WHERE user_id = ?
  `).get(userId);
  if (!row) return null;
  const matches = Math.max(0, Number(row.matches) || 0);
  const firsts = Math.max(0, Number(row.firsts) || 0);
  const rank = rankFor(row.rank_score);
  const yakuman = db.prepare(`
    SELECT yaku_name, COUNT(*) AS total
    FROM yakuman_records
    WHERE user_id = ?
    GROUP BY yaku_name
  `).all(userId);
  return {
    rankScore: Number(row.rank_score) || 0,
    rankName: rank.name,
    rankGroup: rank.group,
    rankColor: rank.color,
    legendHonors: legendHonorsFor(rank, matches, firsts, yakuman),
    rankedMatches: matches,
    firsts,
    firstRate: matches ? firsts / matches : 0,
    maxHan: Math.max(0, Number(row.max_han) || 0),
  };
}

function projectPlayers(room, viewerSeat) {
  return room.players
    .map((player) => {
      const projectedSeat = (player.seat - viewerSeat + 4) % 4;
      return {
        id: player.id,
        accountId: player.userId || null,
        name: player.name,
        avatar: player.avatar,
        isBot: Boolean(player.isBot),
        score: Number(player.score || 0),
        seat: projectedSeat,
        ready: Boolean(player.ready),
        connected: isPlayerOnline(player),
        lastSeen: Number(player.lastSeen || 0),
        autoPlay: Boolean(player.autoPlay),
        career: publicCareerFor(player.userId),
      };
    })
    .sort((left, right) => left.seat - right.seat);
}

function projectOverlay(room, viewerSeat) {
  if (!room.game) return null;
  if (room.status === 'settled' && room.match?.ended) {
    const rotate = (seat) => (seat - viewerSeat + 4) % 4;
    const close = room.matchClose;
    return {
      type: 'match',
      nonRanked: Boolean(room.record.nonRanked || room.match.ranked === false),
      nonCompetitiveRules: Array.isArray(room.record.nonCompetitiveRules)
        ? room.record.nonCompetitiveRules
        : matchCompetitiveRuleNames(room),
      ranking: rankedScores(room).map((entry) => ({ ...entry, seat: rotate(entry.seat) })),
      winners: room.record.winners,
      awardedSticks: Number(room.record.awardedSticks || 0),
      stickReceiver: Number.isInteger(room.record.stickReceiver)
        ? rotate(room.record.stickReceiver)
        : -1,
      ratingChanges: (room.record.ratingChanges || []).map((change) => {
        const career = publicCareerFor(change.userId);
        const delta = Number(change.delta) || 0;
        return {
          seat: rotate(change.seat),
          rank: Number(change.rank) || 0,
          score: Number(change.score) || 0,
          delta,
          userId: change.userId || null,
          isBot: Boolean(change.userId ? playerAt(room, change.seat)?.isBot : true),
          rankScore: career?.rankScore ?? null,
          rankName: career?.rankName ?? null,
          rankColor: career?.rankColor ?? null,
          previousRankScore: career ? career.rankScore - delta : null,
        };
      }),
      autoReturnAt: Number(room.resultAutoReturnAt || 0) || null,
      autoDestroyAt: Number(room.autoDestroyAt || 0) || null,
      matchClose: close ? {
        token: close.token,
        seats: Array.from(
          { length: 4 },
          (_, seat) => Boolean(close.seats?.[(seat + viewerSeat) % 4]),
        ),
        deadline: Number(close.deadline || 0) || null,
        openedAt: Number(close.openedAt || 0) || null,
        autoClosed: Boolean(close.autoClosed),
        automatic: Boolean(close.automatic),
      } : null,
      replayArchive: room.replayArchive ? {
        status: room.replayArchive.status,
        recordKey: room.replayArchive.recordKey,
        notice: room.replayArchive.notice || '',
        quotaBytes: Number(room.replayArchive.quotaBytes) || REPLAY_STORAGE_QUOTA_BYTES,
        usedBytes: Number(room.replayArchive.usedBytes) || 0,
        remainingBytes: Number(room.replayArchive.remainingBytes) || 0,
        compressedBytes: Number(room.replayArchive.compressedBytes) || 0,
      } : null,
    };
  }
  if (room.game.phase === 'result' && room.game.roundOutcome
    && now() >= Number(room.game.roundClose?.openedAt || 0)) {
    const rotate = (seat) => (seat - viewerSeat + 4) % 4;
    const outcome = clone(room.game.roundOutcome);
    if (Number.isInteger(outcome.winner)) outcome.winner = rotate(outcome.winner);
    if (Number.isInteger(outcome.fromSeat)) outcome.fromSeat = rotate(outcome.fromSeat);
    if (Array.isArray(outcome.tenpai)) {
      outcome.tenpai = Array.from(
        { length: 4 },
        (_, seat) => outcome.tenpai[(seat + viewerSeat) % 4],
      );
    }
    for (const key of ['scoreBefore', 'scoreAfter']) {
      if (Array.isArray(outcome[key])) {
        outcome[key] = Array.from(
          { length: 4 },
          (_, seat) => outcome[key][(seat + viewerSeat) % 4],
        );
      }
    }
    if (Array.isArray(outcome.transfers)) {
      outcome.transfers = outcome.transfers.map((transfer) => ({
        ...transfer,
        from: rotate(transfer.from),
        to: rotate(transfer.to),
      }));
    }
    return { type: 'round', outcome };
  }
  return null;
}

function projectRoom(room, user, options = {}) {
  const member = ensureMember(room, user);
  touchRoomPlayer(room, user);
  tick(room);
  if (!rooms.has(room.id)) {
    throw apiError(404, 'ROOM_NOT_FOUND', '房间因真人玩家离线已自动销毁。');
  }
  const viewerSeat = member.seat;
  const players = projectPlayers(room, viewerSeat);
  const rotate = (seat) => (seat - viewerSeat + 4) % 4;
  const seatSlots = Array.from({ length: 4 }, (_, relativeSeat) => {
    const player = players.find((entry) => entry.seat === relativeSeat);
    return player || null;
  });
  const match = room.match ? {
    ...clone(room.match),
    dealer: rotate(room.match.dealer),
    timeoutStreak: [0, 0, 0, 0],
    autoPlay: players.map((player) => Boolean(player.autoPlay)),
    autoPlayStartedAt: [null, null, null, null],
    minHan: room.settings.minHan,
  } : null;
  if (match?.playerCount) delete match.playerCount;
  return {
    room: {
      id: room.joinCode,
      joinCode: room.joinCode,
      canonicalId: room.id,
      status: room.status,
      playerCount: room.players.length,
      players,
      seatSlots,
      ready: seatSlots.map((player) => Boolean(player?.ready)),
      settings: clone(room.settings),
      viewerSeat: 0,
      hostSeat: rotate(
        room.players.find((player) => player.userId && player.userId === room.hostUserId)?.seat
          ?? room.players[0]?.seat
          ?? 0,
      ),
      isHost: Boolean(room.hostUserId && room.hostUserId === user.id),
      ...(room.status === 'waiting' && room.hostUserId === user.id ? {
        botRoster: ROOM_BOT_PROFILES.map(({ id, name, style, avatar }) => ({
          id, name, style, avatar, seated: room.players.some((player) => player.botProfileId === id),
        })),
      } : {}),
      online: true,
      version: room.version,
      chat: (room.chat || []).map((message) => `${message.name}：${message.text}`),
      recordKey: room.record.recordKey,
      autoDestroyAt: room.autoDestroyAt,
      resultAutoReturnAt: Number(room.resultAutoReturnAt || 0) || null,
    },
    match,
    game: room.game ? projectGame(room, viewerSeat) : null,
    overlay: projectOverlay(room, viewerSeat),
    page: room.game ? 'table' : room.status === 'settled' ? 'table' : 'room',
    tab: room.game ? 'room' : 'room',
    ...(options.includeHistory ? {
      history: historyFor(user.id).map((record) => ({
        ...record,
        canonicalRoomId: record.roomId,
        roomId: room.joinCode,
      })),
    } : {}),
    version: room.version,
    serverTime: now(),
  };
}

function heartbeatRoom(room, user) {
  ensureMember(room, user);
  touchRoomPlayer(room, user);
  tick(room);
  if (!rooms.has(room.id)) {
    throw apiError(404, 'ROOM_NOT_FOUND', '房间因真人玩家离线已自动销毁。');
  }
  return room.version;
}

function listWaitingRooms(user) {
  const available = [...rooms.values()];
  for (const room of available) tick(room);
  return available
    .filter((room) => rooms.has(room.id))
    .filter((room) => room.status === 'waiting' && room.players.length < 4
      && room.players.some((player) => player.userId === user.id))
    .map((room) => {
      const member = room.players.find((player) => player.userId === user.id);
      return {
        roomId: room.joinCode,
        canonicalId: room.id,
        status: room.status,
        seats: room.players.length,
        viewerSeat: member?.seat || 0,
        updatedAt: room.updatedAt,
      };
    });
}

const BOT_EXHIBITION_ID = 'bot-exhibition';
const BOT_EXHIBITION_NAME = '机器人半庄';
const BOT_EXHIBITION_SEED = 20261201;
const BOT_EXHIBITION_PLAYERS = EXHIBITION_STYLES.flatMap((profile, index) => ['A', 'B'].map((variant) => ({
  ...profile, name: `${profile.name}-${variant}`, id: `bot:league-${index + 1}-${variant.toLowerCase()}`,
  variant, family: profile.name, avatar: ['east', 'south', 'west', 'north'][index % 4], score: 25000, isBot: true,
})));
const ROOM_BOT_PROFILES = [PLACEMENT_BOT, ...BOT_EXHIBITION_PLAYERS.map((profile) => (
  profile.name === '白川-A' ? { ...profile, costlyDefense: true } : profile
))];
const roomBotProfile = (id) => ROOM_BOT_PROFILES.find((profile) => profile.id === id);
let botLeagueReady = false;

function exhibitionRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function scheduledBotSeats(matchNumber) {
  const pool = EXHIBITION_STYLES.map((_, index) => index);
  const partitions = [];
  for (let a = 1; a < 6; a += 1) for (let b = a + 1; b < 7; b += 1) for (let c = b + 1; c < 8; c += 1) {
    partitions.push([0, a, b, c]);
  }
  const table = Math.floor((matchNumber - 1) / 2);
  const block = Math.floor(table / 2);
  const group = partitions[(block * 11) % partitions.length];
  const seats = table % 2 === 0 ? [...group] : pool.filter((index) => !group.includes(index));
  const shift = (block + table % 2) % 4;
  const firstB = [[0, 2], [1, 3], [0, 1], [2, 3], [0, 3], [1, 2]][table % 6];
  const mirrored = matchNumber % 2 === 0;
  return [...seats.slice(shift), ...seats.slice(0, shift)].map((index, seat) => {
    const isB = firstB.includes(seat) !== mirrored;
    return BOT_EXHIBITION_PLAYERS[index * 2 + Number(isB)];
  });
}

function simulateBotExhibition({ matchNumber = 1, seed = BOT_EXHIBITION_SEED + Math.floor((matchNumber - 1) / 2) * 251,
  seatOffset = 0, legacy = false } = {}) {
  const scheduled = scheduledBotSeats(matchNumber);
  const styles = scheduled.map((_, seat) => scheduled[(seat + seatOffset) % 4]);
  const room = {
    id: BOT_EXHIBITION_ID,
    status: 'playing',
    botExhibition: true,
    settings: { agariYame: true, fanLock: false, goldenFinger: false, minHan: 2 },
    players: styles.map((player, seat) => ({ ...player, seat, ...(legacy ? { policy: 'legacy' } : {}) })),
    exhibitionWallRandom: exhibitionRandom(seed),
    exhibitionDecisionRandom: exhibitionRandom(seed ^ 0x8a5e51),
    exhibitionStats: styles.map(() => ({ samples: 0, fastClaims: 0, earlyHonor: [], earlyNumber: [] })),
    match: {
      roundWind: 'E', roundNumber: 1, honba: 0, sticks: 0, dealer: (seed >>> 0) % 4,
      startedAt: now(), ended: false, westEntered: false, roundsPlayed: 0, ranked: false,
      rules: { fanLock: false, goldenFinger: false, minHan: 2 },
    },
  };
  room.record = {
    ...makeRecord(room), recordKey: `${BOT_EXHIBITION_ID}-${matchNumber}`, roomId: BOT_EXHIBITION_NAME,
    botExhibition: true, ranked: true, nonRanked: false, status: '对局中', startedAt: now(),
  };
  startRound(room);
  for (let step = 0; step < 10000 && !room.match.ended; step += 1) {
    const game = room.game;
    if (game.phase === 'turn') {
      botTurn(room, game.turn);
    } else if (game.phase === 'claim') {
      for (const candidate of game.claimQueue || []) {
        if (game.phase !== 'claim') break;
        if (game.claimResponses?.[candidate.seat]) continue;
        const option = botAcceptClaim(candidate, room);
        respondToClaim(room, candidate.seat, Boolean(option), option);
      }
    } else if (game.phase === 'result' && game.roundOutcome) {
      advanceRound(room);
    } else {
      throw new Error(`Unexpected robot exhibition phase: ${game.phase}`);
    }
  }
  if (!room.match.ended) throw new Error('Robot exhibition exceeded the action limit');
  room.record.players = room.record.players.map((player) => {
    const { style, id: botId, variant, family } = styles[player.seat];
    return { ...player, style, botId, variant, family };
  });
  room.record.botPolicyVersion = 4;
  room.record.matchNumber = matchNumber;
  room.record.matchTotal = BOT_LEAGUE_TOTAL;
  room.record.seed = seed;
  for (const round of room.record.replay.rounds) {
    for (const event of round.events) {
      if (event.state && !event.state.uraRevealed) event.state.uraIndicators = [];
    }
  }
  return room.record;
}

// ---------- AIOA 离线自对弈训练 ----------
// 每场半庄随机从机器人池抽 3 个对手，按排位分变化作为奖励，
// 用 (1+1)-ES 爬山法调整 AI 决策权重，训练结果直接用于线上 AIOA。
const AI_TRAINING_KEY = 'ai-training-state-v1';
const AI_TRAINING_HISTORY_LIMIT = 36;
let aiTrainingState = null;
let aiTrainingTimer = null;
let aiTrainingBusy = false;

function defaultAiTrainingState() {
  return {
    // 默认不自动开跑：一场半庄要占用数秒 CPU，避免拖慢线上对局。
    running: false,
    matches: 0,
    totalDelta: 0,
    ema: 0,
    bestDelta: null,
    step: 0.16,
    weights: { ...aiCompanionWeights },
    bestWeights: { ...aiCompanionWeights },
    history: [],
    updatedAt: 0,
    lastError: '',
  };
}

function loadAiTrainingState() {
  if (aiTrainingState) return aiTrainingState;
  let stored = null;
  try {
    const row = db.prepare('SELECT value FROM app_meta WHERE key = ?').get(AI_TRAINING_KEY);
    if (row?.value) stored = JSON.parse(row.value);
  } catch {
    stored = null;
  }
  const base = defaultAiTrainingState();
  aiTrainingState = { ...base, ...(stored || {}) };
  aiTrainingState.weights = normalizeWeights(aiTrainingState.weights);
  aiTrainingState.bestWeights = normalizeWeights(aiTrainingState.bestWeights);
  aiTrainingState.history = Array.isArray(aiTrainingState.history)
    ? aiTrainingState.history.slice(-AI_TRAINING_HISTORY_LIMIT)
    : [];
  aiCompanionWeights = aiTrainingState.weights;
  return aiTrainingState;
}

function saveAiTrainingState() {
  if (!aiTrainingState) return;
  aiTrainingState.updatedAt = now();
  try {
    db.prepare(`
      INSERT INTO app_meta (key, value) VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run(AI_TRAINING_KEY, JSON.stringify(aiTrainingState));
  } catch (error) {
    console.error('[riichi-engine] ai training state save failed', error);
  }
}

function perturbAiWeights(base, step, random) {
  const next = {};
  for (const [key, value] of Object.entries(base)) {
    const noise = (random() * 2 - 1) * step * Math.max(0.05, Math.abs(value) * 0.18);
    next[key] = value + noise;
  }
  return normalizeWeights(next);
}

function simulateAiCompanionTrainingMatch(weights, seed) {
  const random = exhibitionRandom(seed);
  const pool = ROOM_BOT_PROFILES.filter((profile) => profile.id !== PLACEMENT_BOT.id);
  const shuffled = [...pool];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [shuffled[index], shuffled[swap]] = [shuffled[swap], shuffled[index]];
  }
  const opponents = shuffled.slice(0, 3);
  const aiSeat = Math.floor(random() * 4);
  let cursor = 0;
  const players = [];
  for (let seat = 0; seat < 4; seat += 1) {
    if (seat === aiSeat) {
      players.push({
        ...AI_COMPANION_PROFILE,
        id: `ai-training-${seed}`,
        name: 'AIOA',
        userId: COMPANION_USER_ID,
        companion: true,
        isBot: false,
        seat,
        score: 25000,
        aiCompanionWeights: weights,
      });
    } else {
      const profile = opponents[cursor];
      cursor += 1;
      players.push({ ...profile, seat, score: 25000, isBot: true });
    }
  }
  const room = {
    id: 'ai-training',
    status: 'playing',
    botExhibition: true,
    settings: { agariYame: true, fanLock: false, goldenFinger: false, minHan: 2 },
    players,
    exhibitionWallRandom: exhibitionRandom(seed ^ 0x51ed270b),
    exhibitionDecisionRandom: exhibitionRandom(seed ^ 0x9e3779b9),
    exhibitionStats: players.map(() => ({
      samples: 0, fastClaims: 0, earlyHonor: [], earlyNumber: [],
    })),
    aiCompanionWeights: weights,
    aiCompanionMemory: {
      rounds: 0,
      dealIns: 0,
      aggression: weights.attackBias,
      opponentRiichi: {},
      opponentSpeed: 0,
      weights,
    },
    match: {
      roundWind: 'E',
      roundNumber: 1,
      honba: 0,
      sticks: 0,
      dealer: Math.floor(random() * 4),
      startedAt: now(),
      ended: false,
      westEntered: false,
      roundsPlayed: 0,
      ranked: false,
      rules: { fanLock: false, goldenFinger: false, minHan: 2 },
    },
  };
  room.record = {
    ...makeRecord(room),
    recordKey: `ai-training-${seed}`,
    roomId: 'AIOA离线训练',
    botExhibition: true,
    status: '对局中',
    startedAt: now(),
    ranked: true,
    nonRanked: false,
    completed: false,
  };
  startRound(room);
  for (let step = 0; step < 20000 && !room.match.ended; step += 1) {
    const game = room.game;
    if (game.phase === 'turn') {
      botTurn(room, game.turn);
    } else if (game.phase === 'claim') {
      for (const candidate of game.claimQueue || []) {
        if (game.phase !== 'claim') break;
        if (game.claimResponses?.[candidate.seat]) continue;
        const option = botAcceptClaim(candidate, room);
        respondToClaim(room, candidate.seat, Boolean(option), option);
      }
    } else if (game.phase === 'result' && game.roundOutcome) {
      advanceRound(room);
    } else {
      throw new Error(`Unexpected AI training phase: ${game.phase}`);
    }
  }
  if (!room.match.ended) throw new Error('AI training match exceeded the action limit');
  const ranking = rankedScores(room);
  const entry = ranking.find((row) => row.seat === aiSeat);
  const delta = ratingDelta(entry.rank, entry.score, pooledRatingBases(ranking).get(aiSeat));
  return {
    rank: entry.rank,
    score: entry.score,
    delta,
    rounds: room.match.roundsPlayed,
    opponents: opponents.map((profile) => profile.name),
  };
}

function runAiTrainingMatchOnce(force = false) {
  const state = loadAiTrainingState();
  if (aiTrainingBusy || (!state.running && !force)) return null;
  aiTrainingBusy = true;
  try {
    const random = Math.random;
    const candidate = perturbAiWeights(state.weights, state.step, random);
    const seed = Math.floor(random() * 0x7fffffff);
    const result = simulateAiCompanionTrainingMatch(candidate, seed);
    const accepted = state.matches < 3 || result.delta >= state.ema;
    if (accepted) {
      state.weights = candidate;
      state.step = Math.min(0.32, state.step * 1.08);
    } else {
      state.step = Math.max(0.04, state.step * 0.92);
    }
    state.matches += 1;
    state.totalDelta += result.delta;
    state.ema = state.matches <= 1
      ? result.delta
      : state.ema * 0.8 + result.delta * 0.2;
    if (state.bestDelta === null || result.delta > state.bestDelta) {
      state.bestDelta = result.delta;
      state.bestWeights = candidate;
    }
    state.history.push({
      at: now(),
      seed,
      rank: result.rank,
      score: result.score,
      delta: result.delta,
      rounds: result.rounds,
      accepted,
      opponents: result.opponents,
    });
    state.history = state.history.slice(-AI_TRAINING_HISTORY_LIMIT);
    state.lastError = '';
    aiCompanionWeights = state.weights;
    saveAiTrainingState();
    return result;
  } catch (error) {
    state.lastError = String(error?.message || error);
    saveAiTrainingState();
    console.error('[riichi-engine] ai training match failed', error);
    return null;
  } finally {
    aiTrainingBusy = false;
  }
}

function scheduleAiTraining(delay = 1500) {
  if (aiTrainingTimer) return;
  aiTrainingTimer = setTimeout(() => {
    aiTrainingTimer = null;
    const state = loadAiTrainingState();
    if (state.running) runAiTrainingMatchOnce();
    scheduleAiTraining(20000);
  }, delay);
  aiTrainingTimer.unref?.();
}

function aiTrainingStatus() {
  const state = loadAiTrainingState();
  const recent = state.history.slice(-10);
  return {
    running: Boolean(state.running),
    matches: state.matches,
    totalDelta: state.totalDelta,
    averageDelta: state.matches ? state.totalDelta / state.matches : 0,
    ema: state.ema,
    bestDelta: state.bestDelta,
    step: state.step,
    weights: state.weights,
    bestWeights: state.bestWeights,
    updatedAt: state.updatedAt,
    lastError: state.lastError,
    recent,
  };
}

function startAiTraining() {
  const state = loadAiTrainingState();
  state.running = true;
  saveAiTrainingState();
  scheduleAiTraining(200);
  return aiTrainingStatus();
}

function stopAiTraining() {
  const state = loadAiTrainingState();
  state.running = false;
  saveAiTrainingState();
  if (aiTrainingTimer) {
    clearTimeout(aiTrainingTimer);
    aiTrainingTimer = null;
  }
  return aiTrainingStatus();
}

function ensureBotLeague() {
  if (botLeagueReady) return;
  const bundle = path.join(process.cwd(), BOT_LEAGUE_BUNDLE);
  if (!fs.existsSync(bundle)) return;
  db.exec('CREATE TABLE IF NOT EXISTS bot_league_replays (match_number INTEGER PRIMARY KEY, payload BLOB NOT NULL)');
  db.exec('BEGIN IMMEDIATE');
  try {
    const alreadyLoaded = db.prepare('SELECT 1 FROM app_meta WHERE key = ?').get(BOT_LEAGUE_VERSION);
    if (!alreadyLoaded) {
      const games = JSON.parse(gunzipSync(fs.readFileSync(bundle)).toString('utf8'));
      const appearances = new Map(BOT_EXHIBITION_PLAYERS.map(({ id }) => [id, 0]));
      if (games.length !== BOT_LEAGUE_TOTAL) throw new Error('Unexpected robot match count');
      for (const [index, record] of games.entries()) {
        if (!record.completed || record.matchNumber !== index + 1 || record.botPolicyVersion !== 4
          || record.ranking.length !== 4 || record.players.length !== 4 || !record.roundCount || !record.payload
          || new Set(record.players.map(({ botId }) => botId)).size !== 4
          || new Set(record.ranking.map(({ seat }) => seat)).size !== 4
          || record.ranking.some(({ seat, rank, score }) => !record.players[seat] || ![1, 2, 3, 4].includes(rank)
            || !Number.isInteger(score))) throw new Error('Invalid robot league record');
        for (const { botId } of record.players) appearances.set(botId, (appearances.get(botId) || 0) + 1);
      }
      const matchesPerBot = BOT_LEAGUE_TOTAL * 4 / BOT_EXHIBITION_PLAYERS.length;
      if (appearances.size !== BOT_EXHIBITION_PLAYERS.length
        || [...appearances.values()].some((count) => count !== matchesPerBot)) throw new Error('Invalid robot appearances');
      const ts = now();
      const seasonKey = currentSeasonInfo(ts).key;
      const day = shanghaiDayKey(ts);
      const aggregate = new Map(BOT_EXHIBITION_PLAYERS.map(({ id }) => [id, { score: 0, matches: 0, firsts: 0, maxHan: 0 }]));
      db.exec(`
        DELETE FROM bot_league_replays;
        DELETE FROM daily_player_stats WHERE user_id GLOB 'bot:league-*';
        DELETE FROM season_player_stats WHERE user_id GLOB 'bot:league-*';
        DELETE FROM leaderboard_daily WHERE user_id GLOB 'bot:league-*';
        DELETE FROM user_profiles WHERE user_id GLOB 'bot:league-*';
      `);
      const addReplay = db.prepare('INSERT INTO bot_league_replays (match_number, payload) VALUES (?, ?)');
      for (const record of games) {
        const baseBySeat = pooledRatingBases(record.ranking);
        for (const entry of record.ranking) {
          const stats = aggregate.get(record.players[entry.seat].botId);
          stats.score += ratingDelta(
            entry.rank,
            entry.score,
            baseBySeat.get(entry.seat),
          );
          stats.matches += 1;
          stats.firsts += Number(entry.rank === 1);
        }
        for (const round of record.rounds || []) {
          const winner = record.players.find((player) => player.name === round.winner);
          if (winner) {
            const stats = aggregate.get(winner.botId);
            stats.maxHan = Math.max(stats.maxHan, Number(round.han) || 0);
          }
        }
        addReplay.run(record.matchNumber, Buffer.from(record.payload, 'base64'));
      }
      const addProfile = db.prepare(`
        INSERT INTO user_profiles (user_id, display_name, avatar, rank_score, matches, firsts, max_han, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const addStats = (table, key) => db.prepare(`
        INSERT INTO ${table} (${key}, user_id, points_delta, matches, firsts, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      const addDay = addStats('daily_player_stats', 'day_key');
      const addSeason = addStats('season_player_stats', 'season_key');
      for (const { id, name, avatar } of BOT_EXHIBITION_PLAYERS) {
        const { score, matches, firsts, maxHan } = aggregate.get(id);
        if (matches !== matchesPerBot) {
          throw new Error('Unbalanced robot match batch');
        }
        addProfile.run(id, name, avatar, score, matches, firsts, maxHan, ts);
        addDay.run(day, id, score, matches, firsts, ts);
        addSeason.run(seasonKey, id, score, matches, firsts, ts);
      }
      db.prepare('INSERT INTO app_meta (key, value) VALUES (?, ?)').run(BOT_LEAGUE_VERSION, String(ts));
    }
    db.exec('COMMIT');
    botLeagueReady = true;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function getBotExhibitionRecord(match = 1) {
  const matchNumber = Number(match);
  if (!Number.isInteger(matchNumber) || matchNumber < 1 || matchNumber > BOT_LEAGUE_TOTAL) {
    throw apiError(404, 'BOT_MATCH_NOT_FOUND', '没有这场机器人对局。');
  }
  ensureBotLeague();
  const row = botLeagueReady && db.prepare('SELECT payload FROM bot_league_replays WHERE match_number = ?').get(matchNumber);
  if (row) return { ...JSON.parse(gunzipSync(row.payload).toString('utf8')), matchTotal: BOT_LEAGUE_TOTAL };
  return simulateBotExhibition({ matchNumber });
}

function botExhibitionRoom() {
  return {
    roomId: BOT_EXHIBITION_NAME,
    spectatorId: BOT_EXHIBITION_ID,
    status: 'spectator',
    seats: 4,
    seatsAvailable: 0,
    players: scheduledBotSeats(1).map(({ name, avatar, style }, seat) => ({ name, avatar, style, seat, isBot: true })),
  };
}

function botLeagueStandings() {
  ensureBotLeague();
  return db.prepare(`SELECT display_name AS name, rank_score AS score, matches
    FROM user_profiles WHERE user_id GLOB 'bot:league-*' ORDER BY rank_score DESC, display_name`).all();
}

let botLeagueStatisticsSource;
function botLeagueStatistics(params) {
  const integerParam = (name, fallback, min, max) => {
    const raw = params.get(name);
    const value = raw === null ? fallback : /^\d+$/.test(raw) ? Number(raw) : NaN;
    if (!Number.isSafeInteger(value) || value < min || value > max) {
      throw apiError(400, 'INVALID_LEAGUE_FILTER', '场次范围或分差超出可选范围。');
    }
    return value;
  };
  const from = integerParam('from', 1, 1, BOT_LEAGUE_TOTAL);
  const to = integerParam('to', BOT_LEAGUE_TOTAL, from, BOT_LEAGUE_TOTAL);
  const gap = integerParam('gap', 0, 0, 500000);
  const limit = params.get('limit') ?? 'baiman';
  if (!['mangan', 'haneman', 'baiman', 'sanbaiman', 'yakuman'].includes(limit)) {
    throw apiError(400, 'INVALID_LEAGUE_FILTER', '请选择有效的大牌门槛。');
  }
  if (!botLeagueStatisticsSource) {
    const bundle = path.join(process.cwd(), BOT_LEAGUE_BUNDLE);
    if (!fs.existsSync(bundle)) throw apiError(503, 'LEAGUE_STATS_UNAVAILABLE', '暂无联赛统计数据。');
    botLeagueStatisticsSource = JSON.parse(gunzipSync(fs.readFileSync(bundle))).map(({ matchNumber, players, ranking, rounds }) =>
      ({ matchNumber, players, ranking, rounds }));
  }
  return { total: BOT_LEAGUE_TOTAL, from, to, gap, limit, ...summarizeBotLeague(botLeagueStatisticsSource, { from, to, gap, limit }) };
}

function listPublicWaitingRooms() {
  const available = [...rooms.values()];
  for (const room of available) tick(room);
  return available
    .filter((room) => rooms.has(room.id))
    .filter((room) => room.status === 'waiting'
      && room.players.length > 0
      && room.players.length < 4
      && room.players.some((player) => !player.isBot))
    .sort((left, right) => (
      Number(right.updatedAt || right.createdAt || 0)
      - Number(left.updatedAt || left.createdAt || 0)
    ))
    .map((room) => {
      const humans = room.players.filter((player) => !player.isBot);
      const host = room.players.find((player) => (
        player.userId && player.userId === room.hostUserId
      )) || humans[0] || room.players[0];
      return {
        roomId: room.joinCode,
        canonicalId: room.id,
        status: room.status,
        seats: room.players.length,
        seatsAvailable: Math.max(0, 4 - room.players.length),
        hostName: String(host?.name || '雀友').slice(0, 20),
        players: room.players
          .filter((player) => !player.isBot)
          .map((player) => ({
            name: String(player.name || '雀友').slice(0, 20),
            avatar: player.avatar || 'east',
          })),
        settings: {
          fanLock: Boolean(room.settings?.fanLock),
          minHan: Number(room.settings?.minHan) || 2,
          agariYame: room.settings?.agariYame !== false,
          goldenFinger: Boolean(room.settings?.goldenFinger),
        },
        createdAt: Number(room.createdAt || 0),
        updatedAt: Number(room.updatedAt || 0),
      };
    });
}

function getRoom(roomKey, user) {
  const room = rooms.get(String(roomKey))
    || [...rooms.values()].find((entry) => entry.joinCode === String(roomKey));
  if (!room) throw apiError(404, 'ROOM_NOT_FOUND', '房间不存在或已经销毁。');
  ensureMember(room, user);
  return room;
}

function apiError(status, code, message) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

restoreRooms();
backfillDailyPlayerStatsOnce();
backfillSeasonPlayerStatsOnce();
backfillSoloLeaderboardStatsOnce();
backfillLegacySoloLeaderboardStatsOnce();
// 启动后自动继续离线训练（可用 RIICHI_AI_TRAINING=0 关闭）。
if (process.env.RIICHI_AI_TRAINING !== '0') {
  try {
    const training = loadAiTrainingState();
    if (training.running) scheduleAiTraining(6000);
  } catch (error) {
    console.error('[riichi-engine] ai training bootstrap failed', error);
  }
}
// 排位分最低为 0：把历史上已经出现的负分一次性修正掉。
try {
  const floorMarker = 'rating-floor-zero-v1';
  if (!db.prepare('SELECT value FROM app_meta WHERE key = ?').get(floorMarker)) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('UPDATE user_profiles SET rank_score = 0 WHERE rank_score < 0').run();
      db.prepare('INSERT INTO app_meta (key, value) VALUES (?, ?)')
        .run(floorMarker, String(Date.now()));
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
} catch (error) {
  console.error('[riichi-engine] rating floor migration failed', error);
}
setInterval(() => {
  try {
    processReplayDeliveryRetries();
    cleanupExpiredReplayArchives();
  } catch (error) {
    console.error('[riichi-engine] replay delivery maintenance failed', error);
  }
  for (const room of [...rooms.values()]) {
    try {
      tick(room);
    } catch (error) {
      console.error('[riichi-engine] timer tick failed', room?.id, error);
    }
  }
}, 1000).unref();

export {
  AUTO_ROOM_DESTROY_MS,
  CALL_ANNOUNCEMENT_DURATION_MS,
  DECISION_TIMEOUT_MS,
  RANK_TIERS,
  RESULT_AUTO_CLOSE_MS,
  acceptFriendRequest,
  activeRoomFor,
  admitMatchmakingUsersToWaitingRooms,
  aiTrainingStatus,
  addBots,
  runAiTrainingMatchOnce,
  startAiTraining,
  stopAiTraining,
  botExhibitionRoom,
  botLeagueStandings,
  botLeagueStatistics,
  configureCompanionRoom,
  getBotExhibitionRecord,
  simulateBotExhibition,
  apiError,
  applyRatingDelta,
  cancelMatchmaking,
  createCompanionMatch,
  createRoom,
  currentSeasonInfo,
  enqueueMatchmaking,
  getRoom,
  historyFor,
  hintFor,
  issueAccountSession,
  heartbeatRoom,
  joinRoom,
  kickRoomPlayer,
  leaderboard,
  leaderboardDataUpdatedAt,
  leaderboardEntry,
  legendHonorsFor,
  leaderboardPayload,
  leaveRoom,
  listPublicWaitingRooms,
  listWaitingRooms,
  matchmakingStatus,
  performAction,
  profileFor,
  projectRoom,
  rankFor,
  recordMatchAssignment,
  recordPreference,
  removeMatchmakingUsers,
  replayFor,
  ratingDelta,
  rooms,
  seasonInfoFromKey,
  sendDirectMessage,
  sendFriendRequest,
  socialState,
  startMatch,
  takeMatchmakingGroup,
  takeTimedOutMatchmakingGroup,
  tick,
  toggleReady,
  updateProfile,
  updateSettings,
  verifyAccountSession,
  willFinishOnContinue,
  yakumanRecords,
  pendingReplayDeliveries,
  acknowledgeReplayDelivery,
  replayStorageStatus,
  processReplayDeliveryRetries,
  cleanupExpiredReplayArchives,
  migrateLegacyReplayArchives,
};
