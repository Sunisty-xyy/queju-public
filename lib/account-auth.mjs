import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import bcrypt from 'bcryptjs';

const DATA_DIR = process.env.ACCOUNT_DATA_DIR
  || process.env.SITE_DATA_DIR
  || path.join(process.cwd(), 'data');
const ACCOUNTS_FILE = path.join(DATA_DIR, 'accounts.json');
const REDIS_URL = String(process.env.UPSTASH_REDIS_REST_URL || '').replace(/\/+$/, '');
const REDIS_TOKEN = String(process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
const USE_REDIS = Boolean(REDIS_URL && REDIS_TOKEN);
const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
const BCRYPT_ROUNDS = 12;

function authError(status, code, message) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

function normalizeUsername(value) {
  return String(value || '').trim().normalize('NFKC').toLocaleLowerCase('en-US');
}

function cleanUsername(value) {
  return String(value || '').trim().normalize('NFKC');
}

function validateUsername(value) {
  const username = cleanUsername(value);
  if (!/^[\p{L}\p{N}_-]{2,20}$/u.test(username)) {
    throw authError(400, 'INVALID_USERNAME', '用户名需为 2 到 20 个字符，只能包含文字、数字、下划线或短横线。');
  }
  return username;
}

function validatePassword(value) {
  const password = String(value || '');
  if (password.length < 6) {
    throw authError(400, 'INVALID_PASSWORD', '密码至少需要 6 个字符。');
  }
  if (Buffer.byteLength(password, 'utf8') > 72) {
    throw authError(400, 'INVALID_PASSWORD', '密码过长，UTF-8 长度不能超过 72 字节。');
  }
  return password;
}

function accountId(normalizedUsername) {
  return `u_${crypto.createHash('sha256').update(normalizedUsername).digest('hex').slice(0, 24)}`;
}

function tokenHash(token) {
  return crypto.createHash('sha256').update(String(token || '')).digest('hex');
}

function publicUser(account) {
  return {
    id: account.id,
    username: account.username,
    displayName: account.username,
    name: account.username,
  };
}

function accountKey(normalizedUsername) {
  return `queju:account:${normalizedUsername}`;
}

function sessionTokenKey(hash) {
  return `queju:session:token:${hash}`;
}

function sessionUserKey(userId) {
  return `queju:session:user:${userId}`;
}

async function redisCommand(command) {
  const response = await fetch(REDIS_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${REDIS_TOKEN}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(command),
    cache: 'no-store',
  });
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok || payload?.error) {
    const message = payload?.error || `账号存储请求失败 (${response.status})`;
    throw authError(503, 'ACCOUNT_STORE_UNAVAILABLE', message);
  }
  return payload?.result ?? null;
}

async function readLocalStore() {
  try {
    const raw = await fs.readFile(ACCOUNTS_FILE, 'utf8');
    const data = JSON.parse(raw);
    return {
      users: data && typeof data.users === 'object' ? data.users : {},
      sessions: data && typeof data.sessions === 'object' ? data.sessions : {},
    };
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
    return { users: {}, sessions: {} };
  }
}

async function writeLocalStore(data) {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const temporary = `${ACCOUNTS_FILE}.${process.pid}.tmp`;
  await fs.writeFile(temporary, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  await fs.rename(temporary, ACCOUNTS_FILE);
}

let localQueue = Promise.resolve();

function withLocalStore(task) {
  const run = localQueue.then(async () => {
    const data = await readLocalStore();
    const now = Date.now();
    let changed = false;
    for (const [userId, session] of Object.entries(data.sessions || {})) {
      if (Number(session?.expiresAt || 0) <= now) {
        delete data.sessions[userId];
        changed = true;
      }
    }
    const result = await task(data);
    if (changed || result?.changed) {
      await writeLocalStore(data);
    }
    return result?.value;
  });
  localQueue = run.then(() => undefined, () => undefined);
  return run;
}

async function loadAccount(normalizedUsername) {
  if (USE_REDIS) {
    const raw = await redisCommand(['GET', accountKey(normalizedUsername)]);
    if (!raw) return null;
    try {
      return JSON.parse(String(raw));
    } catch {
      throw authError(503, 'ACCOUNT_STORE_CORRUPT', '账号存储内容损坏。');
    }
  }
  return withLocalStore((data) => ({
    value: data.users[normalizedUsername] || null,
    changed: false,
  }));
}

async function issueSession(account) {
  const token = crypto.randomBytes(32).toString('base64url');
  const hash = tokenHash(token);
  const now = Date.now();
  if (USE_REDIS) {
    await redisCommand([
      'SET',
      sessionTokenKey(hash),
      account.id,
      'EX',
      String(SESSION_TTL_SECONDS),
    ]);
    await redisCommand([
      'SET',
      sessionUserKey(account.id),
      hash,
      'EX',
      String(SESSION_TTL_SECONDS),
    ]);
  } else {
    await withLocalStore((data) => {
      data.sessions[account.id] = {
        tokenHash: hash,
        issuedAt: now,
        expiresAt: now + SESSION_TTL_SECONDS * 1000,
      };
      return { value: true, changed: true };
    });
  }
  return {
    token,
    issuedAt: now,
    expiresAt: now + SESSION_TTL_SECONDS * 1000,
    user: publicUser(account),
  };
}

export async function registerAccount(input = {}) {
  const username = validateUsername(input.username);
  const normalized = normalizeUsername(username);
  const password = validatePassword(input.password);
  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  const now = Date.now();
  const account = {
    id: accountId(normalized),
    username,
    normalizedUsername: normalized,
    passwordHash,
    createdAt: now,
    updatedAt: now,
  };

  if (USE_REDIS) {
    const result = await redisCommand([
      'SET',
      accountKey(normalized),
      JSON.stringify(account),
      'NX',
    ]);
    if (result !== 'OK') {
      throw authError(409, 'USERNAME_TAKEN', '该用户名已被注册。');
    }
    await rememberRedisAccountIdIndex(account);
  } else {
    await withLocalStore((data) => {
      if (data.users[normalized]) {
        throw authError(409, 'USERNAME_TAKEN', '该用户名已被注册。');
      }
      data.users[normalized] = account;
      return { value: true, changed: true };
    });
  }
  return issueSession(account);
}

export async function loginAccount(input = {}) {
  const username = validateUsername(input.username);
  const password = validatePassword(input.password);
  const normalized = normalizeUsername(username);
  const account = await loadAccount(normalized);
  if (!account) {
    throw authError(401, 'INVALID_CREDENTIALS', '用户名或密码错误。');
  }
  const valid = await bcrypt.compare(password, String(account.passwordHash || ''));
  if (!valid) {
    throw authError(401, 'INVALID_CREDENTIALS', '用户名或密码错误。');
  }
  await rememberRedisAccountIdIndex(account);
  return issueSession(account);
}

export async function verifyAuthToken(token) {
  const normalizedToken = String(token || '').trim();
  if (!normalizedToken) return null;
  const hash = tokenHash(normalizedToken);

  if (USE_REDIS) {
    const userId = await redisCommand(['GET', sessionTokenKey(hash)]);
    if (!userId) return null;
    const activeHash = await redisCommand(['GET', sessionUserKey(String(userId))]);
    if (!activeHash || String(activeHash) !== hash) return null;
    const raw = await redisCommand(['GET', accountKeyByUserIdFallback(String(userId))]);
    if (raw) {
      try {
        return publicUser(JSON.parse(String(raw)));
      } catch {
        return null;
      }
    }
    return null;
  }

  return withLocalStore((data) => {
    for (const [userId, session] of Object.entries(data.sessions || {})) {
      if (String(session?.tokenHash || '') !== hash) continue;
      if (Number(session?.expiresAt || 0) <= Date.now()) return { value: null, changed: true };
      const account = Object.values(data.users || {}).find((entry) => entry?.id === userId);
      return { value: account ? publicUser(account) : null, changed: false };
    }
    return { value: null, changed: false };
  });
}

export async function revokeAuthToken(token) {
  const normalizedToken = String(token || '').trim();
  if (!normalizedToken) return;
  const hash = tokenHash(normalizedToken);
  if (USE_REDIS) {
    const userId = await redisCommand(['GET', sessionTokenKey(hash)]);
    if (userId) {
      const activeHash = await redisCommand(['GET', sessionUserKey(String(userId))]);
      if (String(activeHash || '') === hash) {
        await redisCommand(['DEL', sessionUserKey(String(userId))]);
      }
    }
    await redisCommand(['DEL', sessionTokenKey(hash)]);
    return;
  }
  await withLocalStore((data) => {
    let changed = false;
    for (const [userId, session] of Object.entries(data.sessions || {})) {
      if (String(session?.tokenHash || '') === hash) {
        delete data.sessions[userId];
        changed = true;
      }
    }
    return { value: true, changed };
  });
}

export function authStorageMode() {
  return USE_REDIS ? 'redis' : 'json';
}

// Redis sessions store the account ID, not the account key. This helper keeps
// token verification deterministic without putting the username in the token.
function accountKeyByUserIdFallback(userId) {
  return `queju:account-id:${userId}`;
}

async function rememberRedisAccountIdIndex(account) {
  if (!USE_REDIS) return;
  await redisCommand(['SET', accountKeyByUserIdFallback(account.id), JSON.stringify(account)]);
}
