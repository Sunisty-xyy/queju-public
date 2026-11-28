import { Buffer } from 'node:buffer';
import {
  acceptFriendRequest,
  activeRoomFor,
  admitMatchmakingUsersToWaitingRooms,
  aiTrainingStatus,
  addBots,
  botExhibitionRoom,
  botLeagueStandings,
  botLeagueStatistics,
  configureCompanionRoom,
  getBotExhibitionRecord,
  apiError,
  createRoom,
  cancelMatchmaking,
  enqueueMatchmaking,
  getRoom,
  heartbeatRoom,
  hintFor,
  historyFor,
  joinRoom,
  kickRoomPlayer,
  leaderboardPayload,
  leaveRoom,
  listPublicWaitingRooms,
  listWaitingRooms,
  matchmakingStatus,
  performAction,
  profileFor,
  projectRoom,
  recordMatchAssignment,
  recordPreference,
  removeMatchmakingUsers,
  replayFor,
  rooms,
  sendDirectMessage,
  sendFriendRequest,
  socialState,
  startMatch,
  startAiTraining,
  stopAiTraining,
  takeMatchmakingGroup,
  takeTimedOutMatchmakingGroup,
  toggleReady,
  updateSettings,
  updateProfile,
  yakumanRecords,
} from './riichi-engine.mjs';
import {
  loginAccount,
  registerAccount,
  revokeAuthToken,
  verifyAuthToken,
} from './account-auth.mjs';

function json(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...extraHeaders,
  });
  res.end(body);
}

function notModified(res, etag) {
  res.writeHead(204, {
    etag,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end();
}

async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(Buffer.from(chunk));
    if (chunks.reduce((sum, entry) => sum + entry.length, 0) > 256 * 1024) {
      throw apiError(413, 'BODY_TOO_LARGE', '请求体过大。');
    }
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw apiError(400, 'INVALID_JSON', '请求体不是有效 JSON。');
  }
}

function bearerToken(req) {
  const authorization = String(req.headers.authorization || '');
  const match = /^Bearer\s+(.+)$/i.exec(authorization);
  return match ? match[1].trim() : '';
}

async function currentUser(req) {
  const token = bearerToken(req);
  if (!token) {
    throw apiError(401, 'AUTH_REQUIRED', '请先登录后再进入联机界面。');
  }
  const account = await verifyAuthToken(token);
  if (!account) {
    throw apiError(401, 'SESSION_REQUIRED', '登录会话已失效，请重新登录。');
  }
  return {
    id: account.id,
    name: account.displayName || account.username || account.name || '玩家',
  };
}

function tryMatchmaking(user) {
  // ① 先补进玩家已经创建、但没满四人的等待房间。房主保持原创建者。
  admitMatchmakingUsersToWaitingRooms();
  const seatedStatus = matchmakingStatus(user);
  if (seatedStatus?.matched && seatedStatus.matchedRoomId) {
    try {
      return projectRoom(getRoom(seatedStatus.matchedRoomId, user), user);
    } catch {
      // Assignment is stale; fall through to the normal queue flow.
    }
  }

  let group = takeMatchmakingGroup();
  let timedOutGroup = group ? null : takeTimedOutMatchmakingGroup();
  // A lone player keeps waiting. The 30-second fallback may fill a partial
  // table with bots, but it must never create a one-human solo game.
  if (!group && Array.isArray(timedOutGroup) && timedOutGroup.length < 2) return null;
  group ||= timedOutGroup;
  while (group) {
    const activeUserIds = new Set();
    for (const room of rooms.values()) {
      if (!['waiting', 'playing'].includes(room.status)) continue;
      for (const player of room.players || []) {
        if (player.userId && !player.isBot) activeUserIds.add(player.userId);
      }
    }
    const unavailable = group.filter((entry) => activeUserIds.has(entry.user_id));
    if (unavailable.length) {
      removeMatchmakingUsers(unavailable.map((entry) => entry.user_id));
      group = takeMatchmakingGroup();
      timedOutGroup = group ? null : takeTimedOutMatchmakingGroup();
      if (!group && Array.isArray(timedOutGroup) && timedOutGroup.length < 2) return null;
      group ||= timedOutGroup;
      continue;
    }
    const players = group.map((entry) => ({
      id: entry.user_id,
      name: entry.display_name,
    }));
    const room = createRoom(players[0], {}, players[0].name, { matchSource: 'solo' });
    // Put the second human directly opposite the host. With three humans the
    // third takes a side seat, and the bot occupies the remaining opposite
    // seat. A full four-human table therefore forms two opposite pairs.
    const matchedSeats = [2, 1, 3];
    players.slice(1).forEach((player, index) => {
      joinRoom(player, room.joinCode, player.name, { preferredSeat: matchedSeats[index] });
    });
    if (timedOutGroup) {
      addBots(room, players[0], true);
    }
    configureCompanionRoom(room);
    // 匹配只负责把人送进房间：真人需要自己按准备，人机与陪练账号自动准备。
    room.players.forEach((player) => {
      player.ready = Boolean(player.isBot || player.companion);
    });
    // 不再匹配成功就直接开局；等四家全部准备后由服务端统一开局。
    for (const player of players) {
      recordMatchAssignment(player.id, room.id);
    }
    removeMatchmakingUsers(players.map((player) => player.id));
    if (players.some((player) => player.id === user.id)) return projectRoom(room, user);
    group = takeMatchmakingGroup();
    timedOutGroup = group ? null : takeTimedOutMatchmakingGroup();
    if (!group && Array.isArray(timedOutGroup) && timedOutGroup.length < 2) return null;
    group ||= timedOutGroup;
  }
  return null;
}

function matchmakingPayload(user, status) {
  if (!status.matched || !status.matchedRoomId) return status;
  try {
    const room = getRoom(status.matchedRoomId, user);
    return {
      ...status,
      snapshot: projectRoom(room, user),
    };
  } catch (error) {
    if (error.status !== 404) throw error;
    return status;
  }
}

async function route(req, res, parts, url) {
  if (req.method === 'GET' && parts[2] === 'health') {
    return json(res, 200, {
      ok: true,
      authority: 'server',
      multiplayer: true,
      rooms: rooms.size,
      version: 2,
      serverTime: Date.now(),
    });
  }
  if (req.method === 'POST' && parts[2] === 'auth' && parts[3] === 'register') {
    const body = await readJson(req);
    const issued = await registerAccount(body);
    return json(res, 201, issued);
  }
  if (req.method === 'POST' && parts[2] === 'auth' && parts[3] === 'login') {
    const body = await readJson(req);
    const issued = await loginAccount(body);
    return json(res, 200, issued);
  }
  const token = bearerToken(req);
  if (req.method === 'POST' && parts[2] === 'auth' && parts[3] === 'logout') {
    await revokeAuthToken(token);
    return json(res, 200, { ok: true });
  }
  if (req.method === 'GET' && parts[2] === 'auth' && parts[3] === 'me') {
    const account = await verifyAuthToken(token);
    if (!account) throw apiError(401, 'SESSION_REQUIRED', '登录会话已失效，请重新登录。');
    return json(res, 200, { user: account, serverTime: Date.now() });
  }
  const user = await currentUser(req);
  if (req.method === 'GET' && parts[2] === 'rooms' && parts[3] === 'bot-exhibition'
    && parts[4] === 'statistics' && parts.length === 5) {
    return json(res, 200, botLeagueStatistics(url.searchParams));
  }
  if (req.method === 'GET' && parts[2] === 'rooms' && parts[3] === 'bot-exhibition'
    && parts[4] === 'spectate' && parts.length === 5) {
    const record = getBotExhibitionRecord(url.searchParams.get('match') || 1);
    if (url.searchParams.get('summary') !== '1') return json(res, 200, { record });
    return json(res, 200, {
      completed: record.completed,
      matchNumber: record.matchNumber,
      matchTotal: record.matchTotal,
      players: record.players,
      standings: botLeagueStandings(),
      rounds: record.replay.rounds.length,
      ranking: record.ranking.map((entry) => ({ ...entry, name: record.players[entry.seat].name })),
    });
  }
  if (req.method === 'POST' && parts[2] === 'session' && parts.length === 3) {
    return json(res, 200, {
      user,
      sessionId: token,
      issuedAt: Date.now(),
      serverTime: Date.now(),
    });
  }
  if (req.method === 'GET' && parts[2] === 'me') {
    // A fresh browser or a second device has no localStorage room handle.
    // Return the user's authorized active room snapshot so the client can
    // resume the same authoritative table instead of creating a second match.
    // Run waiting-room cleanup first so an expired lobby cannot make this
    // discovery request fail while it is being destroyed.
    const waitingRooms = listWaitingRooms(user);
    const activeRoom = activeRoomFor(user.id);
    const activeRoomSnapshot = activeRoom ? projectRoom(activeRoom, user) : null;
    return json(res, 200, {
      user,
      waitingRooms,
      activeRoom: activeRoomSnapshot,
    });
  }
  if (req.method === 'GET' && parts[2] === 'history') {
    return json(res, 200, { records: historyFor(user.id, 50) });
  }
  if (req.method === 'GET' && parts[2] === 'profile') {
    if (parts[3] === 'yakuman') {
      return json(res, 200, {
        yakuName: url.searchParams.get('name') || '',
        records: yakumanRecords(user.id, url.searchParams.get('name') || ''),
      });
    }
    return json(res, 200, {
      profile: profileFor(user),
      history: historyFor(user.id, 100),
    });
  }
  if (req.method === 'POST' && parts[2] === 'profile' && !parts[3]) {
    const body = await readJson(req);
    return json(res, 200, { profile: updateProfile(user, body) });
  }
  if (req.method === 'GET' && parts[2] === 'leaderboard') {
    return json(res, 200, leaderboardPayload(
      user,
      url.searchParams.get('season') || '',
      100,
    ));
  }
  if (req.method === 'GET' && parts[2] === 'ai-training') {
    return json(res, 200, aiTrainingStatus());
  }
  if (req.method === 'POST' && parts[2] === 'ai-training' && parts[3] === 'start') {
    return json(res, 200, startAiTraining());
  }
  if (req.method === 'POST' && parts[2] === 'ai-training' && parts[3] === 'stop') {
    return json(res, 200, stopAiTraining());
  }
  if (req.method === 'GET' && parts[2] === 'matchmaking') {
    const matched = tryMatchmaking(user);
    if (matched) {
      return json(res, 200, {
        queued: false,
        matched: true,
        matchedRoomId: matched.room?.canonicalId || matched.room?.id || '',
        matchedAt: Date.now(),
        position: null,
        remainingMs: 0,
        playerCount: null,
        snapshot: matched,
      });
    }
    const status = matchmakingStatus(user);
    return json(res, 200, matchmakingPayload(user, status));
  }
  if (req.method === 'POST' && parts[2] === 'matchmaking' && parts[3] === 'cancel') {
    return json(res, 200, cancelMatchmaking(user));
  }
  if (req.method === 'POST' && parts[2] === 'matchmaking') {
    const queued = enqueueMatchmaking(user);
    if (queued.matched) {
      return json(res, 200, matchmakingPayload(user, queued));
    }
    const matched = tryMatchmaking(user);
    return json(res, matched ? 201 : 200, matched || matchmakingStatus(user));
  }
  if (req.method === 'GET' && parts[2] === 'social') {
    return json(res, 200, socialState(user));
  }
  if (req.method === 'POST' && parts[2] === 'social' && parts[3] === 'friend') {
    const body = await readJson(req);
    return json(res, 200, sendFriendRequest(user, body.userId));
  }
  if (req.method === 'POST' && parts[2] === 'social' && parts[3] === 'accept') {
    const body = await readJson(req);
    return json(res, 200, acceptFriendRequest(user, body.userId));
  }
  if (req.method === 'POST' && parts[2] === 'social' && parts[3] === 'message') {
    const body = await readJson(req);
    return json(res, 200, sendDirectMessage(user, body.userId, body.text));
  }
  if (req.method === 'GET' && parts[2] === 'replays' && parts[3]) {
    return json(res, 200, {
      record: replayFor(
        user.id,
        decodeURIComponent(parts[3]),
        url.searchParams.get('view') === 'player' ? 'player' : 'god',
        Number(url.searchParams.get('seat') || 0),
      ),
    });
  }
  if (req.method === 'POST' && parts[2] === 'replays' && parts[3] && parts[4] === 'favorite') {
    const body = await readJson(req);
    return json(res, 200, recordPreference(user.id, decodeURIComponent(parts[3]), {
      favorite: Boolean(body.favorite),
    }));
  }
  if (req.method === 'POST' && parts[2] === 'replays' && parts[3] && parts[4] === 'delete') {
    return json(res, 200, recordPreference(user.id, decodeURIComponent(parts[3]), {
      deleted: true,
    }));
  }
  if (req.method === 'POST' && parts[2] === 'rooms' && parts.length === 3) {
    const body = await readJson(req);
    const room = createRoom(user, body.settings);
    return json(res, 201, projectRoom(room, user));
  }
  if (req.method === 'GET' && parts[2] === 'rooms'
    && (parts[3] === 'public' || parts[3] === 'list')) {
    return json(res, 200, {
      rooms: [botExhibitionRoom(), ...listPublicWaitingRooms()],
      serverTime: Date.now(),
    });
  }
  if (req.method === 'POST' && parts[2] === 'rooms' && parts[3] === 'join') {
    const body = await readJson(req);
    const room = joinRoom(user, body.code);
    return json(res, 200, projectRoom(room, user));
  }
  if (parts[2] !== 'rooms' || !parts[3]) {
    throw apiError(404, 'NOT_FOUND', '接口不存在。');
  }
  const room = getRoom(parts[3], user);
  const action = parts[4] || '';
  if (req.method === 'GET' && action === 'state') {
    const version = heartbeatRoom(room, user);
    const etag = `"${room.id}-${version}"`;
    const requested = String(req.headers['if-none-match'] || '')
      .split(',')
      .map((value) => value.trim());
    if (requested.includes(etag) || requested.includes('*')) {
      return notModified(res, etag);
    }
    const snapshot = projectRoom(room, user);
    return json(res, 200, snapshot, { etag: `"${room.id}-${snapshot.version}"` });
  }
  if (req.method !== 'POST') throw apiError(405, 'METHOD_NOT_ALLOWED', '请求方法不支持。');
  const body = await readJson(req);
  if (action === 'ready') {
    toggleReady(room, user);
    return json(res, 200, projectRoom(room, user));
  }
  if (action === 'start') {
    startMatch(room, user);
    return json(res, 200, projectRoom(room, user));
  }
  if (action === 'bots') {
    addBots(room, user, Boolean(body.fill), body.seat, body.botId);
    return json(res, 200, projectRoom(room, user));
  }
  if (action === 'kick') {
    kickRoomPlayer(room, user, body.playerId);
    return json(res, 200, projectRoom(room, user));
  }
  if (action === 'settings') {
    updateSettings(room, user, body);
    return json(res, 200, projectRoom(room, user));
  }
  if (action === 'hint') {
    // Read-only assistance. It never advances the room or spends the player's
    // decision, and it reuses the same discard heuristic as server-side bots.
    return json(res, 200, hintFor(room, user));
  }
  if (action === 'action') {
    performAction(room, user, body);
    return json(res, 200, projectRoom(room, user));
  }
  if (action === 'leave') {
    leaveRoom(room, user);
    return json(res, 200, { ok: true });
  }
  if (action === 'state') {
    return json(res, 200, projectRoom(room, user));
  }
  throw apiError(404, 'NOT_FOUND', '房间动作不存在。');
}

export async function api(req, res, parts, url) {
  try {
    await route(req, res, parts, url);
  } catch (error) {
    const status = Number(error?.status || 500);
    if (status >= 500) console.error('[riichi-api]', error);
    json(res, status, {
      error: {
        code: error?.code || 'INTERNAL_ERROR',
        message: status >= 500 ? '服务器处理联机请求失败。' : String(error?.message || '请求失败。'),
      },
    });
  }
}
