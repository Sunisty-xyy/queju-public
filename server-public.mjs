import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { api } from './lib/game-server.mjs';
import { getRoom, heartbeatRoom, projectRoom } from './lib/riichi-engine.mjs';
import { authStorageMode, verifyAuthToken } from './lib/account-auth.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_ROOT = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT || 8080);
const WS_TICK_MS = Math.max(80, Number(process.env.RIICHI_WS_TICK_MS) || 160);

const MIME = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.webmanifest', 'application/manifest+json; charset=utf-8'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.svg', 'image/svg+xml'],
  ['.ico', 'image/x-icon'],
  ['.glb', 'model/gltf-binary'],
  ['.gltf', 'model/gltf+json'],
  ['.mp3', 'audio/mpeg'],
  ['.m4a', 'audio/mp4'],
  ['.wav', 'audio/wav'],
  ['.ogg', 'audio/ogg'],
  ['.woff', 'font/woff'],
  ['.woff2', 'font/woff2'],
  ['.ttf', 'font/ttf'],
  ['.otf', 'font/otf'],
  ['.wasm', 'application/wasm'],
]);

// Text assets are the bulk of the first visit. Compression cuts the payload
// by roughly 70-80%, which matters a lot over slow mobile links.
const COMPRESSIBLE_EXTENSIONS = new Set([
  '.html',
  '.js',
  '.mjs',
  '.css',
  '.json',
  '.svg',
  '.webmanifest',
  '.txt',
  '.map',
  '.xml',
]);
const gzipCache = new Map();

function gzippedFile(target, info) {
  const key = `${target}:${info.mtimeMs}:${info.size}`;
  const cached = gzipCache.get(key);
  if (cached) return cached;
  const body = gzipSync(fs.readFileSync(target), { level: 6 });
  if (gzipCache.size > 96) gzipCache.clear();
  gzipCache.set(key, body);
  return body;
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  const headers = {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  };
  if (res.__acceptGzip && Buffer.byteLength(body) > 1024) {
    const zipped = gzipSync(Buffer.from(body, 'utf8'));
    res.writeHead(status, {
      ...headers,
      'content-encoding': 'gzip',
      vary: 'Accept-Encoding',
      'content-length': zipped.length,
    });
    res.end(zipped);
    return;
  }
  res.writeHead(status, {
    ...headers,
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

function parseRange(value, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(String(value || '').trim());
  if (!match) return null;
  let start = match[1] ? Number(match[1]) : null;
  let end = match[2] ? Number(match[2]) : null;
  if (start === null && end === null) return null;
  if (start === null) {
    const suffix = Math.min(Number(end), size);
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    end = end === null ? size - 1 : Math.min(Number(end), size - 1);
  }
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || start >= size) {
    return null;
  }
  return { start, end };
}

function safeStaticPath(pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded === '/' || decoded === '') decoded = '/game.html';
  if (decoded === '/game' || decoded === '/game/') decoded = '/game.html';
  const absolute = path.resolve(PUBLIC_ROOT, `.${decoded}`);
  if (absolute !== PUBLIC_ROOT && !absolute.startsWith(`${PUBLIC_ROOT}${path.sep}`)) return null;
  return absolute;
}

async function serveStatic(req, res, pathname) {
  const target = safeStaticPath(pathname);
  if (!target) {
    sendJson(res, 404, { error: { code: 'NOT_FOUND', message: '文件不存在。' } });
    return;
  }
  let info;
  try {
    info = await fsp.stat(target);
  } catch (error) {
    if (error?.code === 'ENOENT') {
      sendJson(res, 404, { error: { code: 'NOT_FOUND', message: '文件不存在。' } });
      return;
    }
    throw error;
  }
  if (!info.isFile()) {
    sendJson(res, 404, { error: { code: 'NOT_FOUND', message: '文件不存在。' } });
    return;
  }
  const extension = path.extname(target).toLowerCase();
  const headers = {
    'content-type': MIME.get(extension) || 'application/octet-stream',
    'x-content-type-options': 'nosniff',
    'accept-ranges': 'bytes',
    'cache-control': extension === '.html' || extension === '.css' || extension === '.js' || extension === '.mjs'
      ? 'no-cache'
      : 'public, max-age=3600',
  };
  const range = parseRange(req.headers.range, info.size);
  if (req.headers.range && !range) {
    res.writeHead(416, {
      ...headers,
      'content-range': `bytes */${info.size}`,
    });
    res.end();
    return;
  }
  if (range) {
    res.writeHead(206, {
      ...headers,
      'content-range': `bytes ${range.start}-${range.end}/${info.size}`,
      'content-length': range.end - range.start + 1,
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(target, range).pipe(res);
    return;
  }
  const acceptsGzip = /\bgzip\b/i.test(String(req.headers['accept-encoding'] || ''));
  if (acceptsGzip && COMPRESSIBLE_EXTENSIONS.has(extension) && info.size > 1024) {
    const body = gzippedFile(target, info);
    res.writeHead(200, {
      ...headers,
      'content-encoding': 'gzip',
      vary: 'Accept-Encoding',
      'content-length': body.length,
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    res.end(body);
    return;
  }
  res.writeHead(200, {
    ...headers,
    'content-length': info.size,
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  fs.createReadStream(target).pipe(res);
}

function bearerFromRequest(req, url) {
  const queryToken = String(url.searchParams.get('token') || '').trim();
  if (queryToken) return queryToken;
  const authorization = String(req.headers.authorization || '');
  const match = /^Bearer\s+(.+)$/i.exec(authorization);
  if (match) return match[1].trim();
  const protocols = String(req.headers['sec-websocket-protocol'] || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  return protocols.find((value) => value !== 'queju.v1') || '';
}

async function verifyWsToken(req, url) {
  const token = bearerFromRequest(req, url);
  if (!token) return null;
  return verifyAuthToken(token);
}

async function proxyAction(token, roomId, action, data) {
  const base = `http://127.0.0.1:${PORT}/api/v1`;
  let pathname;
  let method = 'POST';
  let body = data;
  if (action === 'create') {
    pathname = '/rooms';
    body = data || {};
  } else if (action === 'join') {
    pathname = '/rooms/join';
    body = data || {};
  } else if (action === 'leave') {
    pathname = `/rooms/${encodeURIComponent(roomId)}/leave`;
    body = {};
  } else if (action === 'state') {
    pathname = `/rooms/${encodeURIComponent(roomId)}/state`;
    method = 'GET';
    body = undefined;
  } else {
    pathname = `/rooms/${encodeURIComponent(roomId)}/action`;
    body = data || {};
  }
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers: {
      accept: 'application/json',
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(payload?.error?.message || `操作失败 (${response.status})`);
    error.code = payload?.error?.code || 'WS_ACTION_FAILED';
    error.status = response.status;
    throw error;
  }
  return payload;
}

const server = http.createServer(async (req, res) => {
  try {
    // The Android shell loads the UI from file:// assets, so its requests are
    // cross-origin. Authentication stays in the Authorization header, therefore
    // a wildcard origin is safe here and keeps the packaged app working.
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('access-control-allow-headers', 'authorization,content-type,if-none-match,accept');
    res.setHeader('access-control-allow-methods', 'GET,POST,OPTIONS,HEAD');
    res.setHeader('access-control-expose-headers', 'etag');
    res.__acceptGzip = /\bgzip\b/i.test(String(req.headers['accept-encoding'] || ''));
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }
    const url = new URL(req.url || '/', `http://${req.headers.host || `127.0.0.1:${PORT}`}`);
    if (url.pathname === '/health') {
      sendJson(res, 200, {
        ok: true,
        service: 'queju-public',
        authStorage: authStorageMode(),
        ws: true,
        serverTime: Date.now(),
      });
      return;
    }
    if (url.pathname.startsWith('/api/')) {
      const parts = url.pathname.split('/').filter(Boolean).map((part) => decodeURIComponent(part));
      await api(req, res, parts, url);
      return;
    }
    if (req.method === 'GET' || req.method === 'HEAD') {
      await serveStatic(req, res, url.pathname);
      return;
    }
    sendJson(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: '只支持 GET 和 HEAD。' } });
  } catch (error) {
    console.error('[queju-public] request failed', error);
    if (!res.headersSent) {
      sendJson(res, Number(error?.status || 500), {
        error: {
          code: error?.code || 'INTERNAL_ERROR',
          message: Number(error?.status || 500) >= 500 ? '服务处理失败。' : String(error?.message || '请求失败。'),
        },
      });
    } else {
      res.destroy();
    }
  }
});

const wss = new WebSocketServer({
  noServer: true,
  maxPayload: 256 * 1024,
  handleProtocols(protocols) {
    return protocols.has('queju.v1') ? 'queju.v1' : false;
  },
});

function send(ws, type, payload = {}) {
  if (ws.readyState !== WebSocket.OPEN) return;
  ws.send(JSON.stringify({ type, ...payload }));
}

function closeWith(ws, code, message) {
  send(ws, 'error', { code, message });
  ws.close(code, message.slice(0, 120));
}

async function subscribe(connection, roomKey) {
  const key = String(roomKey || '').trim();
  if (!key) {
    closeWith(connection.ws, 4400, '缺少房间号。');
    return;
  }
  try {
    const room = getRoom(key, connection.user);
    connection.room = room;
    connection.lastVersion = -1;
    const snapshot = projectRoom(room, connection.user);
    send(connection.ws, 'subscribed', {
      roomId: snapshot.room?.id || room.joinCode,
      canonicalId: snapshot.room?.canonicalId || room.id,
      data: snapshot,
    });
  } catch (error) {
    closeWith(connection.ws, Number(error?.status) === 404 ? 4404 : 4403, String(error?.message || '无法进入房间。'));
  }
}

async function handleWsMessage(connection, raw) {
  let message;
  try {
    message = JSON.parse(String(raw));
  } catch {
    send(connection.ws, 'error', { code: 'INVALID_JSON', message: '消息不是有效 JSON。' });
    return;
  }
  const type = String(message?.type || '');
  if (type === 'ping') {
    send(connection.ws, 'pong', { serverTime: Date.now() });
    return;
  }
  if (type === 'subscribe') {
    await subscribe(connection, message.roomId || message.data?.roomId);
    return;
  }
  if (type === 'unsubscribe') {
    connection.room = null;
    connection.lastVersion = -1;
    send(connection.ws, 'unsubscribed');
    return;
  }
  if (!['create', 'join', 'leave', 'action', 'broadcast', 'state'].includes(type)) {
    send(connection.ws, 'error', { code: 'UNSUPPORTED_TYPE', message: `不支持的消息类型：${type}` });
    return;
  }
  const requestId = message.requestId || null;
  try {
    const roomId = String(message.roomId || connection.room?.id || '').trim();
    const data = message.data && typeof message.data === 'object' ? message.data : {};
    const action = type === 'broadcast' ? 'action' : type;
    const payload = await proxyAction(connection.token, roomId, action, type === 'broadcast'
      ? { type: 'chat', text: String(data.text || data.message || '') }
      : data);
    send(connection.ws, 'action-result', { requestId, type, data: payload });
    if (type === 'create' || type === 'join') {
      const joinedId = payload?.room?.canonicalId || payload?.room?.id;
      if (joinedId) await subscribe(connection, joinedId);
    }
    if (type === 'leave') {
      connection.room = null;
      connection.lastVersion = -1;
    }
  } catch (error) {
    send(connection.ws, 'error', {
      requestId,
      code: error?.code || 'WS_ACTION_FAILED',
      message: String(error?.message || '操作失败。'),
    });
  }
}

server.on('upgrade', async (req, socket, head) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || `127.0.0.1:${PORT}`}`);
  if (url.pathname !== '/ws') {
    socket.destroy();
    return;
  }
  let user;
  try {
    user = await verifyWsToken(req, url);
  } catch {
    user = null;
  }
  if (!user) {
    socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    const connection = {
      ws,
      user,
      token: bearerFromRequest(req, url),
      room: null,
      lastVersion: -1,
      timer: null,
    };
    wss.emit('connection', ws, req, connection);
  });
});

wss.on('connection', (ws, req, connection) => {
  send(ws, 'ready', { user: connection.user, serverTime: Date.now() });
  const initialRoom = new URL(req.url || '/', 'http://localhost').searchParams.get('room');
  if (initialRoom) subscribe(connection, initialRoom);
  connection.timer = setInterval(() => {
    if (!connection.room || ws.readyState !== WebSocket.OPEN) return;
    try {
      heartbeatRoom(connection.room, connection.user);
      const snapshot = projectRoom(connection.room, connection.user);
      if (Number(snapshot.version) === connection.lastVersion) return;
      connection.lastVersion = Number(snapshot.version);
      send(ws, 'snapshot', { data: snapshot, serverTime: Date.now() });
    } catch (error) {
      if (error?.status === 404 || error?.status === 403) {
        connection.room = null;
        closeWith(ws, 4403, String(error?.message || '房间不可用。'));
      }
    }
  }, WS_TICK_MS);
  ws.on('message', (raw) => {
    handleWsMessage(connection, raw).catch((error) => {
      send(ws, 'error', { code: error?.code || 'WS_ERROR', message: String(error?.message || '消息处理失败。') });
    });
  });
  ws.on('close', () => {
    if (connection.timer) clearInterval(connection.timer);
    connection.timer = null;
  });
  ws.on('error', () => {
    if (connection.timer) clearInterval(connection.timer);
    connection.timer = null;
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[queju-public] listening on :${PORT} (auth=${authStorageMode()}, ws=/ws)`);
});

function shutdown(signal) {
  console.log(`[queju-public] ${signal}, shutting down`);
  wss.clients.forEach((ws) => ws.close(1001, 'server shutdown'));
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 5000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
