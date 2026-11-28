import {
  TILE_COUNT,
  YAKU,
  RULE_SECTIONS,
  analyzeHand,
  awardFinalSticks,
  countsOf,
  createWall,
  dealerKeepsAfterDraw,
  isHonor,
  isFinalMatchRound,
  isTenpai,
  recommendDiscards,
  scoreHand,
  simulateYaku,
  sortTiles,
  tileAsset,
  tileName,
} from './rules.js?v=20261127-hint-white-b';
import { tableLayoutStyle } from './lib/table-layout.mjs?v=1';
import {
  TABLE_GEOMETRY,
  geometryCssVariables,
  meldCalledIndex,
  riverSlot,
  seatGroupPlan,
  seatTilePoint,
  seatTileYaw,
  toWorldPoint,
} from './lib/table-geometry.mjs?v=3';
import {
  tableCameraProjection,
} from './lib/table-camera.mjs?v=20261125-1';
import {
  chooseExhibitionCall,
  chooseExhibitionDiscard,
} from './lib/bot-exhibition-policy.mjs?v=20261127-white-c';
import { createTableSceneRenderer } from './assets/3d/table-scene-renderer.mjs?v=20261127-rule-samples-10';

const HISTORY_KEY = 'queju-riichi-rooms-v2';
const PENDING_REPLAY_DELETES_KEY = 'queju-riichi-pending-replay-deletes-v1';
const CHAT_KEY = 'queju-riichi-chat-v2';
const NEXT_DEALER_KEY = 'queju-riichi-next-dealer-v1';
const SOUND_KEY = 'queju-riichi-sound-v1';
const AUTO_WIN_DISCARD_KEY = 'queju-riichi-auto-win-discard-v1';
const ACTIVE_SESSION_KEY = 'queju-riichi-active-session-v1';
const MAX_ROUND_EVENTS = 80;
const MAX_KANS = 4;
const RESULT_AUTO_CLOSE_MS = 30000;
const LOCAL_WIN_PRESENTATION_MS = 2050;
const DECISION_TIMEOUT_MS = 15000;
const AUTO_ROOM_DESTROY_MS = 30000;
const OPENING_DEAL_MS = 2300;
const ONLINE_POLL_INTERVAL_MS = 120;
const ONLINE_COARSE_POLL_INTERVAL_MS = 180;
const ONLINE_IDLE_POLL_INTERVAL_MS = 1200;
const ONLINE_POLL_TICK_MS = 60;
// Leave a short visual beat after a discard before the next draw begins. The
// timing lives in presentation only; the authoritative server state continues
// to advance without waiting for this animation.
// One discard includes the hand reaching in, lifting the tile, carrying it to
// the river, laying it flat, and withdrawing. The authority advances in
// parallel; this timer only prevents a queued visual from being cut in half.
const COARSE_POINTER = Boolean(window.matchMedia?.('(pointer: coarse)')?.matches);
// The table pacing is deliberately readable on phones. These presentation
// clocks are 20% longer than the previous pass; authority and decision
// deadlines remain untouched.
const ONLINE_DISCARD_ANIMATION_MS = 600;
const ONLINE_RIICHI_ANIMATION_MS = 1680;
const ONLINE_CALL_ANIMATION_MS = 600;
// Keep the presentation clock slightly behind the renderer's final frame. The
// next authoritative visual must not replace the tile in the same frame that
// the hand finishes its collision-free settle.
const ONLINE_DRAW_ANIMATION_MS = 624;
// A delayed poll can contain several actions at once. Keep the newest visual
// beats and synthesize the draw that precedes each discard; never discard the
// entire sequence just because more than three events arrived together.
const ONLINE_FALLBACK_ANIMATION_LIMIT = 6;
// The draw must wait for the complete discard gesture plus a visible settle
// beat. Starting both in the same render made the next tile appear to jump out
// of the previous player's hand before their discarded tile reached the river.
const ONLINE_DRAW_SETTLE_MS = 432;
const ONLINE_REQUEST_TIMEOUT_MS = 12000;

function onlineDiscardPresentationMs(event) {
  if (event?.riichi) return ONLINE_RIICHI_ANIMATION_MS;
  if (event?.kind === 'draw') return ONLINE_DRAW_ANIMATION_MS;
  return ONLINE_DISCARD_ANIMATION_MS;
}

const APP_URL = new URL(window.location.href);
if (APP_URL.searchParams.has('offline')) {
  APP_URL.searchParams.delete('offline');
  window.history.replaceState(null, '', `${APP_URL.pathname}${APP_URL.search}${APP_URL.hash}`);
}
const APP_QUERY = APP_URL.searchParams;
const REQUESTED_THEME = ['wa', 'cat'].includes(String(APP_QUERY.get('theme') || '').toLowerCase())
  ? String(APP_QUERY.get('theme')).toLowerCase()
  : '';
// Support both /game?room=123456 and the compact /game?123456 form. The latter
// is what gets pasted into chat most often; URLSearchParams treats it as a key
// with an empty value, so read the raw query as a fallback.
const RAW_APP_QUERY = APP_URL.search.startsWith('?') ? APP_URL.search.slice(1) : '';
const BARE_ROOM_CODE = /^\d{6}$/.test(RAW_APP_QUERY) ? RAW_APP_QUERY : '';
const REQUESTED_ROOM_CODE = String(APP_QUERY.get('room') || BARE_ROOM_CODE || '').trim();
const BOT_EXHIBITION_ROOM = 'bot-exhibition';
const REQUESTED_BOT_SPECTATOR = APP_QUERY.get('spectate') === BOT_EXHIBITION_ROOM;
const FAST_MODE = APP_QUERY.has('fast');
const SHELL_VIEW_IDS = new Set(['lobby', 'rooms', 'room', 'history', 'leaderboard', 'profile', 'study', 'rules']);
const REQUESTED_SHELL_VIEW = String(APP_QUERY.get('view') || 'lobby').toLowerCase();
const INITIAL_SHELL_PAGE = SHELL_VIEW_IDS.has(REQUESTED_SHELL_VIEW) ? REQUESTED_SHELL_VIEW : 'lobby';
// Existing deterministic QA reaches the local engine through ?qa. A normal
// browser session always uses the server-authoritative room service instead.
const ONLINE_MODE = !APP_QUERY.has('qa');

// The Android build ships the UI inside the APK (file:// assets) and keeps only
// the game service remote. The shell injects the server origin; the regular web
// build leaves this empty and keeps same-origin requests.
const API_BASE = String(window.__QUEJU_API_BASE__ || '')
  .trim()
  .replace(/\/+$/, '');

function apiUrl(pathname) {
  const value = String(pathname || '');
  if (!API_BASE || /^[a-z][a-z0-9+.-]*:/i.test(value)) return value;
  return `${API_BASE}${value.startsWith('/') ? value : `/${value}`}`;
}
const ONLINE_ROOM_KEY = 'queju-riichi-online-room-v1';
const ONLINE_USER_KEY = 'queju-riichi-online-user-v1';
const AUTH_TOKEN_KEY = 'queju-riichi-auth-token-v1';
const AUTH_USER_KEY = 'queju-riichi-auth-user-v1';
const PROFILE_KEY = 'queju-riichi-player-profile-v1';
const MAX_AVATAR_SOURCE_BYTES = 8 * 1024 * 1024;
const MAX_AVATAR_DATA_URL_LENGTH = 180 * 1024;
const AVATAR_OUTPUT_SIZE = 256;
const UPLOADED_AVATAR_PATTERN = /^data:image\/(?:webp|jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$/;
const paced = (milliseconds) => (FAST_MODE ? Math.min(milliseconds, 20) : milliseconds);
const BOT_CLAIM_REACTION_DELAY = 2400;
const BOT_AFTER_CALL_DELAY = 2400;
const CALL_ANNOUNCEMENT_DURATION = 2200;
const AUTO_ACTION_DELAY_MS = 2000;
const SOUND_FILES = {
  discard: './assets/audio/discard_tile.wav?v=123',
  call: './assets/audio/call.wav?v=123',
  riichi: './assets/audio/riichi.wav?v=123',
  kan: './assets/audio/kan.wav?v=123',
  win: './assets/audio/win.wav?v=123',
  ron: './assets/audio/ron.wav?v=123',
};
const VOICE_DIR = './assets/audio/voice/yaku';
const EVENT_VOICE_FILES = {
  'voice-chi': '../ojou-01.m4a',
  'voice-pon': '../ojou-02.m4a',
  'voice-kan': '../ojou-03.m4a',
  'voice-riichi': '../ojou-04.m4a',
  'voice-double-riichi': 'double_riichi',
  'voice-tsumo': '../ojou-05.m4a',
  'voice-ron': '../ojou-06.m4a',
  'voice-tenpai': 'tenpai',
  'voice-noten': 'noten',
  'voice-ryuukyoku': 'ryuukyoku',
};
for (const [key, file] of Object.entries(EVENT_VOICE_FILES)) {
  SOUND_FILES[key] = file.startsWith('../')
    ? `./assets/audio/voice/${file.slice(3)}?v=1`
    : `${VOICE_DIR}/${file}.m4a?v=1`;
}

const YAKU_VOICE_FILES = {
  riichi: 'riichi',
  'double-riichi': 'double_riichi',
  'menzen-tsumo': 'menzen_tsumo',
  ippatsu: 'ippatsu',
  pinfu: 'pinfu',
  tanyao: 'tanyao',
  iipeikou: 'iipeikou',
  ryanpeikou: 'ryanpeikou',
  'sanshoku-doujun': 'sanshoku_doujun',
  ikkitsuukan: 'ikkitsuukan',
  honchantai: 'honchantai',
  junchan: 'junchan',
  honitsu: 'honitsu',
  chinitsu: 'chinitsu',
  chiitoitsu: 'chiitoitsu',
  toitoi: 'toitoi',
  sanankou: 'sanankou',
  sankantsu: 'sankantsu',
  shousangen: 'shousangen',
  yakuhai: 'yakuhai',
  honroutou: 'honroutou',
  'sanshoku-doukou': 'sanshoku_doukou',
  chankan: 'chankan',
  haitei: 'haitei',
  houtei: 'houtei',
  rinshan: 'rinshan',
  renhou: 'renhou',
  chiihou: 'chiihou',
  tenhou: 'tenhou',
  shousuushii: 'shousuushii',
  daisuushii: 'daisuushii',
  'chuuren-pure': 'chuuren_pure',
  chuuren: 'chuuren',
  'kokushi-13men': 'kokushi_13men',
  kokushi: 'kokushi',
  chinroutou: 'chinroutou',
  ryuuiisou: 'ryuuiisou',
  tsuuiisou: 'tsuuiisou',
  daisangen: 'daisangen',
  suukantsu: 'suukantsu',
  'suuankou-tanki': 'suuankou_tanki',
  suuankou: 'suuankou',
};
for (const [slug, file] of Object.entries(YAKU_VOICE_FILES)) {
  SOUND_FILES[`voice-yaku-${slug}`] = `${VOICE_DIR}/${file}.m4a?v=1`;
}

const LIMIT_VOICE_FILES = {
  mangan: 'mangan',
  haneman: 'haneman',
  baiman: 'baiman',
  sanbaiman: 'sanbaiman',
  yakuman: 'yakuman',
  'kazoe-yakuman': 'kazoe_yakuman',
  'double-yakuman': 'double_yakuman',
};
for (const [slug, file] of Object.entries(LIMIT_VOICE_FILES)) {
  SOUND_FILES[`voice-tier-${slug}`] = `${VOICE_DIR}/${file}.m4a?v=1`;
}
for (const [key, file] of Object.entries({
  'voice-dora': 'dora',
  'voice-uradora': 'uradora',
  'voice-akadora': 'akadora',
})) {
  SOUND_FILES[key] = `${VOICE_DIR}/${file}.m4a?v=1`;
}

const YAKU_SOUND_KEYS = new Map([
  ['立直', 'voice-yaku-riichi'],
  ['双立直', 'voice-yaku-double-riichi'],
  ['门前清自摸和', 'voice-yaku-menzen-tsumo'],
  ['一发', 'voice-yaku-ippatsu'],
  ['平和', 'voice-yaku-pinfu'],
  ['断幺九', 'voice-yaku-tanyao'],
  ['一杯口', 'voice-yaku-iipeikou'],
  ['两杯口', 'voice-yaku-ryanpeikou'],
  ['三色同顺', 'voice-yaku-sanshoku-doujun'],
  ['一气通贯', 'voice-yaku-ikkitsuukan'],
  ['混全带幺九', 'voice-yaku-honchantai'],
  ['纯全带幺九', 'voice-yaku-junchan'],
  ['混一色', 'voice-yaku-honitsu'],
  ['清一色', 'voice-yaku-chinitsu'],
  ['七对子', 'voice-yaku-chiitoitsu'],
  ['对对和', 'voice-yaku-toitoi'],
  ['三暗刻', 'voice-yaku-sanankou'],
  ['三杠子', 'voice-yaku-sankantsu'],
  ['小三元', 'voice-yaku-shousangen'],
  ['役牌', 'voice-yaku-yakuhai'],
  ['混老头', 'voice-yaku-honroutou'],
  ['三色同刻', 'voice-yaku-sanshoku-doukou'],
  ['抢杠', 'voice-yaku-chankan'],
  ['海底摸月', 'voice-yaku-haitei'],
  ['河底捞鱼', 'voice-yaku-houtei'],
  ['岭上开花', 'voice-yaku-rinshan'],
  ['人和', 'voice-yaku-renhou'],
  ['地和', 'voice-yaku-chiihou'],
  ['天和', 'voice-yaku-tenhou'],
  ['小四喜', 'voice-yaku-shousuushii'],
  ['大四喜', 'voice-yaku-daisuushii'],
  ['纯正九莲宝灯', 'voice-yaku-chuuren-pure'],
  ['九莲宝灯', 'voice-yaku-chuuren'],
  ['国士十三面', 'voice-yaku-kokushi-13men'],
  ['国士无双', 'voice-yaku-kokushi'],
  ['清老头', 'voice-yaku-chinroutou'],
  ['绿一色', 'voice-yaku-ryuuiisou'],
  ['字一色', 'voice-yaku-tsuuiisou'],
  ['大三元', 'voice-yaku-daisangen'],
  ['四杠子', 'voice-yaku-suukantsu'],
  ['四暗刻单骑', 'voice-yaku-suuankou-tanki'],
  ['四暗刻', 'voice-yaku-suuankou'],
]);
const SOUND_VOLUMES = {
  discard: 0.62,
  call: 0.68,
  riichi: 0.62,
  kan: 0.68,
  win: 0.64,
  ron: 0.70,
  'voice-riichi': 0.72,
  'voice-pon': 0.72,
  'voice-chi': 0.72,
  'voice-kan': 0.72,
  'voice-tsumo': 0.74,
  'voice-ron': 0.74,
};
for (const key of Object.keys(SOUND_FILES)) {
  if (key.startsWith('voice-')) SOUND_VOLUMES[key] ??= 0.72;
}
const soundTemplates = new Map();
let pendingSoundName = '';
let audioPrimed = false;
const voiceSequenceState = {
  token: 0,
  audio: null,
  cancelCurrent: null,
  sources: [],
  timers: new Set(),
};
const winVoiceBuffers = new Map();
let winVoiceAudioContext = null;
let resultCloseClock = null;
let resultCloseSequence = 0;
let localWinPresentationClock = null;
let decisionClock = null;
let decisionSequence = 0;
let autoRoomDestroyClock = null;
let pageScrollBound = false;
let pageTouch = null;
let pagePointer = null;
let pageMomentumFrame = 0;
let renderDeferredForGesture = false;
let chatRenderDeferred = false;
let autoWinDiscardEvaluating = false;
let autoWinDiscardQueued = false;
let autoWinDiscardTimer = null;
let onlineDiscardClock = null;
let onlineDiscardWatchdogClock = null;
let onlineCallClock = null;
let onlineDrawRevealClock = null;
let onlineDrawAnimationClock = null;
let onlineDrawPrepareClock = null;
let onlineRefreshPromise = null;
let openingDealClock = null;
let lastOpeningDealKey = '';
let lastOpeningDealAt = 0;
const WIND_LABELS = ['东', '南', '西', '北'];
// Seats follow the counter-clockwise turn order: self -> shimocha -> toimen -> kamicha.
const SEAT_CLASS = ['bottom', 'right', 'top', 'left'];
const SEAT_AVATAR = ['east', 'south', 'west', 'north'];
const ROOM_TABLE_BACKGROUNDS = {
  wa: './assets/art/backgrounds/room_hall_sakura_v5.webp?v=20261125-2',
  cat: './assets/art/backgrounds/room_hall_cat_v1.webp?v=20261126-theme',
};
function roomTableBackground() {
  return clientProfile().tableTheme === 'cat_cloud'
    ? ROOM_TABLE_BACKGROUNDS.cat
    : ROOM_TABLE_BACKGROUNDS.wa;
}
const ERROR_DIALOG_BACKGROUNDS = [
  './assets/art/ui/exception-alerts-1.webp?v=20261128-051236',
  './assets/art/ui/exception-alerts-2.webp?v=20261128-051236',
  './assets/art/ui/exception-alerts-3.webp?v=20261128-051236',
  './assets/art/ui/exception-alerts-4.webp?v=20261128-051236',
];
const TABLE_THEMES = [
  { id: 'emerald_classic', label: '暗金和风', src: './assets/art/tables/table_sakura_shrine.webp?v=20261125-2' },
  { id: 'cat_cloud', label: '粉蓝猫爪', src: './assets/art/tables/table_cat_cloud.png' },
];
const TABLE_THEME_IDS = new Set(TABLE_THEMES.map((theme) => theme.id));
const TILE_BACK_SKINS = [
  { id: 'sakura', label: '樱夜', src: './assets/art/tiles/back_skins/tile_back_sakura.webp?v=20261125-1' },
  { id: 'cat', label: '云猫', src: './assets/art/tiles/back_skins/tile_back_cat.webp?v=20261125-1' },
  { id: 'jade', label: '翡翠青', src: './assets/art/tiles/tile_back.png?v=20261124' },
  { id: 'cinnabar', label: '朱砂红', src: './assets/art/tiles/back_skins/tile_back_cinnabar.png?v=20261124' },
  { id: 'indigo', label: '靛青蓝', src: './assets/art/tiles/back_skins/tile_back_indigo.png?v=20261124' },
];
const TILE_BACK_SKIN_IDS = new Set(TILE_BACK_SKINS.map((skin) => skin.id));
const CLIENT_TILE_BACK_PRESET = String(
  globalThis.__RIICHI_CLIENT_PRESET__?.tileBackSkin || 'sakura',
).trim();
let clientTileBackPreset = CLIENT_TILE_BACK_PRESET;
const CENTER_THEMES = [
  { id: 'amber', label: '琥珀桌心', src: './assets/art/center/center_plate_amber.png' },
  { id: 'green', label: '翡翠桌心', src: './assets/art/center/center_plate_green.png' },
  { id: 'pink', label: '樱粉桌心', src: './assets/art/center/center_plate_pink.png' },
];
const CENTER_THEME_IDS = new Set(CENTER_THEMES.map((theme) => theme.id));
const BOT_PROFILES = [
  { name: '月影', baseMatches: 0, baseWins: 0 },
  { name: '白川', baseMatches: 0, baseWins: 0 },
  { name: '青雀', baseMatches: 0, baseWins: 0 },
];

const app = document.querySelector('#app');
const bootScreen = document.querySelector('#boot-screen');
const bootStatus = document.querySelector('#boot-status');
const bootProgressFill = document.querySelector('#boot-progress-fill');
let bootFinished = false;
let clientAssetsPreloadStarted = false;
let clientAssetsPreloadPromise = null;
let bootResourceLoading = false;
let bootResourceDone = 0;
let bootResourceTotal = 0;
const scrollMemory = new Map();
const SCROLL_MEMORY_SELECTORS = [
  '#app',
  '.main-nav',
  '.catalog-list',
  '.history-page-list',
  '.leaderboard-page-list',
  '.leaderboard-season-tabs',
  '.museum-detail',
  '.replay-round-list',
  '.replay-toolbar-actions',
  '.round-modal-body',
  '.match-modal-body',
  '.drawer-scroll',
  '.chat-list',
  '.action-rail',
  '.table-tools',
  '.golden-finger-panel',
  '.fan-wait-list',
  '.result-inspect-list',
];

function setBootStatus(message) {
  if (!bootStatus || bootFinished || bootResourceLoading) return;
  const next = String(message || '').trim();
  if (next && bootStatus.textContent !== next) bootStatus.textContent = next;
}

function setBootProgress(done, total) {
  bootResourceDone = Math.max(0, Number(done) || 0);
  bootResourceTotal = Math.max(0, Number(total) || 0);
  const ratio = bootResourceTotal > 0
    ? Math.min(1, bootResourceDone / bootResourceTotal)
    : 0;
  if (bootProgressFill) bootProgressFill.style.width = `${(ratio * 100).toFixed(2)}%`;
  if (bootStatus && !bootFinished) {
    bootStatus.textContent = `加载资源中 ${bootResourceDone}/${bootResourceTotal}`;
  }
}

function markBootReady() {
  if (bootFinished) return;
  bootFinished = true;
  app.setAttribute('aria-busy', 'false');
  if (APP_QUERY.has('css-tuner-boot')) {
    bootScreen?.setAttribute('aria-live', 'off');
    window.__riichiBootReadyAt = performance.now();
    return;
  }
  bootScreen?.classList.add('is-ready');
  bootScreen?.setAttribute('aria-live', 'off');
  window.__riichiBootReadyAt = performance.now();
  setTimeout(() => {
    bootScreen?.remove();
    tableSceneRenderer.start();
  }, 420);
}

function safeRead(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function safeWrite(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Local storage can be unavailable in private preview contexts.
  }
}

function safeRemove(key) {
  try {
    localStorage.removeItem(key);
  } catch {
    // Keep the in-memory session usable when storage is unavailable.
  }
}

function soundTemplate(name) {
  const source = SOUND_FILES[name];
  if (!source) return null;
  if (!soundTemplates.has(name)) {
    const audio = new Audio(source);
    audio.preload = 'auto';
    soundTemplates.set(name, audio);
  }
  return soundTemplates.get(name);
}

function playSound(name) {
  if (!state.soundEnabled) return null;
  const template = soundTemplate(name);
  if (!template) return null;
  const audio = template.cloneNode();
  audio.volume = SOUND_VOLUMES[name] ?? 0.55;
  audio.play().then(() => {
    audioPrimed = true;
  }).catch(() => {
    // Mobile browsers may reject audio until the first direct user gesture.
    // Keep the clip queued so the next tap replays it instead of dropping the
    // replay step silently.
    pendingSoundName = name;
    audioPrimed = false;
  });
  return audio;
}

// Measured clip lengths for the win declaration voices. They are only a
// fallback for the first frames, before HTMLAudio has decoded the metadata.
const WIN_DECLARATION_FALLBACK_MS = { 'voice-tsumo': 750, 'voice-ron': 800 };
// Keep the gap between "自摸/荣和" and the fan readout identical to the gap
// between the fan readout and the 满贯/跳满/倍满 limit announcement.
const WIN_DECLARATION_READOUT_GAP_MS = 1000;

function soundClipRemainingMs(audio, name) {
  const fallback = Number(WIN_DECLARATION_FALLBACK_MS[name] || 0);
  if (!audio) return fallback;
  const rate = Number(audio.playbackRate) > 0 ? Number(audio.playbackRate) : 1;
  const duration = Number(audio.duration);
  if (!Number.isFinite(duration) || duration <= 0) return fallback;
  const position = Number(audio.currentTime) || 0;
  return Math.max(0, ((duration - position) * 1000) / rate);
}

function winDeclarationGapMs(audio, name) {
  return soundClipRemainingMs(audio, name) + WIN_DECLARATION_READOUT_GAP_MS;
}

function cancelVoiceSequence() {
  voiceSequenceState.token += 1;
  const cancel = voiceSequenceState.cancelCurrent;
  voiceSequenceState.cancelCurrent = null;
  if (voiceSequenceState.audio) {
    try {
      voiceSequenceState.audio.pause();
    } catch {
      // The clip may already have completed.
    }
    voiceSequenceState.audio = null;
  }
  for (const source of voiceSequenceState.sources) {
    try {
      source.stop();
    } catch {
      // A scheduled source may have completed already.
    }
  }
  voiceSequenceState.sources = [];
  for (const timer of voiceSequenceState.timers) clearTimeout(timer);
  voiceSequenceState.timers.clear();
  if (cancel) cancel(false);
}

function waitForVoiceSequence(milliseconds, token) {
  if (milliseconds <= 0) return Promise.resolve(token === voiceSequenceState.token);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (completed) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (voiceSequenceState.cancelCurrent === finish) {
        voiceSequenceState.cancelCurrent = null;
      }
      resolve(Boolean(completed) && token === voiceSequenceState.token);
    };
    const timer = setTimeout(() => finish(true), milliseconds);
    voiceSequenceState.cancelCurrent = finish;
  });
}

function playVoiceClipToEnd(name, token) {
  if (!state.soundEnabled) return Promise.resolve(token === voiceSequenceState.token);
  const template = soundTemplate(name);
  if (!template) return Promise.resolve(token === voiceSequenceState.token);
  const audio = template.cloneNode();
  audio.volume = SOUND_VOLUMES[name] ?? 0.55;
  if (name.startsWith('voice-')) audio.playbackRate = 1;
  voiceSequenceState.audio = audio;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (completed) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('error', onError);
      if (voiceSequenceState.audio === audio) voiceSequenceState.audio = null;
      if (voiceSequenceState.cancelCurrent === finish) {
        voiceSequenceState.cancelCurrent = null;
      }
      resolve(Boolean(completed) && token === voiceSequenceState.token);
    };
    const onEnded = () => finish(true);
    const onError = () => finish(false);
    const timeout = setTimeout(() => finish(true), 15000);
    voiceSequenceState.cancelCurrent = finish;
    audio.addEventListener('ended', onEnded, { once: true });
    audio.addEventListener('error', onError, { once: true });
    audio.play().then(() => {
      audioPrimed = true;
    }).catch(() => {
      pendingSoundName = name;
      audioPrimed = false;
      finish(false);
    });
  });
}

function isWinReadoutVoiceKey(key) {
  return key.startsWith('voice-yaku-')
    || key.startsWith('voice-tier-')
    || ['voice-dora', 'voice-uradora', 'voice-akadora'].includes(key);
}

function winVoiceAudio() {
  if (winVoiceAudioContext) return winVoiceAudioContext;
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return null;
  winVoiceAudioContext = new AudioContextClass();
  return winVoiceAudioContext;
}

function trimVoiceBufferEdgeSilence(buffer, context) {
  if (!buffer || !context) return buffer;
  const threshold = 0.004;
  const edgePadding = 0.018;
  const sampleRate = buffer.sampleRate;
  const frameCount = buffer.length;
  const channels = Array.from(
    { length: buffer.numberOfChannels },
    (_, channel) => buffer.getChannelData(channel),
  );
  const frameHasVoice = (frame) => channels.some((samples) => (
    Math.abs(samples[frame] || 0) > threshold
  ));
  let first = 0;
  while (first < frameCount && !frameHasVoice(first)) first += 1;
  if (first >= frameCount) return buffer;
  let last = frameCount - 1;
  while (last > first && !frameHasVoice(last)) last -= 1;
  const startFrame = Math.max(0, first - Math.round(edgePadding * sampleRate));
  const endFrame = Math.min(
    frameCount,
    last + 1 + Math.round(edgePadding * sampleRate),
  );
  if (startFrame === 0 && endFrame === frameCount) return buffer;
  const trimmed = context.createBuffer(
    buffer.numberOfChannels,
    endFrame - startFrame,
    sampleRate,
  );
  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    trimmed.copyToChannel(
      buffer.getChannelData(channel).subarray(startFrame, endFrame),
      channel,
    );
  }
  return trimmed;
}

async function preloadWinVoiceBuffers() {
  const context = winVoiceAudio();
  if (!context) return false;
  const keys = Object.keys(SOUND_FILES).filter(isWinReadoutVoiceKey);
  for (let offset = 0; offset < keys.length; offset += 4) {
    await Promise.all(keys.slice(offset, offset + 4).map(async (key) => {
      if (winVoiceBuffers.has(key)) return;
      try {
        const response = await fetch(SOUND_FILES[key], { cache: 'force-cache' });
        if (!response.ok) return;
        const bytes = await response.arrayBuffer();
        const buffer = await context.decodeAudioData(bytes.slice(0));
        winVoiceBuffers.set(key, trimVoiceBufferEdgeSilence(buffer, context));
      } catch {
        // The HTMLAudio fallback remains available for any unsupported codec.
      }
    }));
  }
  return winVoiceBuffers.size > 0;
}

async function playBufferedVoiceSequence(items, handlers = {}) {
  if (!items.length || items.some((item) => !winVoiceBuffers.has(item.key))) return null;
  const context = winVoiceAudio();
  if (!context) return null;
  try {
    await Promise.race([
      context.resume(),
      new Promise((resolve) => setTimeout(resolve, 120)),
    ]);
  } catch {
    return null;
  }
  if (context.state !== 'running') return null;

  cancelVoiceSequence();
  const token = voiceSequenceState.token;
  let cursor = context.currentTime + 0.035;
  items.forEach((item, index) => {
    cursor += Math.max(0, Number(item.gapBefore || 0)) / 1000;
    const buffer = winVoiceBuffers.get(item.key);
    const source = context.createBufferSource();
    const gain = context.createGain();
    source.buffer = buffer;
    source.playbackRate.value = 1;
    gain.gain.value = SOUND_VOLUMES[item.key] ?? 0.72;
    source.connect(gain);
    gain.connect(context.destination);
    source.start(cursor);
    voiceSequenceState.sources.push(source);
    const delay = Math.max(0, (cursor - context.currentTime) * 1000);
    const timer = setTimeout(() => {
      voiceSequenceState.timers.delete(timer);
      if (token === voiceSequenceState.token) handlers.onItem?.(index, item);
    }, delay);
    voiceSequenceState.timers.add(timer);
    cursor += buffer.duration;
  });
  return new Promise((resolve) => {
    const delay = Math.max(0, (cursor - context.currentTime) * 1000 + 25);
    const timer = setTimeout(() => {
      voiceSequenceState.timers.delete(timer);
      if (token !== voiceSequenceState.token) {
        resolve(false);
        return;
      }
      handlers.onDone?.();
      resolve(true);
    }, delay);
    voiceSequenceState.timers.add(timer);
  });
}

async function playVoiceSequence(items, handlers = {}) {
  const buffered = await playBufferedVoiceSequence(items, handlers);
  if (buffered !== null) return buffered;
  cancelVoiceSequence();
  const token = voiceSequenceState.token;
  for (let index = 0; index < items.length; index += 1) {
    if (token !== voiceSequenceState.token) return false;
    const item = items[index];
    handlers.onItem?.(index, item);
    if (item.gapBefore) {
      const continued = await waitForVoiceSequence(item.gapBefore, token);
      if (!continued) return false;
    }
    const continued = await playVoiceClipToEnd(item.key, token);
    if (!continued) return false;
    if (item.gapAfter) {
      const delayed = await waitForVoiceSequence(item.gapAfter, token);
      if (!delayed) return false;
    }
  }
  if (token !== voiceSequenceState.token) return false;
  handlers.onDone?.();
  return true;
}

function primeAudio() {
  if (!state.soundEnabled) return;
  winVoiceAudio()?.resume?.().catch(() => {});
  if (audioPrimed) return;
  const template = soundTemplate('discard');
  if (!template) return;
  const audio = template.cloneNode();
  audio.volume = 0.001;
  audio.play().then(() => {
    // One successful clip unlocks playback for the document. The replay and
    // live table can then start their own clips while the gesture is active.
    audioPrimed = true;
    audio.pause();
    audio.currentTime = 0;
  }).catch(() => {
    // Autoplay attempted during page load is rejected. Leave the flag clear so
    // the next pointerdown retries inside a real user gesture.
    audioPrimed = false;
  });
}

const CRITICAL_IMAGE_ASSETS = [
  './assets/art/tables/table_sakura_shrine.webp?v=20261125-2',
  tileBackAsset(),
  './assets/art/avatars/avatar_east.png',
  './assets/art/avatars/avatar_south.png',
  './assets/art/avatars/avatar_west.png',
  './assets/art/avatars/avatar_north.png',
];
const TILE_IMAGE_ASSETS = [
  'man', 'pin', 'sou',
].flatMap((suit) => Array.from({ length: 9 }, (_, index) => `./assets/art/tiles/${suit}_${index + 1}.png`))
  .concat([
    './assets/art/tiles/man_5_red.png',
    './assets/art/tiles/pin_5_red.png',
    './assets/art/tiles/sou_5_red.png',
    './assets/art/tiles/east.png',
    './assets/art/tiles/south.png',
    './assets/art/tiles/west.png',
    './assets/art/tiles/north.png',
    './assets/art/tiles/white.png',
    './assets/art/tiles/green.png',
    './assets/art/tiles/red.png',
  ]);
const preloadedAssets = new Map();
const REPLAY_RECORD_CACHE_LIMIT = 3;
const replayRecordCache = new Map();

function preloadImage(src) {
  if (preloadedAssets.has(src)) return preloadedAssets.get(src);
  const promise = new Promise((resolve) => {
    const image = new Image();
    image.decoding = 'async';
    // The loading screen must stay up until the bitmap is decoded, not merely
    // downloaded. Otherwise the first visit to a page can still paint its
    // background late even though the network request has completed.
    image.onload = () => {
      Promise.resolve(image.decode?.()).catch(() => {}).finally(() => resolve(true));
    };
    image.onerror = () => resolve(false);
    image.src = src;
    setTimeout(() => resolve(false), 20000);
  });
  preloadedAssets.set(src, promise);
  return promise;
}

function preloadBinary(src) {
  if (preloadedAssets.has(src)) return preloadedAssets.get(src);
  const promise = fetch(src, { cache: 'force-cache' })
    .then((response) => {
      if (!response.ok) throw new Error(`资源读取失败：${response.status}`);
      return response.arrayBuffer();
    })
    .then(() => true)
    .catch(() => false);
  preloadedAssets.set(src, promise);
  return promise;
}

function bootResourceManifest() {
  const images = [
    './assets/art/backgrounds/loading_legend_v2.webp?v=270',
    './assets/art/backgrounds/loading_legend_cat_v1.webp?v=20261125',
    ROOM_TABLE_BACKGROUNDS.wa,
    ROOM_TABLE_BACKGROUNDS.cat,
    ...ERROR_DIALOG_BACKGROUNDS,
    ...CRITICAL_IMAGE_ASSETS,
    ...TABLE_THEMES.map((theme) => theme.src),
    ...CENTER_THEMES.map((theme) => theme.src),
    ...TILE_BACK_SKINS.map((skin) => skin.src),
    tileBackAsset(),
    ...TILE_IMAGE_ASSETS,
  ];
  const binaries = [
    './assets/3d/tiles/face-atlas.json?v=20261124-3d',
    './assets/3d/tiles/face-atlas.png?v=20261124-3d',
    './assets/3d/tiles/mahjong-tile.glb?v=20261124-3d',
    './assets/3d/players/riichi-female-arm-rigged.glb?v=20261124-3d',
    './assets/3d/vendor/three.module.js?v=20261125-3',
    './assets/3d/vendor/three.core.js?v=20261125-3',
    './assets/3d/vendor/GLTFLoader.js?v=20261125-3',
    './assets/3d/vendor/BufferGeometryUtils.js?v=20261125-3',
    ...Object.values(SOUND_FILES),
  ];
  return [...new Set([...images, ...binaries])];
}

async function loadUiAssetManifest() {
  try {
    // The manifest is tiny and deterministic. Revalidate it so a UI-only
    // deployment gets a new content version without making every app.js bump
    // invalidate and redownload the entire multi-megabyte UI library.
    const response = await fetch('./assets/art/ui/ui-manifest.json', { cache: 'no-cache' });
    if (!response.ok) return [];
    const payload = await response.json();
    const files = Array.isArray(payload?.files) ? payload.files : [];
    const version = String(payload?.version || '').trim();
    const suffix = version ? `?v=${encodeURIComponent(version)}` : '';
    return files
      .filter((file) => typeof file === 'string' && file.startsWith('assets/art/ui/'))
      .map((file) => `./${file}${suffix}`);
  } catch {
    return [];
  }
}

function preloadClientAssets() {
  if (clientAssetsPreloadPromise) return clientAssetsPreloadPromise;
  clientAssetsPreloadStarted = true;
  bootResourceLoading = true;
  clientAssetsPreloadPromise = (async () => {
    const uiAssets = await loadUiAssetManifest();
    const manifest = [...new Set([...bootResourceManifest(), ...uiAssets])];
    setBootProgress(0, manifest.length);
    let loadedCount = 0;
    const results = [];
    for (let offset = 0; offset < manifest.length; offset += 12) {
      const batch = manifest.slice(offset, offset + 12);
      const batchResults = await Promise.all(batch.map(async (src) => {
        const isImage = /\.(?:avif|bmp|gif|jpe?g|png|webp)(?:\?|$)/i.test(src);
        const ok = await (isImage ? preloadImage(src) : preloadBinary(src));
        loadedCount += 1;
        setBootProgress(loadedCount, manifest.length);
        return ok;
      }));
      results.push(...batchResults);
    }
    return results;
  })().then(async (results) => {
    await preloadWinVoiceBuffers();
    bootResourceLoading = false;
    setBootProgress(results.length, results.length);
    return results;
  }, (error) => {
    bootResourceLoading = false;
    throw error;
  });
  return clientAssetsPreloadPromise;
}

let pagePrewarmPromise = null;

function prewarmPageStructures() {
  if (pagePrewarmPromise) return pagePrewarmPromise;
  pagePrewarmPromise = new Promise((resolve) => {
    const host = document.createElement('div');
    host.className = 'page-prewarm';
    host.setAttribute('aria-hidden', 'true');
    host.innerHTML = [
      ['lobby', renderLobbyPage()],
      ['rooms', renderRoomsPage()],
      ['history', renderHistoryPage()],
      ['leaderboard', renderLeaderboardPage()],
      ['profile', renderProfilePage()],
      ['study', renderStudyPage()],
      ['rules', renderRulesPage()],
    ].map(([name, markup]) => (
      `<section class="page-prewarm-page" data-prewarm-page="${name}">${markup}</section>`
    )).join('');
    document.body.appendChild(host);
    // Two frames make the browser lay out and rasterise every prefetched
    // background before the boot cover is removed.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      host.remove();
      resolve(true);
    }));
  });
  return pagePrewarmPromise;
}

function scheduleDeferredClientAssets() {
  // Kept as a compatibility shim for callers from older startup branches.
  return preloadClientAssets();
}

function takeNextStartingDealer() {
  const stored = safeRead(NEXT_DEALER_KEY, 0);
  const dealer = Number.isInteger(stored) && stored >= 0 && stored < 4 ? stored : 0;
  safeWrite(NEXT_DEALER_KEY, (dealer + 1) % 4);
  return dealer;
}

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[char]));
}

const STANDARD_YAKUMAN_NAMES = new Set([
  '国士无双', '国士十三面', '四暗刻', '四暗刻单骑', '大三元',
  '小四喜', '大四喜', '字一色', '绿一色', '清老头',
  '九莲宝灯', '纯正九莲宝灯', '四杠子', '天和', '地和',
]);

// 只放行中文标准役满名；任何历史遗留或异常名称都统一显示为累计役满。
// 前端不保留日文映射表，避免旧缓存或旧数据再次把日文字形渲染出来。
function displayYakumanName(value) {
  const name = String(value ?? '').trim();
  if (!name) return '';
  if (name === '累计役满' || STANDARD_YAKUMAN_NAMES.has(name)) return name;
  return '累计役满';
}

function randomId() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

function rollDice() {
  const values = new Uint8Array(2);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(values);
    return Array.from(values, (value) => (value % 6) + 1);
  }
  return [Math.floor(Math.random() * 6) + 1, Math.floor(Math.random() * 6) + 1];
}

function nowText() {
  return new Date().toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function tileImage(tile, extraClass = '') {
  return `<img class="tile-face-img ${extraClass}" src="./assets/art/tiles/${tileAsset(tile)}" alt="${tileName(tile)}" draggable="false" decoding="async">`;
}

function tileBackImage(extraClass = '') {
  return `<img class="tile-face-img tile-back-img ${extraClass}" src="${tileBackAsset()}" alt="牌背" draggable="false" decoding="async">`;
}

function tileSlab() {
  return '<i class="tile-slab tile-slab-back" aria-hidden="true"></i><i class="tile-slab tile-slab-top" aria-hidden="true"></i><i class="tile-slab tile-slab-bottom" aria-hidden="true"></i><i class="tile-slab tile-slab-left" aria-hidden="true"></i><i class="tile-slab tile-slab-right" aria-hidden="true"></i>';
}

// A table object uses the same three layers as the camera preview:
// seat yaw -> stand angle -> solid tile box. Keeping the yaw on the outer
// node is what makes side hands rotate as complete tiles instead of paper
// strips. These classes deliberately do not overlap the retired projection
// selectors in styles.css.
function ptFaceImage(tile) {
  return `<img class="pt-face-img" data-tile-render="face" data-tile-value="${Number(tile)}" src="./assets/art/tiles/${tileAsset(tile)}" alt="${tileName(tile)}" draggable="false" decoding="async">`;
}

function ptBackImage() {
  return `<img class="pt-face-img" data-tile-render="back" src="${tileBackAsset()}" alt="牌背" draggable="false" decoding="async">`;
}

function physicalStandingTile(inner, faceOverlay = '') {
  return `<span class="pt-stand"><span class="pt-box">${inner}${faceOverlay}</span></span>`;
}

function physicalFlatTile(inner) {
  return `<span class="pt-box pt-flat-box">${inner}</span>`;
}

function physicalBackBody() {
  const backAsset = tileBackAsset();
  return `<img class="pt-face-img" data-tile-render="back" src="${backAsset}" alt="牌背" draggable="false" decoding="async">`;
}

function tableTileAttributes(point, yaw, pose = 'flat') {
  const x = Number(point?.x);
  const y = Number(point?.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return '';
  return [
    `data-table-x="${x.toFixed(6)}"`,
    `data-table-y="${y.toFixed(6)}"`,
    `data-table-yaw="${Number(yaw || 0).toFixed(6)}"`,
    `data-table-pose="${pose}"`,
    `data-table-depth="${TABLE_GEOMETRY.tileDepth.toFixed(6)}"`,
  ].join(' ');
}

const tableSceneRenderer = createTableSceneRenderer({
  get roomAsset() { return roomTableBackground(); },
  tableAssets: TABLE_THEMES.map((theme) => theme.src),
  backAssets: [...TILE_BACK_SKINS.map((skin) => skin.src), tileBackAsset()],
  centerAssets: CENTER_THEMES.map((theme) => theme.src),
  getBackAsset: tileBackAsset,
  getTableAsset: () => tableThemeAsset(clientProfile().tableTheme),
  getCenterAsset: () => centerThemeAsset(clientProfile().centerTheme),
  getSnapshot: buildTableSceneSnapshot,
  onReady: () => {
    render();
  },
});
let discardArmRenderer = null;

async function startDiscardArmRenderer() {
  if (discardArmRenderer) return discardArmRenderer.start();
  try {
    const { createDiscardArmRenderer } = await import(
      './assets/3d/discard-arm-renderer.mjs?v=20261127-rule-samples-10'
    );
    discardArmRenderer = createDiscardArmRenderer();
    await discardArmRenderer.start();
  } catch (error) {
    console.warn('[riichi] 动作手渲染器启动失败', error);
  }
  return discardArmRenderer;
}

async function setClientTileBackPreset(value) {
  clientTileBackPreset = normalizedTileBack(value || 'jade');
  const asset = tileBackAsset(clientTileBackPreset);
  render();
  await tableSceneRenderer.setBackAsset(asset);
  return asset;
}

// Host clients can swap a back skin after boot without rebuilding or
// re-uploading the tile GLB. Pass a built-in id or an asset below
// assets/art/tiles/.
globalThis.__RIICHI_SET_TILE_BACK__ = setClientTileBackPreset;

const loadedHistory = safeRead(HISTORY_KEY, []);
const pendingReplayDeletes = new Set(
  safeRead(PENDING_REPLAY_DELETES_KEY, []).map(String).filter(Boolean),
);
const historyEntries = Array.isArray(loadedHistory) ? loadedHistory : [];
const loadedActiveSession = safeRead(ACTIVE_SESSION_KEY, null);
const activeRecordKey = loadedActiveSession?.room?.recordKey || null;
const cleanHistory = historyEntries.filter((record) => Boolean(record?.completed)
  || (activeRecordKey && record?.recordKey === activeRecordKey && !record.abandoned));
if (cleanHistory.length !== historyEntries.length) safeWrite(HISTORY_KEY, cleanHistory);

const state = {
  page: INITIAL_SHELL_PAGE,
  tab: INITIAL_SHELL_PAGE,
  room: null,
  game: null,
  match: null,
  history: cleanHistory,
  chat: safeRead(CHAT_KEY, ['系统：房间聊天仅保存在本机浏览器。']),
  chatDraft: '',
  joinCode: '',
  study: {
    detail: '立直',
    selected: [],
    result: simulateYaku([]),
  },
  overlay: null,
  resultInspect: null,
  drawer: null,
  roomSeatMenu: null,
  roomSettingsOpen: false,
  centerInfoOpen: false,
  playerDetail: null,
  selectedTile: null,
  fanPanelCollapsed: true,
  fanAutoOpenKey: '',
  autoWinDiscard: safeRead(AUTO_WIN_DISCARD_KEY, false) === true,
  riichiConfirm: null,
  hintAdvice: null,
  pendingDiscard: null,
  replay: null,
  replayRound: 0,
  replayStep: 0,
  replayView: 'god',
  replaySeat: 0,
  replaySoundKey: '',
  replayPlayedAnimations: {},
  replayRoundsOpen: true,
  replayReturnPage: 'lobby',
  winAnnouncement: null,
  winAnnouncementFinishedKey: '',
  career: null,
  profile: safeRead(PROFILE_KEY, {
    displayName: '',
    avatar: 'east',
    tableTheme: 'cat_cloud',
    centerTheme: 'pink',
    tileBackSkin: 'cat',
  }),
  profileStatsView: 'season',
  leaderboard: [],
  leaderboardCurrentUser: null,
  aiTraining: null,
  leaderboardDataUpdatedAt: 0,
  leaderboardSeasonKey: '',
  leaderboardSeason: null,
  leaderboardSeasons: [],
  leaderboardRevisionBySeason: {},
  publicRooms: [],
  publicRoomsLoadedAt: 0,
  publicRoomsBusy: false,
  publicRoomsError: '',
  social: null,
  museum: null,
  ruleYakuName: null,
  ruleYakuSample: null,
  toast: '',
  openingDeal: null,
  timerToken: 0,
  callAnnouncementSeq: 0,
  resumeSession: loadedActiveSession?.room ? loadedActiveSession : null,
  soundEnabled: safeRead(SOUND_KEY, true) !== false,
  online: {
    roomKey: localStorage.getItem(ONLINE_ROOM_KEY) || '',
    userId: localStorage.getItem(ONLINE_USER_KEY) || `guest-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    authToken: localStorage.getItem(AUTH_TOKEN_KEY) || '',
    authUser: safeRead(AUTH_USER_KEY, null),
    sessionId: '',
    sessionLoginPromise: null,
    sessionLost: false,
    // The dev-header handle above is not the platform account ID. Keep the
    // authoritative server identity separately so UI comparisons never treat
    // the local guest handle as another player's account.
    accountId: '',
    version: -1,
    roomEtag: '',
    lastPollAt: 0,
    leaving: false,
    busy: false,
    hintBusy: false,
    loaded: false,
    poll: null,
    lastError: '',
    matchmaking: null,
    matchmakingBusy: false,
    matchPoll: null,
    replayBusy: false,
    serviceBusy: false,
    serviceRefreshQueued: false,
    serviceRefreshToken: 0,
    profileLoaded: false,
    settlementRefreshKey: '',
    requestTimeoutMs: ONLINE_REQUEST_TIMEOUT_MS,
    ws: null,
    wsReady: false,
    wsConnecting: false,
    wsReconnectTimer: null,
    wsRoomKey: '',
    wsLastMessageAt: 0,
    discardSeenSeq: -1,
    discardPlayedSeq: -1,
    discardPlayedKeys: new Set(),
    discardRoundKey: '',
    discardQueue: [],
    discardAnimation: null,
    discardAnimationStartedAt: 0,
    lastAnimationStartedKind: '',
    lastAnimationStartedKey: '',
    callAnimation: null,
    callAnimationStartedAt: 0,
    callSeenId: '',
    discardRenderPending: false,
    drawAnimationNotBefore: 0,
    lastDrawAnimationKey: '',
    drawAnimationKey: '',
    drawAnimationStartedAt: 0,
    drawAnimationStateKey: '',
    drawAnimationSeat: -1,
    drawAnimationHandIndex: -1,
    drawAnimationTile: null,
    drawAnimationHand: null,
    drawBaseHands: [null, null, null, null],
    drawBaseRoundKey: '',
    lastDrawCounts: null,
    drawCountsStartedAt: '',
    drawRenderPending: false,
    tableSurfaceSignature: '',
    decisionAnchor: null,
    detachedFromRoom: false,
    pendingServerOverlay: null,
    pendingContinueRound: false,
    pendingContinueRoom: false,
    // Offset between the authoritative server clock and this device clock.
    // All server deadlines are rendered through this offset so a phone or PC
    // with skewed time still sees an honest countdown.
    clockOffset: 0,
  },
};

localStorage.setItem(ONLINE_USER_KEY, state.online.userId);
if (ONLINE_MODE) state.resumeSession = null;

function onlineIdentity() {
  return {
    id: state.online.authUser?.id || state.online.userId,
    name: state.career?.displayName
      || state.online.authUser?.displayName
      || (state.online.profileLoaded ? state.profile?.displayName : '')
      || state.room?.players?.[0]?.name
      || '雀友',
  };
}

function onlineAccountId() {
  return String(state.online.accountId || state.career?.userId || '');
}

function normalizedAvatar(value, fallback = 'east') {
  const avatar = String(value || '').trim();
  if (SEAT_AVATAR.includes(avatar)) return avatar;
  if (avatar.length <= MAX_AVATAR_DATA_URL_LENGTH && UPLOADED_AVATAR_PATTERN.test(avatar)) {
    return avatar;
  }
  return fallback;
}

function avatarAsset(value, fallback = 'east') {
  const avatar = normalizedAvatar(value, fallback);
  return SEAT_AVATAR.includes(avatar)
    ? `./assets/art/avatars/avatar_${avatar}.png`
    : avatar;
}

function normalizedTableTheme(value) {
  const tableTheme = String(value || '').trim();
  return TABLE_THEME_IDS.has(tableTheme) ? tableTheme : 'cat_cloud';
}

function tableThemeAsset(value) {
  const tableTheme = normalizedTableTheme(value);
  return TABLE_THEMES.find((theme) => theme.id === tableTheme)?.src
    || TABLE_THEMES[0].src;
}

function uiArt(file) {
  const theme = clientProfile().tableTheme === 'cat_cloud' ? 'cat' : 'wa';
  return `./assets/art/ui/themes/${theme}/${file}?v=20261128-051236`;
}

function normalizedTileBack(value) {
  const tileBack = String(value || '').trim();
  if (TILE_BACK_SKIN_IDS.has(tileBack)) return tileBack;
  try {
    const assetUrl = new URL(tileBack, location.href);
    if (assetUrl.origin === location.origin
      && assetUrl.pathname.startsWith('/assets/art/tiles/')
      && /\.(?:png|jpe?g|webp)$/i.test(assetUrl.pathname)) {
      return `${assetUrl.pathname}${assetUrl.search}`;
    }
  } catch {
    // Invalid client overrides fall back to the built-in jade skin.
  }
  return 'jade';
}

function tileBackAsset(value) {
  const tileBack = normalizedTileBack(value || clientTileBackPreset);
  const preset = TILE_BACK_SKINS.find((skin) => skin.id === tileBack);
  return preset?.src
    || (tileBack.startsWith('/assets/art/tiles/') ? `.${tileBack}` : '')
    || TILE_BACK_SKINS[0].src;
}

function normalizedCenterTheme(value) {
  const centerTheme = String(value || '').trim();
  return CENTER_THEME_IDS.has(centerTheme) ? centerTheme : 'pink';
}

function centerThemeAsset(value) {
  const centerTheme = normalizedCenterTheme(value);
  return CENTER_THEMES.find((theme) => theme.id === centerTheme)?.src
    || CENTER_THEMES.find((theme) => theme.id === 'pink').src;
}

function clientProfile() {
  const roomPlayer = state.room?.players?.[0];
  return {
    displayName: state.career?.displayName
      || state.online.authUser?.displayName
      || (state.online.profileLoaded ? state.profile?.displayName : '')
      || roomPlayer?.name
      || (ONLINE_MODE ? '正在同步资料' : '雀友'),
    avatar: normalizedAvatar(
      state.career?.avatar
        || (state.online.profileLoaded ? state.profile?.avatar : '')
        || roomPlayer?.avatar,
      'east',
    ),
    tableTheme: REQUESTED_THEME
      ? (REQUESTED_THEME === 'cat' ? 'cat_cloud' : 'emerald_classic')
      : normalizedTableTheme(
        state.career?.tableTheme
          || state.profile?.tableTheme
          || 'cat_cloud',
      ),
    centerTheme: normalizedCenterTheme(
      state.career?.centerTheme
        || state.profile?.centerTheme
        || (state.profile?.tableTheme === 'emerald_classic' ? 'green' : 'pink'),
    ),
    tileBackSkin: normalizedTileBack(
      state.career?.tileBackSkin
        || state.profile?.tileBackSkin
        || clientTileBackPreset
        || 'sakura',
    ),
  };
}

function isOnlineSessionFailure(error) {
  return error?.status === 401
    && (
      error.code === 'AUTH_REQUIRED'
      || error.code === 'UNAUTHENTICATED'
      || error.code === 'SESSION_REPLACED'
      || error.code === 'SESSION_REQUIRED'
    );
}

function onlineErrorMessage(error, fallback = '操作失败，请稍后重试。') {
  const messages = {
    ROOM_NOT_FOUND: '房间不存在或已经结束，请核对 6 位房间号。',
    ROOM_FULL: '房间已满，当前无法加入。',
    ROOM_ALREADY_STARTED: '牌局已经开始，只有原座位可以断线重连。',
    MATCH_LOCKED: '你还有未结算的半庄，请先完成当前对局。',
    NOT_IN_ROOM: '你已经不在这个房间中。',
    ROOM_KICKED: '你已被房主移出该房间。',
    ROOM_STARTED: '牌局已经开始，不能再修改准备状态。',
    NEED_FOUR_PLAYERS: '需要四位玩家全部就位后才能准备或开始。',
    NOT_ALL_READY: '四位玩家全部准备后才能开始对局。',
    HOST_ONLY: '只有房主可以执行这个操作。',
    SEAT_OCCUPIED: '这个座位已经有人了，请选择其他空位。',
    ROOM_NOT_WAITING: '牌局已经开始，不能再修改这个房间。',
    SETTINGS_LOCKED: '开局后不能修改房间设置。',
    RESULT_NOT_OPEN: '当前没有待确认的结算。',
    RESULT_LOCKED: '结算刚刚出现，请稍候再确认关闭。',
    MATCH_NOT_FINISHED: '本场还没有结束。',
    MATCH_CLOSE_NOT_READY: '最终结算尚未准备好，请稍候。',
    DECISION_EXPIRED: '本次倒计时已经结束，服务端已自动处理。',
    ONLINE_ERROR: '联机请求失败，请稍后重试。',
    ONLINE_TIMEOUT: '联机请求超时，请检查网络后重试。',
    UNAUTHENTICATED: '登录状态无效，请从应用入口重新进入。',
    SESSION_REQUIRED: '登录状态已失效，请重新登录。',
    SESSION_REPLACED: '账号已在另一台设备登录，请先重新登录。',
  };
  return messages[error?.code] || error?.message || fallback;
}

function showOnlineSessionBlocked(error) {
  let overlay = document.getElementById('online-session-blocked');
  if (!overlay) {
    overlay = document.createElement('section');
    overlay.id = 'online-session-blocked';
    overlay.className = 'online-session-blocked';
    overlay.setAttribute('role', 'alertdialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.innerHTML = `
      <div class="online-session-blocked-card">
        <span class="online-session-blocked-kicker">联机会话已断开</span>
        <h2 data-session-title>账号已在其他设备登录</h2>
        <p data-session-message>当前设备已下线，另一台设备已接管本账号。</p>
        <p class="online-session-blocked-note">当前页面不能继续出牌、匹配或修改房间状态。</p>
        <button type="button" class="primary-btn" data-session-relogin>重新登录</button>
        <p class="online-session-blocked-status" data-session-status aria-live="polite"></p>
      </div>
    `;
    overlay.querySelector('[data-session-relogin]')?.addEventListener('click', () => {
      reloginOnlineSession(overlay).catch((loginError) => {
        const status = overlay.querySelector('[data-session-status]');
        if (status) status.textContent = loginError?.message || '重新登录失败，请稍后重试。';
      });
    });
    document.body.appendChild(overlay);
  }
  const replaced = error?.code !== 'SESSION_REQUIRED';
  overlay.querySelector('[data-session-title]').textContent = replaced
    ? '账号已在其他设备登录'
    : '登录会话已失效';
  overlay.querySelector('[data-session-message]').textContent = replaced
    ? '当前设备已下线，另一台设备已接管本账号。'
    : '当前设备的登录信息已失效。';
  overlay.querySelector('[data-session-relogin]').disabled = false;
  overlay.querySelector('[data-session-status]').textContent = '';
  let imageIndex = Math.floor(Math.random() * ERROR_DIALOG_BACKGROUNDS.length);
  if (ERROR_DIALOG_BACKGROUNDS.length > 1 && imageIndex === lastErrorDialogBackground) {
    imageIndex = (imageIndex + 1) % ERROR_DIALOG_BACKGROUNDS.length;
  }
  lastErrorDialogBackground = imageIndex;
  const card = overlay.querySelector('.online-session-blocked-card');
  if (card) {
    card.style.backgroundImage = `url("${ERROR_DIALOG_BACKGROUNDS[imageIndex]}")`;
    card.dataset.errorBackground = String(imageIndex + 1);
  }
  overlay.hidden = false;
  overlay.dataset.sessionCode = error?.code || 'SESSION_REPLACED';
  requestAnimationFrame(() => overlay.classList.add('is-visible'));
}

function hideOnlineSessionBlocked() {
  const overlay = document.getElementById('online-session-blocked');
  if (!overlay) return;
  overlay.classList.remove('is-visible');
  overlay.hidden = true;
}

function handleOnlineSessionFailure(error) {
  if (!isOnlineSessionFailure(error)) return false;
  state.online.sessionLost = true;
  state.online.sessionId = '';
  state.online.authToken = '';
  state.online.authUser = null;
  localStorage.removeItem(AUTH_TOKEN_KEY);
  safeRemove(AUTH_USER_KEY);
  disconnectOnlineWebSocket();
  state.online.matchmaking = null;
  if (state.online.poll) clearInterval(state.online.poll);
  state.online.poll = null;
  stopMatchmakingPoll();
  showOnlineSessionBlocked(error);
  return true;
}

async function openOnlineSession() {
  if (!ONLINE_MODE) return null;
  if (state.online.sessionLoginPromise) return state.online.sessionLoginPromise;
  state.online.sessionLoginPromise = (async () => {
    const token = String(state.online.authToken || '').trim();
    if (!token) {
      const error = new Error('请先登录。');
      error.status = 401;
      error.code = 'AUTH_REQUIRED';
      throw error;
    }
    const payload = await onlineRequest('/api/v1/session', {
      method: 'POST',
      body: {},
      skipSession: true,
    });
    state.online.sessionId = String(payload?.sessionId || token).trim();
    state.online.sessionLost = false;
    if (payload?.user?.id) state.online.accountId = String(payload.user.id);
    connectOnlineWebSocket();
    return payload;
  })().finally(() => {
    state.online.sessionLoginPromise = null;
  });
  return state.online.sessionLoginPromise;
}

function saveAuthSession(payload) {
  const token = String(payload?.token || '').trim();
  const user = payload?.user && typeof payload.user === 'object' ? payload.user : null;
  if (!token) throw new Error('登录成功但没有拿到会话 token。');
  state.online.authToken = token;
  state.online.authUser = user;
  state.online.sessionId = token;
  state.online.sessionLost = false;
  if (user?.id) state.online.accountId = String(user.id);
  localStorage.setItem(AUTH_TOKEN_KEY, token);
  safeWrite(AUTH_USER_KEY, user);
  if (user?.displayName && !state.profile.displayName) {
    state.profile = { ...state.profile, displayName: user.displayName };
    safeWrite(PROFILE_KEY, state.profile);
  }
}

function clearAuthSession() {
  state.online.authToken = '';
  state.online.authUser = null;
  state.online.sessionId = '';
  state.online.sessionLost = false;
  localStorage.removeItem(AUTH_TOKEN_KEY);
  safeRemove(AUTH_USER_KEY);
}

async function authRequest(pathname, body) {
  const response = await fetch(apiUrl(pathname), {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      accept: 'application/json',
      ...(state.online.authToken ? { authorization: `Bearer ${state.online.authToken}` } : {}),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(payload?.error?.message || `登录请求失败 (${response.status})`);
    error.status = response.status;
    error.code = payload?.error?.code || 'AUTH_FAILED';
    throw error;
  }
  return payload;
}

let authLoginPromise = null;
let authLoginPromiseResolve = null;

function showAuthLogin(options = {}) {
  if (authLoginPromise) return authLoginPromise;
  let overlay = document.getElementById('account-login');
  if (!overlay) {
    overlay = document.createElement('section');
    overlay.id = 'account-login';
    overlay.className = 'account-login';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'account-login-title');
    overlay.innerHTML = `
      <section class="account-login-card">
        <img class="account-login-icon" src="./assets/art/app_icon-192.png" alt="">
        <p class="account-login-kicker">PUBLIC ONLINE</p>
        <h1 id="account-login-title">雀牌传说</h1>
        <p class="account-login-copy">使用独立账号进入联机房间。账号只用于本游戏，不会读取任何第三方账号身份。</p>
        <div class="account-login-tabs" role="tablist" aria-label="账号操作">
          <button type="button" class="is-active" data-auth-mode="login" role="tab" aria-selected="true">登录</button>
          <button type="button" data-auth-mode="register" role="tab" aria-selected="false">注册</button>
        </div>
        <form class="account-login-form" data-account-login-form>
          <label><span>用户名</span><input name="username" autocomplete="username" maxlength="20" required></label>
          <label><span>密码</span><input name="password" type="password" autocomplete="current-password" maxlength="72" required></label>
          <label class="account-login-confirm" hidden><span>确认密码</span><input name="confirmPassword" type="password" autocomplete="new-password" maxlength="72"></label>
          <p class="account-login-error" data-account-login-error role="alert">${esc(options.message || '')}</p>
          <button type="submit" class="account-login-submit" data-account-login-submit>登录</button>
        </form>
        <small class="account-login-note">用户名唯一；密码只以 bcrypt 哈希保存在服务端。</small>
      </section>`;
    document.body.appendChild(overlay);
    let mode = 'login';
    const form = overlay.querySelector('[data-account-login-form]');
    const errorNode = overlay.querySelector('[data-account-login-error]');
    const submit = overlay.querySelector('[data-account-login-submit]');
    const confirmLabel = overlay.querySelector('.account-login-confirm');
    const switchMode = (nextMode) => {
      mode = nextMode;
      overlay.dataset.mode = mode;
      overlay.querySelectorAll('[data-auth-mode]').forEach((button) => {
        const active = button.dataset.authMode === mode;
        button.classList.toggle('is-active', active);
        button.setAttribute('aria-selected', String(active));
      });
      confirmLabel.hidden = mode !== 'register';
      submit.textContent = mode === 'register' ? '注册并登录' : '登录';
      errorNode.textContent = '';
      form.elements.password.autocomplete = mode === 'register' ? 'new-password' : 'current-password';
    };
    overlay.querySelectorAll('[data-auth-mode]').forEach((button) => {
      button.addEventListener('click', () => switchMode(button.dataset.authMode));
    });
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const username = String(form.elements.username.value || '').trim();
      const password = String(form.elements.password.value || '');
      const confirmPassword = String(form.elements.confirmPassword.value || '');
      if (mode === 'register' && password !== confirmPassword) {
        errorNode.textContent = '两次输入的密码不一致。';
        return;
      }
      submit.disabled = true;
      submit.textContent = mode === 'register' ? '正在注册…' : '正在登录…';
      errorNode.textContent = '';
      try {
        const payload = await authRequest(
          mode === 'register' ? '/api/v1/auth/register' : '/api/v1/auth/login',
          { username, password },
        );
        saveAuthSession(payload);
        overlay.classList.remove('is-visible');
        window.setTimeout(() => overlay.remove(), 180);
        const resolve = authLoginPromiseResolve;
        authLoginPromise = null;
        authLoginPromiseResolve = null;
        resolve?.(payload);
      } catch (error) {
        errorNode.textContent = error?.message || '登录失败，请稍后重试。';
        submit.disabled = false;
        submit.textContent = mode === 'register' ? '注册并登录' : '登录';
      }
    });
    submit.addEventListener('click', (event) => {
      if (event.defaultPrevented) return;
      event.preventDefault();
      form.requestSubmit();
    });
  }
  const message = String(options.message || '').trim();
  const errorNode = overlay.querySelector('[data-account-login-error]');
  if (message && errorNode) errorNode.textContent = message;
  overlay.hidden = false;
  requestAnimationFrame(() => overlay.classList.add('is-visible'));
  authLoginPromise = new Promise((resolve) => {
    authLoginPromiseResolve = resolve;
  });
  return authLoginPromise;
}

const AUTO_CREDENTIALS_KEY = 'queju.autoCredentials.v1';
let autoAccountAttempt = null;

function readAutoCredentials() {
  try {
    const raw = localStorage.getItem(AUTO_CREDENTIALS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.username || !parsed?.password) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeAutoCredentials(credentials) {
  try {
    localStorage.setItem(AUTO_CREDENTIALS_KEY, JSON.stringify(credentials));
  } catch {}
}

function makeAutoCredentials() {
  const letters = 'abcdefghijkmnpqrstuvwxyz';
  const digits = '23456789';
  const pick = (source, length) => Array.from(
    { length },
    () => source[Math.floor(Math.random() * source.length)],
  ).join('');
  return {
    // 2-20 characters, letters/digits only, so it passes the server rule.
    username: `雀友${pick(digits, 4)}${pick(letters, 2)}`,
    password: `qj-${pick(letters + digits, 12)}-${Date.now().toString(36)}`,
  };
}

async function ensureOnlineLogin() {
  const token = String(state.online.authToken || '').trim();
  if (token) {
    try {
      const payload = await authRequest('/api/v1/auth/me');
      saveAuthSession({ token, user: payload?.user });
      return payload;
    } catch (error) {
      if (error?.status !== 401) throw error;
      clearAuthSession();
    }
  }
  if (autoAccountAttempt) return autoAccountAttempt;
  autoAccountAttempt = (async () => {
    // First launch: create a local account automatically so the player lands
    // in the lobby without a registration form. The credentials stay on this
    // device only; losing them just produces a fresh guest identity.
    const saved = readAutoCredentials();
    if (saved) {
      try {
        const payload = await authRequest('/api/v1/auth/login', saved);
        saveAuthSession(payload);
        return payload;
      } catch (error) {
        if (error?.status !== 401 && error?.status !== 404) throw error;
      }
    }
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const credentials = makeAutoCredentials();
      try {
        const payload = await authRequest('/api/v1/auth/register', credentials);
        writeAutoCredentials(credentials);
        saveAuthSession(payload);
        return payload;
      } catch (error) {
        if (error?.status === 409) continue;
        throw error;
      }
    }
    return showAuthLogin({ message: '自动创建账号失败，请手动注册。' });
  })();
  try {
    return await autoAccountAttempt;
  } finally {
    autoAccountAttempt = null;
  }
}

function onlineWebSocketUrl() {
  const origin = API_BASE || window.location.origin;
  const resolved = new URL(origin);
  const protocol = resolved.protocol === 'https:' ? 'wss:' : 'ws:';
  const params = new URLSearchParams();
  if (state.online.canonicalId) params.set('room', state.online.canonicalId);
  return `${protocol}//${resolved.host}/ws?${params.toString()}`;
}

function subscribeOnlineRoom(roomKey) {
  const key = String(roomKey || '').trim();
  if (!key || !state.online.wsReady || state.online.ws?.readyState !== WebSocket.OPEN) return;
  if (state.online.wsRoomKey === key) return;
  state.online.wsRoomKey = key;
  state.online.ws.send(JSON.stringify({ type: 'subscribe', roomId: key }));
}

function disconnectOnlineWebSocket() {
  if (state.online.wsReconnectTimer) {
    clearTimeout(state.online.wsReconnectTimer);
    state.online.wsReconnectTimer = null;
  }
  if (state.online.ws) {
    try { state.online.ws.close(); } catch {}
  }
  state.online.ws = null;
  state.online.wsReady = false;
  state.online.wsConnecting = false;
  state.online.wsRoomKey = '';
}

function reconnectOnlineWebSocketLater() {
  if (state.online.sessionLost || state.online.wsReconnectTimer) return;
  state.online.wsReconnectTimer = setTimeout(() => {
    state.online.wsReconnectTimer = null;
    connectOnlineWebSocket();
  }, 2200);
}

function connectOnlineWebSocket() {
  if (!ONLINE_MODE || !state.online.authToken || state.online.sessionLost) return;
  if (state.online.ws && (
    state.online.ws.readyState === WebSocket.OPEN
    || state.online.ws.readyState === WebSocket.CONNECTING
  )) return;
  if (typeof WebSocket !== 'function') return;
  state.online.wsConnecting = true;
  let ws;
  try {
    ws = new WebSocket(onlineWebSocketUrl(), ['queju.v1', state.online.authToken]);
  } catch {
    state.online.wsConnecting = false;
    reconnectOnlineWebSocketLater();
    return;
  }
  state.online.ws = ws;
  ws.addEventListener('open', () => {
    state.online.wsReady = true;
    state.online.wsConnecting = false;
    state.online.wsLastMessageAt = Date.now();
    subscribeOnlineRoom(state.online.canonicalId);
  });
  ws.addEventListener('message', (event) => {
    let message = null;
    try {
      message = JSON.parse(String(event.data || ''));
    } catch {
      return;
    }
    state.online.wsLastMessageAt = Date.now();
    if (message?.type === 'snapshot' || message?.type === 'subscribed') {
      if (message.data) applyOnlineSnapshot(message.data, { force: true });
      const roomKey = message.data?.room?.canonicalId || message.data?.room?.id;
      if (roomKey) subscribeOnlineRoom(roomKey);
    } else if (message?.type === 'error' && /SESSION|AUTH/i.test(String(message.code || ''))) {
      const error = new Error(message.message || '登录会话已失效。');
      error.status = 401;
      error.code = message.code || 'SESSION_REQUIRED';
      handleOnlineSessionFailure(error);
    }
  });
  ws.addEventListener('close', () => {
    state.online.wsReady = false;
    state.online.wsConnecting = false;
    state.online.wsRoomKey = '';
    state.online.ws = null;
    reconnectOnlineWebSocketLater();
  });
  ws.addEventListener('error', () => {
    state.online.wsConnecting = false;
  });
}

async function reloginOnlineSession(overlay) {
  const button = overlay?.querySelector('[data-session-relogin]');
  const status = overlay?.querySelector('[data-session-status]');
  if (button) button.disabled = true;
  if (status) status.textContent = '正在接管当前账号…';
  state.online.roomEtag = '';
  state.online.lastPollAt = 0;
  try {
    clearAuthSession();
    await ensureOnlineLogin();
    await bootstrapOnline();
    hideOnlineSessionBlocked();
  } catch (error) {
    if (button) button.disabled = false;
    if (status) status.textContent = error?.message || '重新登录失败，请稍后重试。';
    throw error;
  }
}

async function onlineRequest(pathname, options = {}) {
  if (!options.skipSession && state.online.sessionLost) {
    const error = new Error('当前设备已下线，请重新登录。');
    error.status = 401;
    error.code = 'SESSION_REPLACED';
    throw error;
  }
  const isRoomState = /\/state$/.test(pathname);
  const headers = {
    accept: 'application/json',
  };
  if (state.online.authToken) {
    headers.authorization = `Bearer ${state.online.authToken}`;
  }
  if (isRoomState && state.online.roomEtag) {
    headers['if-none-match'] = state.online.roomEtag;
  }
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  const sentAt = Date.now();
  const timeoutMs = Math.max(100, Math.min(
    30_000,
    Number(state.online.requestTimeoutMs) || ONLINE_REQUEST_TIMEOUT_MS,
  ));
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(apiUrl(pathname), {
      method: options.method || 'GET',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      cache: 'no-store',
      signal: controller.signal,
    });
    const receivedAt = Date.now();
    const etag = response.headers.get('etag');
    if (isRoomState && etag) state.online.roomEtag = etag;
    if (response.status === 204) return { notModified: true };
    let payload = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    if (Number.isFinite(Number(payload?.serverTime))) {
      // Assume the server timestamp was taken halfway through the request.
      // This keeps countdowns accurate across devices with different clocks.
      const roundTrip = Math.max(0, receivedAt - sentAt);
      state.online.clockOffset = Number(payload.serverTime) - (sentAt + roundTrip / 2);
    }
    if (!response.ok) {
      const error = new Error(payload?.error?.message || `联机请求失败 (${response.status})`);
      error.status = response.status;
      error.code = payload?.error?.code || 'ONLINE_ERROR';
      if (!options.skipSession) handleOnlineSessionFailure(error);
      throw error;
    }
    state.online.lastError = '';
    return payload;
  } catch (error) {
    if (error?.name === 'AbortError') {
      const timeoutError = new Error('联机请求超时，已恢复操作，请重试。');
      timeoutError.status = 0;
      timeoutError.code = 'ONLINE_TIMEOUT';
      throw timeoutError;
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

let onlineActionBusyToken = 0;

function ensureOnlineActionStatus() {
  let node = document.querySelector('[data-online-action-status]');
  if (node) return node;
  node = document.createElement('div');
  node.className = 'online-action-status';
  node.dataset.onlineActionStatus = '';
  node.hidden = true;
  node.setAttribute('role', 'status');
  node.setAttribute('aria-live', 'polite');
  node.innerHTML = '<span class="online-action-spinner" aria-hidden="true"></span><b data-online-action-label></b><small>请稍候，不要重复点击</small>';
  document.body.appendChild(node);
  return node;
}

function beginOnlineAction(label, button = null) {
  const token = ++onlineActionBusyToken;
  const node = ensureOnlineActionStatus();
  node.hidden = false;
  const labelNode = node.querySelector('[data-online-action-label]');
  if (labelNode) labelNode.textContent = label;
  if (button instanceof HTMLElement) {
    button.dataset.onlineBusyWasDisabled = button.disabled ? '1' : '0';
    button.classList.add('is-online-action-busy');
    button.setAttribute('aria-busy', 'true');
    button.disabled = true;
  }
  return token;
}

function endOnlineAction(token, button = null) {
  if (button instanceof HTMLElement) {
    button.classList.remove('is-online-action-busy');
    button.removeAttribute('aria-busy');
    if (button.isConnected && button.dataset.onlineBusyWasDisabled !== '1') {
      button.disabled = false;
    }
    delete button.dataset.onlineBusyWasDisabled;
  }
  if (token !== onlineActionBusyToken) return;
  const node = document.querySelector('[data-online-action-status]');
  if (node) node.hidden = true;
}

function onlineMutateLabel(action, payload = {}) {
  if (action === 'ready') return '正在更新准备状态…';
  if (action === 'start') return '正在开始对局…';
  if (action === 'bots') return payload.fill ? '正在补满人机…' : '正在添加人机…';
  if (action === 'kick') return '正在移出玩家…';
  if (action === 'settings') return '正在保存房间设置…';
  const type = String(payload.type || '');
  if (type === 'tsumo') return '正在确认自摸…';
  if (type === 'riichi') return '正在确认立直…';
  if (type === 'claim') return '正在确认鸣牌…';
  if (type === 'discard') return '正在出牌…';
  if (type === 'continue' || type === 'continue-room') return '正在继续对局…';
  if (type === 'chat') return '';
  if (type === 'golden-finger' || type === 'golden-finger-open') return '正在使用金手指…';
  if (type === 'cancel-autoplay') return '正在取消托管…';
  return '正在同步对局…';
}

// 局内摸打、和牌、鸣牌、立直是即时动作：玩家按下就把牌打出去，不再盖一层
// “正在出牌…请稍候”的请求动画挡在牌桌上。
const ONLINE_INSTANT_ACTION_TYPES = new Set(['discard', 'tsumo', 'claim', 'riichi', 'kan']);

function isOnlineInstantAction(action, payload = {}) {
  return action === 'action' && ONLINE_INSTANT_ACTION_TYPES.has(String(payload?.type || ''));
}

function onlineServerNow() {
  const offset = Number(state.online?.clockOffset) || 0;
  return Date.now() + offset;
}

function scrollMemoryKeys() {
  const scope = state.replay ? 'replay' : state.page;
  const entries = [];
  for (const selector of SCROLL_MEMORY_SELECTORS) {
    document.querySelectorAll(selector).forEach((element, index) => {
      entries.push({
        element,
        key: `${scope}:${element.dataset.scrollKey || `${selector}#${index}`}`,
      });
    });
  }
  document.querySelectorAll('[data-scroll-key]').forEach((element) => {
    entries.push({
      element,
      key: `${scope}:${element.dataset.scrollKey}`,
    });
  });
  return entries;
}

function captureScrollMemory() {
  for (const { element, key } of scrollMemoryKeys()) {
    if (!element) continue;
    scrollMemory.set(key, {
      top: Number(element.scrollTop) || 0,
      left: Number(element.scrollLeft) || 0,
    });
  }
}

function restoreScrollMemory() {
  const apply = () => {
    for (const { element, key } of scrollMemoryKeys()) {
      const saved = scrollMemory.get(key);
      if (!saved || !element) continue;
      if (saved.top > 0) element.scrollTop = saved.top;
      if (saved.left > 0) element.scrollLeft = saved.left;
    }
  };
  apply();
  requestAnimationFrame(apply);
}

function applyLeaderboardPayload(payload = {}) {
  const seasonKey = String(payload.season?.key || '');
  const revision = Number(payload.dataUpdatedAt || 0);
  const previousRevision = Number(
    seasonKey ? state.leaderboardRevisionBySeason?.[seasonKey] : state.leaderboardDataUpdatedAt,
  ) || 0;
  if (revision && seasonKey && revision < previousRevision) return false;
  state.leaderboard = Array.isArray(payload.players) ? payload.players : [];
  state.leaderboardCurrentUser = payload.currentUser
    || state.leaderboard.find((entry) => entry.userId === onlineAccountId())
    || null;
  state.leaderboardDataUpdatedAt = revision || state.leaderboardDataUpdatedAt;
  if (seasonKey) {
    state.leaderboardSeasonKey = seasonKey;
    state.leaderboardSeason = payload.season || null;
    state.leaderboardRevisionBySeason[seasonKey] = revision;
  }
  if (Array.isArray(payload.seasons)) state.leaderboardSeasons = payload.seasons;
  return true;
}

function leaderboardMatchesLatestCareer() {
  const career = state.career;
  const entry = state.leaderboardCurrentUser
    || state.leaderboard.find((item) => item.userId === onlineAccountId());
  if (!career) return false;
  // The season board only includes solo matchmaking. A player outside the
  // board is fully synchronized when their career read has completed.
  if (!entry) return true;
  return Number(entry.rankScore) === Number(career.rankScore);
}

async function refreshSettlementServices(key) {
  const token = ++state.online.serviceRefreshToken;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await loadOnlineServices({ force: true });
    if (token !== state.online.serviceRefreshToken || key !== state.online.settlementRefreshKey) {
      return;
    }
    if (leaderboardMatchesLatestCareer()) break;
    await new Promise((resolve) => setTimeout(resolve, 180 * (attempt + 1)));
  }
  if (state.page === 'lobby') render();
}

function scheduleSettlementServicesRefresh(key) {
  state.online.settlementRefreshKey = key;
  queueMicrotask(() => refreshSettlementServices(key));
}

function applyCareerPayload(career) {
  state.career = career.profile;
  if (career.profile?.displayName) {
    const canonicalProfile = {
      displayName: String(career.profile.displayName),
      avatar: normalizedAvatar(career.profile.avatar, 'east'),
      tableTheme: normalizedTableTheme(career.profile.tableTheme),
      centerTheme: normalizedCenterTheme(career.profile.centerTheme),
    };
    canonicalProfile.tileBackSkin = normalizedTileBack(
      (state.profile?.tableTheme === canonicalProfile.tableTheme && state.profile?.tileBackSkin)
      || (canonicalProfile.tableTheme === 'cat_cloud' ? 'cat' : 'sakura'),
    );
    state.profile = canonicalProfile;
    safeWrite(PROFILE_KEY, canonicalProfile);
  }
  state.online.profileLoaded = true;
  if (career.profile?.userId) {
    state.online.accountId = String(career.profile.userId);
  }
  state.history = (career.history || state.history)
    .filter((record) => !pendingReplayDeletes.has(String(record.recordKey || '')));
}

function releaseOnlineServicesBusy() {
  state.online.serviceBusy = false;
  if (!state.online.serviceRefreshQueued) return;
  state.online.serviceRefreshQueued = false;
  queueMicrotask(() => loadOnlineServices({ force: true }));
}

async function loadOnlineServices(options = {}) {
  if (!ONLINE_MODE) return false;
  if (state.online.sessionLost) return false;
  if (state.online.serviceBusy) {
    // The final settlement and the first lobby render can request the same
    // profile/leaderboard refresh while the initial request is still in flight.
    // Queue one follow-up instead of dropping it and leaving stale career data.
    state.online.serviceRefreshQueued = true;
    return false;
  }
  state.online.serviceBusy = true;
  try {
    const leaderboardPath = state.leaderboardSeasonKey
      ? `/api/v1/leaderboard?season=${encodeURIComponent(state.leaderboardSeasonKey)}`
      : '/api/v1/leaderboard';
    // The profile and its replay index are the only data required to unlock
    // player actions. Leaderboard and social are optional services; a slow or
    // unavailable one must not make a valid profile look unsynced.
    const career = await onlineRequest('/api/v1/profile');
    applyCareerPayload(career);
    if (state.page !== 'table' || options.force) render();
    const optional = await Promise.allSettled([
      onlineRequest(leaderboardPath),
      onlineRequest('/api/v1/social'),
      onlineRequest('/api/v1/ai-training'),
    ]);
    if (optional[0].status === 'fulfilled') {
      applyLeaderboardPayload(optional[0].value);
    }
    if (optional[1].status === 'fulfilled') {
      state.social = optional[1].value;
    }
    if (optional[2].status === 'fulfilled') {
      state.aiTraining = optional[2].value;
    }
    queueMicrotask(() => { flushPendingReplayDeletes(); });
    if (state.page !== 'table' || options.force) render();
    return true;
  } catch (error) {
    if (error.status !== 401) showToast(`个人数据加载失败：${error.message}`);
    return false;
  } finally {
    releaseOnlineServicesBusy();
  }
}

async function setAiTraining(action, button = null) {
  if (!ONLINE_MODE) return false;
  const token = beginOnlineAction(
    action === 'start' ? '正在启动 AI 训练…' : '正在暂停 AI 训练…',
    button,
  );
  try {
    const payload = await onlineRequest(`/api/v1/ai-training/${action}`, {
      method: 'POST',
      body: {},
    });
    state.aiTraining = payload;
    render();
    showToast(action === 'start' ? 'AIOA 离线训练已开始。' : 'AIOA 离线训练已暂停。');
    return true;
  } catch (error) {
    showToast(onlineErrorMessage(error, 'AI 训练操作失败。'));
    return false;
  } finally {
    endOnlineAction(token, button);
  }
}

async function waitForOnlineServicesIdle() {
  while (state.online.serviceBusy) {
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
}

async function refreshHistoryRecordsWithFeedback(button = null) {
  if (!ONLINE_MODE) {
    showToast('对局记录仅在联机模式可用。');
    return false;
  }
  const busyToken = beginOnlineAction('正在刷新对局记录…', button);
  try {
    await waitForOnlineServicesIdle();
    state.online.serviceBusy = true;
    const career = await onlineRequest('/api/v1/profile');
    applyCareerPayload(career);
    queueMicrotask(() => { flushPendingReplayDeletes(); });
    render();
    showToast('对局记录已更新。');
    return true;
  } catch (error) {
    showToast(onlineErrorMessage(error, '对局记录刷新失败。'));
    return false;
  } finally {
    releaseOnlineServicesBusy();
    endOnlineAction(busyToken, button);
  }
}

async function refreshLeaderboardWithFeedback(button = null, label = '正在刷新排行榜…') {
  if (!ONLINE_MODE) {
    showToast('排行榜仅在联机模式可用。');
    return false;
  }
  const busyToken = beginOnlineAction(label, button);
  try {
    await waitForOnlineServicesIdle();
    state.online.serviceBusy = true;
    const pathname = state.leaderboardSeasonKey
      ? `/api/v1/leaderboard?season=${encodeURIComponent(state.leaderboardSeasonKey)}`
      : '/api/v1/leaderboard';
    const payload = await onlineRequest(pathname);
    applyLeaderboardPayload(payload);
    render();
    showToast('排行榜已更新。');
    return true;
  } catch (error) {
    showToast(onlineErrorMessage(error, '排行榜刷新失败。'));
    return false;
  } finally {
    releaseOnlineServicesBusy();
    endOnlineAction(busyToken, button);
  }
}

async function selectLeaderboardSeason(seasonKey, button = null) {
  const key = String(seasonKey || '');
  if (!key || key === state.leaderboardSeasonKey) return;
  state.leaderboardSeasonKey = key;
  state.leaderboard = [];
  state.leaderboardCurrentUser = null;
  render();
  await refreshLeaderboardWithFeedback(button, '正在加载赛季排行榜…');
}

function openProfileEditor() {
  const profile = clientProfile();
  state.overlay = {
    type: 'profile',
    avatarUpload: UPLOADED_AVATAR_PATTERN.test(profile.avatar) ? profile.avatar : null,
    tableTheme: profile.tableTheme,
    centerTheme: profile.centerTheme,
    tileBackSkin: profile.tileBackSkin,
  };
  render();
}

function rememberProfileAppearance(input) {
  const draft = state.overlay;
  if (draft?.type !== 'profile' || !input.checked || !input.form?.matches('[data-profile-form]')) return;
  if (input.name === 'tableTheme') {
    draft.tableTheme = normalizedTableTheme(input.value);
    draft.tileBackSkin = input.dataset.autoBack;
    const pairedBack = input.form.querySelector(`input[name="tileBackSkin"][value="${draft.tileBackSkin}"]`);
    if (pairedBack) pairedBack.checked = true;
  } else if (input.name === 'centerTheme') {
    draft.centerTheme = normalizedCenterTheme(input.value);
  } else if (input.name === 'tileBackSkin') {
    draft.tileBackSkin = normalizedTileBack(input.value);
  }
}

function reloadForTheme(theme) {
  const url = new URL(window.location.href);
  url.searchParams.set('theme', theme === 'cat_cloud' ? 'cat' : 'wa');
  window.location.replace(url.toString());
}

async function saveProfile(form) {
  const displayName = String(form?.elements?.displayName?.value || '').trim().replace(/\s+/g, ' ');
  const previousTableTheme = clientProfile().tableTheme;
  const avatar = normalizedAvatar(
    state.overlay?.avatarUpload || form?.elements?.avatar?.value,
    '',
  );
  const tableTheme = normalizedTableTheme(
    state.overlay?.tableTheme || form?.elements?.tableTheme?.value,
  );
  const centerTheme = normalizedCenterTheme(
    state.overlay?.centerTheme || form?.elements?.centerTheme?.value,
  );
  const tileBackSkin = normalizedTileBack(
    state.overlay?.tileBackSkin || form?.elements?.tileBackSkin?.value,
  );
  if (!displayName) {
    showToast('昵称不能为空。');
    return;
  }
  if (Array.from(displayName).length > 20) {
    showToast('昵称最多 20 个字符。');
    return;
  }
  if (/[\u0000-\u001f\u007f]/.test(displayName)) {
    showToast('昵称不能包含控制字符。');
    return;
  }
  if (!avatar) {
    showToast('请选择一个头像。');
    return;
  }
  if (state.online.busy) {
    showToast('正在同步其他资料，请稍候。');
    return;
  }
  const nextProfile = { displayName, avatar, tableTheme, centerTheme, tileBackSkin };
  const appearanceChanged = tableTheme !== previousTableTheme;
  safeWrite(PROFILE_KEY, nextProfile);
  state.profile = nextProfile;
  setClientTileBackPreset(tileBackSkin).catch(() => {});
  if (!ONLINE_MODE) {
    if (state.room?.players?.[0]) {
      state.room.players[0].name = displayName;
      state.room.players[0].avatar = avatar;
      updateRoomRecord();
    }
    state.overlay = null;
    render();
    showToast('昵称和头像已保存。');
    if (appearanceChanged) {
      showToast('界面风格已切换，正在重新加载。');
      setTimeout(() => reloadForTheme(tableTheme), 180);
    }
    return;
  }
  const saveButton = form.querySelector('button[type="submit"]');
  const busyToken = beginOnlineAction('正在保存个人资料…', saveButton);
  state.online.busy = true;
  try {
    const payload = await onlineRequest('/api/v1/profile', {
      method: 'POST',
      body: nextProfile,
    });
    state.career = { ...(state.career || {}), ...(payload.profile || nextProfile) };
    if (state.room?.players?.[0]) {
      state.room.players[0].name = displayName;
      state.room.players[0].avatar = avatar;
    }
    state.overlay = null;
    render();
    if (state.online.canonicalId) await onlineRefresh({ force: true });
    await loadOnlineServices();
    if (appearanceChanged) {
      showToast('界面风格已切换，正在重新加载。');
      setTimeout(() => reloadForTheme(tableTheme), 220);
    } else {
      showToast('昵称和头像已同步到当前房间。');
    }
  } catch (error) {
    showToast(error.message || '玩家资料保存失败。');
  } finally {
    state.online.busy = false;
    endOnlineAction(busyToken, saveButton);
  }
}

function imageFromObjectUrl(source) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('图片无法读取，请换一张 JPG、PNG 或 WebP 图片。'));
    image.src = source;
  });
}

async function prepareAvatarUpload(file) {
  if (!file) throw new Error('请选择一张图片。');
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error('仅支持 JPG、PNG 或 WebP 图片。');
  }
  if (file.size > MAX_AVATAR_SOURCE_BYTES) {
    throw new Error('图片不能超过 8MB。');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const image = await imageFromObjectUrl(objectUrl);
    if (!image.naturalWidth || !image.naturalHeight) {
      throw new Error('图片尺寸无效。');
    }
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    const sourceX = Math.max(0, (image.naturalWidth - side) / 2);
    const sourceY = Math.max(0, (image.naturalHeight - side) / 2);
    const canvas = document.createElement('canvas');
    canvas.width = AVATAR_OUTPUT_SIZE;
    canvas.height = AVATAR_OUTPUT_SIZE;
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('当前浏览器无法处理这张图片。');
    context.fillStyle = '#071b14';
    context.fillRect(0, 0, AVATAR_OUTPUT_SIZE, AVATAR_OUTPUT_SIZE);
    context.drawImage(
      image,
      sourceX,
      sourceY,
      side,
      side,
      0,
      0,
      AVATAR_OUTPUT_SIZE,
      AVATAR_OUTPUT_SIZE,
    );
    let dataUrl = canvas.toDataURL('image/webp', 0.84);
    if (!dataUrl.startsWith('data:image/webp')) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.86);
    }
    const avatar = normalizedAvatar(dataUrl, '');
    if (!avatar) throw new Error('压缩后的图片仍然过大，请换一张更简单的图片。');
    return avatar;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function handleAvatarFileInput(input) {
  if (!state.overlay || state.overlay.type !== 'profile') return;
  const status = document.querySelector('[data-avatar-upload-status]');
  const preview = document.querySelector('[data-avatar-preview]');
  input.disabled = true;
  if (status) status.textContent = '正在裁剪并压缩图片…';
  try {
    const avatar = await prepareAvatarUpload(input.files?.[0]);
    state.overlay.avatarUpload = avatar;
    document.querySelectorAll('[data-profile-form] input[name="avatar"]')
      .forEach((radio) => { radio.checked = false; });
    if (preview) preview.src = avatar;
    if (status) status.textContent = '已选择本地图片，保存后会同步到当前房间。';
  } catch (error) {
    input.value = '';
    if (status) status.textContent = error.message || '图片处理失败。';
  } finally {
    input.disabled = false;
  }
}

function handleAvatarChoiceInput(input) {
  if (!input?.checked || !state.overlay || state.overlay.type !== 'profile') return;
  state.overlay.avatarUpload = null;
  const preview = document.querySelector('[data-avatar-preview]');
  if (preview) preview.src = avatarAsset(input.value);
  const status = document.querySelector('[data-avatar-upload-status]');
  if (status) status.textContent = '当前使用内置头像；也可以上传自己的图片。';
}

async function onlineMatchmakingAction(cancel = false, button = null) {
  if (!ONLINE_MODE) return;
  if (state.online.sessionLost) {
    showToast('登录状态已失效，请重新进入客户端。');
    return;
  }
  if (state.online.matchmakingBusy) {
    showToast(cancel ? '正在取消匹配，请稍候。' : '正在进入匹配，请稍候。');
    return;
  }
  state.online.matchmakingBusy = true;
  const busyToken = beginOnlineAction(
    cancel ? '正在取消匹配…' : '正在加入匹配…',
    button,
  );
  try {
    const payload = await onlineRequest(
      cancel ? '/api/v1/matchmaking/cancel' : '/api/v1/matchmaking',
      { method: 'POST', body: {} },
    );
    if (payload?.room) {
      stopMatchmakingPoll();
      applyOnlineSnapshot(payload, { force: true, openingDeal: true });
      return;
    }
    state.online.matchmaking = cancel ? null : payload;
    if (cancel) stopMatchmakingPoll();
    else startMatchmakingPoll();
    render();
  } catch (error) {
    if (!isOnlineSessionFailure(error)) showToast(error.message || '匹配队列操作失败。');
  } finally {
    endOnlineAction(busyToken, button);
    state.online.matchmakingBusy = false;
  }
}

function stopMatchmakingPoll() {
  if (state.online.matchPoll) clearInterval(state.online.matchPoll);
  state.online.matchPoll = null;
}

function startMatchmakingPoll() {
  stopMatchmakingPoll();
  let lastError = '';
  state.online.matchPoll = setInterval(async () => {
    if (state.online.sessionLost
      || state.online.matchmakingBusy
      || document.visibilityState !== 'visible') return;
    state.online.matchmakingBusy = true;
    try {
      const payload = await onlineRequest('/api/v1/matchmaking');
      lastError = '';
      if (payload?.snapshot?.room) {
        stopMatchmakingPoll();
        state.online.matchmaking = null;
        applyOnlineSnapshot(payload.snapshot, { force: true, openingDeal: true });
        return;
      }
      state.online.matchmaking = payload;
      if (!payload.queued) stopMatchmakingPoll();
      if (state.page === 'lobby') render();
    } catch (error) {
      if (isOnlineSessionFailure(error)) {
        stopMatchmakingPoll();
        state.online.matchmaking = null;
        return;
      }
      // The queue entry and any match assignment live on the server. A
      // transient timeout, dropped connection, or 5xx must not permanently
      // stop the only request that can deliver the matched table. Keep the
      // interval alive and let the next authoritative poll catch up.
      const message = error.message || '匹配状态同步失败。';
      if (message !== lastError) {
        lastError = message;
        showToast('匹配同步暂时中断，正在自动重试。');
      }
    } finally {
      state.online.matchmakingBusy = false;
    }
  }, 1000);
}

let botSpectatorTimer = null;
let botSpectatorLoading = false;

function pauseBotSpectator() {
  clearTimeout(botSpectatorTimer);
  botSpectatorTimer = null;
  const button = document.querySelector('[data-bot-spectator-play]');
  if (button) {
    button.textContent = '播放';
    button.setAttribute('aria-pressed', 'false');
  }
}

function scheduleBotSpectator(delay = 420) {
  if (!state.replay?.botExhibition) return;
  clearTimeout(botSpectatorTimer);
  botSpectatorTimer = setTimeout(() => {
    const record = state.replay;
    if (!record?.botExhibition) return pauseBotSpectator();
    const rounds = record.replay.rounds;
    const round = rounds[state.replayRound];
    const next = state.replayStep + 1;
    if (next < round.events.length) {
      applyReplayStepToStage(next);
      const currentEvent = round.events[next];
      if (next === round.events.length - 1 && state.replayRound === rounds.length - 1) {
        pauseBotSpectator();
      } else {
        scheduleBotSpectator(currentEvent?.type === 'win'
          ? 14000
          : next === round.events.length - 1 ? 1350 : 420);
      }
    } else if (state.replayRound + 1 < rounds.length) {
      state.replayRound += 1;
      state.replayStep = 0;
      render();
      scheduleBotSpectator();
    } else {
      pauseBotSpectator();
    }
  }, delay);
  const button = document.querySelector('[data-bot-spectator-play]');
  if (button) {
    button.textContent = '暂停';
    button.setAttribute('aria-pressed', 'true');
  }
}

async function openBotSpectator(spectatorId, button = null, matchNumber = 1, startRound = 1) {
  if (botSpectatorLoading || (state.replay && !state.replay.botExhibition)) {
    showToast('观战正在加载，请稍候。');
    return;
  }
  const sourcePage = state.page;
  const previousReplay = state.replay;
  const returnPage = previousReplay ? state.replayReturnPage : sourcePage;
  botSpectatorLoading = true;
  const label = button?.querySelector('b') || button;
  const originalLabel = label?.textContent;
  if (button) button.disabled = true;
  if (label) label.textContent = '载入中';
  const busyToken = beginOnlineAction('正在加载机器人复盘…', button);
  try {
    const payload = await onlineRequest(`/api/v1/rooms/${encodeURIComponent(spectatorId)}/spectate?match=${encodeURIComponent(matchNumber)}`, { skipSession: true });
    if (state.page !== sourcePage || state.replay !== previousReplay) return;
    const record = payload.record;
    if (!record?.botExhibition || !record.replay?.rounds?.length) throw new Error('没有可用的观战记录。');
    record.players = playersOrderedBySeat(record.players);
    pauseBotSpectator();
    state.replay = record;
    state.replayReturnPage = returnPage;
    state.replayRoundsOpen = false;
    state.replayView = 'god';
    state.replaySeat = 0;
    const roundNumber = Number(startRound);
    state.replayRound = Number.isInteger(roundNumber) && roundNumber >= 1 && roundNumber <= record.replay.rounds.length
      ? roundNumber - 1 : 0;
    state.replayStep = 0;
    state.replaySoundKey = '';
    state.replayPlayedAnimations = {};
    state.centerInfoOpen = false;
    state.page = 'replay';
    render();
    scheduleBotSpectator(850);
  } catch (error) {
    showToast(error.message || '观战加载失败。');
  } finally {
    botSpectatorLoading = false;
    if (button) button.disabled = false;
    if (label) label.textContent = originalLabel;
    endOnlineAction(busyToken, button);
  }
}

function rememberReplayRecord(cacheKey, record) {
  replayRecordCache.delete(cacheKey);
  replayRecordCache.set(cacheKey, record);
  while (replayRecordCache.size > REPLAY_RECORD_CACHE_LIMIT) {
    replayRecordCache.delete(replayRecordCache.keys().next().value);
  }
}

function forgetReplayRecords(recordKey = '') {
  const prefix = recordKey ? `${recordKey}:` : '';
  for (const key of replayRecordCache.keys()) {
    if (!prefix || key.startsWith(prefix)) replayRecordCache.delete(key);
  }
}

async function openReplay(recordKey, view = state.replayView, seat = state.replaySeat, button = null) {
  const key = String(recordKey || '');
  if (!key) return false;
  if (state.online.replayBusy) {
    showToast('复盘正在加载，请稍候。');
    return false;
  }
  const normalizedView = view === 'player' ? 'player' : 'god';
  const normalizedSeat = playerSeatValue({ seat }, 0);
  const cacheKey = `${key}:${normalizedView}:${normalizedSeat}`;
  const applyReplay = (replayRecord) => {
    const previousRound = Number(state.replayRound) || 0;
    replayRecord.players = playersOrderedBySeat(replayRecord.players);
    state.replay = replayRecord;
    state.replayView = normalizedView;
    state.replaySeat = normalizedSeat;
    state.replayRound = Math.max(0, previousRound);
    state.replayStep = Math.max(0, Number(state.replayStep) || 0);
    state.replaySoundKey = '';
    state.replayPlayedAnimations = {};
    state.page = 'replay';
    render();
  };
  const cached = replayRecordCache.get(cacheKey);
  if (cached) {
    applyReplay(cached);
    return true;
  }
  state.online.replayBusy = true;
  const busyToken = beginOnlineAction('正在加载复盘数据…', button);
  try {
    if (!state.replay) {
      state.replayReturnPage = state.page === 'replay' ? state.replayReturnPage : state.page;
      state.replayRoundsOpen = window.innerWidth >= 1000;
      state.centerInfoOpen = false;
    }
    const payload = await onlineRequest(
      `/api/v1/replays/${encodeURIComponent(key)}?view=${encodeURIComponent(normalizedView)}&seat=${normalizedSeat}`,
    );
    const replayRecord = payload.record;
    if (!replayRecord?.replay?.rounds?.length) throw new Error('这条复盘没有可用的小局数据。');
    replayRecord.players = playersOrderedBySeat(replayRecord.players);
    rememberReplayRecord(cacheKey, replayRecord);
    applyReplay(replayRecord);
    return true;
  } catch (error) {
    showToast(error.message || '回放加载失败。');
    return false;
  } finally {
    state.online.replayBusy = false;
    endOnlineAction(busyToken, button);
  }
}

async function toggleReplayFavorite(recordKey, favorite) {
  const busyToken = beginOnlineAction(favorite ? '正在收藏复盘…' : '正在取消收藏…');
  try {
    await onlineRequest(`/api/v1/replays/${encodeURIComponent(recordKey)}/favorite`, {
      method: 'POST',
      body: { favorite: Boolean(favorite) },
    });
    await loadOnlineServices();
  } catch (error) {
    showToast(error.message || '收藏状态更新失败。');
  } finally {
    endOnlineAction(busyToken);
  }
}

async function deleteReplay(recordKey) {
  const key = String(recordKey || '');
  if (!key) return;
  const previousIndex = state.history.findIndex((record) => String(record.recordKey || '') === key);
  const removed = previousIndex >= 0 ? state.history[previousIndex] : null;
  if (removed?.favorite) {
    showToast('收藏的对局需先取消收藏才能删除。');
    return;
  }
  pendingReplayDeletes.add(key);
  forgetReplayRecords(key);
  safeWrite(PENDING_REPLAY_DELETES_KEY, [...pendingReplayDeletes]);
  state.history = state.history.filter((record) => String(record.recordKey || '') !== key);
  if (state.replay?.recordKey === key) state.replay = null;
  saveHistory();
  render();
  showToast('已从当前页面删除，正在后台同步。');
  try {
    await onlineRequest(`/api/v1/replays/${encodeURIComponent(recordKey)}/delete`, {
      method: 'POST',
      body: {},
    });
    pendingReplayDeletes.delete(key);
    safeWrite(PENDING_REPLAY_DELETES_KEY, [...pendingReplayDeletes]);
    showToast('对局记录已删除。');
  } catch (error) {
    if (error.code === 'FAVORITE_LOCKED') {
      pendingReplayDeletes.delete(key);
      safeWrite(PENDING_REPLAY_DELETES_KEY, [...pendingReplayDeletes]);
      if (removed && previousIndex >= 0) state.history.splice(previousIndex, 0, removed);
      saveHistory();
      render();
      showToast(error.message);
      return;
    }
    // Keep the optimistic removal and the durable retry marker. A transient
    // network timeout must not bring the record back into the visible list.
    showToast('已从当前页面删除；服务器同步暂时失败，联网后自动重试。');
  }
}

async function flushPendingReplayDeletes() {
  if (!ONLINE_MODE || !pendingReplayDeletes.size) return;
  for (const recordKey of [...pendingReplayDeletes]) {
    try {
      await onlineRequest(`/api/v1/replays/${encodeURIComponent(recordKey)}/delete`, {
        method: 'POST',
        body: {},
      });
      pendingReplayDeletes.delete(recordKey);
    } catch (error) {
      if (error.status === 404) {
        pendingReplayDeletes.delete(recordKey);
      }
    }
  }
  safeWrite(PENDING_REPLAY_DELETES_KEY, [...pendingReplayDeletes]);
}

async function socialAction(action, userId, text = '', options = {}) {
  if (state.socialBusy) return null;
  state.socialBusy = true;
  try {
    const payload = await onlineRequest(`/api/v1/social/${action}`, {
      method: 'POST',
      body: { userId, text },
    });
    state.social = payload;
    if (options.closeComposer) {
      state.overlay = state.overlay?.returnOverlay || null;
    }
    render();
    showToast(action === 'friend' ? '好友申请已发送。' : action === 'message' ? '私聊已发送。' : '好友申请已处理。');
    return payload;
  } catch (error) {
    showToast(error.message || '社交操作失败。');
    return null;
  } finally {
    state.socialBusy = false;
  }
}

function playerNameByAccountId(accountId) {
  const id = String(accountId || '');
  if (!id) return '玩家';
  const sources = [
    ...(state.room?.players || []),
    ...(state.match?.players || []),
    ...(state.social?.friends || []).map((friend) => ({
      accountId: friend.userId,
      name: friend.displayName,
    })),
  ];
  const found = sources.find((player) => String(player?.accountId || '') === id);
  return found?.name || '玩家';
}

function openDirectMessageComposer(userId, name = '') {
  const target = String(userId || '');
  if (!target) return;
  state.overlay = {
    type: 'direct-message',
    userId: target,
    name: name || playerNameByAccountId(target),
    returnOverlay: state.overlay && state.overlay.type !== 'direct-message'
      ? state.overlay
      : state.overlay?.returnOverlay || null,
  };
  render();
  setTimeout(() => {
    document.querySelector('[data-direct-message-input]')?.focus({ preventScroll: true });
  }, 30);
}

async function openYakumanMuseum(yakuName) {
  try {
    const payload = await onlineRequest(`/api/v1/profile/yakuman?name=${encodeURIComponent(yakuName)}`);
    state.museum = payload;
    render();
  } catch (error) {
    showToast(error.message || '役满记录加载失败。');
  }
}

function latestDiscardSequence(game) {
  const log = Array.isArray(game?.discardLog) ? game.discardLog : [];
  const logSequence = log.reduce((latest, event) => (
    Number.isInteger(event?.seq) ? Math.max(latest, event.seq) : latest
  ), -1);
  return Math.max(
    Number.isInteger(game?.discardSeq) ? game.discardSeq : -1,
    logSequence,
  );
}

function clearOnlineDrawAnimation() {
  if (onlineDrawAnimationClock !== null) {
    clearTimeout(onlineDrawAnimationClock);
    onlineDrawAnimationClock = null;
  }
  state.online.drawAnimationKey = '';
  state.online.drawAnimationStartedAt = 0;
  state.online.drawAnimationStateKey = '';
  state.online.drawAnimationSeat = -1;
  state.online.drawAnimationHandIndex = -1;
  state.online.drawAnimationTile = null;
  state.online.drawAnimationHand = null;
  state.online.drawRenderPending = false;
}

function clearOnlineDiscardWatchdog() {
  if (onlineDiscardWatchdogClock !== null) {
    clearTimeout(onlineDiscardWatchdogClock);
    onlineDiscardWatchdogClock = null;
  }
}

function clearOnlineCallAnimation() {
  if (onlineCallClock !== null) {
    clearTimeout(onlineCallClock);
    onlineCallClock = null;
  }
  state.online.callAnimation = null;
  state.online.callAnimationStartedAt = 0;
}

function finishOnlineCallAnimation(key = '', force = false) {
  if (!force && key && state.online.callAnimation?.key !== key) return false;
  if (!state.online.callAnimation) return false;
  clearOnlineCallAnimation();
  const startedDiscard = startNextOnlineDiscard();
  if (!startedDiscard) {
    // The discard/call animation has already completed. Start the draw
    // gesture immediately so the newly drawn tile cannot sit in the hand
    // during a one-frame or multi-frame visual gap.
    state.online.drawAnimationNotBefore = 0;
    scheduleOnlineDrawReveal();
  }
  if (state.page === 'table' && state.game) render();
  return true;
}

function onlineDrawStateKey(game = state.game) {
  if (!game) return '';
  return JSON.stringify({
    turn: game.turn,
    phase: game.phase,
    drawn: game.drawn,
    drawnValue: game.drawnValue,
    drawnIndex: game.drawnIndex,
    drawCounts: game.drawCounts,
    hands: game.hands,
    melds: game.melds,
    rivers: game.rivers,
    riichi: game.riichi,
    furiten: game.furiten,
    permanentFuriten: game.permanentFuriten,
    passedRon: game.passedRon,
    pendingClaim: game.pendingClaim,
    lastDiscard: game.lastDiscard,
    selectedTile: state.selectedTile,
    fanPanelCollapsed: state.fanPanelCollapsed,
  });
}

function onlineDrawAnimationInfo(game = state.game) {
  if (!game) return null;
  const seat = Number(game.turn);
  if (!Number.isInteger(seat)
    || seat < 0
    || seat > 3
    || !game.drawn
    || !['human', 'ai', 'turn'].includes(String(game.phase || ''))
    || !Array.isArray(game.hands?.[seat])
    || !game.hands[seat].length) {
    return null;
  }
  const index = onlineDrawnIndex(game, seat);
  const tile = index >= 0 ? Number(game.hands[seat][index]) : null;
  if (!Number.isInteger(tile)) return null;
  const startedAt = String(game.startedAt || state.match?.startedAt || '');
  const counts = Array.from(
    { length: 4 },
    (_, countSeat) => Number(game.drawCounts?.[countSeat] || 0),
  );
  return {
    seat,
    index,
    tile,
    startedAt,
    counts,
    handLength: game.hands[seat].length,
    key: [
      startedAt,
      seat,
      counts[seat],
      index,
      game.drawnValue,
      game.hands[seat].length,
    ].join(':'),
  };
}

// A poll can deliver the next authoritative draw while the previous discard
// gesture is still draining from the visual queue. Keep that exact target
// hidden until its arm is allowed to start. This never delays server state.
function pendingOnlineDrawAnimation(game = state.game) {
  const info = onlineDrawAnimationInfo(game);
  if (!info
    || info.key === state.online.lastDrawAnimationKey
    || state.online.drawAnimationKey) {
    return null;
  }
  return info;
}

function onlineDrawnSlot(game = state.game, seat = 0) {
  const safeSeat = Number(seat);
  if (!game?.drawn
    || !Number.isInteger(safeSeat)
    || safeSeat < 0
    || safeSeat > 3
    || game.turn !== safeSeat
    || !Array.isArray(game.hands?.[safeSeat])) {
    return { index: -1, tile: null };
  }
  const hand = game.hands[safeSeat];
  // The authoritative state records the slot after sorting. This is the only
  // reliable way to distinguish the new copy when the hand already contains
  // the same tile value. Opponent projections hide drawnValue, but the index is
  // safe to expose and keeps every device's draw animation consistent.
  let index = Number.isInteger(game.drawnIndex)
    && game.drawnIndex >= 0
    && game.drawnIndex < hand.length
    ? game.drawnIndex
    : -1;
  // A projected snapshot can arrive after the authoritative hand has advanced.
  // Never let a stale slot displace a different tile into the separated draw
  // position. When the value is visible, the marked tile and the rendered tile
  // must be the same tile; duplicate values resolve to the newest copy exactly
  // as the server does.
  if (index >= 0 && Number.isInteger(game.drawnValue)
    && hand[index] !== game.drawnValue) {
    const recovered = hand.lastIndexOf(game.drawnValue);
    index = recovered >= 0 ? recovered : -1;
  }
  // Compatibility for rooms/snapshots created before drawnIndex existed.
  if (index < 0 && Number.isInteger(game.drawnValue)) {
    index = hand.lastIndexOf(game.drawnValue);
  }
  return {
    index,
    tile: index >= 0 && Number.isInteger(hand[index]) ? hand[index] : null,
  };
}

function onlineDrawnIndex(game = state.game, seat = 0) {
  return onlineDrawnSlot(game, seat).index;
}

function clearStableDrawHands() {
  state.online.drawBaseHands = [null, null, null, null];
  state.online.drawBaseRoundKey = '';
}

function captureStableDrawHands(previousGame, nextGame) {
  if (!nextGame) {
    clearStableDrawHands();
    return;
  }
  const roundKey = String(nextGame.startedAt || state.match?.startedAt || '');
  if (state.online.drawBaseRoundKey !== roundKey) {
    state.online.drawBaseHands = [null, null, null, null];
    state.online.drawBaseRoundKey = roundKey;
  }
  const seat = Number(nextGame.turn);
  if (!nextGame.drawn
    || !Number.isInteger(seat)
    || seat < 0
    || seat > 3
    || !Array.isArray(nextGame.hands?.[seat])) {
    state.online.drawBaseHands = [null, null, null, null];
    return;
  }
  const hand = nextGame.hands[seat];
  const drawnIndex = onlineDrawnIndex(nextGame, seat);
  if (drawnIndex < 0) return;
  const existing = state.online.drawBaseHands[seat];
  if (Array.isArray(existing) && existing.length === Math.max(0, hand.length - 1)) {
    return;
  }
  const previousHand = previousGame?.startedAt === nextGame.startedAt
    && Array.isArray(previousGame?.hands?.[seat])
    ? previousGame.hands[seat]
    : null;
  let baseHand = previousHand
    && previousHand.length === Math.max(0, hand.length - 1)
    && !(previousGame?.drawn && Number(previousGame.turn) === seat)
    ? [...previousHand]
    : null;
  if (!baseHand) {
    // Reconnect and missed-poll fallback: preserve authority order except for
    // the marked draw tile. The client still never invents a tile or moves the
    // draw into an existing hand slot.
    baseHand = hand.filter((_tile, index) => index !== drawnIndex);
  }
  state.online.drawBaseHands = [null, null, null, null];
  state.online.drawBaseHands[seat] = baseHand;
}

function displayOrderForDrawnHand(hand, drawnIndex, baseHand = null) {
  if (!Array.isArray(hand) || hand.length === 0) return [];
  const indices = Array.from({ length: hand.length }, (_, index) => index);
  const drawIndex = Number.isInteger(Number(drawnIndex))
    && Number(drawnIndex) >= 0
    && Number(drawnIndex) < hand.length
    ? Number(drawnIndex)
    : -1;
  if (drawIndex < 0) return indices;
  const remaining = new Set(indices.filter((index) => index !== drawIndex));
  const ordered = [];
  if (Array.isArray(baseHand)) {
    for (const tile of baseHand) {
      const match = [...remaining].find((index) => Number(hand[index]) === Number(tile));
      if (match === undefined) continue;
      ordered.push(match);
      remaining.delete(match);
    }
  }
  ordered.push(...remaining);
  ordered.push(drawIndex);
  return ordered;
}

function onlineHandDisplayOrder(seat, hand, drawnIndex = null) {
  const safeSeat = Number(seat);
  const source = Array.isArray(hand) ? hand : [];
  const explicitIndex = drawnIndex === null
    || drawnIndex === undefined
    || drawnIndex === ''
    ? Number.NaN
    : Number(drawnIndex);
  const index = Number.isInteger(explicitIndex)
    ? explicitIndex
    : onlineDrawnIndex(state.game, safeSeat);
  const baseHand = Number.isInteger(safeSeat)
    && safeSeat >= 0
    && safeSeat <= 3
    ? state.online.drawBaseHands[safeSeat]
    : null;
  return displayOrderForDrawnHand(source, index, baseHand);
}

function visibleDrawnIndexForSeat(seat = 0) {
  const safeSeat = Number(seat);
  if (state.online.drawAnimationKey
    && state.online.drawAnimationSeat === safeSeat
    && state.online.drawAnimationHandIndex >= 0) {
    return state.online.drawAnimationHandIndex;
  }
  return onlineDrawnIndex(state.game, safeSeat);
}

function prepareOnlineDrawAnimation() {
  if (state.replay
    || state.page !== 'table'
    || !state.game
    || state.openingDeal) {
    return false;
  }
  const info = onlineDrawAnimationInfo();
  if (!info) return false;
  if (!Array.isArray(state.online.lastDrawCounts)) {
    state.online.lastDrawCounts = [0, 0, 0, 0];
  }
  state.online.drawCountsStartedAt = info.startedAt;
  if (info.seat === 0 && autoWinDiscardEnabled()) {
    // Automated own-turn play intentionally skips the separate draw gesture
    // and proceeds directly to the automatic discard/win action.
    state.online.lastDrawAnimationKey = info.key;
    state.online.lastDrawCounts[0] = Number(state.game?.drawCounts?.[0] || 0);
    return false;
  }
  if (info.key === state.online.lastDrawAnimationKey
    || state.online.drawAnimationKey
    || state.online.discardAnimation
    || state.online.callAnimation
    || state.online.discardQueue.length
    || state.game.callAnnouncement
    || performance.now() + 2 < Number(state.online.drawAnimationNotBefore || 0)) {
    if (info.key !== state.online.lastDrawAnimationKey
      && !state.online.drawAnimationKey) {
      scheduleOnlineDrawPrepare(90);
    }
    return false;
  }
  const started = beginOnlineDrawAnimation(info.key);
  if (!started && info.key !== state.online.lastDrawAnimationKey) {
    scheduleOnlineDrawPrepare(90);
  }
  return started;
}

function scheduleOnlineDrawPrepare(delay = 90) {
  if (onlineDrawPrepareClock !== null) clearTimeout(onlineDrawPrepareClock);
  onlineDrawPrepareClock = setTimeout(() => {
    onlineDrawPrepareClock = null;
    if (!ONLINE_MODE
      || state.replay
      || state.page !== 'table'
      || !state.game
      || state.online.drawAnimationKey
      || state.online.discardAnimation
      || state.online.callAnimation
      || state.online.discardQueue.length
      || document.visibilityState !== 'visible') {
      return;
    }
    const info = onlineDrawAnimationInfo();
    if (!info || info.key === state.online.lastDrawAnimationKey) return;
    if (!prepareOnlineDrawAnimation() && state.page === 'table') render();
  }, delay);
}

function beginOnlineDrawAnimation(key) {
  if (!key || state.online.discardAnimation || state.online.callAnimation
    || state.online.drawAnimationKey) return false;
  const seat = Number(state.game?.turn);
  if (!Number.isInteger(seat) || seat < 0 || seat > 3) return false;
  const hand = Array.isArray(state.game?.hands?.[seat])
    ? [...state.game.hands[seat]]
    : [];
  // Opponent hands are projected as zero-filled arrays, so the server-derived
  // drawn slot can be missing while the hand length is still correct. Fall
  // back to the separated last tile instead of dropping the animation.
  const reportedDrawnIndex = onlineDrawnIndex(state.game, seat);
  const drawnIndex = reportedDrawnIndex >= 0
    ? reportedDrawnIndex
    : hand.length - 1;
  if (drawnIndex < 0 || !Number.isInteger(hand[drawnIndex])) return false;
  state.online.drawAnimationKey = key;
  state.online.drawAnimationStartedAt = performance.now();
  state.online.drawAnimationStateKey = onlineDrawStateKey();
  state.online.drawAnimationSeat = seat;
  state.online.drawAnimationHandIndex = drawnIndex;
  state.online.drawAnimationTile = hand[drawnIndex];
  state.online.drawAnimationHand = hand;
  state.online.drawRenderPending = false;
  state.online.lastDrawAnimationKey = key;
  state.online.lastDrawCounts[seat] = Number(
    state.game?.drawCounts?.[seat] || 0,
  );
  if (onlineDrawAnimationClock !== null) clearTimeout(onlineDrawAnimationClock);
  onlineDrawAnimationClock = setTimeout(() => {
    onlineDrawAnimationClock = null;
    if (state.online.drawAnimationKey !== key) return;
    clearOnlineDrawAnimation();
    if (state.page === 'table' && state.game) render();
    // Let the arrival frame paint before starting any queued riichi
    // tsumogiri. Otherwise a fast server transition can place the next river
    // tile while the draw hand is still approaching.
    setTimeout(() => {
      if (state.page !== 'table' || !state.game) return;
      const started = startNextOnlineDiscard();
      if (started) render();
      else scheduleOnlineDrawReveal();
    }, 32);
  }, ONLINE_DRAW_ANIMATION_MS);
  return true;
}

function finishOnlineDrawAnimation(key, force = false) {
  if (!force && key && state.online.drawAnimationKey !== key) return false;
  if (!state.online.drawAnimationKey) return false;
  clearOnlineDrawAnimation();
  if (state.page === 'table' && state.game) render();
  setTimeout(() => {
    if (state.online.callAnimation || state.online.discardAnimation) return;
    if (state.page !== 'table') return;
    if (startNextOnlineDiscard()) render();
    else scheduleOnlineDrawReveal();
  }, 32);
  return true;
}

function enforceOnlineDrawPresentationDeadline(now = performance.now()) {
  const key = state.online.drawAnimationKey;
  const startedAt = Number(state.online.drawAnimationStartedAt || 0);
  if (!key || !startedAt
    || now - startedAt <= ONLINE_DRAW_ANIMATION_MS + 240) {
    return false;
  }
  // The visual gesture is client-owned. If its primary timeout was lost while
  // the WebView was busy, release the board and make the drawn tile visible
  // from this independent clock instead of waiting for a screen tap or poll.
  return finishOnlineDrawAnimation(key, true);
}

function resetOnlineDiscardAnimation(game = state.game) {
  if (onlineDrawPrepareClock !== null) {
    clearTimeout(onlineDrawPrepareClock);
    onlineDrawPrepareClock = null;
  }
  if (onlineDiscardClock !== null) {
    clearTimeout(onlineDiscardClock);
    onlineDiscardClock = null;
  }
  if (onlineDrawRevealClock !== null) {
    clearTimeout(onlineDrawRevealClock);
    onlineDrawRevealClock = null;
  }
  clearOnlineDiscardWatchdog();
  clearOnlineCallAnimation();
  clearOnlineDrawAnimation();
  state.online.discardQueue = [];
  state.online.discardAnimation = null;
  state.online.discardAnimationStartedAt = 0;
  state.online.lastAnimationStartedKind = '';
  state.online.lastAnimationStartedKey = '';
  state.online.discardRenderPending = false;
  state.online.drawAnimationNotBefore = 0;
  state.online.discardPlayedKeys = new Set();
  state.online.discardRoundKey = game?.startedAt ? String(game.startedAt) : '';
  const latestSequence = latestDiscardSequence(game);
  state.online.discardSeenSeq = latestSequence;
  state.online.discardPlayedSeq = latestSequence;
}

function locateOnlineCallMeld(game, call) {
  const melds = game?.melds?.[Number(call?.seat)] || [];
  const explicitMeldIndex = call?.meldIndex === null
    || call?.meldIndex === undefined
    || call?.meldIndex === ''
    ? Number.NaN
    : Number(call.meldIndex);
  let meldIndex = Number.isInteger(explicitMeldIndex)
    && explicitMeldIndex >= 0
    && explicitMeldIndex < melds.length
    ? explicitMeldIndex
    : -1;
  if (meldIndex < 0) {
    for (let index = melds.length - 1; index >= 0; index -= 1) {
      if (melds[index]?.type === call?.kind) {
        meldIndex = index;
        break;
      }
    }
  }
  if (meldIndex < 0) {
    for (let index = melds.length - 1; index >= 0; index -= 1) {
      if ((melds[index]?.tiles || []).includes(Number(call?.tile))) {
        meldIndex = index;
        break;
      }
    }
  }
  if (meldIndex < 0) return null;
  const meld = melds[meldIndex];
  const tiles = Array.isArray(meld?.tiles) ? meld.tiles : [];
  const explicitTileIndex = call?.tileIndex === null
    || call?.tileIndex === undefined
    || call?.tileIndex === ''
    ? Number.NaN
    : Number(call.tileIndex);
  const tileIndex = Number.isInteger(explicitTileIndex)
    && explicitTileIndex >= 0
    && explicitTileIndex < tiles.length
    ? explicitTileIndex
    : call?.kind === 'kakan'
      ? Math.max(0, tiles.lastIndexOf(Number(call?.tile)))
      : Math.max(0, meldCalledIndex(meld));
  return { meldIndex, tileIndex };
}

function cancelTileVisualAnimations(game = state.game) {
  if (onlineDiscardClock !== null) {
    clearTimeout(onlineDiscardClock);
    onlineDiscardClock = null;
  }
  clearOnlineDiscardWatchdog();
  if (onlineDrawRevealClock !== null) {
    clearTimeout(onlineDrawRevealClock);
    onlineDrawRevealClock = null;
  }
  clearOnlineCallAnimation();
  clearOnlineDrawAnimation();
  state.online.discardQueue.length = 0;
  state.online.discardAnimation = null;
  state.online.discardAnimationStartedAt = 0;
  state.online.discardRenderPending = false;
  state.online.drawAnimationNotBefore = 0;
  state.online.discardSeenSeq = Math.max(
    state.online.discardSeenSeq,
    latestDiscardSequence(game),
  );
  state.online.discardPlayedSeq = Math.max(
    state.online.discardPlayedSeq,
    state.online.discardSeenSeq,
  );
}

function queueOnlineCallAnimation(previousGame, nextGame) {
  const call = nextGame?.callAnnouncement;
  if (!call?.id) return false;
  const key = `call:${call.id}`;
  if (state.online.callSeenId === String(call.id)) return false;
  state.online.callSeenId = String(call.id);
  if (!['chi', 'pon', 'kan', 'kakan', 'ankan'].includes(call.kind)) return false;
  if (!previousGame
    || previousGame.startedAt !== nextGame.startedAt
    || document.visibilityState !== 'visible') {
    return false;
  }
  // Call presentation is client-owned. The server deadline only controls the
  // claim window; it must not suppress a chi/pon/kan animation merely because
  // the snapshot reached this client later than another device.
  const seat = Number(call.seat);
  const tile = Number(call.tile);
  if (!Number.isInteger(seat) || seat < 0 || seat > 3
    || !Number.isInteger(tile) || tile < 0 || tile >= TILE_COUNT) {
    return false;
  }
  const target = locateOnlineCallMeld(nextGame, { ...call, seat, tile });
  if (!target) return false;
  cancelTileVisualAnimations(nextGame);
  clearOnlineCallAnimation();
  state.online.callAnimation = {
    key,
    kind: 'call',
    callKind: call.kind,
    seat,
    tile,
    meldIndex: target.meldIndex,
    tileIndex: target.tileIndex,
    index: 0,
  };
  state.online.callAnimationStartedAt = performance.now();
  onlineCallClock = setTimeout(() => {
    onlineCallClock = null;
    try {
      finishOnlineCallAnimation(key);
    } catch (error) {
      console.warn('[riichi] 鸣牌动画已跳过，使用服务端最终副露', error);
      clearOnlineCallAnimation();
      if (state.page === 'table' && state.game) render();
    }
  }, ONLINE_CALL_ANIMATION_MS);
  return true;
}

function scheduleOnlineDrawReveal() {
  if (onlineDrawRevealClock !== null) {
    clearTimeout(onlineDrawRevealClock);
    onlineDrawRevealClock = null;
  }
  const delay = Math.max(0, Number(state.online.drawAnimationNotBefore || 0)
    - performance.now());
  onlineDrawRevealClock = setTimeout(() => {
    onlineDrawRevealClock = null;
    if (state.online.discardAnimation
      || state.online.callAnimation
      || state.page !== 'table'
      || !state.game
      || performance.now() + 2 < Number(state.online.drawAnimationNotBefore || 0)) {
      return;
    }
    render();
  }, delay);
}

function clearOpeningDealAnimation() {
  if (openingDealClock !== null) {
    clearTimeout(openingDealClock);
    openingDealClock = null;
  }
  state.openingDeal = null;
}

function recoverClientVisualLock(game = state.game) {
  if (!ONLINE_MODE || !game || state.page !== 'table') return false;
  const recoveredDrawPresentation = enforceOnlineDrawPresentationDeadline();
  const ownHand = Array.isArray(game.hands?.[0]) ? game.hands[0] : [];
  const ownMelds = Array.isArray(game.melds?.[0]) ? game.melds[0] : [];
  const ownHandReady = game.turn === 0
    && game.phase === 'human'
    && ownHand.length + ownMelds.length * 3 === 14;
  const openingDealStale = Boolean(state.openingDeal?.startedAt)
    && Date.now() - Number(state.openingDeal.startedAt)
      > OPENING_DEAL_MS + 1600;
  let recovered = recoveredDrawPresentation;
  if (state.openingDeal && (ownHandReady || openingDealStale)) {
    clearOpeningDealAnimation();
    recovered = true;
  }
  const hasVisualAnimation = Boolean(
    state.online.drawAnimationKey
      || state.online.discardAnimation
      || state.online.callAnimation
      || state.online.discardQueue.length,
  );
  const now = performance.now();
  const drawAge = state.online.drawAnimationKey
    && state.online.drawAnimationStartedAt > 0
    ? now - Number(state.online.drawAnimationStartedAt)
    : Infinity;
  const discardAge = state.online.discardAnimation
    && state.online.discardAnimationStartedAt > 0
    ? now - Number(state.online.discardAnimationStartedAt)
    : Infinity;
  const callAge = state.online.callAnimation
    && state.online.callAnimationStartedAt > 0
    ? now - Number(state.online.callAnimationStartedAt)
    : Infinity;
  const liveDraw = drawAge <= ONLINE_DRAW_ANIMATION_MS + 240;
  const liveDiscard = discardAge
    <= onlineDiscardPresentationMs(state.online.discardAnimation) + 240;
  const liveCall = callAge <= ONLINE_CALL_ANIMATION_MS + 240;
  if (ownHandReady && hasVisualAnimation && !liveDraw && !liveDiscard && !liveCall) {
    // Only a visual gesture that has outlived its client-owned duration is a
    // stale lock. Polls during a healthy draw/discard must leave the renderer
    // and its animation clock untouched.
    cancelTileVisualAnimations(game);
    recovered = true;
  }
  return recovered;
}

function beginOpeningDealAnimation(game, match = state.match, room = state.room) {
  if (!game || !match || !room) return null;
  // Identify the round without startedAt: the server can resend the same
  // round with a refreshed timestamp, which used to restart the deal
  // animation (and its voice) in the middle of a hand.
  const id = `${room.canonicalId || room.id || 'room'}:${match.roundWind || 'E'}:${match.roundNumber || 1}:${match.honba || 0}`;
  if (state.openingDeal?.id === id) return state.openingDeal;
  const dealNow = Date.now();
  if (lastOpeningDealKey === id || dealNow - lastOpeningDealAt < 6000) return null;
  lastOpeningDealKey = id;
  lastOpeningDealAt = dealNow;
  clearOpeningDealAnimation();
  state.openingDeal = {
    id,
    dealer: Number.isInteger(match.dealer) ? match.dealer : 0,
    roundLabel: `${match.roundWind === 'E' ? '东' : match.roundWind === 'S' ? '南' : '西'}${match.roundNumber || 1}局 · ${match.honba || 0}本场`,
    startedAt: Date.now(),
  };
  openingDealClock = setTimeout(() => {
    openingDealClock = null;
    if (!state.openingDeal) return;
    state.openingDeal = null;
    if (state.page === 'table' && state.game
      && document.querySelector('[data-opening-deal]')) {
      render();
    }
  }, OPENING_DEAL_MS);
  return state.openingDeal;
}

function startNextOnlineDiscard() {
  if (state.online.callAnimation || state.online.discardAnimation
    || state.online.drawAnimationKey
    || !state.online.discardQueue.length
    || !state.game || state.page !== 'table') {
    return false;
  }
  const staleVisual = state.online.discardAnimationStartedAt > 0
    && performance.now() - state.online.discardAnimationStartedAt
      > onlineDiscardPresentationMs(state.online.discardAnimation) * 3;
  if (document.visibilityState !== 'visible'
    || state.online.discardQueue.length > ONLINE_FALLBACK_ANIMATION_LIMIT
    || staleVisual) {
    cancelTileVisualAnimations(state.game);
    if (state.page === 'table' && state.game) render();
    return false;
  }
  if (onlineDrawRevealClock !== null) {
    clearTimeout(onlineDrawRevealClock);
    onlineDrawRevealClock = null;
  }
  state.online.drawAnimationNotBefore = 0;
  const event = state.online.discardQueue.shift();
  state.online.discardPlayedKeys.add(event.key);
  state.online.discardAnimationStartedAt = performance.now();
  state.online.discardAnimation = event;
  state.online.lastAnimationStartedKind = event.kind || 'discard';
  state.online.lastAnimationStartedKey = String(event.key || '');
  if (event.kind === 'draw') {
    // A delayed snapshot may already contain the discard that followed this
    // draw. Reuse the normal draw presentation fields so the destination tile
    // stays hidden and every client still sees the hand carry the tile into
    // the separated slot before the discard begins.
    state.online.drawAnimationKey = event.key;
    state.online.drawAnimationStartedAt = performance.now();
    state.online.drawAnimationStateKey = onlineDrawStateKey();
    state.online.drawAnimationSeat = Number(event.seat);
    state.online.drawAnimationHandIndex = Number(event.index);
    state.online.drawAnimationTile = Number(event.tile);
    state.online.drawAnimationHand = Array.isArray(event.hand)
      ? [...event.hand]
      : Array.isArray(state.game?.hands?.[event.seat])
        ? [...state.game.hands[event.seat]]
        : [];
    state.online.lastDrawAnimationKey = event.key;
    state.online.drawRenderPending = false;
  } else {
    clearOnlineDrawAnimation();
  }
  if (!event.soundPlayed) playSound('discard');
  if (onlineDiscardClock !== null) clearTimeout(onlineDiscardClock);
  const presentationMs = onlineDiscardPresentationMs(event);
  clearOnlineDiscardWatchdog();
  onlineDiscardWatchdogClock = setTimeout(() => {
    onlineDiscardWatchdogClock = null;
    if (state.online.discardAnimation?.key !== event.key) return;
    // Presentation clocks are client-owned. If a renderer hiccup, throttled
    // frame, or stale DOM lock prevents the normal clock from committing the
    // authoritative state, reveal the board immediately rather than leaving
    // the player without a tile or without usable controls.
    cancelTileVisualAnimations(state.game);
    if (state.page === 'table' && state.game) render();
  }, presentationMs + 180);
  onlineDiscardClock = setTimeout(() => {
    onlineDiscardClock = null;
    clearOnlineDiscardWatchdog();
    if (state.online.discardAnimation?.key !== event.key) return;
    state.online.discardAnimation = null;
    state.online.discardAnimationStartedAt = 0;
    if (event.kind === 'draw') clearOnlineDrawAnimation();
    const startedNext = startNextOnlineDiscard();
    if (!startedNext) {
      // Begin the draw as soon as the discard gesture ends. The tile remains
      // hidden until the hand reaches its slot in beginOnlineDrawAnimation.
      state.online.drawAnimationNotBefore = 0;
      scheduleOnlineDrawReveal();
    }
    state.online.discardRenderPending = false;
    if (state.page === 'table' && state.game) render();
  }, presentationMs);
  return true;
}

function synthOnlineDrawEvent(previousGame, nextGame, discardEvent) {
  const seat = Number(discardEvent?.seat);
  const tile = Number(discardEvent?.tile);
  const hand = Array.isArray(nextGame?.hands?.[seat])
    ? [...nextGame.hands[seat]]
    : [];
  if (!Number.isInteger(seat) || seat < 0 || seat > 3
    || !Number.isInteger(tile) || !hand.length) {
    return null;
  }
  // currentGame.hands is already post-discard. Reconstruct only the visual
  // fourteen-tile frame so the source tile can travel from the screen edge to
  // the separated slot. This never writes back to the authoritative game.
  const visualHand = sortTiles([...hand, tile]);
  const index = visualHand.lastIndexOf(tile);
  if (index < 0) return null;
  const previousCount = Number(previousGame?.drawCounts?.[seat] || 0);
  const nextCount = Number(nextGame?.drawCounts?.[seat] || 0);
  return {
    seq: discardEvent.seq,
    kind: 'draw',
    seat,
    tile,
    index,
    hand: visualHand,
    drawCount: nextCount,
    key: `draw-fallback:${nextGame?.startedAt || ''}:${seat}:${previousCount}:${nextCount}:${discardEvent.seq}`,
    soundPlayed: true,
    fallback: true,
  };
}

function queueOnlineDiscardAnimations(previousGame, nextGame) {
  if (!nextGame) {
    resetOnlineDiscardAnimation(null);
    return false;
  }
  if (!previousGame || state.online.discardSeenSeq < 0
    || previousGame.startedAt !== nextGame.startedAt) {
    resetOnlineDiscardAnimation(nextGame);
    return false;
  }

  const seenKeys = new Set([
    state.online.discardAnimation?.key,
    ...state.online.discardQueue.map((event) => event.key),
  ].filter(Boolean));
  const log = Array.isArray(nextGame.discardLog) ? nextGame.discardLog : [];
  const alreadyPlayedThrough = Math.max(
    state.online.discardSeenSeq,
    state.online.discardPlayedSeq,
  );
  const newDiscards = log
    .filter((event) => Number.isInteger(event?.seq)
      && event.seq > alreadyPlayedThrough
      && Number.isInteger(event.seat)
      && Number.isInteger(event.tile))
    .sort((left, right) => left.seq - right.seq)
    .map((event) => ({
      seq: event.seq,
      seat: event.seat,
      tile: event.tile,
      index: Number.isInteger(event.index) ? event.index : null,
      riichi: Boolean(event.riichi),
      key: `seq:${event.seq}`,
    }));

  const previousDiscard = previousGame.lastDiscard;
  const nextDiscard = nextGame.lastDiscard;
  const lastDiscardChanged = nextDiscard && (
    !previousDiscard
    || previousDiscard.tile !== nextDiscard.tile
    || previousDiscard.seat !== nextDiscard.seat
  );
  if (!newDiscards.length && lastDiscardChanged && !state.pendingDiscard) {
    const fallbackSeq = latestDiscardSequence(nextGame) > -1
      ? latestDiscardSequence(nextGame)
      : state.online.discardSeenSeq + 1;
    newDiscards.push({
      seq: fallbackSeq,
      seat: nextDiscard.seat,
      tile: nextDiscard.tile,
      index: Math.max(0, (nextGame.rivers?.[nextDiscard.seat]?.length || 1) - 1),
      riichi: Boolean(nextGame.riichiDiscardIndices?.[nextDiscard.seat]
        === Math.max(0, (nextGame.rivers?.[nextDiscard.seat]?.length || 1) - 1)),
      key: `fallback:${fallbackSeq}:${nextDiscard.seat}:${nextDiscard.tile}`,
    });
  }

  const drawBudget = [0, 1, 2, 3].map((seat) => Math.max(
    0,
    Number(nextGame?.drawCounts?.[seat] || 0)
      - Number(previousGame?.drawCounts?.[seat] || 0),
  ));
  let events = [];
  for (const event of newDiscards) {
    const seat = Number(event.seat);
    if (Number.isInteger(seat) && drawBudget[seat] > 0) {
      const drawEvent = synthOnlineDrawEvent(previousGame, nextGame, event);
      if (drawEvent) events.push(drawEvent);
      drawBudget[seat] -= 1;
    }
    events.push(event);
  }

  events = events.filter((event) => !seenKeys.has(event.key)
    && !state.online.discardPlayedKeys.has(event.key)
    && !(state.pendingDiscard
      && event.seat === 0
      && event.tile === state.pendingDiscard.tile));
  if (state.pendingDiscard) {
    // The player's own tile is already animating locally. Any opponent event
    // discovered before the authoritative response is older than that action;
    // animating it now makes the upstream discard look like a replay. The board
    // state still advances because the sequence cursors below are updated.
    // Only the own seat is de-duplicated here: dropping every event also
    // swallowed the left and top opponents' draws whenever the player was
    // mid-discard, which is why those animations appeared intermittently.
    events = events.filter((event) => event.seat !== 0);
  }
  if (document.visibilityState !== 'visible') {
    cancelTileVisualAnimations(nextGame);
    return false;
  }
  if (state.online.discardQueue.length + events.length
    > ONLINE_FALLBACK_ANIMATION_LIMIT) {
    // Degrade to the most recent gestures instead of showing nothing. A short
    // burst of delayed bot turns must still produce draw and discard motion.
    events = [...state.online.discardQueue, ...events]
      .slice(-ONLINE_FALLBACK_ANIMATION_LIMIT);
    state.online.discardQueue.length = 0;
  }
  const newestSequence = Math.max(
    state.online.discardSeenSeq,
    latestDiscardSequence(nextGame),
    ...events.map((event) => event.seq),
  );
  state.online.discardSeenSeq = newestSequence;
  state.online.discardPlayedSeq = Math.max(
    state.online.discardPlayedSeq,
    ...events.map((event) => event.seq),
  );
  events.forEach((event) => state.online.discardPlayedKeys.add(event.key));
  state.online.discardQueue.push(...events);
  return events.length ? startNextOnlineDiscard() : false;
}

function onlineTableSurfaceSignature(snapshot) {
  if (!snapshot?.room || !snapshot?.game) return '';
  const players = (snapshot.room.players || []).map((player) => ({
    accountId: player.accountId,
    userId: player.userId,
    seat: player.seat,
    name: player.name,
    avatar: player.avatar,
    score: player.score,
    connected: player.connected,
    isBot: player.isBot,
    autoPlay: player.autoPlay,
    timeoutStreak: player.timeoutStreak,
  }));
  return JSON.stringify({
    room: {
      id: snapshot.room.id,
      canonicalId: snapshot.room.canonicalId,
      status: snapshot.room.status,
      settings: snapshot.room.settings,
      players,
    },
    match: snapshot.match,
    game: snapshot.game,
    overlay: snapshot.overlay,
  });
}

function applyOnlineSnapshot(snapshot, options = {}) {
  if (!snapshot?.room || !snapshot.version) return false;
  const previousGame = state.game;
  const previousRoundStartedAt = Number(previousGame?.startedAt || 0);
  const previousMatchEnded = Boolean(state.match?.ended);
  const previousVersion = state.online.version;
  const previousPage = state.page;
  const previousRoomKey = state.online.roomKey;
  const previousRoomStatus = state.room?.status;
  const previousMatchStartedAt = state.match?.startedAt || 0;
  const previousTableSurfaceSignature = state.online.tableSurfaceSignature || '';
  const nextVersion = Number(snapshot.version);
  if (!options.allowStale && Number.isFinite(previousVersion) && previousVersion >= 0
    && Number.isFinite(nextVersion) && nextVersion < previousVersion) {
    return false;
  }
  const hadDiscardAnimation = Boolean(state.online.discardAnimation);
  const hadCallAnimation = Boolean(state.online.callAnimation);
  const beganCallAnimation = snapshot.game
    ? queueOnlineCallAnimation(previousGame, snapshot.game)
    : false;
  const beganDiscardAnimation = snapshot.game
    ? queueOnlineDiscardAnimations(previousGame, snapshot.game)
    : false;
  if (snapshot.version !== previousVersion && previousGame && snapshot.game) {
    playOnlineTransitionSound(previousGame, snapshot.game, { beganCallAnimation });
  }
  state.online.loaded = true;
  state.online.lastError = '';
  if (snapshot.room.players?.[0]?.accountId) {
    // The server rotates the room projection so the viewer is always seat 0.
    state.online.accountId = String(snapshot.room.players[0].accountId);
  }
  state.online.version = snapshot.version;
  state.online.roomKey = snapshot.room.canonicalId || snapshot.room.id;
  state.online.canonicalId = snapshot.room.canonicalId || snapshot.room.id;
  state.online.joinCode = snapshot.room.joinCode || snapshot.room.id;
  subscribeOnlineRoom(state.online.canonicalId);
  localStorage.setItem(ONLINE_ROOM_KEY, state.online.roomKey);
  const joinCode = snapshot.room.joinCode || snapshot.room.id;
  captureStableDrawHands(previousGame, snapshot.game || null);
  state.room = snapshot.room;
  state.match = snapshot.match || null;
  state.game = snapshot.game || null;
  syncOnlineDecisionAnchor(previousGame, state.game);
  const beganWinOutcome = Boolean(
    state.game?.roundOutcome?.type === 'win'
      && previousGame?.roundOutcome?.type !== 'win',
  );
  if (beganWinOutcome) {
    const openedAt = Number(state.game.roundClose?.openedAt || 0);
    const elapsed = openedAt > 0
      ? Math.max(0, 2700 - Math.max(0, openedAt - onlineServerNow()))
      : 0;
    const animationMs = state.game.roundOutcome.winType === 'ron' ? 1100 : 920;
    const declarationName = state.game.roundOutcome.winType === 'ron' ? 'voice-ron' : 'voice-tsumo';
    const declarationAudio = state.online.winDeclarationAudio || null;
    state.online.winDeclarationAudio = null;
    // The declaration clip must finish before the fan readout starts, and the
    // pause that follows it matches the 报番→满贯 gap.
    const readoutDelayMs = declarationAudio
      ? Math.max(animationMs - elapsed + 60, winDeclarationGapMs(declarationAudio, declarationName))
      : animationMs - elapsed + 60;
    beginWinVoiceAnnouncement(state.game.roundOutcome, {
      initialDelay: Math.max(60, readoutDelayMs),
    });
  }
  // A live kan appends a new dora indicator on the server. Flag the new
  // indicator so the panel highlights it, the same way a local kan does.
  const previousDoraCount = Array.isArray(previousGame?.doraIndicators)
    ? previousGame.doraIndicators.length
    : 0;
  const nextDoraCount = Array.isArray(state.game?.doraIndicators)
    ? state.game.doraIndicators.length
    : 0;
  if (state.game && previousDoraCount > 0 && nextDoraCount > previousDoraCount) {
    const doraNonce = Date.now();
    state.game.doraFlash = { type: 'kan', index: nextDoraCount - 1, nonce: doraNonce };
    setTimeout(() => {
      if (state.game?.doraFlash?.nonce === doraNonce) {
        state.game.doraFlash = null;
        render();
      }
    }, 1600);
  }
  if (state.game?.decisionDeadline && state.game.decisionKind !== 'claim') {
    const publicDeadline = Number(state.game.decisionDeadline);
    if (Number.isFinite(publicDeadline) && publicDeadline > 0) {
      state.online.lastPublicDecisionDeadline = publicDeadline;
    }
  } else if (!state.game) {
    state.online.lastPublicDecisionDeadline = null;
  }
  const nextRoundStartedAt = Number(state.game?.startedAt || 0);
  const reachedRoundBoundary = Boolean(previousGame && state.game && (
    previousRoundStartedAt !== nextRoundStartedAt
    || state.game.phase === 'result'
    || state.match?.ended
  ));
  if (reachedRoundBoundary) {
    // Auto win / tsumogiri is a one-hand convenience. The server may deliver
    // the next round in the same polling response, so reset it from the
    // authoritative round boundary before rendering or queuing another action.
    resetAutoWinDiscardAfterRound();
  }
  if (previousRoomKey !== state.online.roomKey
    || Number(state.match?.startedAt || 0) !== Number(previousMatchStartedAt || 0)) {
    state.autoWinDiscard = autoWinDiscardPreference();
  }
  const serverOverlay = snapshot.overlay || null;
  const localOverlay = state.overlay;
  const waitingHost = state.room?.status === 'waiting' && state.room?.isHost;
  const keepRoomDialog = waitingHost && localOverlay?.roomId === state.room.canonicalId && (
    (localOverlay.type === 'room-bot-picker' && (localOverlay.seat === null
      ? state.room.playerCount < 4 : !state.room.seatSlots?.[localOverlay.seat]))
    || (localOverlay.type === 'room-kick' && state.room.players.some((player) => player.id === localOverlay.playerId))
  );
  if (keepRoomDialog || (localOverlay?.type === 'player' && (!localOverlay.playerId
    || state.room?.players?.some((player) => player.id === localOverlay.playerId)))
    || localOverlay?.type === 'profile' || localOverlay?.type === 'leaderboard-profile') {
    // Room polling must not dismiss a dialog the user is actively reading.
    state.overlay = localOverlay;
    state.online.pendingServerOverlay = serverOverlay;
  } else if (serverOverlay) {
    state.overlay = serverOverlay;
    state.online.pendingServerOverlay = null;
  } else {
    state.overlay = null;
    state.online.pendingServerOverlay = null;
  }
  if (state.resultInspect) {
    const inspectable = state.overlay?.type === 'round' || state.overlay?.type === 'match';
    const roundChanged = Boolean(previousGame && state.game
      && previousGame.startedAt !== state.game.startedAt);
    if (!inspectable || roundChanged || !state.game) state.resultInspect = null;
  }
  if (options.clearPendingDiscard) state.pendingDiscard = null;
  state.chat = Array.isArray(snapshot.room.chat) && snapshot.room.chat.length
    ? snapshot.room.chat
    : state.chat;
  const history = Array.isArray(snapshot.history) ? snapshot.history.map((record) => ({
    ...record,
    roomId: joinCode,
    canonicalRoomId: snapshot.room.canonicalId,
  })) : [];
  if (history.length) {
    const byKey = new Map(state.history.map((record) => [record.recordKey || `${record.roomId}-${record.createdAt}`, record]));
    history.forEach((record) => byKey.set(record.recordKey || `${record.roomId}-${record.createdAt}`, record));
    state.history = [...byKey.values()]
      .sort((left, right) => Number(right.updatedAt || 0) - Number(left.updatedAt || 0))
      .slice(0, 60);
    saveHistory();
  }
  state.resumeSession = {
    room: state.room,
    match: state.match,
    game: state.game,
    overlay: state.overlay,
  };
  const matchSettlementChanged = previousMatchEnded !== Boolean(state.match?.ended);
  const settlementKey = snapshot.overlay?.type === 'match'
    ? String(snapshot.overlay.matchClose?.token
      || `${state.online.roomKey}:${state.match?.endedAt || state.online.version}`)
    : '';
  if (matchSettlementChanged
    || (settlementKey && settlementKey !== state.online.settlementRefreshKey)) {
    // Profile and daily leaderboard are written by the same server
    // transaction. Retry both reads after the terminal settlement so a request
    // that started just before that write cannot leave a stale lobby board.
    scheduleSettlementServicesRefresh(settlementKey
      || `${state.online.roomKey}:${state.match?.endedAt || state.online.version}`);
  }
  if (state.online.detachedFromRoom) {
    state.page = 'lobby';
    state.tab = 'lobby';
  } else {
    state.page = state.game && state.room?.status !== 'waiting' ? 'table' : 'room';
    state.tab = 'room';
  }
  const incomingWinOutcome = state.overlay?.type === 'round' ? state.overlay.outcome : null;
  if (incomingWinOutcome?.type === 'win') {
    // Fallback for reconnects: normally the readout is started as soon as the
    // win state arrives, aligned to the client-side winning-hand animation.
    beginWinVoiceAnnouncement(incomingWinOutcome, { initialDelay: 80 });
  }
  const beganOpeningDeal = Boolean(snapshot.game && (
    (options.openingDeal && !previousGame)
    ||
    (previousRoomStatus === 'waiting' && state.room?.status === 'playing')
    || (previousGame && snapshot.game.startedAt !== previousGame.startedAt)
  ));
  if (beganOpeningDeal) {
    state.centerInfoOpen = false;
    beginOpeningDealAnimation(snapshot.game, state.match, state.room);
  }
  // The server snapshot is authoritative. If a background tab, dropped RAF,
  // or a failed 3D transition leaves a visual animation active after the
  // server has already handed the turn to this client, release the visual
  // lock immediately so the real hand is visible and playable.
  const recoveredVisualLock = recoverClientVisualLock(state.game);
  const ownHandChanged = Boolean(previousGame && state.game
    && JSON.stringify(previousGame.hands?.[0]) !== JSON.stringify(state.game.hands?.[0]));
  const humanDecisionEnded = Boolean(previousGame
    && previousGame.turn === 0
    && previousGame.phase === 'human'
    && !(state.game?.turn === 0 && state.game?.phase === 'human'));
  if (state.hintAdvice && snapshot.version !== previousVersion
    && (ownHandChanged || humanDecisionEnded)) {
    state.hintAdvice = null;
  }
  if (state.riichiConfirm
    && (ownHandChanged || humanDecisionEnded
      || state.game?.turn !== 0 || state.game?.phase !== 'human')) {
    state.riichiConfirm = null;
  }
  if (options.resetSelection !== false
    && (snapshot.version !== previousVersion || !state.game)
    && (ownHandChanged || humanDecisionEnded
      || state.game?.turn !== 0
      || state.game?.phase !== 'human')) {
    state.selectedTile = null;
  }
  const nextTableSurfaceSignature = state.page === 'table'
    ? onlineTableSurfaceSignature(snapshot)
    : '';
  state.online.tableSurfaceSignature = nextTableSurfaceSignature;
  const tableSurfaceChanged = state.page !== 'table'
    || nextTableSurfaceSignature !== previousTableSurfaceSignature;
  const shouldRender = options.force
    || (snapshot.version !== previousVersion && tableSurfaceChanged)
    || previousPage !== state.page
    || previousRoomKey !== state.online.roomKey
    || recoveredVisualLock;
  if (shouldRender) {
    const deferForDiscardAnimation = (hadDiscardAnimation || hadCallAnimation)
      && !beganDiscardAnimation
      && !beganCallAnimation
      && Boolean(state.online.discardAnimation || state.online.callAnimation);
    if (deferForDiscardAnimation) {
      state.online.discardRenderPending = true;
    } else {
      if (decisionClock !== null) {
        clearInterval(decisionClock);
        decisionClock = null;
      }
      state.drawer = state.drawer || null;
      render();
      if (state.game?.decisionDeadline || state.game?.roundClose?.deadline
        || Number(state.overlay?.autoReturnAt || 0)) {
        decisionClock = setInterval(() => {
          updateDecisionTimerUi();
          updateResultCloseUi();
          updateAutoReturnUi();
          updateMatchCloseUi();
        }, 250);
      }
    }
  }
  return shouldRender;
}

function playOnlineTransitionSound(previousGame, nextGame, options = {}) {
  if (!previousGame || !nextGame
    || previousGame.startedAt !== nextGame.startedAt
    || !state.soundEnabled) return;

  const previousOutcome = previousGame.roundOutcome;
  const nextOutcome = nextGame.roundOutcome;
  if (!previousOutcome && nextOutcome?.type === 'win') {
    playSound(nextOutcome.winType === 'ron' ? 'ron' : 'win');
    // Remember the declaration clip so the fan readout can start only after
    // it has finished plus the standard readout gap.
    state.online.winDeclarationAudio = playSound(
      nextOutcome.winType === 'ron' ? 'voice-ron' : 'voice-tsumo',
    );
    return;
  }
  if (!previousOutcome && nextOutcome?.type === 'draw') {
    playSound('ryuukyoku');
    playSound('voice-ryuukyoku');
    const tenpai = Array.isArray(nextOutcome.tenpai) ? nextOutcome.tenpai : [];
    if (tenpai.some(Boolean)) setTimeout(() => playSound('voice-tenpai'), 650);
    if (tenpai.some((value) => !value)) setTimeout(() => playSound('voice-noten'), 1100);
    return;
  }

  const previousCallId = previousGame.callAnnouncement?.id || '';
  const nextCall = nextGame.callAnnouncement;
  if (nextCall?.id && nextCall.id !== previousCallId) {
    if (!options.beganCallAnimation) return;
    if (['kan', 'kakan', 'ankan'].includes(nextCall.kind)) {
      playSound('kan');
      playSound('voice-kan');
    } else {
      playSound('call');
      playSound(nextCall.kind === 'chi' ? 'voice-chi' : 'voice-pon');
    }
    return;
  }

  const declaredRiichi = nextGame.riichi?.some((value, seat) => (
    value && !previousGame.riichi?.[seat]
  ));
  if (declaredRiichi) {
    playSound('riichi');
    playSound('voice-riichi');
  }
}

async function onlineMutate(action, payload = {}, options = {}) {
  if (state.online.sessionLost || !state.online.canonicalId || state.online.busy) return null;
  state.online.busy = true;
  const busyLabel = isOnlineInstantAction(action, payload)
    ? ''
    : options.busyLabel ?? onlineMutateLabel(action, payload);
  const busyButton = options.button || null;
  const busyToken = busyLabel ? beginOnlineAction(busyLabel, busyButton) : 0;
  try {
    const snapshot = await onlineRequest(
      `/api/v1/rooms/${encodeURIComponent(state.online.canonicalId)}/${action}`,
      { method: 'POST', body: payload },
    );
    state.online.roomEtag = '';
    if (snapshot?.room) applyOnlineSnapshot(snapshot, { force: true, ...options });
    return snapshot;
  } catch (error) {
    if (isOnlineSessionFailure(error)) return null;
    if (error.status === 404 || error.code === 'ROOM_KICKED' || error.code === 'NOT_IN_ROOM') {
      clearOnlineRoom();
    }
    showToast(onlineErrorMessage(error, '联机操作失败。'));
    return null;
  } finally {
    endOnlineAction(busyToken, busyButton);
    state.online.busy = false;
    if (state.online.pendingContinueRoom) {
      state.online.pendingContinueRoom = false;
      queueMicrotask(() => {
        if (!state.online.busy
          && state.overlay?.type === 'match'
          && !state.online.sessionLost) {
          continueRoomFromSettlement();
        }
      });
    }
    if (state.online.pendingContinueRound) {
      state.online.pendingContinueRound = false;
      queueMicrotask(() => {
        if (!state.online.busy
          && state.overlay?.type === 'round'
          && !state.online.sessionLost) {
          continueFromRound();
        }
      });
    }
  }
}

async function onlineCreateRoom(button = null) {
  if (state.online.sessionLost) {
    showToast('登录状态已失效，请重新进入客户端。');
    return;
  }
  if (state.online.busy) {
    showToast('正在同步其他操作，请稍候。');
    return;
  }
  state.online.busy = true;
  const busyToken = beginOnlineAction('正在创建房间…', button);
  try {
    const snapshot = await onlineRequest('/api/v1/rooms', {
      method: 'POST',
      body: {
        name: onlineIdentity().name,
        settings: { fanLock: false, minHan: 2, agariYame: true, goldenFinger: false },
      },
    });
    state.online.roomEtag = '';
    applyOnlineSnapshot(snapshot, { force: true });
  } catch (error) {
    if (!isOnlineSessionFailure(error)) {
      showToast(onlineErrorMessage(error, '创建联机房间失败。'));
    }
  } finally {
    endOnlineAction(busyToken, button);
    state.online.busy = false;
  }
}

async function startCompanionMatch(button = null) {
  if (!ONLINE_MODE) {
    showToast('AIOA 陪练仅在联机模式可用。');
    return null;
  }
  if (state.online.sessionLost) {
    showToast('登录状态已失效，请重新进入客户端。');
    return null;
  }
  if (state.online.busy) {
    showToast('正在同步其他操作，请稍候。');
    return null;
  }
  state.online.busy = true;
  const busyToken = beginOnlineAction('正在让 AIOA 入座…', button);
  try {
    const snapshot = await onlineRequest('/api/v1/companion/match', {
      method: 'POST',
      body: {},
    });
    state.online.roomEtag = '';
    applyOnlineSnapshot(snapshot, { force: true, openingDeal: true });
    showToast('AIOA 已按真人席位入座，本桌为 AIOA、你和两个人机。');
    return snapshot;
  } catch (error) {
    if (!isOnlineSessionFailure(error)) {
      showToast(onlineErrorMessage(error, 'AIOA 陪练开局失败。'));
    }
    return null;
  } finally {
    endOnlineAction(busyToken, button);
    state.online.busy = false;
  }
}

async function onlineJoinRoom(code, button = null) {
  if (state.online.sessionLost || state.online.busy) return null;
  const normalizedCode = String(code || '').trim();
  if (['机器人半庄', 'bot-exhibition'].includes(normalizedCode.toLowerCase())) {
    return openBotSpectator('bot-exhibition', button);
  }
  if (!/^\d{6}$/.test(normalizedCode)) {
    showToast('请输入正确的 6 位数字房间号。');
    return null;
  }
  state.online.busy = true;
  const busyToken = beginOnlineAction('正在加入房间…', button);
  try {
    const snapshot = await onlineRequest('/api/v1/rooms/join', {
      method: 'POST',
      body: { code: normalizedCode, name: onlineIdentity().name },
    });
    state.online.roomEtag = '';
    applyOnlineSnapshot(snapshot, { force: true });
    return snapshot;
  } catch (error) {
    if (!isOnlineSessionFailure(error)) {
      showToast(onlineErrorMessage(error, '加入联机房间失败。'));
    }
    return null;
  } finally {
    endOnlineAction(busyToken, button);
    state.online.busy = false;
  }
}

async function onlineRefresh(options = {}) {
  if (state.online.sessionLost || !state.online.canonicalId) return false;
  if (onlineRefreshPromise) return onlineRefreshPromise;
  onlineRefreshPromise = performOnlineRefresh(options);
  try {
    return await onlineRefreshPromise;
  } finally {
    onlineRefreshPromise = null;
  }
}

async function performOnlineRefresh(options = {}) {
  // An optimistic discard is already on the table. Do not let an in-flight
  // poll replace it with a snapshot taken before the server applied it.
  if (state.pendingDiscard) return false;
  try {
    const snapshot = await onlineRequest(
      `/api/v1/rooms/${encodeURIComponent(state.online.canonicalId)}/state`,
    );
    if (snapshot?.notModified) return false;
    return applyOnlineSnapshot(snapshot, options);
  } catch (error) {
    if (isOnlineSessionFailure(error)) return false;
    if (error.code === 'ROOM_KICKED' || error.code === 'NOT_IN_ROOM') {
      clearOnlineRoom();
      showToast(onlineErrorMessage(error));
    } else if (error.status === 404) {
      clearOnlineRoom();
      showToast('房间已结束或销毁。');
    } else if (!state.online.lastError || error.message !== state.online.lastError) {
      state.online.lastError = error.message;
      showToast(`联机同步中断：${error.message}`);
    }
    return false;
  }
}

async function validateOnlineSession() {
  try {
    const me = await onlineRequest('/api/v1/me');
    if (me?.activeRoom?.room) {
      if (!state.online.canonicalId) {
        applyOnlineSnapshot(me.activeRoom, { force: true, openingDeal: true });
      }
    } else if (!state.online.busy
      && !state.online.leaving
      && (state.room
        || state.resumeSession?.room
        || state.online.canonicalId
        || state.online.roomKey)) {
      // A successful account lookup is authoritative: if it reports no active
      // room, a previous client-side handle is stale. Remove both the room view
      // and the lobby's "return to room" entry instead of advertising an action
      // that can only fail when clicked.
      clearOnlineRoom();
    }
    return true;
  } catch (error) {
    return !isOnlineSessionFailure(error);
  }
}

function clearOnlineRoom() {
  stopMatchmakingPoll();
  resetOnlineDiscardAnimation(null);
  clearStableDrawHands();
  clearOpeningDealAnimation();
  state.online.roomKey = '';
  state.online.canonicalId = '';
  state.online.joinCode = '';
  state.online.version = -1;
  state.online.roomEtag = '';
  state.online.lastPollAt = 0;
  state.online.detachedFromRoom = false;
  state.online.pendingServerOverlay = null;
  state.online.decisionAnchor = null;
  localStorage.removeItem(ONLINE_ROOM_KEY);
  state.resumeSession = null;
  state.room = null;
  state.match = null;
  state.game = null;
  state.hintAdvice = null;
  state.selectedTile = null;
  state.overlay = null;
  state.page = 'lobby';
  state.tab = 'lobby';
  render();
  queueMicrotask(() => loadOnlineServices({ force: true }));
}

function startOnlinePolling() {
  if (state.online.poll) clearInterval(state.online.poll);
  if (state.online.sessionLost) {
    state.online.poll = null;
    return;
  }
  state.online.poll = setInterval(() => {
    if (state.online.sessionLost
      || document.visibilityState !== 'visible'
      || state.online.busy) return;
    const activeMatch = state.room?.status === 'playing'
      && !state.match?.ended
      && Boolean(state.game);
    const coarsePointer = window.matchMedia?.('(pointer: coarse)')?.matches || false;
    const activeInterval = coarsePointer
      ? ONLINE_COARSE_POLL_INTERVAL_MS
      : ONLINE_POLL_INTERVAL_MS;
    // When the websocket is live it already pushes every authoritative
    // snapshot. Polling that often on top of it saturates slow mobile links and
    // makes player actions queue for tens of seconds, so keep HTTP only as a
    // slow safety net in that case.
    const interval = state.online.wsReady
      ? (activeMatch ? 5000 : 8000)
      : (activeMatch ? activeInterval : ONLINE_IDLE_POLL_INTERVAL_MS);
    if (Date.now() - state.online.lastPollAt < interval) return;
    state.online.lastPollAt = Date.now();
    if (state.online.canonicalId) onlineRefresh();
    else validateOnlineSession();
  }, ONLINE_POLL_TICK_MS);
}

async function bootstrapOnline() {
  const assetsReady = preloadClientAssets();
  if (REQUESTED_BOT_SPECTATOR) {
    setBootStatus('正在加载机器人半庄…');
    render();
    await openBotSpectator(BOT_EXHIBITION_ROOM, null, APP_QUERY.get('match') || 1, APP_QUERY.get('round'));
    await assetsReady;
    await prewarmPageStructures();
    markBootReady();
    return;
  }
  setBootStatus('正在同步个人资料与房间状态…');
  // A complete page load is a new login. The server atomically replaces the
  // previous device token before any profile, room, or matchmaking request is
  // allowed to reach the authoritative game state.
  await openOnlineSession();
  startOnlinePolling();
  // Profile, leaderboard and social reads do not decide which board to show.
  // Start them alongside room recovery instead of making the user wait for a
  // second serialized API round trip before the first screen is usable.
  const servicesReady = loadOnlineServices({ force: true });
  let restoredActiveRoom = false;
  if (REQUESTED_ROOM_CODE) {
    if (!/^\d{6}$/.test(REQUESTED_ROOM_CODE)) {
      showToast('邀请链接中的房间号格式无效，请向房主重新获取链接。');
    } else {
      setBootStatus(`正在通过邀请进入房间 ${REQUESTED_ROOM_CODE}…`);
      const invited = await onlineJoinRoom(REQUESTED_ROOM_CODE);
      restoredActiveRoom = Boolean(invited?.room);
    }
  }
  if (!restoredActiveRoom && state.online.roomKey) {
    const savedRoomKey = state.online.roomKey;
    // Keep the resumable room address available while bootstrap is in flight.
    // A transient failure before the first snapshot must not disable polling,
    // otherwise the client can no longer reach a room that still exists on the
    // authoritative server.
    state.online.canonicalId = savedRoomKey;
    setBootStatus('正在恢复上次使用的牌桌…');
    try {
      const snapshot = await onlineRequest(
        `/api/v1/rooms/${encodeURIComponent(savedRoomKey)}/state`,
      );
      applyOnlineSnapshot(snapshot, { force: true });
      restoredActiveRoom = true;
    } catch (error) {
      if (isOnlineSessionFailure(error)) throw error;
      if (error.status === 404) {
        clearOnlineRoom();
      } else {
        // Preserve the room handle for automatic recovery. Polling retries this
        // same canonical room as soon as the network becomes available again.
        state.online.roomKey = savedRoomKey;
        state.online.canonicalId = savedRoomKey;
        state.online.lastError = error.message || '网络连接暂时中断';
        showToast('网络暂时中断，已保留当前房间并自动重连。');
      }
    }
  }
  if (!restoredActiveRoom) {
    // localStorage is device-local. The platform identity is shared across
    // devices, so discover an already-playing room on a fresh browser before
    // falling back to matchmaking.
    setBootStatus('正在检查其它设备上的进行中牌局…');
    try {
      const me = await onlineRequest('/api/v1/me');
      if (me?.activeRoom?.room) {
        applyOnlineSnapshot(me.activeRoom, { force: true, openingDeal: true });
        restoredActiveRoom = true;
      }
    } catch (error) {
      if (isOnlineSessionFailure(error)) throw error;
      // Identity or network failures are handled by the normal matchmaking
      // fallback below; this discovery is an optional recovery path.
    }
  }
  if (!restoredActiveRoom) {
    setBootStatus('正在连接匹配服务…');
    try {
      const matchmaking = await onlineRequest('/api/v1/matchmaking');
      if (matchmaking?.snapshot?.room) {
        applyOnlineSnapshot(matchmaking.snapshot, { force: true });
      } else {
        state.online.matchmaking = matchmaking.queued ? matchmaking : null;
        if (matchmaking.queued) startMatchmakingPoll();
      }
    } catch (error) {
      if (isOnlineSessionFailure(error)) throw error;
      state.online.matchmaking = null;
    }
  }
  // Keep the boot screen over the first paint until the signed-in profile has
  // landed. The old bootstrap painted a stale local identity and only refreshed
  // it when the ranking screen forced another render.
  await servicesReady;
  await assetsReady;
  await prewarmPageStructures();
  render();
  markBootReady();
}

function saveActiveSession() {
  if (ONLINE_MODE) return;
  if (!state.room) return;
  // Keep the resumable session independent from the live objects. Otherwise
  // clearing a resumed decision clock mutates the snapshot's game object too,
  // erasing its absolute deadline before it can be restored.
  const snapshot = JSON.parse(JSON.stringify({
    version: 1,
    savedAt: Date.now(),
    room: state.room,
    match: state.match,
    game: state.game,
    overlay: state.overlay,
    selectedTile: state.selectedTile,
  }));
  state.resumeSession = snapshot;
  safeWrite(ACTIVE_SESSION_KEY, snapshot);
}

function clearActiveSession() {
  state.resumeSession = null;
  safeRemove(ACTIVE_SESSION_KEY);
}

function currentPlayer() {
  const profile = clientProfile();
  return state.room?.players?.[0] || {
    name: profile.displayName,
    score: 25000,
    isBot: false,
    avatar: profile.avatar,
  };
}

function playerSeatValue(player, fallback = 0) {
  if (player?.seat === null || player?.seat === undefined || player?.seat === '') {
    return fallback;
  }
  const seat = Number(player.seat);
  return Number.isInteger(seat) && seat >= 0 && seat <= 3 ? seat : fallback;
}

function playersOrderedBySeat(players, { recordFormat = false } = {}) {
  return (Array.isArray(players) ? players : [])
    .map((player, index) => {
      const seat = playerSeatValue(player, index);
      if (recordFormat) {
        return {
          seat,
          name: player?.name || `玩家${seat + 1}`,
          isBot: Boolean(player?.isBot),
          avatar: player?.avatar,
        };
      }
      return { ...player, seat };
    })
    .sort((left, right) => left.seat - right.seat);
}

function currentRecord() {
  if (!state.room?.id) return null;
  if (state.room.recordKey) {
    return state.history.find((record) => record.recordKey === state.room.recordKey) || null;
  }
  return state.history.find((record) => record.roomId === state.room.id) || null;
}

function saveHistory() {
  safeWrite(HISTORY_KEY, state.history);
}

function removeCurrentRoomRecord() {
  if (!state.room?.id) return;
  state.history = state.room.recordKey
    ? state.history.filter((record) => record.recordKey !== state.room.recordKey)
    : state.history.filter((record) => record.roomId !== state.room.id);
  saveHistory();
}

function recordEvent(type, detail) {
  const record = currentRecord();
  if (!record) return;
  record.updatedAt = Date.now();
  record.events = record.events || [];
  record.events.push({ at: nowText(), type, detail });
  record.events = record.events.slice(-MAX_ROUND_EVENTS);
  saveHistory();
}

function rankScores(scores) {
  const sorted = scores.map((score, seat) => ({ seat, score })).sort((a, b) => b.score - a.score);
  let rank = 0;
  let previous = null;
  return sorted.map((entry, index) => {
    if (previous === null || entry.score !== previous) rank = index + 1;
    previous = entry.score;
    return { ...entry, rank };
  });
}

function finalWinners(record) {
  if (!record?.completed || !record.finalScores) return [];
  const sorted = rankScores(record.finalScores);
  const topRank = sorted[0]?.rank;
  return sorted.filter((entry) => entry.rank === topRank).map((entry) => record.players?.[entry.seat]?.name || '');
}

function statsFor(player) {
  const completed = state.history.filter((record) => record.completed
    && !record.nonRanked && record.ranked !== false
    && record.players?.some((entry) => entry.name === player.name));
  const wins = completed.filter((record) => finalWinners(record).includes(player.name)).length;
  const careerMatches = Math.max(0, Number(player?.career?.rankedMatches) || 0);
  const careerRate = Math.min(1, Math.max(0, Number(player?.career?.firstRate) || 0));
  const careerWins = Math.round(careerMatches * careerRate);
  const matches = Math.max(
    completed.length + Number(player.baseMatches || 0),
    careerMatches,
  );
  const totalWins = Math.max(wins + Number(player.baseWins || 0), careerWins);
  return {
    matches,
    wins: totalWins,
    rate: matches ? (totalWins / matches) * 100 : 0,
  };
}

function completedCareerStats() {
  const historyStats = statsFor(currentPlayer());
  if (!ONLINE_MODE || !state.career) return historyStats;
  const completedRecords = state.history.filter((record) => record.completed
    && !record.nonRanked && record.ranked !== false);
  const rankedMatches = Math.max(0, Number(state.career.rankedMatches) || 0);
  const firstRate = Math.min(1, Math.max(0, Number(state.career.firstRate) || 0));
  const rankedWins = Math.round(rankedMatches * firstRate);
  // The server profile is the durable aggregate. A temporarily unavailable
  // record list must not make a player's completed games look like zero.
  const matches = Math.max(historyStats.matches, completedRecords.length, rankedMatches);
  const wins = Math.max(historyStats.wins, rankedWins);
  return {
    matches,
    wins,
    rate: matches ? (wins / matches) * 100 : 0,
  };
}

function roomWindForSeat(seat) {
  if (!state.match) return seat;
  return (seat - state.match.dealer + 4) % 4;
}

function roundLabel() {
  if (!state.match) return '未开局';
  const wind = state.match.roundWind === 'E' ? '东' : state.match.roundWind === 'S' ? '南' : '西';
  return `${wind}${state.match.roundNumber}局 · ${state.match.honba}本场`;
}

function roundSnapshot() {
  if (!state.match || !state.room) return null;
  return {
    wind: state.match.roundWind,
    roundNumber: state.match.roundNumber,
    honba: state.match.honba,
    dealerSeat: state.match.dealer,
    dealer: state.room.players[state.match.dealer]?.name || '',
  };
}

function doraTileValues(indicators = []) {
  return (indicators || []).filter(Number.isInteger).map((indicator) => {
    if (indicator < 27) {
      const start = Math.floor(indicator / 9) * 9;
      return start + ((indicator - start + 1) % 9);
    }
    if (indicator <= 30) return 27 + ((indicator - 27 + 1) % 4);
    return 31 + ((indicator - 31 + 1) % 3);
  });
}

function totalDora(hand, indicators) {
  const doraTiles = doraTileValues(indicators);
  return hand.reduce((sum, tile) => sum + doraTiles.filter((dora) => dora === tile).length, 0);
}

function isNamedYakuman(result) {
  return Boolean(result?.yaku?.some((item) => Number(item.han || 0) >= 13));
}

function resultWithDora(result, hand, indicators, melds = [], winType = 'ron', seat = 0, context = {}) {
  if (!result) return result;
  if (isNamedYakuman(result)) {
    // Named yakuman are complete tiers. Dora may only lift a regular hand into
    // a counted yakuman, never increase an existing named yakuman.
    const yaku = result.yaku.filter((item) => !['宝牌', '里宝牌'].includes(item.name));
    const han = yaku.reduce((sum, item) => sum + Number(item.han || 0), 0);
    return {
      ...result,
      yaku,
      yakuNames: yaku.map((item) => item.name),
      han,
      dora: 0,
      uraDora: 0,
      points: result.valid ? scoreHand(han, result.fu, {
        dealer: seat === state.match?.dealer,
        winType,
        honba: state.match?.honba || 0,
        ...context,
      }) : null,
    };
  }
  const allTiles = [...hand, ...melds.flatMap((meld) => meld.tiles || [])];
  const dora = totalDora(allTiles, indicators);
  const yaku = [...result.yaku];
  if (dora) yaku.push({ name: '宝牌', han: dora, hanText: `${dora}番` });
  yaku.sort((a, b) => Number(b.han || 0) - Number(a.han || 0));
  const han = Number(result.han || 0) + dora;
  return {
    ...result,
    yaku,
    yakuNames: yaku.map((item) => item.name),
    han,
    dora,
    points: result.valid ? scoreHand(han, result.fu, {
      dealer: seat === state.match?.dealer,
      winType,
      honba: state.match?.honba || 0,
      ...context,
    }) : null,
  };
}

function resultWithUraDora(result, winner, winType, extra = {}, options = {}) {
  if (!result?.valid || !state.game) return result;
  if (!state.game.riichi[winner] && !state.game.doubleRiichi[winner]) return result;

  if (options.reveal !== false) {
    state.game.uraRevealed = true;
    const nonce = `${Date.now()}-${winner}-${state.match?.roundsPlayed || 0}`;
    state.game.uraRevealToken = nonce;
    state.game.doraFlash = { type: 'win', nonce };
  }
  if (result.uraDora !== undefined) return result;
  if (isNamedYakuman(result)) {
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
        dealer: winner === state.match.dealer,
        winType,
        honba: state.match?.honba || 0,
      }),
    };
  }
  const winningTiles = Array.isArray(extra.winningHandTiles)
    ? extra.winningHandTiles
    : [
      ...(state.game.hands[winner] || []),
      ...(winType === 'ron' && Number.isInteger(extra.winTile) ? [extra.winTile] : []),
      ...(state.game.melds[winner] || []).flatMap((meld) => meld.tiles || []),
    ];
  const uraDora = totalDora(winningTiles, state.game.uraIndicators || []);
  const yaku = [...result.yaku];
  if (uraDora) {
    yaku.push({ name: '里宝牌', han: uraDora, hanText: `${uraDora}番` });
    yaku.sort((a, b) => Number(b.han || 0) - Number(a.han || 0));
  }
  const han = Number(result.han || 0) + uraDora;
  return {
    ...result,
    yaku,
    yakuNames: yaku.map((item) => item.name),
    han,
    uraDora,
    points: scoreHand(han, result.fu, {
      dealer: winner === state.match.dealer,
      winType,
      honba: state.match?.honba || 0,
    }),
  };
}

function isStructuralWinningResult(result) {
  return Boolean(result?.valid
    || result?.yaku?.some((item) => Number(item.han || 0) === 0));
}

function winningTiles(concealed, melds = [], seat = 0, extraContext = {}, options = {}) {
  const counts = countsOf(concealed);
  const waits = [];
  for (let tile = 0; tile < TILE_COUNT; tile += 1) {
    if (counts[tile] >= 4) continue;
    const test = [...concealed, tile];
    const context = {
      seatWind: roomWindForSeat(seat),
      roundWind: state.match?.roundWind || 'E',
      winType: 'ron',
      winTile: tile,
      beforeWinTiles: concealed,
      riichi: Boolean(state.game?.riichi?.[seat]),
      doubleRiichi: Boolean(state.game?.doubleRiichi?.[seat]),
      ippatsu: Boolean(state.game?.ippatsu?.[seat]),
      ...extraContext,
    };
    const base = analyzeHand(test, melds, context);
    const result = resultWithDora(
      base,
      test,
      state.game?.doraIndicators || [],
      melds,
      'ron',
      seat,
      context,
    );
    // A completed shape without a yaku is not a legal winning tile. Dora only
    // raises the value of an already valid hand and must never unlock a win.
    if (options.structural
      ? isStructuralWinningResult(result)
      : result.valid && passesFanThreshold(result, seat, 'ron', {
        ...context,
        winningHandTiles: test,
      })) {
      waits.push({ tile, result, remaining: remainingTileCount(tile) });
    }
  }
  return waits;
}

function refreshRiverFuriten(seat) {
  if (!state.game) return false;
  const hand = state.game.hands?.[seat] || [];
  const melds = state.game.melds?.[seat] || [];
  if (!isTenpai(hand, melds)) {
    state.game.furiten[seat] = false;
    return false;
  }
  const waits = new Set(winningTiles(hand, melds, seat, {}, { structural: true })
    .map((entry) => entry.tile));
  state.game.furiten[seat] = (state.game.rivers?.[seat] || []).some((tile) => waits.has(tile));
  return state.game.furiten[seat];
}

function isFuriten(seat) {
  return Boolean(state.game?.furiten?.[seat]
    || state.game?.permanentFuriten?.[seat]
    || state.game?.passedRon?.[seat]);
}

function structuralWaitTiles(seat = 0) {
  if (!state.game) return [];
  const hand = state.game.hands?.[seat] || [];
  const melds = state.game.melds?.[seat] || [];
  if (hand.length + melds.length * 3 !== 13) return [];
  return winningTiles(hand, melds, seat, {}, { structural: true })
    .map((entry) => entry.tile);
}

function furitenStatus(seat = 0) {
  const game = state.game;
  if (!game) return null;
  const permanent = Boolean(game.permanentFuriten?.[seat]);
  const temporary = Boolean(game.passedRon?.[seat]);
  const river = Boolean(game.furiten?.[seat]);
  if (!permanent && !temporary && !river) return null;

  const riichiWaits = game.riichiWaits?.[seat];
  const waits = (Array.isArray(riichiWaits) && riichiWaits.length
    ? [...riichiWaits]
    : structuralWaitTiles(seat))
    .filter((tile, index, list) => list.indexOf(tile) === index);
  const riverWaits = waits.filter((tile) => (game.rivers?.[seat] || []).includes(tile));
  const waitText = waits.length ? `听 ${waits.map(tileName).join('、')}` : '';
  const riverText = riverWaits.length ? `舍牌含 ${riverWaits.map(tileName).join('、')}` : '';

  if (permanent) {
    return {
      kind: 'permanent',
      title: '立直振听 · 永久',
      scope: '本局不能荣和',
      release: '和牌后解除',
      detail: [waitText, riverText].filter(Boolean).join(' · '),
      waits,
    };
  }
  if (temporary && river) {
    return {
      kind: 'mixed',
      title: '同巡 + 舍牌振听',
      scope: '本轮不能荣和',
      release: '摸牌解除同巡；舍牌需改听或和牌后解除',
      detail: [waitText, riverText].filter(Boolean).join(' · '),
      waits,
    };
  }
  if (temporary) {
    return {
      kind: 'temporary',
      title: '同巡振听 · 当巡',
      scope: '本轮不能荣和',
      release: '下次摸牌后解除',
      detail: waitText,
      waits,
    };
  }
  return {
    kind: 'river',
    title: '舍牌振听 · 本局',
    scope: '本局不能荣和',
    release: '改变听牌或和牌后解除',
    detail: [waitText, riverText].filter(Boolean).join(' · '),
    waits,
  };
}

function renderFuritenNotice() {
  const status = furitenStatus(0);
  if (!status) return '';
  return `<span class="furiten-notice kind-${status.kind}" data-furiten-notice data-furiten-kind="${status.kind}" data-furiten-release="${esc(status.release)}" data-furiten-waits="${status.waits.join(',')}" role="status" aria-live="polite">
    <i aria-hidden="true"></i>
    <b>${esc(status.title)}</b>
    <span>${esc(status.scope)}</span>
    <em>${esc(status.release)}${status.detail ? ` · ${esc(status.detail)}` : ''}</em>
  </span>`;
}

function renderSelectedFuritenHint(furiten) {
  if (!furiten?.hasFuriten) return '';
  const detail = furiten.detail ? `${furiten.detail} · ` : '';
  return `<span class="selected-furiten-hint kind-${furiten.kind}"
    data-selected-furiten
    data-selected-furiten-kind="${furiten.kind}"
    data-selected-furiten-waits="${furiten.waits.join(',')}"
    data-selected-furiten-river-waits="${furiten.riverWaits.join(',')}"
    title="${esc(furiten.title)}：${esc(furiten.scope)}；${esc(furiten.release)}">
    <i aria-hidden="true"></i>
    <strong>${esc(furiten.title)}</strong>
    <span>${esc(furiten.scope)}</span>
    <em>${esc(detail)}${esc(furiten.release)}</em>
  </span>`;
}

function selectedFuritenStatus(seat, concealedAfterDiscard, melds, discardedTile, structuralWaits = null) {
  if (!state.game || !Array.isArray(concealedAfterDiscard)) return null;
  const waits = (Array.isArray(structuralWaits)
    ? structuralWaits
    : winningTiles(concealedAfterDiscard, melds, seat, {}, { structural: true })
      .map((entry) => entry.tile))
    .filter((tile, index, list) => Number.isInteger(tile) && list.indexOf(tile) === index);
  if (!waits.length) return null;

  const riverTiles = new Set([
    ...(state.game.rivers?.[seat] || []),
    discardedTile,
  ].filter(Number.isInteger));
  const riverWaits = waits.filter((tile) => riverTiles.has(tile));
  const permanent = Boolean(state.game.permanentFuriten?.[seat]);
  const temporary = !permanent && Boolean(state.game.passedRon?.[seat]);
  if (!permanent && !temporary && !riverWaits.length) return null;

  const waitText = waits.map(tileName).join('、');
  const riverText = riverWaits.length ? `牌河含 ${riverWaits.map(tileName).join('、')}` : '';
  const detail = [waitText ? `听 ${waitText}` : '', riverText].filter(Boolean).join(' · ');

  if (permanent && riverWaits.length) {
    return {
      hasFuriten: true,
      kind: 'permanent-river',
      title: '立直 + 舍牌振听',
      label: '立直振听',
      scope: '本局荣和不可，只能自摸',
      release: '和牌后解除',
      detail,
      waits,
      riverWaits,
    };
  }
  if (permanent) {
    return {
      hasFuriten: true,
      kind: 'permanent',
      title: '立直振听',
      label: '立直振听',
      scope: '本局荣和不可，只能自摸',
      release: '和牌后解除',
      detail,
      waits,
      riverWaits,
    };
  }
  if (temporary && riverWaits.length) {
    return {
      hasFuriten: true,
      kind: 'temporary-river',
      title: '同巡 + 舍牌振听',
      label: '同巡振听',
      scope: '本巡荣和不可，只能自摸',
      release: '摸牌解除同巡，舍牌需改听',
      detail,
      waits,
      riverWaits,
    };
  }
  if (temporary) {
    return {
      hasFuriten: true,
      kind: 'temporary',
      title: '同巡振听',
      label: '同巡振听',
      scope: '本巡荣和不可，只能自摸',
      release: '下次摸牌后解除',
      detail,
      waits,
      riverWaits,
    };
  }
  return {
    hasFuriten: true,
    kind: 'river',
    title: '舍牌振听',
    label: '舍牌振听',
    scope: '本局荣和不可，只能自摸',
    release: '改听或和牌后解除',
    detail,
    waits,
    riverWaits,
  };
}

function markRonPassIfOffered(seat, options) {
  if (!state.game || !(options || []).some((option) => option.kind === 'ron')) return false;
  state.game.passedRon[seat] = true;
  // Riichi players cannot use a lower call, but keeping this branch explicit
  // prevents any future call path from bypassing permanent furiten.
  if (state.game.riichi[seat]) state.game.permanentFuriten[seat] = true;
  return true;
}

function visibleTileBreakdown(tile) {
  const game = state.game;
  if (!game) return { hand: 0, river: 0, meld: 0, dora: 0, total: 0 };
  const same = (value) => Number(value) === Number(tile);
  const hand = (game.hands?.[0] || []).filter(same).length;
  const river = (game.rivers || []).flat().filter(same).length;
  const meld = (game.melds || []).flatMap((entry) => entry || [])
    .flatMap((entry) => entry.tiles || []).filter(same).length;
  const dora = (game.doraIndicators || []).filter(same).length;
  return { hand, river, meld, dora, total: hand + river + meld + dora };
}

function visibleTileCopies(tile) {
  const game = state.game;
  if (!game) return [];
  const same = (value) => Number(value) === Number(tile);
  const ownRiver = [...(game.rivers?.[0] || [])];
  // While an optimistic discard is in flight the same tile can appear in the
  // local river and the server river at once. Drop the optimistic copy so the
  // remaining count is never short by one.
  if (state.pendingDiscard && ownRiver.length) {
    const last = ownRiver.length - 1;
    if (Number(ownRiver[last]) === Number(state.pendingDiscard.tile)) ownRiver.pop();
  }
  return [
    ...(game.hands?.[0] || []),
    ...ownRiver,
    ...(game.rivers || []).slice(1).flat(),
    ...(game.melds || [])
      .flatMap((playerMelds) => playerMelds || [])
      .flatMap((meld) => meld.tiles || []),
    ...(game.doraIndicators || []),
  ].filter(same);
}

function remainingTileCount(tile) {
  if (!state.game) return 4;
  return Math.max(0, 4 - Math.min(4, visibleTileCopies(tile).length));
}

function discardHints() {
  if (!state.game || state.game.turn !== 0) return new Map();
  const currentWin = currentHandResult();
  if (currentWin?.valid && passesFanThreshold(currentWin, 0, 'tsumo')) return new Map();
  const hand = state.game.hands[0];
  const total = hand.length + state.game.melds[0].length * 3;
  if (total !== 14) return new Map();
  const river = new Set((state.game.rivers?.[0] || []).map(Number));
  const hints = new Map();
  hand.forEach((tile, index) => {
    const test = [...hand];
    test.splice(index, 1);
    const entries = winningTiles(test, state.game.melds[0]);
    const waits = entries.map((entry) => entry.tile);
    if (!waits.length) return;
    // 绝听：打出后所有可和牌都已见底（剩余 0）。
    const dead = entries.every(
      (entry) => Math.max(0, Number(entry.remaining) || 0) === 0,
    );
    // 振听：打出后的听牌正好落在自家牌河（含刚打出的这张）。
    const furiten = entries.some(
      (entry) => entry.tile === tile || river.has(entry.tile),
    );
    hints.set(index, { tile, waits, dead, furiten });
  });
  return hints;
}

function riichiDiscardHints(winningHints = discardHints()) {
  // This runs while the table is being painted. Do not call
  // humanDiscardReady() here: it performs visual-lock recovery, which used to
  // cancel the player's own draw animation on the very frame that rendered it.
  if (!humanDiscardPresentationReady()) return new Map();
  const hand = state.game.hands[0];
  const hints = new Map();
  hand.forEach((tile, index) => {
    // A green win hint already communicates the stronger fact that this
    // discard leaves a legal winning wait. The blue marker is reserved for a
    // shape-only tenpai that becomes playable after declaring riichi.
    if (winningHints.has(index)) return;
    const status = riichiDeclarationStatus(index);
    if (!status.eligible) return;
    hints.set(index, { tile, status });
  });
  return hints;
}

// 出牌高光用的「可立直」集合：只要选中这张牌后立直按钮会亮起，就计入。
// 与 riichiDiscardHints（右上角“立”角标，仅提示无役听牌）分开计算。
function riichiHighlightIndices() {
  // 注意：这里刻意不走 humanDiscardReady()，避免渲染快照时触发恢复动画锁的副作用。
  if (!humanDiscardPresentationReady()) return [];
  const hand = state.game?.hands?.[0] || [];
  const melds = state.game?.melds?.[0] || [];
  if (hand.length + melds.length * 3 !== 14) return [];
  const indices = [];
  hand.forEach((_tile, index) => {
    if (riichiDeclarationStatus(index).eligible) indices.push(index);
  });
  return indices;
}

function selectedDiscardInfo() {
  if (!state.game || state.selectedTile === null) return null;
  const hand = state.game.hands[0];
  if (hand.length + state.game.melds[0].length * 3 !== 14) return null;
  const test = [...hand];
  const [tile] = test.splice(state.selectedTile, 1);
  if (tile === undefined) return null;
  const structuralWaits = winningTiles(test, state.game.melds[0], 0, {}, { structural: true })
    .map((entry) => entry.tile);
  return {
    tile,
    concealed: test,
    waits: winningTiles(test, state.game.melds[0], 0),
    shapeTenpai: isTenpai(test, state.game.melds[0]),
    furiten: selectedFuritenStatus(0, test, state.game.melds[0], tile, structuralWaits),
  };
}

function humanDiscardStateReady() {
  if (!state.game || state.game.turn !== 0 || state.game.phase !== 'human') return false;
  if (state.openingDeal) return false;
  return state.game.hands[0].length + state.game.melds[0].length * 3 === 14;
}

function humanDiscardPresentationReady() {
  if (!humanDiscardStateReady()) return false;
  if (ONLINE_MODE && (state.online.drawAnimationKey
    || state.online.discardAnimation
    || state.online.callAnimation
    || state.online.discardQueue.length)) {
    return false;
  }
  return true;
}

function humanDiscardReady() {
  recoverClientVisualLock();
  return humanDiscardPresentationReady();
}

function riichiTsumogiriIndex(seat = 0) {
  if (!state.game?.riichi?.[seat] || !state.game?.drawn) return null;
  const index = onlineDrawnIndex(state.game, seat);
  return index >= 0 ? index : null;
}

function discardFromHuman(index, options = {}) {
  state.hintAdvice = null;
  state.riichiConfirm = null;
  // The wait bulb is a deliberate inspector. Once a tile is committed, fold
  // it back to the bulb instead of leaving the full sheet open on the board.
  state.fanPanelCollapsed = true;
  if (ONLINE_MODE) {
    if (!Number.isInteger(index) || state.online.busy) return false;
    return onlineDiscard(index);
  }
  if (!humanDiscardReady() || !Number.isInteger(index)) return false;
  if (index < 0 || index >= state.game.hands[0].length) return false;
  if (state.game.riichi[0] && !options.riichiDeclaration
    && state.game.hands[0][index] !== state.game.drawnValue) {
    state.selectedTile = riichiTsumogiriIndex(0);
    showToast('立直后只能摸切，不能改张。');
    render();
    return false;
  }
  return discardTile(0, index, true, options);
}

function beginOwnDiscardAnimation(tile, index) {
  // A discard is a direct user action. Anything still queued (or mid-flight)
  // belongs to an earlier turn, so playing it after this tile makes the
  // upstream player's discard look like a replay. Drop the backlog and start
  // the player's own tile immediately.
  if (onlineDiscardClock !== null) {
    clearTimeout(onlineDiscardClock);
    onlineDiscardClock = null;
  }
  if (onlineDrawRevealClock !== null) {
    clearTimeout(onlineDrawRevealClock);
    onlineDrawRevealClock = null;
  }
  clearOnlineDrawAnimation();
  clearOnlineCallAnimation();
  state.online.discardQueue = [];
  state.online.discardAnimation = null;
  state.online.discardAnimationStartedAt = 0;
  state.online.drawAnimationNotBefore = 0;
  clearStableDrawHands();
  const localDiscard = {
    seat: 0,
    tile,
    index,
    key: `local:${state.online.version}:${Date.now()}:${tile}`,
    soundPlayed: true,
  };
  // The direct user gesture allows audio to start now, and the server event
  // for this tile is intentionally de-duplicated later.
  playSound('discard');
  state.online.discardQueue.push(localDiscard);
  return startNextOnlineDiscard();
}

async function onlineDiscard(index) {
  if (!humanDiscardReady() || !Number.isInteger(index)) return false;
  const hand = state.game?.hands?.[0] || [];
  if (index < 0 || index >= hand.length) return false;
  const tile = hand[index];
  if (state.game.riichi[0] && tile !== state.game.drawnValue) {
    state.selectedTile = riichiTsumogiriIndex(0);
    showToast('立直后只能摸切，不能改张。');
    render();
    return false;
  }

  state.online.busy = true;
  state.hintAdvice = null;
  // 出牌是即时动作：先把牌打到牌河，再等服务端确认。失败时回滚成原来的手牌。
  const rollbackGame = state.game;
  const optimisticGame = {
    ...rollbackGame,
    hands: rollbackGame.hands.map((tiles, seat) => (seat === 0 ? [...tiles] : tiles)),
    rivers: rollbackGame.rivers.map((tiles, seat) => (
      seat === 0 ? [...(tiles || [])] : (tiles || [])
    )),
  };
  optimisticGame.hands[0].splice(index, 1);
  optimisticGame.rivers[0].push(tile);
  optimisticGame.drawn = false;
  optimisticGame.drawnValue = null;
  state.game = optimisticGame;
  state.pendingDiscard = {
    tile,
    index,
    key: `pending:${state.online.version}:${Date.now()}:${tile}`,
  };
  state.selectedTile = null;
  playSound('discard');
  const localDiscardKey = `local:${state.online.version}:${Date.now()}:${tile}`;
  state.online.discardQueue.push({
    seq: Number(state.online.discardSeenSeq || 0),
    kind: 'discard',
    seat: 0,
    tile,
    index: Math.max(0, optimisticGame.rivers[0].length - 1),
    key: localDiscardKey,
    soundPlayed: true,
  });
  startNextOnlineDiscard();
  render();
  try {
    const snapshot = await onlineRequest(
      `/api/v1/rooms/${encodeURIComponent(state.online.canonicalId)}/action`,
      { method: 'POST', body: { type: 'discard', index } },
    );
    if (snapshot?.room) {
      applyOnlineSnapshot(snapshot, { force: true, clearPendingDiscard: true });
    } else {
      state.game = rollbackGame;
      state.pendingDiscard = null;
      render();
    }
    return snapshot;
  } catch (error) {
    state.game = rollbackGame;
    state.pendingDiscard = null;
    if (error.status === 404) clearOnlineRoom();
    else {
      showToast(error.message || '出牌失败，已退回服务器牌局。');
      onlineRefresh({ force: true });
    }
    return null;
  } finally {
    state.online.busy = false;
    if (state.page === 'table' && state.game) render();
  }
}

function makeRoom(button = null) {
  if (ONLINE_MODE) {
    onlineCreateRoom(button);
    return;
  }
  clearActiveSession();
  const player = currentPlayer();
  const id = randomId();
  const recordKey = `${id}-${Date.now()}`;
  const record = {
    roomId: id,
    recordKey,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    status: '等待开局',
    completed: false,
    abandoned: false,
    host: player.name,
    settings: { fanLock: false, minHan: 2, agariYame: true, goldenFinger: false },
    rounds: [],
    events: [{ at: nowText(), type: '房间', detail: `房主创建房间 ${id}` }],
  };
  state.history.unshift(record);
  state.history = state.history.slice(0, 60);
  saveHistory();
  state.room = {
    id,
    recordKey,
    players: [{
      id: 'host',
      seat: 0,
      name: player.name,
      avatar: 'east',
      isBot: false,
      score: 25000,
      baseMatches: 0,
      baseWins: 0,
    }],
    settings: record.settings,
    status: 'waiting',
    ready: [false, false, false, false],
    createdAt: Date.now(),
  };
  state.page = 'room';
  state.tab = 'room';
  state.match = null;
  state.game = null;
  render();
}

function joinRoom(code, button = null) {
  const normalizedCode = String(code || '').trim();
  if (ONLINE_MODE) {
    onlineJoinRoom(normalizedCode, button);
    return;
  }
  if (!/^\d{6}$/.test(normalizedCode)) {
    showToast('请输入正确的 6 位数字房间号。');
    return;
  }
  const record = state.history.find((entry) => entry.roomId === normalizedCode);
  if (!record) {
    showToast('本机没有找到这个房间。');
    return;
  }
  if (record.completed || record.abandoned) {
    showToast('这个房间已经结束。');
    return;
  }
  state.room = {
    id: record.roomId,
    recordKey: record.recordKey || null,
    players: [],
    settings: {
      fanLock: Boolean(record.settings?.fanLock),
      minHan: record.settings?.minHan || 2,
      agariYame: record.settings?.agariYame !== false,
      goldenFinger: Boolean(record.settings?.goldenFinger),
    },
    status: 'waiting',
    ready: [false, false, false, false],
    createdAt: record.createdAt,
  };
  const host = {
    id: 'host',
    seat: 0,
    name: record.host || '你',
    avatar: 'east',
    isBot: false,
    score: 25000,
    baseMatches: 0,
    baseWins: 0,
  };
  state.room.players.push(host);
  state.room.ready[0] = false;
  state.page = 'room';
  state.tab = 'room';
  render();
}

function addBot(seat = null, botId = null) {
  if (ONLINE_MODE) {
    return onlineMutate('bots', {
      fill: false,
      ...(Number.isInteger(seat) ? { seat } : {}),
      ...(botId ? { botId } : {}),
    });
  }
  if (!state.room || state.room.players.length >= 4) return;
  const used = new Set(state.room.players.map((player) => player.name));
  const profile = BOT_PROFILES.find((entry) => !used.has(entry.name));
  if (!profile) return;
  const occupied = new Set(state.room.players.map((player, index) => (
    Number.isInteger(player.seat) ? player.seat : index
  )));
  const targetSeat = Number.isInteger(seat) && !occupied.has(seat)
    ? seat
    : [0, 1, 2, 3].find((entry) => !occupied.has(entry));
  if (!Number.isInteger(targetSeat)) return;
  state.room.players.push({
    id: `bot-${Date.now()}-${Math.random()}`,
    seat: targetSeat,
    name: profile.name,
    avatar: SEAT_AVATAR[targetSeat],
    isBot: true,
    score: 25000,
    baseMatches: profile.baseMatches,
    baseWins: profile.baseWins,
  });
  state.room.ready ||= [false, false, false, false];
  state.room.ready[targetSeat] = true;
  updateRoomRecord();
  render();
}

function fillBots() {
  if (ONLINE_MODE) {
    onlineMutate('bots', { fill: true });
    return;
  }
  while (state.room && state.room.players.length < 4) addBot();
}

function updateRoomRecord() {
  const record = currentRecord();
  if (!record || !state.room) return;
  record.settings = { ...state.room.settings };
  record.players = playersOrderedBySeat(state.room.players, { recordFormat: true });
  record.updatedAt = Date.now();
  saveHistory();
}

function roomNavigationLocked() {
  return Boolean(state.room && !state.replay);
}

function navigate(page, tab = page) {
  if (roomNavigationLocked() && page !== 'room' && page !== 'table') {
    showToast('当前在房间中，请先退出房间后再切换页签。');
    return;
  }
  if (state.ruleYakuName) updateRuleYakuSample(null);
  if (ONLINE_MODE) {
    if (state.overlay?.type === 'match' && page !== 'table') {
      showToast('房间尚未解散，请先返回准备房间等待下一局。');
      return;
    }
    if (state.room && (page === 'room' || page === 'table')) {
      state.online.detachedFromRoom = false;
    }
    state.page = page;
    state.tab = tab;
    state.overlay = null;
    state.riichiConfirm = null;
    window.scrollTo({ top: 0, behavior: 'instant' });
    app.scrollTop = 0;
    app.scrollLeft = 0;
    render();
    if (page === 'lobby') loadOnlineServices({ force: true });
    if (page === 'rooms') loadPublicRooms();
    return;
  }
  if (state.game && !state.game.ended && page !== 'table') {
    leaveTableForLobby();
    return;
  }
  state.page = page;
  state.tab = tab;
  state.overlay = null;
  state.riichiConfirm = null;
  window.scrollTo({ top: 0, behavior: 'instant' });
  app.scrollTop = 0;
  app.scrollLeft = 0;
  render();
}

async function leaveTableForLobby() {
  if (!state.room) return;
  if (ONLINE_MODE) {
    state.online.detachedFromRoom = true;
    state.online.pendingServerOverlay = null;
    state.page = 'lobby';
    state.tab = 'lobby';
    state.drawer = null;
    state.overlay = null;
    state.riichiConfirm = null;
    state.resumeSession = {
      room: state.room,
      match: state.match,
      game: state.game,
      overlay: null,
    };
    render();
    showToast('已返回大厅，房间仍在服务端保留并继续计时。');
    loadOnlineServices({ force: true });
    return;
  }
  clearAutoRoomDestroyClock();
  state.page = 'lobby';
  state.tab = 'lobby';
  state.drawer = null;
  saveActiveSession();
  render();
  showToast('牌局已留在本机，可随时从大厅返回房间。');
}

async function leaveOnlineRoom(button = null) {
  if (!ONLINE_MODE || !state.room) {
    leaveTableForLobby();
    return;
  }
  if (state.online.leaving) return;
  const roomId = state.online.canonicalId;
  if (!roomId) {
    clearOnlineRoom();
    return;
  }
  state.online.leaving = true;
  const busyToken = beginOnlineAction('正在退出房间…', button);
  try {
    await onlineRequest(`/api/v1/rooms/${encodeURIComponent(roomId)}/leave`, {
      method: 'POST',
      body: {},
    });
    state.online.roomEtag = '';
    clearOnlineRoom();
  } catch (error) {
    if (error.status === 404) {
      clearOnlineRoom();
    } else {
      showToast(error.message || '退出房间失败，请稍后重试。');
    }
  } finally {
    endOnlineAction(busyToken, button);
    state.online.leaving = false;
  }
}

function resumeActiveSession() {
  if (ONLINE_MODE) {
    if (!state.room) {
      showToast('没有可返回的联机房间。');
      return;
    }
    state.online.detachedFromRoom = false;
    state.page = state.game ? 'table' : 'room';
    state.tab = 'room';
    state.overlay = state.online.pendingServerOverlay || null;
    state.online.pendingServerOverlay = null;
    render();
    return;
  }
  const saved = state.resumeSession;
  if (!saved?.room) {
    showToast('没有可恢复的本机牌局。');
    return;
  }
  clearDecisionClock();
  clearAutoRoomDestroyClock();
  state.timerToken += 1;
  state.room = saved.room;
  state.match = saved.match || null;
  state.game = saved.game || null;
  state.overlay = saved.overlay || null;
  state.selectedTile = Number.isInteger(saved.selectedTile) ? saved.selectedTile : null;
  state.drawer = null;
  state.toast = '';
  if (!state.match || !state.game) {
    state.page = 'room';
    state.tab = 'room';
    render();
    return;
  }
  state.page = 'table';
  state.tab = 'room';
  render();
  resumeGameFlow();
}

function resumeGameFlow() {
  const game = state.game;
  if (!game || state.match?.ended || game.ended) {
    render();
    return;
  }
  if (game.phase === 'result') {
    render();
    return;
  }
  if (restoreDecisionWindow()) return;
  if (game.phase === 'dealing') {
    dealNextBatch(state.timerToken);
    return;
  }
  if (game.phase === 'claim' && game.pendingClaim) {
    armDecisionWindow('claim', 0);
    return;
  }
  if (game.phase === 'human' && game.turn === 0) {
    const structuralCount = game.hands[0].length + game.melds[0].length * 3;
    if (structuralCount === 13) {
      runTurn(0);
    } else {
      armDecisionWindow('discard', 0);
    }
    return;
  }
  if (game.lastDiscard) {
    afterDiscard(game.lastDiscard.seat);
    return;
  }
  scheduleTurn(game.turn, 420);
}

function restoreDecisionWindow() {
  const game = state.game;
  if (!game || state.overlay) return false;
  const kind = game.decisionKind;
  const seat = Number.isInteger(game.decisionSeat) ? game.decisionSeat : 0;
  const deadline = Number(game.decisionDeadline);
  const valid = kind === 'claim'
    ? game.phase === 'claim' && Boolean(game.pendingClaim)
    : kind === 'discard'
      && game.phase === 'human'
      && game.turn === seat;
  if (!valid || !Number.isFinite(deadline)) return false;
  armDecisionWindow(kind, seat, state.timerToken, deadline);
  return true;
}

function advanceDiscardAnimationClock(node, elapsedMs) {
  if (!node || !Number.isFinite(elapsedMs) || typeof node.getAnimations !== 'function') return;
  const target = Math.max(0, Math.min(ONLINE_DISCARD_ANIMATION_MS, elapsedMs));
  for (const animation of node.getAnimations()) {
    if (!animation || !Number.isFinite(Number(animation.currentTime))) continue;
    if (Number(animation.currentTime) < target) animation.currentTime = target;
  }
}

function deferRenderForActiveGesture() {
  // A tap begins a pointer sequence before it is known to be a drag. Never
  // block authoritative rendering for that undecided phase: WebViews can lose
  // the terminal event, which previously left the latest draw or hand hidden
  // until the player tapped the screen again.
  const touchScrolling = Boolean(pageTouch?.axis);
  const pointerScrolling = Boolean(pagePointer?.axis);
  if (!touchScrolling && !pointerScrolling) return false;
  const latestActivity = Math.max(
    Number(pageTouch?.lastAt || 0),
    Number(pagePointer?.lastAt || 0),
  );
  if (latestActivity > 0 && performance.now() - latestActivity > 4000) {
    pageTouch = null;
    pagePointer = null;
    renderDeferredForGesture = false;
    return false;
  }
  // Replacing the touched subtree mid-drag makes the browser cancel the
  // remaining touch events. Keep the DOM stable for this gesture and render
  // the latest authoritative snapshot as soon as the finger is released.
  renderDeferredForGesture = true;
  return true;
}

function flushDeferredGestureRender() {
  if (!renderDeferredForGesture || pageTouch || pagePointer) return;
  renderDeferredForGesture = false;
  requestAnimationFrame(() => {
    if (pageTouch || pagePointer) {
      renderDeferredForGesture = true;
      return;
    }
    render();
  });
}

function syncAutoWinDiscardControls(enabled = Boolean(state.autoWinDiscard)) {
  document.querySelectorAll('[data-toggle-auto-win-discard]').forEach((button) => {
    button.classList.toggle('is-on', enabled);
    button.setAttribute('aria-pressed', String(enabled));
    button.setAttribute('aria-label', `自动摸切，当前${enabled ? '已开启' : '已关闭'}`);
    const status = button.querySelector('b');
    if (status) status.textContent = enabled ? '开' : '关';
  });
}

function syncSoundControls() {
  document.querySelectorAll('[data-toggle-sound]').forEach((button) => {
    const enabled = Boolean(state.soundEnabled);
    button.classList.toggle('is-muted', !enabled);
    button.setAttribute('aria-pressed', String(enabled));
    button.setAttribute(
      'aria-label',
      `${enabled ? '关闭' : '开启'}${state.replay ? '复盘' : ''}音效`,
    );
    button.title = `${enabled ? '关闭' : '开启'}${state.replay ? '复盘' : ''}音效`;
    if (button.closest('.replay-toolbar')) {
      button.textContent = `音效 ${enabled ? '开' : '关'}`;
      return;
    }
    const label = button.querySelector('span');
    if (label) label.textContent = '音效';
  });
}

function replaySceneSnapshot() {
  const record = state.replay;
  const rounds = record?.replay?.rounds || [];
  if (!rounds.length) return null;
  const roundIndex = Math.max(0, Math.min(
    Number(state.replayRound) || 0,
    rounds.length - 1,
  ));
  const round = rounds[roundIndex];
  const events = Array.isArray(round?.events) ? round.events : [];
  const step = Math.max(0, Math.min(
    Number(state.replayStep) || 0,
    Math.max(0, events.length - 1),
  ));
  const replayState = replayEventState(round, step);
  const snapshot = replayState.snapshot || {};
  const event = replayState.event || null;
  const replaySeat = Number(state.replaySeat || 0);
  const godView = state.replayView === 'god';
  const sourceHands = finiteSeatArray(snapshot.hands, round.initialHands);
  const rivers = finiteSeatArray(snapshot.rivers, [[], [], [], []]);
  const melds = finiteSeatArray(snapshot.melds, [[], [], [], []]);
  const discardEvent = event && ['discard', 'riichi'].includes(event.type)
    && Number.isInteger(Number(event.seat))
    ? event
    : null;
  const callEvent = event && ['chi', 'pon', 'kan', 'kakan', 'ankan'].includes(event.type)
    && Number.isInteger(Number(event.seat))
    && Number.isInteger(Number(event.tile))
    ? event
    : null;
  const drawEvent = event?.type === 'draw'
    ? event
    : null;
  const winEvent = event?.type === 'win'
    && replayIntegerOrNull(event.seat) !== null
    ? event
    : null;
  const callTarget = callEvent
    ? locateOnlineCallMeld({ melds }, {
      seat: Number(callEvent.seat),
      kind: callEvent.type,
      tile: Number(callEvent.tile),
      meldIndex: callEvent.meldIndex,
      tileIndex: callEvent.tileIndex,
    })
    : null;
  let sceneAnimation = null;
  if (callEvent && callTarget) {
    sceneAnimation = {
      key: replayAnimationKey(callEvent),
      kind: 'call',
      callKind: callEvent.type,
      seat: Number(callEvent.seat),
      tile: Number(callEvent.tile),
      index: 0,
      meldIndex: callTarget.meldIndex,
      tileIndex: callTarget.tileIndex,
    };
  } else if (discardEvent && (rivers[Number(discardEvent.seat)] || []).length) {
    const seat = Number(discardEvent.seat);
    const index = rivers[seat].length - 1;
    sceneAnimation = {
      key: replayAnimationKey(discardEvent),
      kind: 'discard',
      seat,
      tile: Number(discardEvent.tile),
      index,
      riichi: discardEvent.type === 'riichi',
      sideways: snapshot.riichiDiscardIndices?.[seat] === index,
    };
  } else if (drawEvent) {
    const seat = replayIntegerOrNull(drawEvent.seat)
      ?? replayIntegerOrNull(snapshot.turn)
      ?? Number(state.replaySeat || 0);
    const hand = sourceHands[seat] || [];
    const snapshotDrawnIndex = replayIntegerOrNull(snapshot.drawnIndex);
    const index = snapshotDrawnIndex !== null
      && snapshotDrawnIndex >= 0
      && snapshotDrawnIndex < hand.length
      ? snapshotDrawnIndex
      : Math.max(0, hand.length - 1);
    const knownDrawnTile = replayTileIsKnown(snapshot.drawnValue)
      ? Number(snapshot.drawnValue)
      : Number(hand[index]);
    sceneAnimation = {
      key: replayAnimationKey(drawEvent),
      kind: 'draw',
      seat,
      tile: replayTileIsKnown(knownDrawnTile) ? knownDrawnTile : 0,
      index,
    };
  }
  const replayWinTile = winEvent && replayTileIsKnown(winEvent.tile)
    ? Number(winEvent.tile)
    : null;
  const winWinner = winEvent ? Number(winEvent.seat) : -1;
  const winnerHand = winEvent
    ? winningHandSnapshot(
      sourceHands[winWinner],
      winEvent.winType === 'ron' ? 'ron' : 'tsumo',
      replayWinTile,
      winEvent.winType === 'ron',
    )
    : null;
  if (winEvent && winnerHand) sourceHands[winWinner] = winnerHand.hand;
  const drawSeat = sceneAnimation?.kind === 'draw' ? sceneAnimation.seat : -1;
  return {
    hands: sourceHands,
    melds,
    rivers,
    revealSeats: [0, 1, 2, 3].map((seat) => (
      godView || seat === replaySeat || seat === winWinner
    )),
    flatHands: godView,
    flatSeats: [0, 1, 2, 3].map((seat) => godView || seat === winWinner),
    riichi: scalarSeatArray(snapshot.riichi, [false, false, false, false]),
    riichiDiscardIndices: scalarSeatArray(
      snapshot.riichiDiscardIndices,
      [null, null, null, null],
    ),
    dealer: Number(round?.dealerSeat ?? snapshot.dealer ?? 0),
    activeSeat: Number.isInteger(Number(event?.seat))
      ? Number(event.seat)
      : Number(snapshot.turn || 0),
    roundWind: round?.wind || 'E',
    roundNumber: round?.roundNumber || 1,
    honba: round?.honba || 0,
    wallCount: Number(snapshot.wallCount || 0),
    selectedIndex: null,
    cameraAzimuth: godView ? 0 : replaySeat * 90,
    cameraPitch: 30,
    countdown: null,
    phase: snapshot.phase || (event?.type === 'win' ? 'result' : 'human'),
    discardAnimation: sceneAnimation,
    drawnSeat: drawSeat,
    drawnIndex: drawSeat >= 0 ? sceneAnimation.index : null,
    winAnimation: winEvent && winnerHand?.winIndex >= 0
      ? {
          key: replayAnimationKey(winEvent),
          winner: winWinner,
          fromSeat: replayIntegerOrNull(winEvent.from),
          tile: replayWinTile,
          index: winnerHand.winIndex,
          winType: winEvent.winType === 'ron' ? 'ron' : 'tsumo',
          startedAgoMs: 0,
        }
      : null,
  };
}

function finiteSeatArray(value, fallback) {
  return Array.from({ length: 4 }, (_, seat) => (
    Array.isArray(value?.[seat])
      ? value[seat]
      : Array.isArray(fallback?.[seat]) ? fallback[seat] : []
  ));
}

function scalarSeatArray(value, fallback) {
  return Array.from({ length: 4 }, (_, seat) => (
    value?.[seat] ?? fallback?.[seat] ?? null
  ));
}

function buildTableSceneSnapshot() {
  if (state.replay) return replaySceneSnapshot();
  const game = state.game;
  const match = state.match;
  if (state.page === 'room' && state.room) {
    const waitingHand = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    return {
      hands: Array.from({ length: 4 }, () => [...waitingHand]),
      handOrders: Array.from(
        { length: 4 },
        () => waitingHand.map((_tile, index) => index),
      ),
      melds: [[], [], [], []],
      rivers: [[], [], [], []],
      revealSeats: [false, false, false, false],
      flatHands: false,
      flatSeats: [false, false, false, false],
      riichi: [false, false, false, false],
      riichiDiscardIndices: [null, null, null, null],
      dealer: Number.isInteger(state.match?.dealer)
        ? state.match.dealer
        : Number(state.room.hostSeat || 0),
      activeSeat: null,
      roundWind: state.match?.roundWind || 'E',
      roundNumber: state.match?.roundNumber || 1,
      honba: state.match?.honba || 0,
      wallCount: 136,
      selectedIndex: null,
      recommendedIndex: null,
      watchedTile: null,
      drawnIndex: null,
      drawnSeat: null,
      drawnValue: null,
      doraIndices: [],
      hiddenRiverSlots: [],
      cameraAzimuth: 0,
      cameraPitch: 30,
      countdown: null,
      countdownEndsAt: null,
      phase: 'waiting',
      winAnimation: null,
      drawPending: null,
      discardAnimation: null,
      interactive: false,
    };
  }
  if (!game || !match || state.page !== 'table') return null;
  const phase = game.phase || '';
  const resultOpen = phase === 'result';
  const roundOutcome = game.roundOutcome || null;
  const winOutcome = resultOpen && roundOutcome?.type === 'win'
    ? roundOutcome
    : null;
  const winTile = winOutcome
    ? replayTileIsKnown(winOutcome.winTile)
      ? Number(winOutcome.winTile)
      : replayTileIsKnown(game.drawnValue)
        ? Number(game.drawnValue)
        : null
    : null;
  const drawAnimationActive = Boolean(
    state.online.drawAnimationKey
    && state.online.drawAnimationHandIndex >= 0
    && !resultOpen,
  );
  const activeSeat = phase === 'claim'
    ? Number(game.pendingClaim?.from ?? game.lastDiscard?.seat ?? game.turn)
    : Number(game.turn || 0);
  const hands = [0, 1, 2, 3].map((seat) => (
    resultOpen
      ? visibleHandForSeat(seat)
      : seat === state.online.drawAnimationSeat && drawAnimationActive
        && Array.isArray(state.online.drawAnimationHand)
        ? state.online.drawAnimationHand
      : Array.isArray(game.hands?.[seat]) ? game.hands[seat] : []
  ));
  const winningDetails = winOutcome
    ? winningHandSnapshot(
      Array.isArray(winOutcome.winningHand) && winOutcome.winningHand.length
        ? winOutcome.winningHand
        : hands[winOutcome.winner],
      winOutcome.winType === 'ron' ? 'ron' : 'tsumo',
      winTile,
      !Array.isArray(winOutcome.winningHand) && winOutcome.winType === 'ron',
    )
    : null;
  if (winningDetails && Number.isInteger(winOutcome.winner)) {
    hands[winOutcome.winner] = winningDetails.hand;
  }
  const hand = hands[0] || [];
  // Keep the freshly drawn tile separated for every seat until that seat
  // actually discards it. The position belongs to the authoritative turn, so
  // every client projects the same seat layout after rotating the camera.
  const currentDrawnIndex = onlineDrawnIndex(game, Number(game.turn));
  const currentDrawnSeat = currentDrawnIndex >= 0 ? Number(game.turn) : -1;
  const pendingDraw = resultOpen ? null : pendingOnlineDrawAnimation(game);
  const doraTiles = doraTileValues(game.doraIndicators);
  const doraIndices = hand.reduce((indices, tile, index) => {
    if (doraTiles.includes(tile)) indices.push(index);
    return indices;
  }, []);
  // 出牌高光的一次计算同时喂给 3D 着色器和角标，保证颜色与提示不打架。
  const discardGuidance = discardHints();
  const hintDiscardIndices = [...discardGuidance.keys()];
  const liveTenpaiDiscardIndices = [];
  const deadWaitIndices = [];
  const furitenDiscardIndices = [];
  discardGuidance.forEach((info, index) => {
    if (info.dead) deadWaitIndices.push(index);
    else if (info.furiten) furitenDiscardIndices.push(index);
    else liveTenpaiDiscardIndices.push(index);
  });
  const riichiHintIndices = riichiHighlightIndices();
  const advice = state.hintAdvice
    && Number.isInteger(state.hintAdvice.index)
    && hand[state.hintAdvice.index] === state.hintAdvice.tile
    ? state.hintAdvice.index
    : null;
  const deadline = visibleDecisionDeadline();
  const countdown = Number.isFinite(deadline)
    ? Math.max(0, Math.ceil((deadline - onlineServerNow()) / 1000))
    : null;
  const countdownEndsAt = Number.isFinite(deadline)
    ? performance.now() + Math.max(0, deadline - onlineServerNow())
    : null;
  const animation = state.online.callAnimation
    || state.online.discardAnimation
    || (drawAnimationActive ? {
      key: `draw:${state.online.drawAnimationKey}`,
      kind: 'draw',
      seat: state.online.drawAnimationSeat,
      tile: state.online.drawAnimationTile,
      index: state.online.drawAnimationHandIndex,
    } : null);
  // A call has no river slot and uses zero only as a harmless selector.
  // A draw, however, must keep the authoritative hand index: replacing it
  // with zero hides the first hand tile while leaving the actual drawn tile
  // visible before the hand arrives.
  const selectionIndex = animation?.kind === 'call' ? 0
    : Number.isInteger(animation?.index) ? Number(animation.index)
      : -1;
  const animationIndex = animation?.seat === undefined
    ? -1
    : selectionIndex >= 0
      ? selectionIndex
      : Math.max(0, (game.rivers?.[animation.seat] || []).length - 1);
  const pendingDiscards = [
    state.online.discardAnimation,
    ...state.online.discardQueue,
  ].filter((event) => event
    && event.kind !== 'call'
    && event.kind !== 'draw'
    && Number.isInteger(Number(event.seat))
    && Number.isInteger(Number(event.index)));
  const hiddenRiverSlots = [...new Set(pendingDiscards.map(
    (event) => `${Number(event.seat)}:${Number(event.index)}`,
  ))];
  if (winOutcome?.winType === 'ron'
    && Number.isInteger(winOutcome.fromSeat)
    && (game.rivers?.[winOutcome.fromSeat] || []).length) {
    hiddenRiverSlots.push(
      `${winOutcome.fromSeat}:${game.rivers[winOutcome.fromSeat].length - 1}`,
    );
  }
  const resultOpenedAt = Number(game.roundClose?.openedAt || 0);
  const winStartedAgoMs = winOutcome && resultOpenedAt > 0
    ? Math.max(0, 2700 - Math.max(0, resultOpenedAt - onlineServerNow()))
    : 0;
  const sceneDrawnSeat = resultOpen
    ? -1
    : drawAnimationActive
      ? state.online.drawAnimationSeat
      : currentDrawnSeat;
  const sceneDrawnIndex = sceneDrawnSeat >= 0
    ? drawAnimationActive
      ? state.online.drawAnimationHandIndex
      : currentDrawnIndex
    : -1;
  return {
    hands,
    handOrders: Array.from({ length: 4 }, (_, seat) => (
      onlineHandDisplayOrder(
        seat,
        hands[seat] || [],
        seat === sceneDrawnSeat ? sceneDrawnIndex : -1,
      )
    )),
    melds: finiteSeatArray(game.melds, [[], [], [], []]),
    rivers: finiteSeatArray(game.rivers, [[], [], [], []]),
    revealSeats: [true, resultOpen, resultOpen, resultOpen],
    flatHands: resultOpen && !winOutcome,
    flatSeats: [false, false, false, false],
    riichi: scalarSeatArray(game.riichi, [false, false, false, false]),
    riichiDiscardIndices: scalarSeatArray(
      game.riichiDiscardIndices,
      [null, null, null, null],
    ),
    dealer: Number(match.dealer || 0),
    activeSeat,
    roundWind: match.roundWind || 'E',
    roundNumber: match.roundNumber || 1,
    honba: match.honba || 0,
    wallCount: Array.isArray(game.wall) ? game.wall.length : 0,
    selectedIndex: Number.isInteger(state.selectedTile)
      ? state.selectedTile
      : null,
    recommendedIndex: advice,
    watchedTile: watchedHandTile(),
    drawnIndex: sceneDrawnIndex >= 0 ? sceneDrawnIndex : null,
    drawnSeat: sceneDrawnSeat >= 0 ? sceneDrawnSeat : null,
    drawnValue: drawAnimationActive
      ? state.online.drawAnimationTile
      : Number.isInteger(game.drawnValue) ? Number(game.drawnValue) : null,
    doraIndices,
    doraTiles,
    hintDiscardIndices,
    liveTenpaiDiscardIndices,
    riichiHintIndices,
    furitenDiscardIndices,
    deadWaitIndices,
    hiddenRiverSlots,
    cameraAzimuth: 0,
    cameraPitch: 30,
    countdown,
    countdownEndsAt,
    phase,
    winAnimation: winOutcome && Number.isInteger(winTile) && winningDetails?.winIndex >= 0
      ? {
          key: `win:${game.startedAt || ''}:${winOutcome.winner}:${winOutcome.fromSeat ?? ''}:${winTile}`,
          winner: Number(winOutcome.winner),
          fromSeat: Number.isInteger(winOutcome.fromSeat)
            ? Number(winOutcome.fromSeat)
            : null,
          tile: Number(winTile),
          index: winningDetails.winIndex,
          winType: winOutcome.winType === 'ron' ? 'ron' : 'tsumo',
          startedAgoMs: winStartedAgoMs,
        }
      : null,
    drawPending: pendingDraw
      ? {
          key: pendingDraw.key,
          seat: pendingDraw.seat,
          index: pendingDraw.index,
          tile: pendingDraw.tile,
        }
      : null,
    discardAnimation: animation && Number.isInteger(Number(animation.seat))
      && Number.isInteger(Number(animation.tile))
      && animationIndex >= 0
      ? {
          key: String(animation.key || [
            animation.seat,
            animation.tile,
            animationIndex,
          ].join(':')),
          kind: animation.kind === 'call'
            ? 'call'
            : animation.kind === 'draw' ? 'draw' : 'discard',
          callKind: animation.kind === 'call' ? animation.callKind : '',
          seat: Number(animation.seat),
          tile: Number(animation.tile),
          index: animationIndex,
          meldIndex: Number.isInteger(animation.meldIndex)
            ? animation.meldIndex
            : null,
          tileIndex: Number.isInteger(animation.tileIndex)
            ? animation.tileIndex
            : null,
          riichi: animation.kind !== 'call'
            && animation.kind !== 'draw'
            && Boolean(game.riichi?.[animation.seat])
            && Number(game.riichiDiscardIndices?.[animation.seat]) === animationIndex,
          sideways: animation.kind !== 'call'
            && game.riichiDiscardIndices?.[animation.seat] === animationIndex,
        }
      : null,
    interactive: true,
  };
}

let tableSceneAppearanceKey = '';

function updateTableSceneSafely(snapshot) {
  try {
    tableSceneRenderer.update(snapshot);
  } catch (error) {
    console.warn('[riichi] 牌桌动画层已跳过，保留服务端对局状态', error);
    cancelTileVisualAnimations(state.game);
  }
}

function syncTableSceneAppearance() {
  const uiTheme = clientProfile().tableTheme === 'cat_cloud' ? 'cat' : 'wa';
  document.documentElement.dataset.uiTheme = uiTheme;
  document.cookie = `riichi_theme=${uiTheme}; Path=/; Max-Age=31536000; SameSite=Lax`;
  if (!tableSceneRenderer.getRendererState().ready) return;
  const wantedBack = normalizedTileBack(
    state.career?.tileBackSkin
      || state.profile?.tileBackSkin
      || clientTileBackPreset,
  );
  if (wantedBack !== clientTileBackPreset) {
    clientTileBackPreset = wantedBack;
    tableSceneRenderer.setBackAsset(tileBackAsset(wantedBack)).catch((error) => {
      console.warn('[riichi] 牌背切换失败', error);
    });
  }
  const next = [
    tableThemeAsset(clientProfile().tableTheme),
    centerThemeAsset(clientProfile().centerTheme),
  ].join('|');
  if (next === tableSceneAppearanceKey) return;
  tableSceneAppearanceKey = next;
  const [table, center] = next.split('|');
  tableSceneRenderer.setTableAsset(table).catch((error) => {
    console.warn('[riichi] 桌面材质切换失败', error);
  });
  tableSceneRenderer.setCenterAsset(center).catch((error) => {
    console.warn('[riichi] 桌心材质切换失败', error);
  });
}

let replayDrawerPositionFrame = 0;

function scheduleReplayRoundDrawerPosition() {
  if (replayDrawerPositionFrame) cancelAnimationFrame(replayDrawerPositionFrame);
  replayDrawerPositionFrame = requestAnimationFrame(() => {
    replayDrawerPositionFrame = 0;
    const drawer = document.querySelector('[data-replay-round-drawer]');
    const trigger = document.querySelector('[data-toggle-replay-rounds]');
    const hud = drawer?.parentElement;
    if (!drawer || !trigger || !hud) return;
    // Use layout offsets instead of getBoundingClientRect(). On a portrait phone
    // the whole body is rotated 90deg, so transformed screen coordinates cannot
    // be written back into the unrotated HUD stylesheet.
    const offsetInHud = (node) => {
      let left = 0;
      let top = 0;
      let current = node;
      while (current && current !== hud) {
        left += current.offsetLeft || 0;
        top += current.offsetTop || 0;
        current = current.offsetParent;
      }
      return {
        left,
        top,
        width: node.offsetWidth || 0,
        height: node.offsetHeight || 0,
      };
    };
    const triggerBox = offsetInHud(trigger);
    const drawerWidth = drawer.offsetWidth || 0;
    const hudWidth = hud.clientWidth || 0;
    const hudHeight = hud.clientHeight || 0;
    if (!drawerWidth || !triggerBox.width || !hudWidth || !hudHeight) return;
    const margin = 8;
    const top = triggerBox.top + triggerBox.height + 8;
    const left = Math.min(
      Math.max(margin, triggerBox.left + triggerBox.width - drawerWidth),
      Math.max(margin, hudWidth - drawerWidth - margin),
    );
    drawer.style.left = `${left.toFixed(2)}px`;
    drawer.style.right = 'auto';
    drawer.style.top = `${top.toFixed(2)}px`;
    drawer.style.bottom = 'auto';
    drawer.style.maxHeight = `${Math.max(220, hudHeight - top - 70).toFixed(2)}px`;
  });
}

function render() {
  // The draw animation owns the table DOM for continuity, so a full rebuild can
  // be deferred. Keep lightweight preference controls in sync immediately.
  syncAutoWinDiscardControls();
  syncSoundControls();
  prepareOnlineDrawAnimation();
  updateTableSceneSafely(buildTableSceneSnapshot());
  syncTableSceneAppearance();
  const chatInputActive = document.activeElement?.matches?.('[data-chat-form] input[name="message"]');
  if (chatInputActive && !state.overlay && state.game?.phase !== 'result') {
    // Polls, bot turns and timer refreshes must never rebuild the chat input
    // while the player is typing. Keep the live table canvas moving and
    // update the countdown in place, then render the DOM after the input blurs.
    chatRenderDeferred = true;
    updateDecisionTimerUi();
    return null;
  }
  if (deferRenderForActiveGesture()) return null;
  if (state.page === 'table' && state.game) preloadClientAssets();
  const activeDiscardKey = state.online.discardAnimation?.key || '';
  const renderedDiscard = state.page === 'table'
    ? document.querySelector('[data-discard-animation-key][data-discard-animating="true"]')
    : null;
  if (activeDiscardKey
    && renderedDiscard?.dataset.discardAnimationKey === activeDiscardKey) {
    // Rebuilding the table for a timer tick, chat update, or presence poll
    // removes and reinserts the moving tile. Some browsers restart the CSS
    // animation after that DOM round-trip, which makes one opponent discard
    // visibly play twice. Keep the live board untouched until this discard
    // finishes; the animation timer performs the deferred render afterwards.
    state.online.discardRenderPending = true;
    updateDecisionTimerUi();
    return null;
  }
  const activeDrawKey = state.online.drawAnimationKey;
  const liveDrawKey = activeDrawKey ? liveDrawAnimationKey() : '';
  const fallbackDrawOwnsVisual = Boolean(
    state.online.discardAnimation?.kind === 'draw'
      && state.online.discardAnimation.fallback,
  );
  const drawStateChanged = Boolean(!fallbackDrawOwnsVisual
    && activeDrawKey
    && liveDrawKey
    && liveDrawKey !== activeDrawKey);
  const renderedDraw = state.page === 'table'
    ? document.querySelector('[data-draw-animation-key][data-draw-animating="true"]')
    : null;
  if (activeDrawKey
    && !drawStateChanged
    && renderedDraw?.dataset.drawAnimationKey === activeDrawKey) {
    // Polling and timer repaints must not recreate the flying tile or restart
    // either the hand or the card animation. The single draw action owns the
    // table DOM until its animationend event commits the destination tile.
    state.online.drawRenderPending = true;
    updateDecisionTimerUi();
    return null;
  }
  if (drawStateChanged) {
    // A new authoritative draw, a claim, or a settlement superseded the draw
    // currently on screen. Do not hold stale controls and tiles behind a
    // shorter-lived visual animation.
    clearOnlineDrawAnimation();
  }
  app.dataset.page = state.replay ? 'replay' : state.page;
  const activeChatInput = document.activeElement?.closest?.(
    '[data-chat-form] input[name="message"]',
  );
  const activeChatSelectionStart = activeChatInput?.selectionStart ?? null;
  const activeChatSelectionEnd = activeChatInput?.selectionEnd ?? null;
  captureScrollMemory();
  const previousOpeningDeal = state.page === 'table'
    ? document.querySelector('[data-opening-deal]')
    : null;
  const previousOpeningDealId = previousOpeningDeal?.dataset.openingDealId || '';
  const previousCallAnnouncement = state.page === 'table'
    ? document.querySelector('[data-call-announcement]')
    : null;
  const previousCallAnnouncementId = previousCallAnnouncement?.dataset.callAnnouncementId || '';
  const previousCallAnimation = previousCallAnnouncement?.getAnimations?.()[0];
  const previousCallAnimationTime = Number(previousCallAnimation?.currentTime || 0);
  const previousCallRenderedAt = performance.now();
  const previousDiscardAnimation = state.page === 'table'
    ? document.querySelector('[data-discard-animation-key][data-discard-animating="true"]')
    : null;
  const previousDiscardAnimationKey = previousDiscardAnimation?.dataset.discardAnimationKey || '';
  const previousDiscardAnimationClock = previousDiscardAnimation?.getAnimations?.()[0];
  const previousDiscardAnimationTime = Number(previousDiscardAnimationClock?.currentTime || 0);
  const previousDiscardRenderedAt = performance.now();
  const activeDiscardStartedAt = Number(state.online.discardAnimationStartedAt || 0);
  const activeDiscardElapsed = state.online.discardAnimation && activeDiscardStartedAt > 0
    ? performance.now() - activeDiscardStartedAt
    : 0;
  if (state.replay) {
    app.innerHTML = renderShell();
    bindShell();
    centerPhysicalSeatGroups();
    scheduleSeatAnchoredActionAnnouncements();
    schedulePhysicalTableFit();
    scheduleReplayRoundDrawerPosition();
  } else if (state.page === 'table' && state.game) {
    app.innerHTML = renderTablePage();
    centerPhysicalSeatGroups();
    const nextOpeningDeal = document.querySelector('[data-opening-deal]');
    if (previousOpeningDealId
      && nextOpeningDeal?.dataset.openingDealId === previousOpeningDealId) {
      // A poll can update the authoritative board while the deal intro is
      // still running. Keep the existing node so its stagger does not restart.
      nextOpeningDeal.replaceWith(previousOpeningDeal);
    }
    const nextCallAnnouncement = document.querySelector('[data-call-announcement]');
    if (previousCallAnnouncementId
      && nextCallAnnouncement?.dataset.callAnnouncementId === previousCallAnnouncementId) {
      // Rendering other state must not restart a call animation that is already
      // running. Reuse the exact node until the server/engine advances its id.
      nextCallAnnouncement.replaceWith(previousCallAnnouncement);
      const restoredAnimation = previousCallAnnouncement.getAnimations?.()[0];
      if (restoredAnimation && Number.isFinite(previousCallAnimationTime)) {
        restoredAnimation.currentTime = previousCallAnimationTime
          + (performance.now() - previousCallRenderedAt);
      }
    }
    const nextDiscardAnimation = document.querySelector(
      '[data-discard-animation-key][data-discard-animating="true"]',
    );
    if (previousDiscardAnimationKey
      && nextDiscardAnimation?.dataset.discardAnimationKey === previousDiscardAnimationKey) {
      // A poll or interaction can rebuild the board while a discard is moving.
      // Reuse the moving node so CSS does not restart the same tile animation.
      nextDiscardAnimation.replaceWith(previousDiscardAnimation);
      const restoredAnimation = previousDiscardAnimation.getAnimations?.()[0];
      if (restoredAnimation && Number.isFinite(previousDiscardAnimationTime)) {
        restoredAnimation.currentTime = Math.max(
          activeDiscardElapsed,
          previousDiscardAnimationTime + (performance.now() - previousDiscardRenderedAt),
        );
      }
    }
    advanceDiscardAnimationClock(
      document.querySelector('[data-discard-animation-key][data-discard-animating="true"]'),
      activeDiscardElapsed,
    );
    bindTable();
    animateResultUraReveal();
    scheduleSeatAnchoredActionAnnouncements();
    schedulePhysicalTableFit();
  } else {
    app.innerHTML = renderShell();
    bindShell();
    scheduleSeatAnchoredActionAnnouncements();
    if (document.querySelector('.room-preparing-table [data-table-camera]')) {
      schedulePhysicalTableFit();
    }
  }
  if (activeChatInput) {
    const nextChatInput = document.querySelector(
      '[data-chat-form] input[name="message"]',
    );
    if (nextChatInput) {
      // Move the exact focused input node into the rebuilt form. Replacing it
      // with a fresh input closes the mobile keyboard and drops IME text.
      if (nextChatInput !== activeChatInput) nextChatInput.replaceWith(activeChatInput);
      activeChatInput.focus({ preventScroll: true });
      if (Number.isInteger(activeChatSelectionStart)
        && Number.isInteger(activeChatSelectionEnd)) {
        activeChatInput.setSelectionRange(
          activeChatSelectionStart,
          activeChatSelectionEnd,
        );
      }
    }
  }
  // Force layout, measure the owner seat/event tile, and apply the final
  // coordinates before the first paint. The CSS remains hidden until this
  // synchronous pass has marked the cue as anchored.
  positionSeatAnchoredActionAnnouncements();
  updateTableSceneSafely(buildTableSceneSnapshot());
  syncTableSceneAppearance();
  restoreScrollMemory();
  if (state.page === 'table' && !state.replay && autoWinDiscardEnabled()) {
    queueAutoWinDiscard();
  }
  if (state.overlay?.type === 'match') updateAutoReturnUi();
  saveActiveSession();
  if (state.toast) {
    // Only the newest user-facing message is relevant. Leaving older toasts
    // mounted makes them overlap and can hide the reason a protected action
    // was blocked, especially during rapid navigation or polling.
    document.querySelectorAll('.toast').forEach((current) => current.remove());
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    toast.textContent = state.toast;
    document.body.appendChild(toast);
    const message = state.toast;
    state.toast = '';
    setTimeout(() => {
      if (document.body.contains(toast)) toast.remove();
    }, 2300);
    return message;
  }
  return null;
}

let lastAnimatedResultUraRevealToken = '';

function animateResultUraReveal() {
  const reveal = document.querySelector('.result-dora-reveal[data-ura-revealed="true"]');
  const token = reveal?.dataset.revealToken;
  if (!token || lastAnimatedResultUraRevealToken === token) return;
  // The server replaces state.game on every snapshot. Keeping this guard on
  // the client prevents a poll or voice-driven repaint from replaying the
  // same ura flip for the lifetime of the settlement.
  lastAnimatedResultUraRevealToken = token;
  requestAnimationFrame(() => {
    const current = document.querySelector(`.result-dora-reveal[data-reveal-token="${CSS.escape(token)}"]`);
    if (current) current.dataset.uraAnimating = 'true';
    document.querySelectorAll(
      '.dora-panel .dora-indicator.is-ura-revealed',
    ).forEach((indicator) => {
      indicator.classList.add('is-ura-revealing');
      indicator.addEventListener('animationend', () => {
        indicator.classList.remove('is-ura-revealing');
      }, { once: true });
    });
  });
}

let lastErrorDialogBackground = -1;

function isErrorToast(message) {
  return /失败|错误|无法|不能|不可|不存在|已失效|已过期|已结束|已销毁|超时|中断|不足|未同步|拒绝|锁定|无效|异常|已断开|未找到|不匹配|未准备|缺少|不可用|请先|请输入|没有找到|需要四个人|条件已变化/.test(
    String(message || ''),
  );
}

function showErrorDialog(message, title = '操作未完成') {
  let layer = document.getElementById('error-dialog');
  if (!layer) {
    layer = document.createElement('section');
    layer.id = 'error-dialog';
    layer.className = 'error-dialog-layer';
    layer.setAttribute('role', 'alertdialog');
    layer.setAttribute('aria-modal', 'true');
    layer.setAttribute('aria-labelledby', 'error-dialog-title');
    layer.innerHTML = `
      <article class="error-dialog-card">
        <div class="error-dialog-copy">
          <span class="error-dialog-kicker">雀牌传说 · 异常提示</span>
          <h2 id="error-dialog-title" data-error-dialog-title></h2>
          <p data-error-dialog-message></p>
          <button type="button" class="error-dialog-confirm" data-error-dialog-close>确认</button>
        </div>
      </article>`;
    layer.querySelector('[data-error-dialog-close]')?.addEventListener('click', () => {
      layer.classList.remove('is-visible');
      layer.remove();
    });
    document.body.appendChild(layer);
  }
  let imageIndex = Math.floor(Math.random() * ERROR_DIALOG_BACKGROUNDS.length);
  if (ERROR_DIALOG_BACKGROUNDS.length > 1 && imageIndex === lastErrorDialogBackground) {
    imageIndex = (imageIndex + 1 + Math.floor(Math.random() * (ERROR_DIALOG_BACKGROUNDS.length - 1)))
      % ERROR_DIALOG_BACKGROUNDS.length;
  }
  lastErrorDialogBackground = imageIndex;
  const card = layer.querySelector('.error-dialog-card');
  if (card) {
    card.style.backgroundImage = `url("${ERROR_DIALOG_BACKGROUNDS[imageIndex]}")`;
    card.dataset.errorBackground = String(imageIndex + 1);
  }
  const titleNode = layer.querySelector('[data-error-dialog-title]');
  const messageNode = layer.querySelector('[data-error-dialog-message]');
  if (titleNode) titleNode.textContent = title;
  if (messageNode) messageNode.textContent = String(message || '操作未完成，请稍后重试。');
  layer.hidden = false;
  requestAnimationFrame(() => {
    layer.classList.add('is-visible');
    layer.querySelector('[data-error-dialog-close]')?.focus({ preventScroll: true });
  });
}

function showToast(message, { tone = 'auto' } = {}) {
  // Automatic timeout handling is a non-blocking game-status update. Promote
  // real failures to the centered error dialog, but keep "auto discard taken"
  // and "temporary takeover" notices as toasts so they cannot cover the lobby
  // resume control while a detached game continues on the server.
  const automaticTimeoutNotice = /(?:出牌|鸣牌|连续两次)超时/.test(
    String(message || ''),
  );
  if (tone !== 'success' && !automaticTimeoutNotice && isErrorToast(message)) {
    showErrorDialog(message);
    return;
  }
  state.toast = message;
  render();
}

function badge(text, tone = '') {
  return `<span class="badge ${tone}">${esc(text)}</span>`;
}

function activeTurnSeat() {
  const game = state.game;
  if (!game) return null;
  if (game.phase === 'claim') {
    const discarder = Number.isInteger(game.pendingClaim?.from)
      ? game.pendingClaim.from
      : Number.isInteger(game.lastDiscard?.seat)
        ? game.lastDiscard.seat
        : Number.isInteger(game.turn)
          ? game.turn
          : null;
    // Keep response ownership private. During the claim window every viewer
    // sees the next seat highlighted, matching the visible turn order.
    return Number.isInteger(discarder) ? (discarder + 1) % 4 : null;
  }
  return ['human', 'ai'].includes(game.phase) && Number.isInteger(game.turn)
    ? game.turn
    : null;
}

function playerAvatar(player, seat, interactive = true, options = {}) {
  const roomMode = options.room === true;
  const avatar = avatarAsset(player?.avatar, SEAT_AVATAR[seat] || 'east');
  const wind = WIND_LABELS[roomWindForSeat(seat)] || WIND_LABELS[0] || '东';
  const presence = player?.isBot ? 'bot' : player?.connected === false ? 'offline' : 'online';
  const presenceLabel = presence === 'offline' ? '离线' : presence === 'bot' ? '机器人' : '在线';
  const active = activeTurnSeat() === seat;
  const roomReady = Boolean(state.room?.ready?.[seat]);
  const actionAttribute = interactive
    ? roomMode ? `data-room-player-seat="${seat}"` : `data-player-seat="${seat}"`
    : '';
  return `<button type="button" class="avatar-player ${roomMode ? 'room-seat-player' : ''} avatar-${SEAT_CLASS[seat]} presence-${presence} ${active ? 'active' : ''}" ${actionAttribute} data-turn="${active}" aria-label="查看${esc(player?.name || '玩家')}资料，${presenceLabel}${roomMode ? `，${roomReady ? '已准备' : '未准备'}` : ''}${active ? '，当前行动' : ''}">
    <span class="avatar-ring"><img src="${avatar}" alt=""></span>
    <i class="avatar-presence ${presence}" title="${presenceLabel}" aria-hidden="true"></i>
    <span class="avatar-wind">${wind}</span>
    ${playerPlate(player, seat, { omitPlayerData: roomMode })}
    ${roomMode ? `<i class="room-seat-ready-dot ${roomReady ? 'is-ready' : ''}" aria-hidden="true"></i>` : ''}
  </button>`;
}

function playerPlate(player, seat, options = {}) {
  const stats = statsFor(player);
  const active = activeTurnSeat() === seat;
  const dealer = state.match?.dealer === seat;
  return `<span class="player-plate plate-${SEAT_CLASS[seat]} ${active ? 'active' : ''} ${dealer ? 'dealer' : ''}" ${options.omitPlayerData ? '' : `data-player-seat="${seat}"`} data-dealer="${dealer}" data-turn="${active}">
    ${dealer ? '<span class="dealer-mark">庄</span>' : ''}
    <span class="player-wind">${WIND_LABELS[roomWindForSeat(seat)]}</span>
    <span class="player-name">${esc(player.name)}</span>
    <span class="player-score">${Number(player.score).toLocaleString()}点</span>
    <small>${stats.rate.toFixed(1)}%</small>
  </span>`;
}

function renderNav() {
  const profile = clientProfile();
  const navLocked = roomNavigationLocked();
  const pageLabels = {
    rooms: '房间列表',
    room: '房间',
    history: '历史对局',
    leaderboard: '排行榜',
    profile: '个人信息',
    study: '役种实验室',
    rules: '规则说明',
  };
  return `<header class="app-header compact-app-header">
    <button class="brand" data-nav="lobby" ${navLocked ? 'disabled aria-disabled="true" title="当前在房间中，请先退出房间"' : ''}>
      <span class="brand-mark">雀</span>
      <span><b>雀牌传说</b><small>四人立直麻将</small></span>
    </button>
    <div class="compact-page-title">
      <span>当前页面</span>
      <b>${esc(pageLabels[state.page] || '雀牌传说')}</b>
    </div>
    <button class="compact-home-button" data-nav="lobby" ${navLocked ? 'disabled aria-disabled="true"' : ''}>返回主页</button>
    <button class="profile-chip" data-edit-profile title="编辑昵称和头像">
      <img src="${avatarAsset(profile.avatar)}" alt="">
      <span><b>${esc(profile.displayName)}</b><small>编辑资料</small></span>
    </button>
  </header>`;
}

function renderMatchmakingCard() {
  if (!ONLINE_MODE) return '';
  const queue = state.online.matchmaking;
  if (!queue?.queued) return '';
  const filled = Math.max(0, Math.min(4, Number(queue.playerCount) || 1));
  const missing = Math.max(0, 4 - filled);
  const seconds = Math.max(0, Math.ceil(Number(queue.remainingMs || 0) / 1000));
  const waitingForOpponent = filled < Number(queue.minimumPlayers || 2);
  return `<section class="matchmaking-queue" data-matchmaking-queue>
    <div><span>本桌已就位</span><b>${filled} / 4</b></div>
    <p>${filled >= 4
      ? '人数已满，正在进入房间…'
      : waitingForOpponent
        ? '至少 2 名真人才能成桌；只有 1 人时继续等待，不补人机。'
        : seconds > 0
          ? `还差 ${missing} 人；倒计时结束后由服务端补人机，然后进入房间准备。`
          : '倒计时结束，正在补位并进入房间…'}</p>
    <strong>${waitingForOpponent && seconds <= 0 ? '等待对手' : `${seconds}s`}</strong>
    <button class="btn ghost" data-cancel-matchmaking>取消匹配</button>
  </section>`;
}

function seasonCaption(season = {}) {
  const label = String(season.label || 'S1');
  const monthLabel = String(season.monthLabel || '').trim();
  return monthLabel ? `${label} 赛季 · ${monthLabel}` : `${label} 赛季 · 每月重置`;
}

function renderMuseumRecords() {
  if (!state.museum) return '';
  const records = Array.isArray(state.museum.records) ? state.museum.records : [];
  return `<div class="museum-detail" data-scroll-key="yakuman-museum" tabindex="0">
    ${records.map((entry) => {
      const snapshot = entry.snapshot || {};
      const winningHand = Array.isArray(snapshot.winningHand)
        ? snapshot.winningHand
        : Array.isArray(snapshot.hand) ? snapshot.hand : [];
      const melds = Array.isArray(snapshot.melds) ? snapshot.melds : [];
      const meldTileCount = melds.reduce((total, meld) => total + (meld?.tiles?.length || 0), 0);
      return `<article class="museum-record">
        <header>
          <time>${new Date(entry.occurred_at).toLocaleString('zh-CN', { hour12: false })}</time>
          <span>${Number(entry.han || snapshot.han || 0)} 番 · ${Number(snapshot.fu || 0)} 符 · ${esc(snapshot.points?.text || '')}</span>
          <small>${snapshot.winType === 'ron' ? '荣和' : '自摸'} · 共 ${winningHand.length + meldTileCount} 张</small>
        </header>
        <div class="museum-winning-layout">
          <div class="museum-concealed-hand" aria-label="和牌手牌">
            ${winningHand.map((tile) => `<span>${tileImage(tile)}</span>`).join('') || '<em>旧记录未保存完整手牌</em>'}
          </div>
          ${melds.length ? `<div class="museum-meld-groups" aria-label="和牌副露">
            ${melds.map((meld) => `<span class="museum-meld ${esc(meld.type || '')}">
              <small>${meld.type === 'ankan' ? '暗杠' : meld.type === 'kakan' ? '加杠' : meld.type === 'chi' ? '吃' : meld.type === 'pon' ? '碰' : '杠'}</small>
              <i>${(meld.tiles || []).map((tile) => tileImage(tile)).join('')}</i>
            </span>`).join('')}
          </div>` : '<div class="museum-no-meld">门前和牌</div>'}
        </div>
        <div class="museum-yaku">${(snapshot.yaku || []).map((name) => `<span>${esc(displayYakumanName(name))}</span>`).join('')}</div>
      </article>`;
    }).join('') || '<p>暂无详细和牌记录</p>'}
  </div>`;
}

const RANK_TONES = new Set(['white', 'green', 'blue', 'purple', 'gold', 'red']);
const RANK_REFERENCE = [
  { group: '新手', color: 'white', steps: '新手Ⅰ 0 · 新手Ⅱ 50 · 新手Ⅲ 100 · 新手Ⅳ 150 · 新手Ⅴ 200' },
  { group: '老手', color: 'green', steps: '老手Ⅰ 300 · 老手Ⅱ 400 · 老手Ⅲ 500 · 老手Ⅳ 650 · 老手Ⅴ 800' },
  { group: '高手', color: 'blue', steps: '高手Ⅰ 1000 · 高手Ⅱ 1300 · 高手Ⅲ 1600 · 高手Ⅳ 2000 · 高手Ⅴ 2500' },
  { group: '大师', color: 'purple', steps: '大师Ⅰ 3000 · 大师Ⅱ 4000 · 大师Ⅲ 5000 · 大师Ⅳ 6500 · 大师Ⅴ 8000' },
  { group: '宗师', color: 'gold', steps: '宗师 10000+' },
  { group: '和牌特效', color: 'red', steps: '低于满贯 白 · 满贯 绿 · 跳满 蓝 · 倍满 紫 · 三倍满 金 · 役满 红' },
];

function rankToneClass(entry) {
  const tone = RANK_TONES.has(entry?.rankColor) ? entry.rankColor : 'white';
  return `rank-tone-${tone}`;
}

const RANK_BADGE_VERSION = '20261125d';
const RANK_BADGE_FILES = {
  新手: 'rank_newbie',
  老手: 'rank_veteran',
  高手: 'rank_expert',
  大师: 'rank_master',
  宗师: 'rank_grandmaster',
  传奇: 'rank_legend',
};
const HONOR_BADGE_FILES = {
  '雀牌·传奇': 'honor_que_pai',
  '牌艺·传奇': 'honor_pai_yi',
  '时运·传奇': 'honor_shi_yun',
  雀神: 'honor_que_shen',
};

function rankGroupName(rankName) {
  const name = String(rankName || '');
  return Object.keys(RANK_BADGE_FILES).find((group) => name.startsWith(group)) || '';
}

function rankLevelMark(rankName) {
  const match = /[ⅠⅡⅢⅣⅤ]/.exec(String(rankName || ''));
  return match ? match[0] : '';
}

function rankBadgeMarkup(rankName, size = 'sm') {
  const group = rankGroupName(rankName);
  const file = RANK_BADGE_FILES[group];
  if (!file) return `<span class="rank-label-text">${esc(rankName || '未定级')}</span>`;
  const level = rankLevelMark(rankName);
  return `<span class="rank-badge rank-badge-${size}" title="${esc(rankName)}"><img src="./assets/art/ui/rank-badges/${file}.webp?v=${RANK_BADGE_VERSION}" alt="${esc(rankName)}" loading="lazy">${level ? `<i class="rank-badge-level">${level}</i>` : ''}</span>`;
}

function honorBadgeMarkup(name, detail, key) {
  const file = HONOR_BADGE_FILES[name];
  if (!file) return `<span class="legend-honor honor-${esc(key)}" title="${esc(detail)}">${esc(name)}</span>`;
  return `<span class="legend-honor honor-${esc(key)} is-badge" title="${esc(detail || name)}"><img src="./assets/art/ui/rank-badges/${file}.webp?v=${RANK_BADGE_VERSION}" alt="${esc(name)}" loading="lazy"></span>`;
}

function renderLegendHonors(honors) {
  if (!honors?.eligible) return '';
  const badges = Array.isArray(honors.badges) ? honors.badges : [];
  if (!badges.length) {
    return '<div class="legend-honors is-empty"><span>宗师荣誉</span><small>有效半庄超过 1000 局后开始解锁</small></div>';
  }
  return `<div class="legend-honors">${badges.map((badge) => honorBadgeMarkup(badge.name, badge.detail, badge.key)).join('')}</div>`;
}

function renderCareerPanel() {
  const career = state.career;
  const season = career?.season || {};
  const careerStats = career?.career || career || {};
  const viewingSeason = state.profileStatsView !== 'career';
  const tone = rankToneClass(season.rankColor ? season : careerStats);
  return `<article class="service-panel" data-profile-career>
    <header><div><h2>排位数据</h2><p>赛季每月结算一次；本赛季与历史生涯分别统计一位率与场次。</p></div></header>
    ${career ? `<div class="profile-stats-tabs" role="tablist" aria-label="排位统计范围">
      <button class="${viewingSeason ? 'active' : ''}" data-profile-stats="season" role="tab" aria-selected="${viewingSeason}">本赛季 · ${esc(season.label || 'S1')}</button>
      <button class="${viewingSeason ? '' : 'active'}" data-profile-stats="career" role="tab" aria-selected="${!viewingSeason}">历史生涯</button>
    </div>
    ${viewingSeason ? `<div class="career-summary season-summary" data-profile-stats-panel="season">
      <b class="${tone}">${rankBadgeMarkup(season.rankName || career.rankName, 'lg')}</b><strong>${Number(season.rankScore ?? career.rankScore).toLocaleString()}</strong>
      <span>${Number(season.rankedMatches || 0)} 场</span>
      <span>一位率 ${(Number(season.firstRate || 0) * 100).toFixed(1)}%</span>
      <span>赛季 ${Number(season.pointsDelta || 0) >= 0 ? '+' : ''}${Number(season.pointsDelta || 0).toLocaleString()} 分</span>
      <small>${esc(seasonCaption(season))}</small>
      ${renderLegendHonors(career.legendHonors)}
    </div>
    <div class="season-history-list" data-scroll-key="profile-season-history">
      ${(career.seasonHistory || []).map((entry) => `<span class="${entry.key === season.key ? 'current' : ''}"><b>${esc(entry.label)}</b><small>${esc(entry.monthLabel || '')}</small><em>${Number(entry.pointsDelta) >= 0 ? '+' : ''}${Number(entry.pointsDelta).toLocaleString()} 分</em><i>${Number(entry.rankedMatches || 0)} 场 · 一位率 ${(Number(entry.firstRate || 0) * 100).toFixed(1)}%</i></span>`).join('') || '<small>本赛季还没有已完成对局</small>'}
    </div>` : `<div class="career-summary" data-profile-stats-panel="career">
      <b class="${rankToneClass(careerStats.rankColor ? careerStats : career)}">${rankBadgeMarkup(careerStats.rankName || career.rankName, 'lg')}</b><strong>${Number(careerStats.rankScore ?? career.rankScore).toLocaleString()}</strong>
      <span>${Number(careerStats.rankedMatches || 0)} 场</span>
      <span>一位率 ${(Number(careerStats.firstRate || 0) * 100).toFixed(1)}%</span>
      <span>最高 ${Number(careerStats.maxHan || 0)} 番</span>
      <small>历史生涯累计全部房间结算，不随每月赛季重置。</small>
      ${renderLegendHonors(career.legendHonors)}
    </div>`}
    ` : '<div class="empty-box">正在读取生涯数据</div>'}
  </article>`;
}

function renderYakumanPanel() {
  const career = state.career;
  const museumTitle = state.museum
    ? `${esc(displayYakumanName(state.museum.yakuName))} 和牌收藏`
    : '役满收藏室';
  return `<article class="service-panel profile-yakuman-panel" data-profile-museum>
    <header>
      <div><h2>${museumTitle}</h2><p>保留和牌时的全部手牌与副露；不附带房间复盘。</p></div>
      ${state.museum ? '<button type="button" class="btn ghost compact-button" data-close-museum>关闭</button>' : ''}
    </header>
    ${career ? `<div class="museum-shortcuts" data-scroll-key="profile-yakuman-shortcuts">
      <div><small>字面役满</small>${(career.namedYakuman || []).map((entry) => {
        const name = displayYakumanName(entry.yaku_name);
        return `<button data-yakuman-name="${esc(name)}">${esc(name)}<b>${Number(entry.total)}</b></button>`;
      }).join('') || '<em>尚未达成</em>'}</div>
      <div><small>累计役满</small>${(career.countedYakuman || []).map((entry) => {
        const name = displayYakumanName(entry.yaku_name);
        return `<button data-yakuman-name="${esc(name)}">${esc(name)}<b>${Number(entry.total)}</b></button>`;
      }).join('') || '<em>累计 13 番后解锁</em>'}</div>
    </div>
    ${renderMuseumRecords()}` : '<div class="empty-box">正在读取收藏数据</div>'}
  </article>`;
}

function renderAiTrainingPanel() {
  const status = state.aiTraining;
  if (!status) {
    return `<article class="service-panel ai-training-panel">
      <header><div><h2>AIOA 离线训练</h2><p>随机机器人池自对弈，按半庄排位分变化调参。</p></div></header>
      <div class="empty-box">训练状态读取中…</div>
    </article>`;
  }
  const weights = status.weights || {};
  const recent = Array.isArray(status.recent) ? status.recent.slice(-5).reverse() : [];
  const signed = (value) => `${Number(value) >= 0 ? '+' : ''}${Math.round(Number(value) || 0)}`;
  return `<article class="service-panel ai-training-panel" data-ai-training-panel>
    <header><div><h2>AIOA 离线训练</h2><p>随机三个机器人打半庄，奖励=该场排位分变化；越靠前的名次分越高。</p></div></header>
    <div class="ai-training-metrics">
      <div><b>${Number(status.matches) || 0}</b><span>已完成半庄</span></div>
      <div><b>${signed(status.averageDelta)}</b><span>场均分变化</span></div>
      <div><b>${signed(status.ema)}</b><span>近期均值</span></div>
      <div><b>${status.bestDelta === null || status.bestDelta === undefined ? '—' : signed(status.bestDelta)}</b><span>单场最佳</span></div>
    </div>
    <div class="ai-training-weights">
      <span>进攻 ${Number(weights.offense || 0).toFixed(2)}</span>
      <span>防守 ${Number(weights.defense || 0).toFixed(2)}</span>
      <span>速度 ${Number(weights.speed || 0).toFixed(2)}</span>
      <span>攻守基线 ${Number(weights.attackBias || 0).toFixed(2)}</span>
      <span>步长 ${Number(status.step || 0).toFixed(3)}</span>
    </div>
    ${recent.length ? `<div class="ai-training-history">${recent.map((entry) => `
      <div><b>${Number(entry.rank)}位</b><span>${Number(entry.score).toLocaleString()} 点</span><em class="${Number(entry.delta) >= 0 ? 'is-up' : 'is-down'}">${signed(entry.delta)}</em></div>`).join('')}</div>` : '<div class="empty-box">还没有完成训练半庄。</div>'}
    ${status.lastError ? `<p class="ai-training-error">最近一次训练失败：${esc(status.lastError)}</p>` : ''}
    <div class="ai-training-actions">
      <button type="button" class="btn gold" data-ai-training-start ${status.running ? 'disabled' : ''}>${status.running ? '训练中…' : '开始训练'}</button>
      <button type="button" class="btn ghost" data-ai-training-stop ${status.running ? '' : 'disabled'}>暂停训练</button>
    </div>
  </article>`;
}

function renderLeaderboardPanel() {
  const leaderboard = state.leaderboard.slice(0, 100);
  const season = state.leaderboardSeason || {};
  const seasons = state.leaderboardSeasons.length ? state.leaderboardSeasons : [season];
  const selfAccountId = onlineAccountId();
  const leaderboardSelf = state.leaderboardCurrentUser
    || state.leaderboard.find((entry) => entry.userId === selfAccountId)
    || null;
  const selfInTop = Boolean(leaderboardSelf
    && leaderboard.some((entry) => entry.userId === leaderboardSelf.userId));
  const row = (entry, selfRow = false) => `<li class="${entry.userId === selfAccountId || selfRow ? 'is-self' : ''}" data-leaderboard-user="${esc(entry.userId)}" data-leaderboard-rank-score="${Number(entry.rankScore)}" data-leaderboard-season-points="${Number(entry.seasonPoints ?? entry.dailyPoints)}" data-leaderboard-daily-points="${Number(entry.seasonPoints ?? entry.dailyPoints)}"${selfRow ? ' data-leaderboard-self' : ''}>
    <b class="leaderboard-position">${entry.position}</b>
    <button type="button" class="leaderboard-avatar" data-leaderboard-profile="${esc(entry.userId)}" aria-label="查看 ${esc(entry.displayName)} 的个人信息">
      <img src="${esc(avatarAsset(entry.avatar))}" alt="${esc(entry.displayName)} 的头像">
    </button>
    <span class="leaderboard-identity">
      <b>${esc(entry.displayName)}${entry.isBot ? ' · 人机' : ''}${entry.userId === selfAccountId ? ' · 我' : ''}${selfRow ? ' · 我的单排排名' : ''}</b>
      <small class="leaderboard-rank-line ${rankToneClass(entry)}">${rankBadgeMarkup(entry.rankName, 'sm')} · 段位分 ${Number(entry.rankScore).toLocaleString()}</small>
      <small class="leaderboard-daily">排位 ${Number(entry.seasonPoints ?? entry.dailyPoints) >= 0 ? '+' : ''}${Number(entry.seasonPoints ?? entry.dailyPoints).toLocaleString()} 分 · ${Number(entry.seasonMatches ?? entry.rankedMatches)} 场</small>
    </span>
    <em class="leaderboard-winrate">${(Number(entry.firstRate) * 100).toFixed(1)}%<small>一位率</small></em>
  </li>`;
  return `<article class="service-panel leaderboard-panel" data-leaderboard-page>
    <header class="leaderboard-panel-head"><div><h2>${esc(season.label || 'S1')} 赛季排位排行榜</h2></div></header>
    <div class="leaderboard-season-tabs" data-scroll-key="leaderboard-season-tabs" role="tablist" aria-label="选择排行榜赛季">
      ${seasons.filter(Boolean).map((entry) => `<button class="${entry.key === (season.key || state.leaderboardSeasonKey) ? 'active' : ''}" data-leaderboard-season="${esc(entry.key)}" role="tab" aria-selected="${entry.key === (season.key || state.leaderboardSeasonKey)}">${esc(entry.label)}<small>${esc(entry.monthLabel || '')}${entry.current ? ' · 当前' : ''}</small></button>`).join('')}
    </div>
    <ol class="leaderboard-list leaderboard-page-list" data-scroll-key="leaderboard-page-list">
      ${leaderboard.map((entry) => row(entry)).join('')
        || '<li class="leaderboard-empty"><span>该赛季暂无排位对局</span></li>'}
      ${!selfInTop && leaderboardSelf ? `<li class="leaderboard-self-separator" aria-hidden="true">我的排位排名</li>${row(leaderboardSelf, true)}` : ''}
    </ol>
  </article>`;
}

function renderSocialPanel() {
  const friends = state.social?.friends || [];
  const selfAccountId = onlineAccountId();
  return `<article class="service-panel" data-profile-social>
    <header><div><h2>好友与私聊</h2><p>牌桌点击其他玩家即可发送好友申请或私聊。</p></div></header>
    <div class="friend-list" data-scroll-key="profile-friend-list">
      ${friends.map((friend) => `<div><span>${esc(friend.displayName)}<small class="${rankToneClass(friend)}">${rankBadgeMarkup(friend.rankName, 'xs')} · ${friend.status === 'accepted' ? '好友' : '待确认'}</small></span>
        ${friend.status === 'pending' ? `<button class="btn ghost" data-accept-friend="${esc(friend.userId)}">接受</button>` : `<button class="btn ghost" data-message-friend="${esc(friend.userId)}" data-message-name="${esc(friend.displayName)}">私聊</button>`}
      </div>`).join('') || '<div class="empty-box">还没有好友</div>'}
    </div>
    <div class="message-thread" data-scroll-key="profile-message-thread">
      ${(state.social?.messages || []).slice(0, 12).map((message) => {
        const outgoing = message.from_user === selfAccountId;
        const friend = friends.find((entry) => entry.userId === (outgoing ? message.to_user : message.from_user));
        return `<p class="${outgoing ? 'outgoing' : ''}"><small>${outgoing ? '你' : esc(friend?.displayName || '玩家')}</small>${esc(message.body)}</p>`;
      }).join('') || '<small>与好友的私聊会显示在这里。</small>'}
    </div>
  </article>`;
}

function replayEventState(round, step) {
  const events = Array.isArray(round?.events) ? round.events : [];
  const event = events[Math.max(0, Math.min(step, events.length - 1))] || null;
  return {
    event,
    snapshot: event?.state || {
      hands: round?.initialHands || [],
      melds: [[], [], [], []],
      rivers: [[], [], [], []],
      riichi: [false, false, false, false],
      riichiDiscardIndices: [null, null, null, null],
      wallCount: '--',
      doraIndicators: round?.doraIndicators || [],
      turn: round?.dealerSeat,
    },
  };
}

function replayVisualSource(visualSeat) {
  if (state.replayView !== 'player') return visualSeat;
  return (Number(state.replaySeat || 0) + visualSeat) % 4;
}

function replayVisualForSource(sourceSeat) {
  if (state.replayView !== 'player' || !Number.isInteger(sourceSeat)) return sourceSeat;
  return (sourceSeat - Number(state.replaySeat || 0) + 4) % 4;
}

function replayTileIsKnown(tile) {
  if (tile === null || tile === undefined || tile === '') return false;
  const value = Number(tile);
  return Number.isInteger(value) && value >= 0 && value < 34;
}

function replayIntegerOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isInteger(number) ? number : null;
}

function winningHandSnapshot(hand, winType, winTile, includeWinTile = false) {
  const values = Array.isArray(hand)
    ? hand.filter((tile) => Number.isInteger(Number(tile))).map(Number)
    : [];
  const tile = replayTileIsKnown(winTile) ? Number(winTile) : null;
  if (includeWinTile && tile !== null) values.push(tile);
  values.sort((left, right) => left - right);
  return {
    hand: values,
    winTile: tile,
    winIndex: tile === null ? -1 : values.lastIndexOf(tile),
  };
}

function replayAnimationKey(event) {
  if (!event) return '';
  return [
    Number(state.replayRound) || 0,
    Number(state.replayStep) || 0,
    event.type || '',
    Number.isInteger(event.seat) ? event.seat : '',
    Number.isInteger(event.tile) ? event.tile : '',
  ].join('-');
}

// Re-rendering the replay stage (round drawer, centre card, view switch) must
// not replay a one-shot call animation. Remember every animation key already
// shown for the current replay.
function replayAnimationOnce(kind, key) {
  if (!key) return false;
  state.replayPlayedAnimations ||= {};
  const id = `${kind}:${key}`;
  if (state.replayPlayedAnimations[id]) return false;
  state.replayPlayedAnimations[id] = true;
  return true;
}

function replaySoundForEvent(event) {
  if (!event) return [];
  if (event.type === 'discard') return ['discard'];
  if (event.type === 'riichi') return ['riichi', 'voice-riichi'];
  if (event.type === 'chi') return ['call', 'voice-chi'];
  if (event.type === 'pon') return ['call', 'voice-pon'];
  if (event.type === 'kan' || event.type === 'ankan' || event.type === 'kakan') {
    return ['kan', 'voice-kan'];
  }
  if (event.type === 'golden-finger') return ['call'];
  if (event.type === 'win') return [];
  if (event.type === 'draw-round') return ['ryuukyoku', 'voice-ryuukyoku'];
  return [];
}

function replayWinOutcome(round, event) {
  const summaryRounds = Array.isArray(state.replay?.rounds) ? state.replay.rounds : [];
  const summary = summaryRounds.find((entry) => Number(entry?.index) === Number(round?.index))
    || summaryRounds[Number(state.replayRound) || 0]
    || {};
  const names = Array.isArray(event?.yaku)
    ? event.yaku
    : Array.isArray(summary?.yaku)
      ? summary.yaku
      : Array.isArray(round?.yaku) ? round.yaku : [];
  const yaku = names.map((name) => ({ name: String(name || '') }));
  return {
    type: 'win',
    winner: event?.seat,
    fromSeat: event?.from ?? null,
    winType: event?.winType === 'ron' ? 'ron' : 'tsumo',
    winTile: event?.tile,
    honba: Number(round?.honba ?? summary?.honba) || 0,
    result: {
      han: Number(event?.han ?? round?.han ?? summary?.han) || 0,
      fu: Number(event?.fu ?? round?.fu ?? summary?.fu) || 0,
      yaku,
      dora: Number(event?.dora ?? (names.includes('宝牌') ? 1 : 0)),
      uraDora: Number(event?.uraDora ?? (names.includes('里宝牌') ? 1 : 0)),
    },
  };
}

async function playReplayWinVoiceSequence(round, event) {
  const outcome = replayWinOutcome(round, event);
  playSound(outcome.winType === 'ron' ? 'ron' : 'win');
  const declarationName = outcome.winType === 'ron' ? 'voice-ron' : 'voice-tsumo';
  const declarationAudio = playSound(declarationName);
  const token = voiceSequenceState.token;
  // Let the "自摸/荣和" clip finish, then keep the shorter replay pause.
  const continued = await waitForVoiceSequence(
    soundClipRemainingMs(declarationAudio, declarationName) + 450,
    token,
  );
  if (!continued) return false;
  const items = winAnnouncementItems(outcome);
  if (!items.length) return false;
  return playVoiceSequence(items);
}

function syncReplayStepSound(roundIndex, step, event) {
  const key = `${roundIndex}:${step}:${event?.type || ''}`;
  if (state.replaySoundKey === key) return;
  state.replaySoundKey = key;
  if (!state.soundEnabled) return;
  cancelVoiceSequence();
  const round = state.replay?.replay?.rounds?.[roundIndex];
  if (event?.type === 'win') {
    playReplayWinVoiceSequence(round, event);
    return;
  }
  const sounds = replaySoundForEvent(event);
  for (const sound of sounds) playSound(sound);
}

function renderReplayHand(visualSeat, sourceSeat, snapshot, record, round, currentEvent) {
  const sourceHand = snapshot.hands?.[sourceSeat] || round.initialHands?.[sourceSeat] || [];
  const className = SEAT_CLASS[visualSeat];
  const seatPlan = seatGroupPlan(sourceHand.length, snapshot.melds?.[sourceSeat] || []);
  const won = currentEvent?.type === 'win'
    && currentEvent.seat === sourceSeat;
  // A winning hand is laid face-up even in another player's observer view.
  // Only ordinary concealed hands stay behind tile backs.
  const revealed = state.replayView === 'god'
    || sourceSeat === Number(state.replaySeat || 0)
    || won;
  const pose = won ? 'flat' : 'stand';
  const yaw = seatTileYaw(visualSeat);
  const animationKey = won ? replayAnimationKey(currentEvent) : '';
  const replayWinTile = won && Number.isInteger(Number(currentEvent?.tile))
    ? Number(currentEvent.tile)
    : null;
  const replayWinIndex = replayWinTile === null
    ? -1
    : sourceHand.lastIndexOf(replayWinTile);
  const winAttributes = won
    ? `data-replay-action-animating="win" data-replay-animation-key="${esc(animationKey)}"`
    : '';
  const handBody = (tile) => (
    revealed && replayTileIsKnown(tile)
      ? ptFaceImage(tile)
      : physicalBackBody()
  );
  if (visualSeat === 0) {
    return `<div class="pt-hand-zone ${won ? 'replay-winning-hand' : ''}" data-replay-hand="${sourceSeat}" data-hand-count="${sourceHand.length}" data-winning-index="${replayWinIndex}" ${winAttributes}>
      <div class="pt-hand-row">
        ${sourceHand.map((tile, index) => `<span class="pt-mount pt-hand-button" ${tableTileAttributes(seatTilePoint(seatPlan.hand[index]?.center || 0, visualSeat), yaw, pose)} title="${revealed && replayTileIsKnown(tile) ? tileName(tile) : '牌背'}" data-replay-hand-index="${index}" data-replay-hand-value="${Number.isInteger(Number(tile)) ? Number(tile) : ''}"${index === replayWinIndex ? ' data-replay-winning-tile="true"' : ''}>
          ${physicalStandingTile(handBody(tile))}
        </span>`).join('')}
      </div>
    </div>`;
  }
  return `<div class="pt-opponent-hand ${revealed ? 'is-revealed' : ''} ${won ? 'replay-winning-hand' : ''}" data-replay-hand="${sourceSeat}" data-hand-count="${sourceHand.length}" data-winning-index="${replayWinIndex}" ${winAttributes}>
    <div class="pt-back-hand">
      ${sourceHand.map((tile, index) => `<span class="pt-mount pt-hidden-tile" ${tableTileAttributes(seatTilePoint(seatPlan.hand[index]?.center || 0, visualSeat), yaw, pose)} title="${revealed && replayTileIsKnown(tile) ? tileName(tile) : '牌背'}" data-replay-hand-index="${index}" data-replay-hand-value="${Number.isInteger(Number(tile)) ? Number(tile) : ''}"${index === replayWinIndex ? ' data-replay-winning-tile="true"' : ''}>
        ${physicalStandingTile(handBody(tile))}
      </span>`).join('')}
    </div>
  </div>`;
}

function renderReplayRiver(visualSeat, sourceSeat, snapshot, currentEvent) {
  const river = snapshot.rivers?.[sourceSeat] || [];
  const className = SEAT_CLASS[visualSeat];
  const declarationIndex = snapshot.riichiDiscardIndices?.[sourceSeat];
  const dense = river.length > 18;
  const discardAnimation = ['discard', 'riichi'].includes(currentEvent?.type)
    && currentEvent.seat === sourceSeat
    && river.length > 0
    && replayAnimationOnce('discard', replayAnimationKey(currentEvent));
  const animationKey = discardAnimation ? replayAnimationKey(currentEvent) : '';
  const animatedIndex = discardAnimation ? river.length - 1 : -1;
  const discardFlight = animatedIndex >= 0
    ? physicalDiscardFlight(
      className,
      river[animatedIndex],
      animationKey,
      riverTilePoint(className, animatedIndex, river.length, dense, snapshot.riichiDiscardIndices),
      true,
    )
    : '';
  return `<div class="pt-river pt-river-${className} ${dense ? 'is-dense' : ''}" data-replay-river="${sourceSeat}" data-river-count="${river.length}">
    ${river.map((tile, index) => {
      const animated = discardAnimation && index === river.length - 1;
      const point = riverTilePoint(className, index, river.length, dense, snapshot.riichiDiscardIndices);
      return `<span class="pt-river-tile ${index === river.length - 1 ? 'is-latest' : ''} ${animated ? 'discard-animating' : ''} ${declarationIndex === index ? 'is-riichi-declaration' : ''}" data-river-index="${index}" style="${riverTilePosition(className, index, river.length, dense, snapshot.riichiDiscardIndices)}" ${tableTileAttributes({ x: point.worldX, y: point.worldY }, seatTileYaw(visualSeat, declarationIndex === index ? 90 : 0), 'flat')} title="${tileName(tile)}" ${animated ? `data-replay-action-animating="discard" data-replay-animation-key="${esc(animationKey)}"` : ''}${declarationIndex === index ? ' data-riichi-declaration="true"' : ''}>${physicalFlatTile(ptFaceImage(tile))}</span>`;
    }).join('')}
    ${discardFlight}
  </div>`;
}

function renderReplaySeat(visualSeat, sourceSeat, snapshot, record, currentEvent) {
  const className = SEAT_CLASS[visualSeat];
  const player = record.players?.[sourceSeat] || {};
  const fallbackRound = record.replay?.rounds?.[Number(state.replayRound) || 0];
  const dealer = Number(snapshot.dealer ?? fallbackRound?.dealerSeat ?? 0);
  const score = Number(snapshot.scores?.[sourceSeat]);
  const activeSource = Number.isInteger(currentEvent?.seat)
    ? currentEvent.seat
    : Number(snapshot.turn);
  const active = replayVisualForSource(activeSource) === visualSeat;
  const riichi = Boolean(snapshot.riichi?.[sourceSeat]);
  const dealerSeat = Number.isInteger(dealer) ? dealer : 0;
  const wind = WIND_LABELS[(sourceSeat - dealerSeat + 4) % 4] || WIND_LABELS[0];
  const presence = player.isBot ? 'bot' : player.connected === false ? 'offline' : 'online';
  return `<div class="avatar-player avatar-${className} presence-${presence} ${active ? 'active' : ''}" data-replay-player="${sourceSeat}" data-turn="${active}" aria-label="${esc(player.name || `玩家${sourceSeat + 1}`)}，${active ? '当前行动' : '等待'}">
    <span class="avatar-ring"><img src="${avatarAsset(player.avatar, SEAT_AVATAR[sourceSeat])}" alt=""></span>
    <i class="avatar-presence ${presence}" aria-hidden="true"></i>
    <span class="avatar-wind">${wind}</span>
    <span class="player-plate plate-${className} ${active ? 'active' : ''} ${sourceSeat === dealerSeat ? 'dealer' : ''}">
      ${sourceSeat === dealerSeat ? '<span class="dealer-mark">庄</span>' : ''}
      <span class="player-wind">${wind}</span>
      <span class="player-name">${esc(player.name || `玩家${sourceSeat + 1}`)}</span>
      <span class="player-score">${Number.isFinite(score) ? `${score.toLocaleString()}点` : '点数未记录'}</span>
      <small>${riichi ? '已立直' : active ? '当前行动' : '对局中'}</small>
    </span>
  </div>`;
}

function renderReplayPlayers(record, round, step) {
  const events = Array.isArray(round?.events) ? round.events : [];
  const safeStep = events.length ? Math.max(0, Math.min(step, events.length - 1)) : 0;
  const { event, snapshot } = replayEventState(round, safeStep);
  const visualPlayers = [0, 1, 2, 3].map((visualSeat) => ({
    visualSeat,
    sourceSeat: replayVisualSource(visualSeat),
  }));
  return `<div class="table-scene-hud replay-player-hud" data-replay-player-hud>
    ${visualPlayers.map(({ visualSeat, sourceSeat }) => (
      renderReplaySeat(visualSeat, sourceSeat, snapshot, record, event)
    )).join('')}
    ${renderReplayDoraPanel(round, snapshot)}
  </div>`;
}

function renderReplayMeldZone(visualSeat, sourceSeat, snapshot, currentEvent, handCount = 13) {
  const melds = snapshot.melds?.[sourceSeat] || [];
  const className = SEAT_CLASS[visualSeat];
  const seatPlan = seatGroupPlan(handCount, melds);
  const hideConcealedKan = state.replayView === 'player'
    && sourceSeat !== Number(state.replaySeat);
  if (!melds.length) return '';
  const callAnimation = ['chi', 'pon', 'kan', 'ankan', 'kakan'].includes(currentEvent?.type)
    && currentEvent.seat === sourceSeat
    && melds.length
    && replayAnimationOnce('meld', replayAnimationKey(currentEvent));
  const animationKey = callAnimation ? replayAnimationKey(currentEvent) : '';
  return `<div class="pt-meld-zone" data-replay-meld-zone="${sourceSeat}">
    ${melds.map((meld, meldIndex) => {
      const animated = callAnimation && meldIndex === melds.length - 1;
      const backIndices = new Set(Array.isArray(meld.backIndices) ? meld.backIndices : [0, 3]);
      const calledIndex = meldCalledIndex(meld);
      const meldPlan = seatPlan.melds[meldIndex];
      const concealedKan = meld.type === 'ankan' && snapshot.phase !== 'result'
        && (meld.hiddenTiles === true || hideConcealedKan);
      return `<span class="pt-meld pt-meld-${esc(meld.type || 'call')} ${animated ? 'replay-meld-animating' : ''}" data-meld-index="${meldIndex}" ${animated ? `data-replay-action-animating="${esc(currentEvent.type)}" data-replay-animation-key="${esc(animationKey)}"` : ''}>
      ${(meld.tiles || []).map((tile, index) => {
        const placement = meldPlan?.tiles?.[index];
        const horizontal = Boolean(placement?.horizontal);
        const point = placement
          ? toWorldPoint(placement.center, TABLE_GEOMETRY.seatDistance, visualSeat)
          : seatTilePoint(0, visualSeat);
        const attributes = `${tableTileAttributes(point, seatTileYaw(visualSeat, horizontal ? 90 : 0), 'flat')} style="--pt-tile-step:${Number(placement?.step || TABLE_GEOMETRY.tileWidth).toFixed(6)}px"`;
        return concealedKan && backIndices.has(index)
          ? `<i class="pt-meld-tile" ${attributes} data-meld-index="${meldIndex}" data-tile-index="${index}" data-meld-tile="${tile}" data-ankan-orientation="back">${physicalFlatTile(physicalBackBody())}</i>`
          : `<i class="pt-meld-tile ${horizontal ? 'is-horizontal is-called-tile' : ''}" ${attributes} data-meld-index="${meldIndex}" data-tile-index="${index}" data-meld-tile="${tile}"${index === calledIndex ? ' data-called-tile="true"' : ''}${meld.type === 'ankan' ? ' data-ankan-orientation="face"' : ''}>${physicalFlatTile(ptFaceImage(tile))}</i>`;
      }).join('')}
    </span>`;
    }).join('')}
  </div>`;
}

function renderReplayDoraPanel(round, snapshot) {
  const indicators = Array.isArray(snapshot.doraIndicators) ? snapshot.doraIndicators : [];
  if (!indicators.length) return '';
  return `<div class="dora-panel replay-dora-panel" data-replay-dora>
    <span class="panel-kicker">宝牌指示牌</span>
    <div class="dora-tiles">${indicators.map((tile, index) => (
      replayTileIsKnown(tile)
        ? `<span class="dora-indicator" data-dora-index="${index}">${tileImage(tile)}</span>`
        : ''
    )).join('')}</div>
    <small>${esc(round?.label || '本局')}</small>
  </div>`;
}

function renderReplayActionOverlay(event) {
  const labels = {
    riichi: { text: '立直', detail: '宣告立直' },
    chi: { text: '吃', detail: '完成顺子' },
    pon: { text: '碰', detail: '完成刻子' },
    kan: { text: '杠', detail: '明杠' },
    ankan: { text: '暗杠', detail: '四张同牌' },
    kakan: { text: '杠', detail: '加杠' },
    'golden-finger': { text: '金手指', detail: event?.detail || '替换一张手牌' },
    win: { text: '和', detail: event?.winType === 'tsumo' ? '自摸和牌' : '荣和' },
    'draw-round': { text: '流局', detail: '本局结束' },
  };
  const label = labels[event?.type];
  if (!label) return '';
  const animationKey = replayAnimationKey(event);
  if (!replayAnimationOnce('announce', animationKey)) return '';
  const sourceSeat = Number.isInteger(event?.seat) ? event.seat : null;
  const visualSeat = sourceSeat === null
    ? null
    : state.replayView === 'player'
      ? (sourceSeat - Number(state.replaySeat || 0) + 4) % 4
      : sourceSeat;
  const seatClass = Number.isInteger(visualSeat)
    ? `call-seat-${SEAT_CLASS[visualSeat] || 'bottom'}`
    : 'call-seat-center';
  return `<div class="call-announcement replay-action-call replay-action-${esc(event.type)} ${seatClass} ${Number.isInteger(visualSeat) ? '' : 'is-seat-anchored'}" role="status" aria-live="polite" data-replay-action-announcement="${esc(event.type)}" data-replay-action-kind="${esc(event.type)}" data-replay-action-tile="${Number.isInteger(Number(event?.tile)) ? Number(event.tile) : ''}" data-replay-action-meld-index="${Number.isInteger(Number(event?.meldIndex)) ? Number(event.meldIndex) : ''}" data-replay-action-tile-index="${Number.isInteger(Number(event?.tileIndex)) ? Number(event.tileIndex) : ''}" data-replay-action-seat="${Number.isInteger(visualSeat) ? visualSeat : ''}" data-replay-action-source-seat="${Number.isInteger(sourceSeat) ? sourceSeat : ''}" data-replay-action-animating="${esc(event.type)}" data-replay-animation-key="${esc(animationKey)}">
    <strong class="call-announcement-text">${label.text}</strong>
    <span>${esc(event.detail || label.detail)}</span>
  </div>`;
}

function renderReplayBoard(record, round, step) {
  const events = Array.isArray(round?.events) ? round.events : [];
  const safeStep = events.length ? Math.max(0, Math.min(step, events.length - 1)) : 0;
  const { event, snapshot } = replayEventState(round, safeStep);
  const dealerSeat = Number(snapshot.dealer ?? round?.dealerSeat ?? 0);
  const dealerName = record.players?.[dealerSeat]?.name || '未记录';
  const wallCount = Number.isFinite(Number(snapshot.wallCount)) ? Number(snapshot.wallCount) : '--';
  const activeSource = Number.isInteger(event?.seat) ? event.seat : snapshot.turn;
  // The table is a fixed physical object. A player-view change orbits the
  // whole table with one camera transform; it must never remap or rotate each
  // seat's tiles independently.
  const sourceSeats = [0, 1, 2, 3];
  const centerRiichi = sourceSeats.map((sourceSeat) => Boolean(snapshot.riichi?.[sourceSeat]));
  const replayRigs = sourceSeats.map((sourceSeat) => {
    const sourceHand = snapshot.hands?.[sourceSeat] || round.initialHands?.[sourceSeat] || [];
    const seatMelds = snapshot.melds?.[sourceSeat] || [];
    const denseCalls = sourceHand.length + seatMelds.length * 3 > 15;
    return renderPlayerTileRig(
      SEAT_CLASS[sourceSeat],
      renderReplayHand(sourceSeat, sourceSeat, snapshot, record, round, event),
      renderReplayMeldZone(sourceSeat, sourceSeat, snapshot, event, sourceHand.length),
      sourceSeat === Number(state.replaySeat || 0) && denseCalls,
      sourceHand.length,
      state.replayView === 'player' && sourceSeat === Number(state.replaySeat || 0),
      seatMelds,
    );
  }).join('');
  return `<div class="physical-table-world replay-board" data-replay-board data-physical-table>
    ${replayRigs}
    ${sourceSeats.map((sourceSeat) => renderReplayRiver(sourceSeat, sourceSeat, snapshot, event)).join('')}
    ${renderRoundCenter({
      dice: round?.dice || snapshot.dice,
      activeSeat: activeSource,
      roundWind: round?.wind || 'E',
      roundNumber: round?.roundNumber || 1,
      dealerName,
      honba: round?.honba || 0,
      wallCount,
      riichi: centerRiichi,
      sourceSeats,
      seatWinds: sourceSeats.map((sourceSeat) => seatWindLabel(sourceSeat, dealerSeat)),
      replay: true,
      riichiAnimationSeat: event?.type === 'riichi' && Number.isInteger(event.seat)
        ? event.seat
        : null,
      inactive: snapshot.phase === 'result',
    })}
  </div>`;
}

function renderReplayHandHint() {
  const record = state.replay;
  const rounds = record?.replay?.rounds || [];
  const round = rounds[Math.max(0, Math.min(Number(state.replayRound) || 0, rounds.length - 1))];
  const events = Array.isArray(round?.events) ? round.events : [];
  const step = Math.max(0, Math.min(Number(state.replayStep) || 0, Math.max(0, events.length - 1)));
  const { snapshot } = round ? replayEventState(round, step) : { snapshot: null };
  const hand = snapshot?.hands?.[Number(state.replaySeat || 0)] || [];
  return `<div class="pt-hand-hint table-status-hint replay-hand-hint" aria-live="polite">
    <span>复盘手牌 · ${hand.length} 张</span>
  </div>`;
}

function renderReplayEventReadout(event) {
  const drawTransfers = event?.type === 'draw-round' && Array.isArray(event.transfers)
    ? event.transfers
    : [];
  const drawFlow = event?.type === 'draw-round'
    ? `<div class="replay-draw-flow" data-replay-draw-flow>
        ${drawTransfers.length
          ? drawTransfers.map((entry) => `<span><b>${esc(state.replay?.players?.[entry.from]?.name || `玩家${entry.from + 1}`)}</b><i>→</i><b>${esc(state.replay?.players?.[entry.to]?.name || `玩家${entry.to + 1}`)}</b><em>${Number(entry.amount || 0).toLocaleString()}点</em></span>`).join('')
          : '<span class="is-idle">本局无点数支付</span>'}
        ${Number(event.sticksInPot || 0) > 0
          ? `<small>供托 ${Number(event.sticksInPot)} 枚保留至下一局</small>`
          : ''}
      </div>`
    : '';
  return `<div class="replay-event-readout" data-replay-event-readout>
    <span data-replay-event-type>${event ? eventTypeLabel(event.type) : '开局'}</span>
    <b data-replay-event-detail>${esc((event?.detail || '本局开始') + (event?.botReason ? ` · ${event.botReason}` : ''))}</b>
    <small data-replay-event-time>${event?.at ? new Date(event.at).toLocaleString('zh-CN', { hour12: false }) : '初始状态'}</small>
    ${drawFlow}
  </div>`;
}

function renderReplayStage(record, round, step) {
  const events = Array.isArray(round?.events) ? round.events : [];
  const safeStep = events.length ? Math.max(0, Math.min(step, events.length - 1)) : 0;
  const event = events[safeStep] || null;
  return `<div class="replay-stage" data-replay-stage>
    ${renderReplayBoard(record, round, step)}
  </div>`;
}

function renderReplayPage() {
  const record = state.replay;
  if (!record) return '';
  const rounds = record.replay?.rounds || [];
  const roundIndex = Math.min(Math.max(0, state.replayRound), Math.max(0, rounds.length - 1));
  const round = rounds[roundIndex];
  const events = Array.isArray(round?.events) ? round.events : [];
  const maxStep = Math.max(0, events.length - 1);
  const step = Math.min(Math.max(0, Number(state.replayStep) || 0), maxStep);
  state.replayStep = step;
  const event = events[step] || null;
  syncReplayStepSound(roundIndex, step, event);
  // Both replay views use the same physical table composition as a live
  // room. God view is the end-of-hand/open-table view: every concealed hand
  // lies face-up on the table. Player view keeps the other seats standing so
  // switching views moves the camera instead of replacing the 3D scene.
  const replayPose = state.replayView === 'god' ? 'flat' : 'stand';
  const replayOrbitYaw = state.replayView === 'player'
    ? (Number(state.replaySeat || 0) * 90)
    : 0;
  const tableArt = tableThemeAsset(clientProfile().tableTheme);
  return `<main class="table-page physical-table-page replay-page ${state.replayRoundsOpen ? 'has-round-drawer' : ''}" data-replay-page data-replay-panel data-physical-pose="${replayPose}" data-ui-layout="saved-current" style="${tableLayoutStyle()};${geometryCssVariables()}">
    <div class="physical-stage">
      <img class="physical-bg" src="${roomTableBackground()}" alt="">
      <div class="physical-camera" data-table-camera>
        <div class="physical-orbit" data-table-orbit style="--physical-orbit-yaw:${replayOrbitYaw}deg">
          <div class="physical-felt replay-felt">
            <img class="physical-table-art" src="${tableArt}" alt="">
            ${round ? renderReplayStage(record, round, step) : '<div class="replay-stage replay-empty-stage" data-replay-stage><div class="empty-box">这一局没有可用回放事件。</div></div>'}
          </div>
        </div>
      </div>
    </div>
    <div class="table-ui-layer" data-table-ui-layer>
      <div class="replay-scene-hud">
        ${round ? renderReplayPlayers(record, round, step) : ''}
        ${round ? renderReplayHandHint() : ''}
        <header class="replay-toolbar">
          <button class="replay-back" data-close-replay aria-label="关闭复盘并返回">‹ 返回</button>
          <div class="replay-toolbar-title">
            <b>${record.botExhibition ? '机器人观战' : '对局复盘'}</b>
            <span>${record.botExhibition ? '上帝视角 · 已完成半庄' : `房间 ${esc(record.roomId || '—')}`}</span>
          </div>
          <div class="replay-toolbar-round">
            <span>${esc(round?.label || '无可用子局')}</span>
            <b data-replay-step-label>第 ${events.length ? step + 1 : 0} / ${events.length} 步</b>
          </div>
          <div class="replay-toolbar-actions">
            <button data-toggle-replay-rounds aria-expanded="${state.replayRoundsOpen ? 'true' : 'false'}">局目 ${roundIndex + 1}/${Math.max(1, rounds.length)}</button>
            ${state.replayView === 'player' ? `<select data-replay-seat aria-label="选择玩家视角">${record.players.map((player) => {
              const seat = playerSeatValue(player, 0);
              return `<option value="${seat}" ${seat === state.replaySeat ? 'selected' : ''}>${esc(player.name)}</option>`;
            }).join('')}</select>` : ''}
            ${record.botExhibition ? `${record.matchTotal ? `<select data-bot-spectator-match aria-label="选择机器人对局">${Array.from({ length: record.matchTotal }, (_, index) => `<option value="${index + 1}" ${record.matchNumber === index + 1 ? 'selected' : ''}>第 ${index + 1} 场</option>`).join('')}</select>` : ''}<button data-bot-spectator-play aria-pressed="${Boolean(botSpectatorTimer)}">${botSpectatorTimer ? '暂停' : '播放'}</button>` : `<span class="replay-view-switch" role="group" aria-label="复盘视角">
              <button data-replay-view="god" class="${state.replayView === 'god' ? 'active' : ''}" aria-pressed="${state.replayView === 'god' ? 'true' : 'false'}">上帝视角</button>
              <button data-replay-view="player" class="${state.replayView === 'player' ? 'active' : ''}" aria-pressed="${state.replayView === 'player' ? 'true' : 'false'}">玩家视角</button>
            </span>`}
          </div>
        </header>
        ${state.replayRoundsOpen ? `<aside class="replay-round-drawer" data-replay-round-drawer>
          <header>
            <div><span>完整对局</span><b>${rounds.length} 局</b></div>
            <button data-toggle-replay-rounds aria-label="收起局目列表">收起</button>
          </header>
          <div class="replay-round-list">
            ${rounds.map((entry, index) => `<button class="${index === roundIndex ? 'active' : ''}" data-replay-round="${index}">
              <span>${esc(entry.label || `${entry.wind || 'E'}${entry.roundNumber || index + 1}局`)}</span>
              <small>庄 ${esc(record.players?.[entry.dealerSeat]?.name || '未记录')} · ${entry.events?.length || 0}步</small>
            </button>`).join('') || '<div class="empty-box">这一场没有子局记录。</div>'}
          </div>
        </aside>` : ''}
        <section class="replay-timeline">
          ${renderReplayEventReadout(event)}
          <div class="replay-controls">
            <button class="btn ghost" data-replay-first ${step <= 0 ? 'disabled' : ''}>最初</button>
            <button class="btn ghost" data-replay-prev ${step <= 0 ? 'disabled' : ''}>上一步</button>
            <label class="replay-scrubber">
              <span>回放进度</span>
              <input type="range" min="0" max="${maxStep}" step="1" value="${step}" data-replay-step ${events.length <= 1 ? 'disabled' : ''} aria-label="回放进度">
            </label>
            <button class="btn ghost" data-replay-next ${step >= maxStep ? 'disabled' : ''}>下一步</button>
            <button class="btn gold" data-replay-last ${step >= maxStep ? 'disabled' : ''}>最终</button>
          </div>
        </section>
      </div>
    </div>
    ${renderReplayActionOverlay(event)}
  </main>`;
}

function applyReplayStepToStage(nextStep) {
  const record = state.replay;
  const rounds = record?.replay?.rounds || [];
  const round = rounds[Math.max(0, Math.min(Number(state.replayRound) || 0, rounds.length - 1))];
  const events = Array.isArray(round?.events) ? round.events : [];
  const maxStep = Math.max(0, events.length - 1);
  const step = Math.max(0, Math.min(Number(nextStep) || 0, maxStep));
  state.replayStep = step;
  // Scrubbing back and then forward must animate the same event again. Keep
  // the one-shot guard for incidental renders, but clear it for navigation.
  state.replayPlayedAnimations = {};
  syncReplayStepSound(
    Math.max(0, Number(state.replayRound) || 0),
    step,
    events[step] || null,
  );
  const stage = document.querySelector('[data-replay-stage]');
  if (stage && round) {
    const holder = document.createElement('div');
    holder.innerHTML = renderReplayStage(record, round, step).trim();
    const nextStage = holder.firstElementChild;
    if (nextStage) stage.replaceWith(nextStage);
  }
  const playerHud = document.querySelector('[data-replay-player-hud]');
  if (playerHud && round) {
    const holder = document.createElement('div');
    holder.innerHTML = renderReplayPlayers(record, round, step).trim();
    const nextHud = holder.firstElementChild;
    if (nextHud) playerHud.replaceWith(nextHud);
  }
  const page = document.querySelector('[data-replay-page]');
  if (page) {
    const existing = page.querySelector(':scope > [data-replay-action-announcement]');
    const overlayHtml = renderReplayActionOverlay(events[step] || null).trim();
    if (existing) existing.remove();
    if (overlayHtml) page.insertAdjacentHTML('beforeend', overlayHtml);
  }
  scheduleSeatAnchoredActionAnnouncements();
  const label = document.querySelector('[data-replay-step-label]');
  if (label) label.textContent = `第 ${events.length ? step + 1 : 0} / ${events.length} 步`;
  const event = events[step] || null;
  const eventType = document.querySelector('[data-replay-event-type]');
  const eventDetail = document.querySelector('[data-replay-event-detail]');
  const eventTime = document.querySelector('[data-replay-event-time]');
  if (eventType) eventType.textContent = event ? eventTypeLabel(event.type) : '开局';
  if (eventDetail) eventDetail.textContent = event?.detail || '本局开始';
  if (eventTime) {
    eventTime.textContent = event?.at
      ? new Date(event.at).toLocaleString('zh-CN', { hour12: false })
      : '初始状态';
  }
  document.querySelectorAll('[data-replay-first], [data-replay-prev]').forEach((button) => {
    button.disabled = step <= 0;
  });
  document.querySelectorAll('[data-replay-next], [data-replay-last]').forEach((button) => {
    button.disabled = step >= maxStep;
  });
  updateTableSceneSafely(buildTableSceneSnapshot());
}

function eventTypeLabel(type) {
  return ({
    draw: '摸牌',
    discard: '出牌',
    riichi: '立直',
    chi: '吃',
    pon: '碰',
    kan: '明杠',
    ankan: '暗杠',
    kakan: '加杠',
    'golden-finger': '金手指',
    win: '和牌',
    'draw-round': '流局',
    'match-end': '房间结算',
  })[type] || type;
}

async function loadPublicRooms(options = {}) {
  if (!ONLINE_MODE) {
    state.publicRooms = [];
    state.publicRoomsLoadedAt = Date.now();
    state.publicRoomsError = '房间列表仅在联机模式可用。';
    if (state.page === 'rooms') render();
    return false;
  }
  if (state.online.sessionLost) return false;
  if (state.publicRoomsBusy) return false;
  const button = options.button instanceof HTMLElement ? options.button : null;
  const busyToken = beginOnlineAction(
    state.publicRooms.length ? '正在刷新房间列表…' : '正在加载房间列表…',
    button,
  );
  state.publicRoomsBusy = true;
  state.publicRoomsError = '';
  if (state.page === 'rooms' && !state.publicRooms.length) render();
  try {
    const payload = await onlineRequest('/api/v1/rooms/public');
    state.publicRooms = Array.isArray(payload?.rooms) ? payload.rooms : [];
    state.publicRoomsLoadedAt = Date.now();
    return true;
  } catch (error) {
    state.publicRoomsError = onlineErrorMessage(error, '房间列表加载失败。');
    return false;
  } finally {
    state.publicRoomsBusy = false;
    endOnlineAction(busyToken, button);
    if (state.page === 'rooms') render();
  }
}

function renderRoomsPage() {
  const rooms = Array.isArray(state.publicRooms) ? state.publicRooms : [];
  const updatedAt = Number(state.publicRoomsLoadedAt || 0);
  return `${renderNav()}
  <main class="account-page room-browser-page">
    <header class="page-heading">
      <div>
        <div class="eyebrow">OPEN TABLES</div>
        <h1>房间列表</h1>
      <p>加入联机房间，或观战机器人半庄。</p>
        ${updatedAt ? `<small class="room-browser-updated">最近刷新 ${new Date(updatedAt).toLocaleTimeString('zh-CN', { hour12: false })}</small>` : ''}
      </div>
      <div class="room-browser-actions"><a class="btn ghost" href="./league-stats.html">联赛统计</a><button class="btn ghost" type="button" data-refresh-public-rooms ${state.publicRoomsBusy ? 'disabled' : ''}>${state.publicRoomsBusy ? '刷新中…' : '刷新房间'}</button></div>
    </header>
    <section class="service-panel room-browser-panel">
      ${state.publicRoomsError ? `<div class="empty-box room-browser-error">${esc(state.publicRoomsError)}</div>` : ''}
      <div class="room-browser-list" data-public-room-list data-scroll-key="public-room-list">
        ${!rooms.length ? `<div class="empty-box">${state.publicRoomsBusy ? '正在从服务端读取可加入房间…' : '暂时没有可加入的房间。可以创建房间并邀请好友。'}</div>`
          : rooms.map((room) => {
            const players = Array.isArray(room.players) ? room.players : [];
            if (room.spectatorId) return `<article class="room-browser-card">
              <header><div><span>观战房间</span><b>${esc(room.roomId)}</b></div><em>上帝视角</em></header>
              <div class="room-browser-players" aria-label="机器人座位">
                ${players.map((player) => `<span><img src="${avatarAsset(player.avatar)}" alt=""><small>${esc(player.name)}</small></span>`).join('')}
              </div>
              <footer><span>4 位机器人 · 半庄</span><button type="button" class="btn gold" data-spectate-room="${esc(room.spectatorId)}">进入观战</button></footer>
            </article>`;
            const settings = room.settings || {};
            const ruleTags = [
              settings.goldenFinger ? '金手指' : '',
              settings.fanLock ? `番缚 ${Number(settings.minHan) || 2}` : '',
            ].filter(Boolean);
            return `<article class="room-browser-card">
              <header>
                <div><span>房间</span><b>${esc(room.roomId || '—')}</b></div>
                <em>${Number(room.seatsAvailable) || 0} 个空位</em>
              </header>
              <div class="room-browser-host">
                <span>房主</span>
                <b>${esc(room.hostName || '雀友')}</b>
              </div>
              <div class="room-browser-players" aria-label="当前玩家">
                ${players.map((player) => `<span title="${esc(player.name || '雀友')}"><img src="${avatarAsset(player.avatar)}" alt=""><small>${esc(player.name || '雀友')}</small></span>`).join('')}
                ${Array.from({ length: Math.max(0, Number(room.seatsAvailable) || 0) }, () => '<span class="is-empty"><i>+</i><small>等待加入</small></span>').join('')}
              </div>
              <footer>
                <span>${Number(room.seats) || players.length}/4 人 · ${ruleTags.length ? esc(ruleTags.join(' · ')) : '标准排位规则'}</span>
                <button type="button" class="btn gold" data-public-room-code="${esc(room.roomId)}">加入房间</button>
              </footer>
            </article>`;
          }).join('')}
      </div>
    </section>
  </main>`;
}

function renderLobbyPage() {
  const profile = clientProfile();
  const resume = state.resumeSession?.room ? state.resumeSession : null;
  const resumeWind = resume?.match?.roundWind === 'E'
    ? '东'
    : resume?.match?.roundWind === 'S' ? '南' : resume?.match?.roundWind === 'W' ? '西' : '';
  const resumeRound = resume?.match
    ? `${resumeWind}${resume.match.roundNumber}局 · ${resume.match.honba}本场`
    : '等待开局';
  const resumeAction = resume?.game || resume?.overlay ? '继续牌局' : '返回房间';
  return `<main class="lobby-page lobby-home" data-home-background>
    <img class="lobby-home-image" src="${clientProfile().tableTheme === 'cat_cloud'
      ? './assets/art/backgrounds/loading_legend_cat_v1.webp?v=20261125' : './assets/art/backgrounds/loading_legend_v2.webp?v=270'}" alt="">
    <div class="lobby-home-shade" aria-hidden="true"></div>
    <header class="lobby-home-header">
      <div class="lobby-home-brand">
        <span class="brand-mark">雀</span>
        <span><b>雀牌传说</b><small>四人立直麻将</small></span>
      </div>
      <div class="lobby-home-header-actions">
        <button class="profile-chip" data-edit-profile title="编辑昵称和头像">
          <img src="${avatarAsset(profile.avatar)}" alt="">
          <span><b>${esc(profile.displayName)}</b><small>个人信息</small></span>
        </button>
      </div>
    </header>
    <section class="lobby-home-layout" aria-label="主页功能">
      <div class="lobby-home-command">
        <header class="lobby-home-heading">
          <span>选择牌局</span>
          <b>四人立直麻将</b>
        </header>
        ${renderMatchmakingCard()}
        ${resume ? `<section class="resume-room-card lobby-resume-card" data-resume-session-card>
          <div class="resume-room-mark">继续</div>
          <div class="resume-room-copy">
            <span>${ONLINE_MODE ? '服务端进行中的牌局' : '本机进行中的牌局'}</span>
            <b>房间 ${esc(resume.room.id)}</b>
            <small>${esc(resumeRound)} · ${resume.room.players?.length || 1} 人</small>
          </div>
          <button class="btn gold" data-resume-session>${resumeAction}</button>
        </section>` : ''}
        <div class="lobby-home-primary">
          ${ONLINE_MODE ? `<button class="lobby-primary-action" type="button" data-find-match>
            <span class="lobby-action-mark">匹</span>
            <span><b>排位匹配</b><small>AIOA 在线入池，30 秒服务端补位</small></span>
          </button>` : ''}
          <button class="lobby-primary-action lobby-create-art" type="button" data-create-room aria-label="创建房间">
            <img src="${uiArt('card-create-room.png')}" alt="">
          </button>
          ${ONLINE_MODE ? `<button class="lobby-primary-action lobby-companion-action" type="button" data-companion-match>
            <span class="lobby-action-mark">A</span>
            <span><b>AIOA 陪练</b><small>你与 AIOA 两名真人席位，另外补两个人机</small></span>
          </button>` : ''}
          <form class="lobby-join-action" data-join-form>
            <label>
              <img class="lobby-join-art" src="${uiArt('card-join-room.png')}" alt="加入房间">
              <span class="lobby-room-input-row">
                <input name="roomCode" inputmode="numeric" maxlength="14" placeholder="输入 6 位房间号" aria-label="房间号">
                <button type="submit">加入</button>
                ${ONLINE_MODE ? '<button type="button" data-spectate-room="bot-exhibition">机器人观战</button>' : ''}
              </span>
            </label>
          </form>
        </div>
        <nav class="lobby-home-secondary" aria-label="其他功能">
          <button type="button" data-nav="rooms"><span>房</span><b>房间列表</b><small>加入房间或观战</small></button>
          <button type="button" data-nav="history"><span>档</span><b>历史对局</b><small>归档与复盘</small></button>
          <button type="button" data-nav="leaderboard"><span>榜</span><b>排行榜</b><small>单排赛季</small></button>
          <button type="button" data-nav="rules"><span>规</span><b>规则说明</b><small>役种实验室</small></button>
        </nav>
      </div>
    </section>
  </main>`;
}

function renderHistoryPage() {
  const recent = state.history.slice(0, 100);
  const completedStats = completedCareerStats();
  const hasArchiveOnlyCareer = ONLINE_MODE && !recent.length && completedStats.matches > 0;
  const ratingSummary = (record) => {
    if (record.nonRanked || record.ranked === false) {
      const rules = Array.isArray(record.nonCompetitiveRules)
        ? record.nonCompetitiveRules
        : [record.settings?.goldenFinger ? '金手指' : '', record.settings?.fanLock ? '番缚' : '']
          .filter(Boolean);
      return `娱乐局 · 不计排位与胜率${rules.length ? ` · ${rules.join('、')}` : ''}`;
    }
    const accountId = onlineAccountId();
    const change = (record.ratingChanges || []).find((entry) => (
      entry.userId && entry.userId === accountId
    ));
    if (!change) return '排位分变化未记录';
    const delta = Number(change.delta) || 0;
    return `本局排位分 ${delta >= 0 ? '+' : ''}${delta}`;
  };
  return `${renderNav()}
  <main class="account-page history-page">
    <header class="page-heading">
      <div><div class="eyebrow">MATCH ARCHIVE</div><h1>历史对局</h1><p>最近 100 场房间记录保存在独立页面。已完成对局可进入完整复盘，收藏记录会锁定删除。</p></div>
      <button class="btn ghost" data-refresh-services>刷新记录</button>
    </header>
    <section class="metric-row" data-history-metrics>
      <article><b>${completedStats.matches}</b><span>已完成房间</span></article>
      <article><b>${completedStats.wins}</b><span>最终第一</span></article>
      <article><b>${completedStats.rate.toFixed(1)}%</b><span>房间胜率</span></article>
      <article><b>${recent.length}</b><span>当前归档</span></article>
    </section>
    <section class="history-panel history-page-panel" data-history-page>
      <div class="section-heading"><div><h2>最近房间</h2><p>${ONLINE_MODE ? '记录按登录账号保存在服务端；返回大厅不会暂停牌局。' : '本机记录会在刷新页面后保留。'}</p></div></div>
      <div class="room-history-list history-page-list" data-scroll-key="history-page-list">
        ${recent.length ? recent.map((record) => `<article class="room-history" data-history-record="${esc(record.recordKey || record.roomId)}">
          <div class="room-history-head">
            <span class="room-state ${record.completed ? 'done' : record.abandoned ? 'abandoned' : ''}">${record.completed ? '已结算' : record.abandoned ? '未完成' : record.status}</span>
            <b>${record.roomId}</b>
          </div>
          <small>${new Date(record.createdAt).toLocaleString('zh-CN', { hour12: false })} · ${record.players?.length || 1} 人${record.finalScores ? ` · ${record.finalScores.map((score) => Number(score).toLocaleString()).join(' / ')}` : ''}</small>
          ${record.completed ? `<span class="room-rating-summary ${record.nonRanked || record.ranked === false ? 'is-casual' : ''}" data-history-rating-summary="${esc(record.recordKey || record.roomId)}">${esc(ratingSummary(record))}</span>` : ''}
          ${ONLINE_MODE && record.completed ? `<div class="record-actions">
            <button data-open-replay="${esc(record.recordKey)}">复盘</button>
            <button data-favorite-replay="${esc(record.recordKey)}" data-favorite="${record.favorite ? '0' : '1'}">${record.favorite ? '取消收藏' : '收藏'}</button>
            <button data-delete-replay="${esc(record.recordKey)}" ${record.favorite ? 'disabled' : ''}>删除</button>
          </div>` : ''}
        </article>`).join('') : `<div class="empty-box">${hasArchiveOnlyCareer
          ? `服务端生涯数据已同步：已完成 ${completedStats.matches} 场，最终第一 ${completedStats.wins} 次。此前的房间明细未保留，新的结算记录会继续归档。`
          : '还没有房间记录'}</div>`}
      </div>
    </section>
  </main>`;
}

function renderLeaderboardPage() {
  const season = state.leaderboardSeason || {};
  const selfAccountId = onlineAccountId();
  const self = state.leaderboardCurrentUser
    || state.leaderboard.find((entry) => entry.userId === selfAccountId)
    || null;
  const selfPosition = Number(self?.position);
  const selfRankScore = Number(self?.rankScore);
  const selfMatches = Number(self?.seasonMatches ?? self?.rankedMatches);
  const selfFirstRate = Number(self?.firstRate);
  return `${renderNav()}
  <main class="account-page leaderboard-page">
    <header class="page-heading">
      <div><div class="eyebrow">SOLO SEASON RANKING</div><h1>单排排行榜</h1><p>${esc(seasonCaption(season))}；仅统计四人自动匹配的单排对局，按本月单排段位分变化排序，赛季每月结算一次。自己不在前 100 时仍会单独显示。</p></div>
      <button class="btn ghost" data-refresh-services>刷新排行榜</button>
    </header>
    <section class="metric-row leaderboard-metric-row" data-leaderboard-metrics>
      <article><b>${selfPosition > 0 ? `#${selfPosition}` : '—'}</b><span>我的赛季排名</span></article>
      <article><b>${Number.isFinite(selfRankScore) ? selfRankScore.toLocaleString() : '—'}</b><span>当前段位分</span></article>
      <article><b>${Number.isFinite(selfMatches) ? selfMatches : '—'}</b><span>本赛季场次</span></article>
      <article><b>${Number.isFinite(selfFirstRate) ? `${(selfFirstRate * 100).toFixed(1)}%` : '—'}</b><span>一位率</span></article>
    </section>
    <section class="lobby-service-grid account-single">
      ${ONLINE_MODE ? renderLeaderboardPanel() : '<article class="service-panel"><div class="empty-box">排行榜仅在联机模式可用。</div></article>'}
      ${ONLINE_MODE ? renderAiTrainingPanel() : ''}
    </section>
  </main>`;
}

function renderProfilePage() {
  const profile = clientProfile();
  return `${renderNav()}
  <main class="account-page profile-page">
    <header class="page-heading profile-page-heading">
      <div class="profile-page-identity">
        <img src="${avatarAsset(profile.avatar)}" alt="">
        <div><div class="eyebrow">PLAYER PROFILE</div><h1>${esc(profile.displayName)}</h1><p>本赛季与历史生涯分别统计；役满收藏室完整展示当时的手牌与副露。</p></div>
      </div>
      <div class="profile-page-actions">
        ${ONLINE_MODE ? '<button class="btn ghost" data-jump-profile-museum>役满收藏室</button>' : ''}
        <button class="btn gold" data-edit-profile>编辑资料</button>
      </div>
    </header>
    <section class="lobby-service-grid account-three">
      ${ONLINE_MODE ? `${renderCareerPanel()}${renderYakumanPanel()}${renderSocialPanel()}` : '<article class="service-panel"><div class="empty-box">个人资料仅在联机模式可用。</div></article>'}
    </section>
  </main>`;
}

function roomInviteLink() {
  const roomCode = String(state.room?.id || '').trim();
  // The game is served at /game.html; /game is a thin redirect that keeps the
  // room query intact. Never build an /index.html invite, because the deployed
  // app has no such route and the recipient gets a 404.
  const target = new URL('game', window.location.origin);
  target.search = '';
  target.hash = '';
  if (roomCode) target.searchParams.set('room', roomCode);
  const theme = document.documentElement.dataset.uiTheme;
  if (theme === 'cat' || theme === 'wa') target.searchParams.set('theme', theme);
  return target.toString();
}

function roomInviteMessage() {
  const roomCode = String(state.room?.id || '').trim();
  return `来战！雀局日麻四人房间 ${roomCode}\n点击直接加入：${roomInviteLink()}`;
}

async function copyTextToClipboard(text) {
  const value = String(text || '');
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // Mobile webviews can deny Clipboard API even inside a user gesture.
  }
  try {
    const input = document.createElement('textarea');
    input.value = value;
    input.setAttribute('readonly', '');
    input.style.position = 'fixed';
    input.style.left = '-9999px';
    input.style.top = '0';
    document.body.appendChild(input);
    input.select();
    input.setSelectionRange(0, input.value.length);
    const copied = document.execCommand('copy');
    input.remove();
    return copied;
  } catch {
    return false;
  }
}

async function copyRoomInvite() {
  const invite = roomInviteMessage();
  if (await copyTextToClipboard(invite)) {
    showToast('邀请链接和房间号已复制。');
  } else {
    showToast(`房间 ${state.room?.id || ''}：${roomInviteLink()}`);
  }
}

async function shareRoomInvite() {
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({
        title: '来战',
        text: `雀局日麻四人房间 ${state.room?.id || ''}，点击加入同桌`,
        url: roomInviteLink(),
      });
      return;
    } catch (error) {
      if (error?.name === 'AbortError') return;
    }
  }
  if (await copyTextToClipboard(roomInviteMessage())) {
    showToast('邀请链接已复制，请粘贴到聊天软件发送。');
  } else {
    showToast(`房间 ${state.room?.id || ''}：${roomInviteLink()}`);
  }
}

function renderRoomPage() {
  if (!state.room) {
    return `${renderNav()}<main class="simple-page"><div class="empty-state"><h2>还没有房间</h2><p>从大厅创建房间，或输入本机保存过的房间号。</p><button class="btn gold" data-nav="lobby">返回大厅</button></div></main>`;
  }
  const record = currentRecord();
  const ready = state.room.players.length === 4;
  const readyCount = roomReadyCount();
  const allReady = allRoomPlayersReady();
  const canEditSettings = state.room.online ? state.room.isHost !== false : true;
  const players = state.room.players || [];
  const seatSlots = Array.isArray(state.room.seatSlots) && state.room.seatSlots.length === 4
    ? state.room.seatSlots
    : Array.from({ length: 4 }, (_, seat) => (
      players.find((player) => Number(player.seat) === seat)
      || (players[seat] && !Number.isInteger(Number(players[seat].seat))
        ? players[seat]
        : null)
    ));
  const tableArt = tableThemeAsset(clientProfile().tableTheme);
  const ownReady = Boolean(state.room.ready?.[0]);
  const canClickEmptySeats = state.room.isHost !== false;
  const seatMarkup = seatSlots.map((player, seat) => {
    const seatClass = ['bottom', 'right', 'top', 'left'][seat];
    if (!player) {
      return `<div class="room-table-seat seat-${seatClass} is-empty">
        <button type="button" class="room-empty-seat" data-empty-room-seat="${seat}" ${canClickEmptySeats ? '' : 'disabled'} aria-label="${WIND_LABELS[seat]}家空位，添加玩家或邀请好友">
          <span class="room-empty-seat-ring"><i>+</i></span>
          <span class="room-seat-wind">${WIND_LABELS[seat]}</span>
          <small>${canClickEmptySeats ? '补人机 / 邀请' : '等待好友加入'}</small>
        </button>
        ${state.roomSeatMenu === seat && canClickEmptySeats ? `<div class="room-seat-action-menu" data-room-seat-menu="${seat}">
          <b>${WIND_LABELS[seat]}家空位</b>
          <button type="button" data-room-seat-bot="${seat}">添加人机</button>
          <button type="button" data-room-invite-seat="${seat}">邀请好友</button>
          <button type="button" class="is-muted" data-close-room-seat-menu>取消</button>
        </div>` : ''}
      </div>`;
    }
    const online = player.isBot || player.connected !== false;
    return `<div class="room-table-seat seat-${seatClass} ${state.room.ready?.[seat] ? 'is-ready' : ''} ${online ? '' : 'is-offline'}">
      ${playerAvatar(player, seat, true, { room: true })}
    </div>`;
  }).join('');
  return `<main class="room-table-lobby room-preparing-table physical-table-page" data-room-table-lobby data-room-code="${esc(state.room.id)}" data-table-root data-physical-pose="flat" style="${tableLayoutStyle()};${geometryCssVariables()}">
    <div class="physical-stage">
      <img class="physical-bg" src="${roomTableBackground()}" alt="">
      <div class="physical-camera" data-table-camera>
        <div class="physical-orbit" data-table-orbit style="--physical-orbit-yaw:0deg">
          <div class="physical-felt">
            <img class="physical-table-art" src="${tableArt}" alt="">
            <div class="physical-table-world">
              ${renderRoundCenter({
                activeSeat: null,
                roundWind: state.match?.roundWind || 'E',
                roundNumber: state.match?.roundNumber || 1,
                dealerName: state.room.players?.[Number(state.match?.dealer || 0)]?.name || '',
                honba: state.match?.honba || 0,
                wallCount: Array.isArray(state.game?.wall) ? state.game.wall.length : '',
                riichi: [false, false, false, false],
                inactive: true,
                waitingLabel: '待开局',
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
    <div class="room-table-lobby-room">
      <header class="room-table-toolbar">
        <div class="room-table-code">
          <span>房间号</span>
          <b>${esc(state.room.id)}</b>
          <button type="button" data-copy-room>复制</button>
        </div>
        <div class="room-table-toolbar-actions">
          <button type="button" data-room-invite>邀请好友</button>
          <button type="button" data-room-settings-toggle ${canEditSettings ? '' : 'disabled'}>房间设置</button>
          <button type="button" class="is-danger" data-leave-room>退出</button>
        </div>
      </header>
      <div class="room-preparing-seat-layer" aria-label="四个玩家座位">
        ${seatMarkup}
      </div>
      <section class="room-center-controls" aria-label="准备与开始">
        <div class="room-center-actions">
          <button type="button" class="room-ready-button ${ownReady ? 'is-ready' : ''}" data-toggle-ready ${ready ? '' : 'disabled'}>${ownReady ? '取消准备' : '准备'}</button>
          <button type="button" class="room-start-button" data-start-match ${state.room.isHost !== false && allReady ? '' : 'disabled'}>开始对局</button>
        </div>
        <small>${state.room.isHost === false
          ? '等待房主开始'
          : allReady
            ? '四人准备完成，可以发牌'
            : ready
              ? `等待准备 ${readyCount}/4`
              : `待开局 · 还缺 ${4 - players.length} 家`}</small>
      </section>
      ${state.roomSettingsOpen ? `<aside class="room-table-settings-panel" data-room-settings-panel>
        <header><div><span>房主设置</span><b>开局前生效</b></div><button type="button" data-room-settings-toggle aria-label="关闭房间设置">×</button></header>
        <label class="toggle-row">
          <span><b>和牌即止</b><small>满足条件时提前结束房间。</small></span>
          <input type="checkbox" data-agari-yame ${state.room.settings.agariYame !== false ? 'checked' : ''} ${canEditSettings ? '' : 'disabled'}>
          <i></i>
        </label>
        <label class="toggle-row">
          <span><b>金手指</b><small>本局不计排位分。</small></span>
          <input type="checkbox" data-golden-finger-setting ${state.room.settings.goldenFinger ? 'checked' : ''} ${canEditSettings ? '' : 'disabled'}>
          <i></i>
        </label>
        <label class="toggle-row">
          <span><b>番缚模式</b><small>低于设定番数不能和牌，本局不计排位分。</small></span>
          <input type="checkbox" data-fan-lock ${state.room.settings.fanLock ? 'checked' : ''} ${canEditSettings ? '' : 'disabled'}>
          <i></i>
        </label>
        <label class="range-row ${state.room.settings.fanLock && canEditSettings ? '' : 'disabled'}">
          <span><b>最低番数</b></span>
          <select data-min-han ${state.room.settings.fanLock && canEditSettings ? '' : 'disabled'}>
            ${Array.from({ length: 12 }, (_, index) => index + 2).map((value) => `<option value="${value}" ${Number(state.room.settings.minHan) === value ? 'selected' : ''}>${value}番</option>`).join('')}
          </select>
        </label>
        ${competitiveRulesDisabled() ? '<p class="room-settings-warning">娱乐规则已开启，本局不更新排位分、赛季排行榜或胜率。</p>' : ''}
        <p class="room-settings-log">${esc(record?.events?.at(-1)?.detail || '等待开局')}</p>
      </aside>` : ''}
    </div>
  </main>`;
}

function renderRoomInviteModal() {
  const invite = roomInviteMessage();
  return `<div class="modal-backdrop room-invite-backdrop" data-overlay-backdrop>
    <section class="room-invite-modal" data-overlay-card role="dialog" aria-modal="true" aria-labelledby="room-invite-title">
      <button type="button" class="modal-close" data-overlay-dismiss aria-label="关闭邀请">×</button>
      <span class="room-invite-kicker">房间邀请</span>
      <h2 id="room-invite-title">邀请好友加入</h2>
      <p>好友点击链接后会直接进入房间 <b>${esc(state.room?.id || '')}</b>。可通过系统分享或复制链接发送。</p>
      <textarea readonly aria-label="邀请内容" data-room-invite-text>${esc(invite)}</textarea>
      <div class="room-invite-actions">
        <button type="button" class="btn ghost" data-overlay-dismiss>关闭</button>
        <button type="button" class="btn" data-room-invite-copy>复制邀请</button>
        <button type="button" class="btn gold" data-room-invite-share>分享邀请</button>
      </div>
    </section>
  </div>`;
}

function openRoomBotPicker(seat = null) {
  state.roomSeatMenu = null;
  if (!ONLINE_MODE) {
    addBot(seat);
  } else if (state.room?.isHost && state.room.status === 'waiting' && state.room.playerCount < 4
    && (seat === null || !state.room.seatSlots?.[seat])) {
    state.overlay = { type: 'room-bot-picker', seat, roomId: state.room.canonicalId };
  }
  render();
}

function renderRoomBotPicker() {
  const { seat } = state.overlay;
  const roster = state.room?.botRoster || [];
  return `<div class="modal-backdrop room-invite-backdrop" data-overlay-backdrop>
    <section class="room-invite-modal room-bot-picker" data-overlay-card role="dialog" aria-modal="true" aria-labelledby="room-bot-title">
      <button type="button" class="modal-close" data-overlay-dismiss aria-label="关闭人机名单">×</button>
      <span class="room-invite-kicker">${seat === null ? '房间座位' : `${WIND_LABELS[seat]}家空位`}</span>
      <h2 id="room-bot-title">添加人机</h2>
      ${roster.length ? `<div class="room-bot-list" tabindex="0" aria-label="人机名单">
        ${roster.map((bot) => `<button type="button" data-room-bot-choice="${esc(bot.id)}" ${bot.seated ? 'disabled' : ''}>
          <img src="${avatarAsset(bot.avatar)}" alt="">
          <span><b>${esc(bot.name)}</b></span>
          <em>${bot.seated ? '已入座' : '+'}</em>
        </button>`).join('')}
      </div>` : '<p>当前没有可选人机。</p>'}
    </section>
  </div>`;
}

function renderRoomKickModal() {
  const target = state.room?.players?.find((player) => player.id === state.overlay.playerId);
  if (!target) return '';
  const label = target.isBot ? '移除人机' : '踢出房间';
  return `<div class="modal-backdrop room-invite-backdrop" data-overlay-backdrop>
    <section class="room-invite-modal" data-overlay-card role="dialog" aria-modal="true" aria-labelledby="room-kick-title">
      <button type="button" class="modal-close" data-overlay-dismiss aria-label="关闭确认">×</button>
      <h2 id="room-kick-title">${label}</h2>
      <p>确定移出 <b>${esc(target.name)}</b>？${target.isBot ? '' : '对方将返回大厅，本房间关闭前无法再次加入。'}</p>
      <div class="room-invite-actions">
        <button type="button" class="btn ghost" data-overlay-dismiss>取消</button>
        <button type="button" class="btn room-kick-button" data-confirm-room-kick>${label}</button>
      </div>
    </section>
  </div>`;
}

function renderStudyPage() {
  const result = state.study.result;
  const detail = YAKU.find((entry) => entry.name === state.study.detail) || YAKU[0];
  const selectedSet = new Set(state.study.selected);
  const previewHand = result.concealed || [];
  const previewMelds = result.melds || [];
  const previewYaku = (result.result?.yaku || []).slice().sort((a, b) => Number(b.han || 0) - Number(a.han || 0));
  return `${renderNav()}
  <main class="study-page">
    <header class="page-heading">
      <div><div class="eyebrow">YAKU LAB</div><h1>役种牌型实验室</h1><p>役种卡片只负责选择和查看说明；真正的和牌由牌型判断引擎生成。连续加入多个役种可检测组合冲突。</p></div>
      <div class="selected-count"><b>${state.study.selected.length}</b><span>已选择役种</span></div>
    </header>
    <div class="study-layout">
      <div class="study-main">
        <section class="preview-fixed">
          <div class="preview-head">
            <div><h2>牌型预览</h2><p>${result.empty ? '尚未选择役种' : result.valid ? '组合成立，按实际和牌判定展示' : '当前选择存在冲突'}</p></div>
            <button class="btn ghost" data-clear-sim ${state.study.selected.length ? '' : 'disabled'}>清空选择</button>
          </div>
          <div class="preview-tiles ${previewHand.length ? '' : 'empty-preview'}">
            ${previewHand.length ? previewHand.map((tile) => `<span class="preview-tile">${tileImage(tile)}</span>`).join('') : '<span>从右侧选择役种加入模拟</span>'}
          </div>
          ${previewMelds.length ? `<div class="preview-melds">${previewMelds.map((meld) => `<span class="preview-meld ${meld.type}">${meld.tiles.map((tile) => `<i>${tileImage(tile)}</i>`).join('')}</span>`).join('')}</div>` : ''}
          <div class="preview-result ${result.valid ? 'valid' : result.conflict ? 'conflict' : ''}">
            <div><span>牌型</span><b>${result.result?.shape || (result.empty ? '等待选择' : '未成立')}</b></div>
            <div><span>合计番数</span><b>${result.result?.han ? `${result.result.han}番` : '—'}</b></div>
            <div><span>符数 / 点数</span><b>${result.result?.fu ? `${result.result.fu}符 · ${result.result.points?.text || '—'}` : '—'}</b></div>
            <div><span>宝牌</span><b>${result.result?.dora || 0}番</b></div>
            <div class="preview-yaku-list">
              <span>役种集合 · 按番数从高到低</span>
              <b>${previewYaku.length ? previewYaku.map((item) => `${item.name} ${item.hanText}`).join(' · ') : '—'}</b>
            </div>
          </div>
          ${result.message ? `<div class="preview-message ${result.conflict ? 'error' : ''}">${esc(result.message)}</div>` : ''}
        </section>
        <section class="detail-card">
          <div class="detail-title"><span>${esc(detail.group)}</span><h2>${esc(detail.name)}</h2><b>${esc(detail.han)}</b></div>
          <p>${esc(detail.description)}</p>
          <div class="detail-actions">
            <span>${selectedSet.has(detail.name) ? '已加入当前模拟' : '点击“加入模拟”叠加当前组合'}</span>
          </div>
        </section>
      </div>
      <aside class="catalog-panel">
        <div class="catalog-head">
          <div><h2>全部役种</h2><span data-yaku-count>${YAKU.length} 种</span></div>
          <input class="yaku-search" type="search" data-yaku-search placeholder="搜索役种 / 分组 / 番数" aria-label="搜索役种">
        </div>
        <div class="catalog-list" data-scroll-key="study-catalog">
          ${YAKU.map((entry) => `<article class="yaku-card ${state.study.detail === entry.name ? 'selected' : ''} ${selectedSet.has(entry.name) ? 'added' : ''}" data-yaku-name="${esc(entry.name)}" data-yaku-group="${esc(entry.group)}" data-yaku-han="${esc(entry.han)}">
            <button class="yaku-card-main" data-yaku-detail="${entry.name}">
              <span class="yaku-name">${esc(entry.name)}</span>
              <span class="yaku-han">${esc(entry.han)}</span>
              <small>${esc(entry.group)}</small>
            </button>
            <button class="yaku-add" data-sim-add="${entry.name}">加入模拟</button>
          </article>`).join('')}
        </div>
      </aside>
    </div>
  </main>`;
}

function filterStudyCatalog(rawQuery) {
  const query = String(rawQuery || '').trim().toLowerCase();
  const cards = document.querySelectorAll('.catalog-list [data-yaku-name]');
  let visible = 0;
  cards.forEach((card) => {
    const haystack = [
      card.dataset.yakuName || '',
      card.dataset.yakuGroup || '',
      card.dataset.yakuHan || '',
    ].join(' ').toLowerCase();
    const match = !query || haystack.includes(query);
    card.hidden = !match;
    if (match) visible += 1;
  });
  const count = document.querySelector('[data-yaku-count]');
  if (count) {
    count.textContent = query ? `${visible} / ${YAKU.length} 种` : `${YAKU.length} 种`;
  }
  const list = document.querySelector('.catalog-list');
  if (list) list.scrollTop = 0;
}

const ruleYakuSampleCache = new Map();

function ruleYakuSampleFor(name) {
  if (!ruleYakuSampleCache.has(name)) {
    ruleYakuSampleCache.set(name, simulateYaku([name]));
  }
  return ruleYakuSampleCache.get(name);
}

function renderRuleYakuSample() {
  const entry = YAKU.find((item) => item.name === state.ruleYakuName);
  if (!entry) return '';
  const sample = state.ruleYakuSample || ruleYakuSampleFor(entry.name);
  const concealed = Array.isArray(sample.concealed) ? sample.concealed : [];
  const melds = Array.isArray(sample.melds) ? sample.melds : [];
  return `<div class="rule-yaku-sample-layer" data-rule-yaku-layer>
    <aside class="rule-yaku-sample" data-rule-yaku-sample role="dialog" aria-label="${esc(entry.name)}样例">
      <header>
        <div><small>${esc(entry.group)}</small><h3>${esc(entry.name)}</h3></div>
        <b>${esc(entry.han)}</b>
      </header>
      <p>${esc(entry.description)}</p>
      <div class="rule-yaku-hand" aria-label="样例手牌">
        ${concealed.map((tile) => `<span>${tileImage(tile)}</span>`).join('')}
      </div>
      ${melds.length ? `<div class="rule-yaku-melds">${melds.map((meld) => `<span>${(meld.tiles || []).map((tile) => tileImage(tile)).join('')}</span>`).join('')}</div>` : '<small>门前清样例</small>'}
      <footer>点击其他役种切换；点击页面任意其他区域关闭</footer>
    </aside>
  </div>`;
}

function updateRuleYakuSample(name) {
  const nextName = YAKU.some((item) => item.name === name) ? name : null;
  state.ruleYakuName = nextName;
  state.ruleYakuSample = nextName ? ruleYakuSampleFor(nextName) : null;
  document.querySelectorAll('[data-rule-yaku-layer]').forEach((layer) => layer.remove());
  document.querySelectorAll('[data-rule-yaku]').forEach((button) => {
    button.setAttribute('aria-expanded', String(button.dataset.ruleYaku === nextName));
  });
  if (nextName) {
    // Keep the sample outside the scrolling rules page. A fixed element inside
    // a transformed/scrolling page can use that page as its containing block,
    // which placed the card at the document top in some WebViews.
    document.body.insertAdjacentHTML('beforeend', renderRuleYakuSample());
  }
}

function renderRulesPage() {
  return `${renderNav()}
  <main class="rules-page">
    <header class="page-heading">
      <div><div class="eyebrow">RULEBOOK</div><h1>标准规则与房间约定</h1><p>四人立直麻将，无赤五；多家荣和采用头跳，并采用累计役满（13番以上）。</p></div>
    </header>
    <nav class="rule-jump" aria-label="规则目录">
      <button type="button" data-rule-jump="rule-rank">段位与 Rating</button>
      ${RULE_SECTIONS.map((section, index) => `<button type="button" data-rule-jump="rule-${index}">${esc(section.title)}</button>`).join('')}
      <button type="button" data-rule-jump="rule-yaku">完整役种表</button>
    </nav>
    <section class="rank-reference" id="rule-rank">
      <div class="section-heading"><div><h2>段位表与 Rating</h2><p>Rating 不设上下限，也没有降段保护，可以自由升降到负数。</p></div></div>
      <div class="rank-reference-grid">
        ${RANK_REFERENCE.map((entry) => `<div class="rank-reference-row rank-tone-${entry.color}"><b>${esc(entry.group)}</b><span>${esc(entry.steps)}</span></div>`).join('')}
      </div>
      <div class="rank-formula">
        <b>ratingDelta = 平分后的顺位基础分 + round((终局点数 − 25000) / 1000 × 2)</b>
        <span>基础分：1位 +30 · 2位 +10 · 3位 −10 · 4位 −30；同分者合并所占名次的基础分后平分</span>
      </div>
      <div class="rank-honor-note">
        <b>宗师附加荣誉</b>
        <span>雀牌·传奇：有效半庄 &gt; 1000 局</span>
        <span>牌艺·传奇：雀牌·传奇 + 有效对局胜率 &gt; 90%</span>
        <span>时运·传奇：雀牌·传奇 + 全部标准役满收藏 + 任意 5 种累计役满记录</span>
        <span>雀神：同时满足三项传奇</span>
      </div>
    </section>
    <div class="rules-grid-large">
      ${RULE_SECTIONS.map((section, index) => `<section class="rule-section" id="rule-${index}">
        <h2>${esc(section.title)}</h2>
        <ul>${section.items.map((item) => `<li>${esc(item)}</li>`).join('')}</ul>
      </section>`).join('')}
    </div>
    <section class="yaku-reference" id="rule-yaku">
      <div class="section-heading"><div><h2>完整役种表</h2><p>和牌时按照实际拆分计算；更高番的替代役种不会重复叠加。</p></div></div>
      ${['1番役', '2番役', '3番役', '6番役', '役满'].map((group) => `<div class="yaku-reference-group">
        <h3>${group}</h3>
        <div>${YAKU.filter((entry) => entry.group === group).map((entry) => `<button type="button" class="rule-yaku-item" data-rule-yaku="${esc(entry.name)}" aria-expanded="${state.ruleYakuName === entry.name}"><b>${esc(entry.name)}</b><span>${esc(entry.han)}</span><p>${esc(entry.description)}</p></button>`).join('')}</div>
      </div>`).join('')}
    </section>
  </main>`;
}

function renderShell() {
  if (state.replay) return renderReplayPage();
  let page = '';
  if (state.page === 'room') page = renderRoomPage();
  else if (state.page === 'rooms') page = renderRoomsPage();
  else if (state.page === 'history') page = renderHistoryPage();
  else if (state.page === 'leaderboard') page = renderLeaderboardPage();
  else if (state.page === 'profile') page = renderProfilePage();
  else if (state.page === 'study') page = renderStudyPage();
  else if (state.page === 'rules') page = renderRulesPage();
  else page = renderLobbyPage();
  return `${page}${renderOverlay()}`;
}

function renderProfileModal() {
  const profile = clientProfile();
  const previewAvatar = state.overlay?.avatarUpload || profile.avatar;
  const avatars = [
    ['east', '东风'],
    ['south', '南风'],
    ['west', '西风'],
    ['north', '北风'],
  ];
  return `<div class="modal-backdrop profile-backdrop" data-overlay-backdrop>
    <section class="player-modal profile-modal" data-overlay-card role="dialog" aria-modal="true" aria-labelledby="profile-title">
      <button type="button" class="modal-close" data-overlay-dismiss aria-label="关闭资料编辑">×</button>
      <div class="profile-modal-heading">
        <img class="player-modal-avatar" data-avatar-preview src="${avatarAsset(previewAvatar)}" alt="">
        <div><span>PLAYER PROFILE</span><h2 id="profile-title">编辑玩家资料</h2><p>可上传自己的图片，保存后会显示在四个圆形玩家席位中。</p></div>
      </div>
      <form class="profile-form" data-profile-form>
        <div class="profile-editor-column profile-editor-identity">
          <label class="profile-name-field">
            <span>显示昵称</span>
            <input name="displayName" value="${esc(profile.displayName)}" maxlength="20" autocomplete="nickname" aria-label="显示昵称">
            <small>1–20 个字符，保存后同步到当前房间。</small>
          </label>
          <fieldset class="profile-avatar-field">
            <legend>圆形头像</legend>
            <div class="profile-avatar-upload">
              <label class="btn ghost profile-avatar-upload-button">
                <input type="file" name="avatarFile" data-avatar-file accept="image/jpeg,image/png,image/webp">
                <span>上传本地图片</span>
              </label>
              <p data-avatar-upload-status>${previewAvatar && previewAvatar !== profile.avatar
                ? '已选择本地图片，保存后会同步到当前房间。'
                : UPLOADED_AVATAR_PATTERN.test(profile.avatar)
                  ? '当前使用上传图片；选择下方风牌可切回内置头像。'
                  : '支持 JPG、PNG、WebP，自动居中裁剪为圆形，最大 8MB。'}</p>
            </div>
            <div class="profile-avatar-options">
              ${avatars.map(([avatar, label]) => `<label class="profile-avatar-option">
                <input type="radio" name="avatar" value="${avatar}" ${profile.avatar === avatar ? 'checked' : ''}>
                <span><img src="${avatarAsset(avatar)}" alt=""><b>${label}</b></span>
              </label>`).join('')}
            </div>
          </fieldset>
        </div>
        <div class="profile-editor-column profile-editor-appearance">
          <fieldset class="profile-theme-field">
            <legend>界面风格</legend>
            <div class="profile-theme-options">
              ${TABLE_THEMES.map((theme) => `<label class="profile-theme-option">
                <input type="radio" name="tableTheme" value="${theme.id}" data-auto-back="${theme.id === 'cat_cloud' ? 'cat' : 'sakura'}" ${normalizedTableTheme(state.overlay?.tableTheme || profile.tableTheme) === theme.id ? 'checked' : ''}>
                <span><img src="${theme.src}" alt=""><b>${theme.label}</b></span>
              </label>`).join('')}
            </div>
          </fieldset>
          <fieldset class="profile-theme-field profile-center-theme-field">
            <legend>桌心样式</legend>
            <p class="profile-theme-note">点选后保存，局内与复盘同步使用。</p>
            <div class="profile-theme-options profile-center-theme-options">
              ${CENTER_THEMES.map((theme) => `<label class="profile-theme-option">
                <input type="radio" name="centerTheme" value="${theme.id}" ${normalizedCenterTheme(state.overlay?.centerTheme || profile.centerTheme) === theme.id ? 'checked' : ''}>
                <span><img src="${theme.src}" alt=""><b>${theme.label}</b></span>
              </label>`).join('')}
            </div>
          </fieldset>
          <fieldset class="profile-theme-field profile-tileback-field">
            <legend>牌背样式</legend>
            <p class="profile-theme-note">选择自己看到的牌背，局内、复盘与观战同步使用。</p>
            <div class="profile-theme-options profile-tileback-options">
              ${TILE_BACK_SKINS.map((skin) => `<label class="profile-theme-option">
                <input type="radio" name="tileBackSkin" value="${skin.id}" ${normalizedTileBack(state.overlay?.tileBackSkin || profile.tileBackSkin) === skin.id ? 'checked' : ''}>
                <span><img src="${skin.src}" alt=""><b>${skin.label}</b></span>
              </label>`).join('')}
            </div>
          </fieldset>
        </div>
        <div class="profile-form-actions">
          <button type="button" class="btn ghost" data-overlay-dismiss>取消</button>
          <button type="submit" class="btn gold">保存资料</button>
        </div>
      </form>
    </section>
  </div>`;
}

function renderLeaderboardProfileModal() {
  const userId = state.overlay?.userId;
  const entry = state.leaderboard.find((item) => item.userId === userId)
    || (state.leaderboardCurrentUser?.userId === userId ? state.leaderboardCurrentUser : null);
  if (!entry) return '';
  return `<div class="modal-backdrop profile-backdrop" data-overlay-backdrop>
    <section class="player-modal leaderboard-profile-modal" data-overlay-card role="dialog" aria-modal="true" aria-labelledby="leaderboard-profile-title">
      <button type="button" class="modal-close" data-overlay-dismiss aria-label="关闭玩家资料">×</button>
      <div class="profile-modal-heading">
        <img class="player-modal-avatar" src="${esc(avatarAsset(entry.avatar))}" alt="">
        <div>
          <span>${esc(entry.seasonLabel || state.leaderboardSeason?.label || 'S1')} SEASON · #${Number(entry.position)}</span>
          <h2 id="leaderboard-profile-title">${esc(entry.displayName)}</h2>
          <p class="${rankToneClass(entry)}">${rankBadgeMarkup(entry.rankName, 'md')} · 段位分 ${Number(entry.rankScore).toLocaleString()}</p>
        </div>
      </div>
      <div class="leaderboard-profile-stats">
        <span><small>当前段位</small><b class="${rankToneClass(entry)}">${rankBadgeMarkup(entry.rankName, 'md')}</b></span>
        <span><small>当前段位分</small><b>${Number(entry.rankScore).toLocaleString()}</b></span>
        <span><small>赛季排名</small><b>#${Number(entry.position)}</b></span>
        <span><small>单排段位分变化</small><b>${Number(entry.seasonPoints ?? entry.dailyPoints) >= 0 ? '+' : ''}${Number(entry.seasonPoints ?? entry.dailyPoints).toLocaleString()}</b></span>
        <span><small>单排场次</small><b>${Number(entry.seasonMatches ?? entry.rankedMatches)} 场</b></span>
        <span><small>一位率</small><b>${(Number(entry.firstRate) * 100).toFixed(1)}%</b></span>
        <span><small>最高和牌番数</small><b>${Number(entry.maxHan) || 0} 番</b></span>
      </div>
      ${renderLegendHonors(entry.legendHonors)}
      <div class="profile-form-actions">
        <button type="button" class="btn ghost" data-overlay-dismiss>关闭</button>
      </div>
    </section>
  </div>`;
}

function showLeaderboardProfile(userId) {
  if (!userId) return;
  const known = state.leaderboard.some((item) => item.userId === userId)
    || state.leaderboardCurrentUser?.userId === userId;
  if (!known) return;
  state.overlay = { type: 'leaderboard-profile', userId };
  render();
}

function renderWinVoiceAnnouncement() {
  const announcement = state.winAnnouncement;
  if (!announcement) return '';
  const player = state.room?.players?.[announcement.outcome?.winner];
  const current = announcement.items[announcement.index];
  return `<div class="win-voice-stage" data-win-voice-stage role="status" aria-live="polite">
    <section class="win-voice-card">
      <small>${announcement.outcome?.winType === 'ron' ? '荣和' : '自摸'}读上 · ${esc(player?.name || '')}</small>
      <strong>${esc(current?.label || '和了')}</strong>
      <div class="win-voice-list">
        ${announcement.items.map((item, index) => `<span class="${index <= announcement.index ? 'is-read' : ''} ${index === announcement.index ? 'is-current' : ''}">${esc(item.label)}</span>`).join('')}
      </div>
      <em>${Math.min(announcement.index + 1, announcement.items.length)} / ${announcement.items.length}</em>
    </section>
  </div>`;
}

function renderDirectMessageModal() {
  const target = esc(state.overlay?.name || '玩家');
  return `<div class="modal-backdrop" data-overlay-backdrop>
    <section class="direct-message-modal" data-overlay-card role="dialog" aria-modal="true" aria-labelledby="direct-message-title">
      <button type="button" class="modal-close" data-direct-message-close aria-label="关闭私聊">×</button>
      <h2 id="direct-message-title">与 ${target} 私聊</h2>
      <p class="direct-message-note">消息会进入对方的好友私聊，双方都能在“好友与私聊”里查看。</p>
      <textarea class="direct-message-input" data-direct-message-input maxlength="500" rows="4" placeholder="输入私聊内容"></textarea>
      <div class="direct-message-actions">
        <button type="button" class="btn ghost" data-direct-message-close>取消</button>
        <button type="button" class="btn gold" data-send-direct-message>发送</button>
      </div>
    </section>
  </div>`;
}

function renderOverlay() {
  // The win-readout card was an extra HUD layer on top of the table. Keep the
  // audio sequence (it still gates the settlement), but do not paint a second
  // "自摸读上/荣和读上" prompt over the winning hand.
  if (state.winAnnouncement) return '';
  if (!state.overlay) return '';
  if (state.overlay.type === 'room-invite') return renderRoomInviteModal();
  if (state.overlay.type === 'room-bot-picker') return renderRoomBotPicker();
  if (state.overlay.type === 'room-kick') return renderRoomKickModal();
  if (state.overlay.type === 'direct-message') return renderDirectMessageModal();
  if (state.overlay.type === 'profile') return renderProfileModal();
  if (state.overlay.type === 'leaderboard-profile') return renderLeaderboardProfileModal();
  if (state.overlay.type === 'player') {
    const seat = state.overlay.seat;
    const player = state.overlay.playerId
      ? state.room?.players?.find((entry) => entry.id === state.overlay.playerId)
      : state.room?.seatSlots?.[seat] || state.room?.players?.[seat] || state.match?.players?.[seat];
    if (!player) return '';
    const canKick = ONLINE_MODE && state.room?.isHost && state.room.status === 'waiting'
      && Boolean(state.overlay.playerId) && seat !== state.room.hostSeat;
    const stats = statsFor(player);
    const scores = state.room?.players?.map((entry) => entry.score) || [];
    const rank = rankScores(scores).find((entry) => entry.seat === seat)?.rank || 1;
    const career = player.career || {};
    const rankName = career.rankName || (stats.matches ? '新手Ⅰ' : '未定级');
    const firstRate = Number(career.firstRate);
    const displayFirstRate = Number.isFinite(firstRate) ? firstRate * 100 : stats.rate;
    const maxHan = Math.max(0, Number(career.maxHan) || 0);
    return `<div class="modal-backdrop" data-overlay-backdrop>
      <section class="player-modal player-detail-modal" data-overlay-card role="dialog" aria-modal="true" aria-labelledby="player-detail-title">
        <button type="button" class="modal-close" data-overlay-dismiss aria-label="关闭玩家详情">×</button>
        <div class="player-detail-layout">
          <aside class="player-detail-basic">
            <div class="player-detail-identity">
              <img class="player-modal-avatar" src="${avatarAsset(player.avatar, SEAT_AVATAR[seat])}" alt="">
              <div class="player-modal-title">
                <span>${WIND_LABELS[roomWindForSeat(seat)]}家 · 当前第 ${rank} 位</span>
                <h2 id="player-detail-title">${esc(player.name)}</h2>
                ${player.isBot ? '' : `<p>${player.connected === false ? '离线玩家' : '在线玩家'}</p>`}
              </div>
            </div>
            <div class="player-detail-rank">
              <span>当前段位</span>
              <b class="${rankToneClass(career)}">${rankBadgeMarkup(rankName, 'lg')}</b>
              <small>${Number(career.rankScore || 0).toLocaleString()} 段位分</small>
            </div>
            ${renderLegendHonors(career.legendHonors)}
            ${ONLINE_MODE && player.accountId && player.accountId !== onlineAccountId() ? `<div class="player-social-actions">
              <button class="btn ghost" data-add-friend="${esc(player.accountId)}">加好友</button>
              <button class="btn ghost" data-player-message="${esc(player.accountId)}" data-message-name="${esc(player.name)}">私聊</button>
            </div>` : ''}
            ${seat === 0 ? '<button class="btn ghost profile-edit-from-player" data-edit-profile>编辑昵称和头像</button>' : ''}
            ${canKick ? `<button type="button" class="btn room-kick-button" data-open-room-kick>${player.isBot ? '移除人机' : '踢出房间'}</button>` : ''}
          </aside>
          <section class="player-detail-match">
            <div class="player-detail-heading"><span>TABLE</span><h3>本局信息</h3></div>
            <div class="player-stat-grid">
              <div><span>当前点数</span><b>${Number(player.score).toLocaleString()}</b></div>
              <div><span>当前顺位</span><b>第 ${rank} 位</b></div>
              <div><span>本局座次</span><b>${WIND_LABELS[roomWindForSeat(seat)]}家</b></div>
              <div><span>庄家</span><b>${state.match?.dealer === seat ? '是' : '否'}</b></div>
            </div>
            <div class="player-detail-heading career-heading"><span>CAREER</span><h3>生涯战绩</h3></div>
            <div class="player-stat-grid">
              <div><span>完整对局</span><b>${stats.matches}</b></div>
              <div><span>最终第一</span><b>${stats.wins}</b></div>
              <div><span>首位率</span><b>${displayFirstRate.toFixed(1)}%</b></div>
              <div><span>最高番数</span><b>${maxHan ? `${maxHan}番` : '暂无'}</b></div>
            </div>
            <div class="player-modal-note">生涯数据来自服务端排位档案；首位率按完整房间最终第一计算。</div>
          </section>
        </div>
      </section>
    </div>`;
  }
  return '';
}

// Table rendering and gameplay are appended below.

function roomReadyCount() {
  return (state.room?.ready || []).filter(Boolean).length;
}

function allRoomPlayersReady() {
  return Boolean(state.room?.players?.length === 4
    && state.room.ready?.length === 4
    && state.room.ready.every(Boolean));
}

function competitiveRulesDisabled() {
  const settings = state.room?.settings || {};
  return Boolean(settings.goldenFinger || settings.fanLock);
}

function nonCompetitiveRuleNames() {
  const settings = state.room?.settings || {};
  return [
    settings.goldenFinger ? '金手指' : '',
    settings.fanLock ? '番缚' : '',
  ].filter(Boolean);
}

function toggleReady(seat = 0) {
  if (ONLINE_MODE) {
    onlineMutate('ready');
    return;
  }
  if (!state.room?.players?.[seat]) return;
  const player = state.room.players[seat];
  if (player.isBot) return;
  if (state.room.players.length !== 4) {
    showToast(`还缺 ${4 - state.room.players.length} 家，补满四人后即可准备。`);
    return;
  }
  state.room.ready ||= [false, false, false, false];
  state.room.ready[seat] = !state.room.ready[seat];
  recordEvent('准备', `${player.name}${state.room.ready[seat] ? '已准备' : '取消准备'}`);
  render();
}

function continueRoomFromSettlement() {
  if (ONLINE_MODE) {
    if (state.online.sessionLost || state.overlay?.type !== 'match') return;
    const close = state.overlay.matchClose;
    const hosted = Boolean(state.match?.autoPlay?.[0]);
    if (close?.autoClosed) return;
    // A hosted seat is pre-confirmed by the server. Let the returning player
    // reclaim it and confirm explicitly instead of disabling the only control
    // until the 30-second timer expires.
    if (close?.seats?.[0] && !hosted) return;
    if (state.online.busy) {
      state.online.pendingContinueRoom = true;
      showToast('正在同步当前牌局，同步完成后会继续确认返场。');
      return;
    }
    onlineMutate('action', { type: 'continue-room' });
    return;
  }
  if (!state.room?.players || !state.match?.ended) return;
  clearAutoRoomDestroyClock();
  const room = state.room;
  const recordKey = `${room.id}-${Date.now()}`;
  const record = {
    roomId: room.id,
    recordKey,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    status: '等待准备',
    completed: false,
    abandoned: false,
    host: room.players.find((player) => !player.isBot)?.name || room.players[0].name,
    settings: { ...room.settings },
    rounds: [],
    events: [{ at: nowText(), type: '房间', detail: '房间结算后继续，保留原座位。' }],
  };
  state.history.unshift(record);
  state.history = state.history.slice(0, 60);
  room.recordKey = recordKey;
  room.status = 'waiting';
  room.ready = room.players.map((player) => Boolean(player.isBot));
  room.players.forEach((player) => { player.score = 25000; });
  state.game = null;
  state.match = null;
  state.overlay = null;
  state.drawer = null;
  state.selectedTile = null;
  state.page = 'room';
  state.tab = 'room';
  saveHistory();
  render();
}

function startMatch() {
  if (!state.room || state.room.players.length !== 4) {
    showToast('需要四个人才能开局。');
    return;
  }
  if (!allRoomPlayersReady()) {
    showToast('四家全部准备后才能开局。');
    return;
  }
  if (ONLINE_MODE) {
    onlineMutate('start');
    return;
  }
  clearDecisionClock();
  clearAutoRoomDestroyClock();
  state.room.status = 'playing';
  state.room.ready.fill(false);
  updateRoomRecord();
  const record = currentRecord();
  if (record) {
    record.status = '对局中';
    record.completed = false;
    record.abandoned = false;
    record.startedAt = Date.now();
    record.players = playersOrderedBySeat(state.room.players, { recordFormat: true });
    saveHistory();
  }
  state.room.players.forEach((player) => { player.score = 25000; });
  state.match = {
    roundWind: 'E',
    roundNumber: 1,
    honba: 0,
    sticks: 0,
    dealer: takeNextStartingDealer(),
    startedAt: Date.now(),
    ended: false,
    westEntered: false,
    roundsPlayed: 0,
    timeoutStreak: [0, 0, 0, 0],
    autoPlay: [false, false, false, false],
    autoPlayStartedAt: [null, null, null, null],
    autoWinDiscard: [false, false, false, false],
  };
  state.page = 'table';
  state.tab = 'room';
  state.selectedTile = null;
  state.autoWinDiscard = autoWinDiscardPreference();
  startRound();
}

function startRound() {
  clearResultCloseClock();
  clearDecisionClock();
  clearAutoRoomDestroyClock();
  state.autoWinDiscard = autoWinDiscardPreference();
  state.riichiConfirm = null;
  const token = ++state.timerToken;
  const wall = createWall();
  const deadWall = wall.splice(-14);
  state.game = {
    wall,
    deadWall,
    dice: rollDice(),
    doraIndicators: [deadWall[4]],
    uraIndicators: [deadWall[9]],
    uraRevealed: false,
    uraRevealToken: null,
    lastResultUraRevealToken: null,
    doraFlash: null,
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
    firstTurn: true,
    callsMade: false,
    drawCounts: [0, 0, 0, 0],
    turn: state.match.dealer,
    phase: 'dealing',
    selected: null,
    drawn: false,
    lastDiscard: null,
    discardSeq: 0,
    discardLog: [],
    pendingClaim: null,
    callAnnouncement: null,
    dealRound: 0,
    roundOutcome: null,
    roundClose: null,
    decisionToken: null,
    decisionKind: null,
    decisionSeat: null,
    decisionDeadline: null,
    startedAt: Date.now(),
  };
  state.selectedTile = null;
  state.overlay = null;
  state.drawer = null;
  const record = currentRecord();
  if (record) {
    record.status = '对局中';
    record.rounds = record.rounds || [];
    record.currentRound = {
      ...roundSnapshot(),
      startedAt: Date.now(),
      label: roundLabel(),
    };
    saveHistory();
  }
  recordEvent('开局', `${roundLabel()}开始发牌`);
  dealNextBatch(token);
}

function dealNextBatch(token) {
  if (!state.game || token !== state.timerToken) return;
  while (state.game.dealRound < 13) {
    for (let seat = 0; seat < 4; seat += 1) {
      state.game.hands[seat].push(state.game.wall.pop());
    }
    state.game.dealRound += 1;
  }
  state.game.phase = 'dealing';
  const dealer = state.match.dealer;
  drawTileFor(dealer, false, false);
  sortAllHands();
  state.game.phase = seatUsesBotLogic(state.game.turn) ? 'ai' : 'human';
  state.game.drawn = true;
  beginOpeningDealAnimation(state.game, state.match, state.room);
  render();
  if (seatUsesBotLogic(state.game.turn)) {
    scheduleTurn(state.game.turn, BOT_AFTER_CALL_DELAY);
  } else {
    armDecisionWindow('discard', state.game.turn);
  }
}

function sortAllHands() {
  if (!state.game?.hands) return;
  state.game.hands = state.game.hands.map((hand) => sortTiles(hand));
}

function drawTileFor(seat, replacement = false, withSound = true) {
  if (!state.game) return null;
  let tile;
  if (replacement) {
    const rinshanIndex = state.game.rinshanIndex;
    // A kan uses a dead-wall tile and replaces it with one tile from the live
    // wall. The replacement is not an extra draw, so the playable wall must
    // shrink before the rinshan tile is taken.
    if (rinshanIndex >= 4
      || state.game.wall.length === 0
      || state.game.deadWall?.[rinshanIndex] === undefined) return null;
    tile = state.game.deadWall[rinshanIndex];
    state.game.deadWall[rinshanIndex] = state.game.wall.pop();
    state.game.rinshanIndex += 1;
  } else {
    if (state.game.wall.length === 0) return null;
    tile = state.game.wall.pop();
  }
  state.game.drawCounts[seat] += 1;
  state.game.hands[seat].push(tile);
  state.game.hands[seat] = sortTiles(state.game.hands[seat]);
  // `drawn` belongs to the active seat, not just the human. In particular, the
  // opening dealer draw and replacement draws after a bot kan must stop
  // runTurn() from drawing a second tile for the same turn.
  state.game.drawn = true;
  state.game.drawnValue = tile;
  state.game.replacementDraw = Boolean(replacement);
  state.game.passedRon[seat] = false;
  state.game.skipTsumo = false;
  if (seat === 0) state.selectedTile = null;
  return tile;
}

function seatUsesBotLogic(seat) {
  return Boolean(state.room?.players?.[seat]?.isBot || state.match?.autoPlay?.[seat]);
}

function allPlayersAreBots() {
  return Boolean(state.room?.players?.length === 4
    && state.room.players.every((player) => player.isBot));
}

function clearAutoRoomDestroyClock() {
  if (autoRoomDestroyClock !== null) {
    clearTimeout(autoRoomDestroyClock);
    autoRoomDestroyClock = null;
  }
  if (state.overlay?.type === 'match') state.overlay.autoDestroyAt = null;
}

function destroyAutoRoom() {
  if (!allPlayersAreBots()) {
    clearAutoRoomDestroyClock();
    return;
  }
  const record = currentRecord();
  if (record) {
    record.autoDestroyed = true;
    record.autoDestroyedAt = Date.now();
    saveHistory();
  }
  state.room = null;
  state.game = null;
  state.match = null;
  state.overlay = null;
  state.drawer = null;
  state.page = 'lobby';
  state.tab = 'lobby';
  autoRoomDestroyClock = null;
  clearActiveSession();
  render();
  showToast('全机器人房间结算后已自动销毁。');
}

function scheduleAutoRoomDestroy() {
  clearAutoRoomDestroyClock();
  if (!allPlayersAreBots() || state.overlay?.type !== 'match') return;
  state.overlay.autoDestroyAt = Date.now() + AUTO_ROOM_DESTROY_MS;
  autoRoomDestroyClock = setTimeout(destroyAutoRoom, paced(AUTO_ROOM_DESTROY_MS));
  render();
}

function clearDecisionClock() {
  if (decisionClock !== null) {
    clearInterval(decisionClock);
    decisionClock = null;
  }
  if (ONLINE_MODE) {
    state.online.decisionAnchor = null;
    state.online.lastPublicDecisionDeadline = null;
  }
  if (state.game) {
    state.game.decisionToken = null;
    state.game.decisionKind = null;
    state.game.decisionSeat = null;
    state.game.decisionDeadline = null;
  }
}

function setNodeTextInPlace(node, text) {
  if (!node) return;
  const onlyChild = node.childNodes.length === 1 ? node.firstChild : null;
  if (onlyChild && onlyChild.nodeType === 3) {
    if (onlyChild.nodeValue !== text) onlyChild.nodeValue = text;
    return;
  }
  node.textContent = text;
}

function updateDecisionTimerUi() {
  const deadline = visibleDecisionDeadline();
  if (!deadline) return;
  const seconds = Math.max(0, Math.ceil((deadline - onlineServerNow()) / 1000));
  document.querySelectorAll('[data-decision-timer]').forEach((node) => {
    // Updating the text node in place keeps the live discard animation and the
    // table DOM untouched; assigning textContent would replace the node.
    setNodeTextInPlace(node, `${seconds}s`);
    const urgent = seconds <= 5 ? 'true' : 'false';
    if (node.dataset.urgent !== urgent) node.dataset.urgent = urgent;
    const label = `剩余 ${seconds} 秒`;
    if (node.getAttribute('aria-label') !== label) node.setAttribute('aria-label', label);
  });
}

function decisionRoundKey(game) {
  return String(game?.startedAt || state.match?.startedAt || '');
}

function syncOnlineDecisionAnchor(previousGame, nextGame) {
  if (!nextGame) {
    state.online.decisionAnchor = null;
    return;
  }
  const deadline = Number(nextGame.decisionDeadline);
  if (Number.isFinite(deadline) && deadline > 0) {
    const kind = String(nextGame.decisionKind || '');
    const seat = Number.isInteger(Number(nextGame.decisionSeat))
      ? Number(nextGame.decisionSeat)
      : null;
    state.online.decisionAnchor = {
      deadline,
      kind,
      seat,
      turn: Number(nextGame.turn),
      phase: String(nextGame.phase || ''),
      roundKey: decisionRoundKey(nextGame),
    };
    state.online.lastPublicDecisionDeadline = kind === 'claim' ? null : deadline;
    return;
  }

  const anchor = state.online.decisionAnchor;
  if (!anchor) return;
  const sameRound = anchor.roundKey === decisionRoundKey(nextGame);
  const sameTurn = Number(anchor.turn) === Number(nextGame.turn);
  const samePhase = anchor.phase === String(nextGame.phase || '');
  const sameKind = !nextGame.decisionKind
    || String(nextGame.decisionKind) === anchor.kind;
  const sameSeat = nextGame.decisionSeat === null
    || nextGame.decisionSeat === undefined
    || Number(nextGame.decisionSeat) === anchor.seat;
  if (!sameRound || !sameTurn || !samePhase || !sameKind || !sameSeat) {
    state.online.decisionAnchor = null;
    if (previousGame?.startedAt !== nextGame.startedAt) {
      state.online.lastPublicDecisionDeadline = null;
    }
    return;
  }
  // Poll snapshots frequently omit a decision deadline after its initial
  // delivery. Keep the same server deadline locally until the turn/phase
  // actually changes; the display can then count down without more packets.
  nextGame.decisionDeadline = anchor.deadline;
  if (!nextGame.decisionKind && anchor.kind) nextGame.decisionKind = anchor.kind;
  if ((nextGame.decisionSeat === null || nextGame.decisionSeat === undefined)
    && anchor.seat !== null) {
    nextGame.decisionSeat = anchor.seat;
  }
}

function visibleDecisionDeadline() {
  const game = state.game;
  if (!game) return null;
  const deadline = Number(game.decisionDeadline);
  const anchoredDeadline = Number(state.online?.decisionAnchor?.deadline || 0);
  const effectiveDeadline = Number.isFinite(deadline) && deadline > 0
    ? deadline
    : anchoredDeadline;
  if (!Number.isFinite(effectiveDeadline) || effectiveDeadline <= 0) return null;
  // A claim phase is private. If this viewer has no pending claim (for example
  // an older server projection arrives without the new public clock), keep the
  // last ordinary discard deadline frozen at zero instead of revealing a fresh
  // claim window through a reset countdown.
  if (game.decisionKind === 'claim'
    && !(game.phase === 'claim' && game.pendingClaim)) {
    const previous = Number(state.online?.lastPublicDecisionDeadline);
    return Number.isFinite(previous) && previous > 0
      ? previous
      : Math.min(effectiveDeadline, onlineServerNow());
  }
  return effectiveDeadline;
}

function armDecisionWindow(kind, seat = 0, token = state.timerToken, deadline = null) {
  if (ONLINE_MODE) return;
  clearDecisionClock();
  if (!state.game || token !== state.timerToken || state.match?.ended
    || seatUsesBotLogic(seat) || state.overlay) return;
  const valid = kind === 'claim'
    ? state.game.phase === 'claim' && Boolean(state.game.pendingClaim)
    : seat === 0 && state.game.phase === 'human' && state.game.turn === 0;
  if (!valid) return;
  const now = Date.now();
  decisionSequence += 1;
  state.game.decisionToken = `${now}-${decisionSequence}`;
  state.game.decisionKind = kind;
  state.game.decisionSeat = seat;
  state.game.decisionDeadline = typeof deadline === 'number' && Number.isFinite(deadline)
    ? deadline
    : now + DECISION_TIMEOUT_MS;
  const activeToken = state.game.decisionToken;
  decisionClock = setInterval(() => {
    const game = state.game;
    if (!game || game.decisionToken !== activeToken || token !== state.timerToken
      || state.match?.ended || state.overlay
      || (kind === 'claim' && game.phase !== 'claim')
      || (kind === 'discard' && (game.phase !== 'human' || game.turn !== seat))) {
      clearDecisionClock();
      return;
    }
    if (Date.now() >= game.decisionDeadline) {
      expireDecisionWindow();
    } else {
      updateDecisionTimerUi();
    }
  }, 250);
  // Callers arm the window after establishing the phase. Render once after
  // the timer state is attached so the countdown appears in the same frame.
  render();
}

function registerHumanDecision(seat = 0) {
  if (ONLINE_MODE) return;
  if (!state.match || seatUsesBotLogic(seat)) return;
  state.match.timeoutStreak ||= [0, 0, 0, 0];
  state.match.timeoutStreak[seat] = 0;
  clearDecisionClock();
}

function activateSeatAutoPlay(seat = 0) {
  if (!state.match || seatUsesBotLogic(seat)) return;
  state.match.autoPlay ||= [false, false, false, false];
  state.match.autoPlayStartedAt ||= [null, null, null, null];
  state.match.autoWinDiscard ||= [false, false, false, false];
  state.match.autoPlay[seat] = true;
  state.match.autoPlayStartedAt[seat] = Date.now();
  recordEvent('托管', `${state.room.players[seat].name}连续两次超时，已进入临时托管。`);
  showToast(`${state.room.players[seat].name}连续两次超时，已由机器人接管；回来后可取消托管。`);
  render();
}

function recordDecisionTimeout(seat, kind) {
  if (!state.match || seatUsesBotLogic(seat)) return;
  state.match.timeoutStreak ||= [0, 0, 0, 0];
  const next = Number(state.match.timeoutStreak[seat] || 0) + 1;
  state.match.timeoutStreak[seat] = next;
  recordEvent('超时', `${state.room.players[seat].name}${kind === 'claim' ? '鸣牌' : '出牌'}超时（${next}/2）`);
  if (next >= 2) {
    activateSeatAutoPlay(seat);
  } else {
    showToast(`${kind === 'claim' ? '鸣牌' : '出牌'}超时，已自动${kind === 'claim' ? '过牌' : '摸切'}。再超时一次将进入临时托管。`);
  }
}

function timeoutDiscardIndex(seat = 0) {
  const hand = state.game?.hands?.[seat] || [];
  if (!hand.length) return -1;
  if (state.game.riichi[seat] && state.game.drawn) {
    const locked = riichiTsumogiriIndex(seat);
    if (locked !== null) return locked;
  }
  const drawnIndex = onlineDrawnIndex(state.game, seat);
  if (drawnIndex >= 0) return drawnIndex;
  return chooseBotDiscard(hand);
}

function expireDecisionWindow() {
  const game = state.game;
  if (!game || state.match?.ended || state.overlay) {
    clearDecisionClock();
    return;
  }
  const kind = game.decisionKind;
  const seat = game.decisionSeat;
  clearDecisionClock();
  if (seat !== 0 || seatUsesBotLogic(seat)) return;
  if (kind === 'claim' && game.phase === 'claim' && game.pendingClaim) {
    recordDecisionTimeout(seat, 'claim');
    claimOption('pass', { timeout: true });
    return;
  }
  if (kind === 'discard' && game.phase === 'human' && game.turn === seat) {
    recordDecisionTimeout(seat, 'discard');
    // The opening deal is presentation state. If the authoritative decision
    // deadline expires while that animation is still winding down, finish the
    // visual deal instead of turning the timeout into an exhaustive draw.
    if (state.openingDeal) clearOpeningDealAnimation();
    const index = timeoutDiscardIndex(seat);
    if (index < 0 || !discardFromHuman(index, { timeout: true })) {
      finishExhaustiveDraw();
    }
  }
}

function cancelSeatAutoPlay(seat = 0) {
  if (ONLINE_MODE) {
    onlineMutate('action', { type: 'cancel-autoplay' });
    return;
  }
  if (!state.match?.autoPlay?.[seat]) return;
  clearAutoRoomDestroyClock();
  state.match.autoPlay[seat] = false;
  state.match.timeoutStreak[seat] = 0;
  state.match.autoPlayStartedAt[seat] = null;
  recordEvent('返场', `${state.room.players[seat].name}已返回并取消临时托管。`);
  if (state.game?.turn === seat && state.game.phase === 'ai' && !state.game.roundOutcome) {
    const structuralCount = state.game.hands[seat].length + state.game.melds[seat].length * 3;
    if (structuralCount === 13) {
      runTurn(seat);
      return;
    }
    state.game.phase = 'human';
  }
  showToast('已取消临时托管，当前回合交还给你。');
  render();
  if (state.game?.turn === seat && state.game.phase === 'human') {
    armDecisionWindow('discard', seat);
  }
}

function autoWinDiscardEnabled() {
  return Boolean(state.autoWinDiscard);
}

function autoWinDiscardPreference() {
  return safeRead(AUTO_WIN_DISCARD_KEY, false) === true;
}

function rememberAutoWinDiscard(enabled) {
  state.autoWinDiscard = Boolean(enabled);
  safeWrite(AUTO_WIN_DISCARD_KEY, Boolean(enabled));
}

function resetAutoWinDiscardAfterRound() {
  if (autoWinDiscardTimer !== null) {
    clearTimeout(autoWinDiscardTimer);
    autoWinDiscardTimer = null;
  }
  autoWinDiscardQueued = false;
  autoWinDiscardEvaluating = false;
  state.autoWinDiscard = false;
  safeWrite(AUTO_WIN_DISCARD_KEY, false);
  syncAutoWinDiscardControls(false);
}

function autoWinDiscardAction() {
  const game = state.game;
  if (!autoWinDiscardEnabled() || !game || state.replay || state.page !== 'table') {
    return false;
  }
  if (state.match?.ended || state.match?.autoPlay?.[0] || state.overlay
    || state.drawer || state.openingDeal || state.pendingDiscard || state.riichiConfirm) {
    return false;
  }
  if (game.phase === 'claim' && game.pendingClaim) {
    const options = Array.isArray(game.pendingClaim.options)
      ? game.pendingClaim.options
      : [];
    const ronIndex = options.findIndex((option) => (
      option.kind === 'ron' || option.kind === 'chankan'
    ));
    if (ronIndex >= 0) {
      showToast('自动和牌：荣和');
      claimOption(`ron:${ronIndex}`, { autoWinDiscard: true });
    } else {
      claimOption('pass', { autoWinDiscard: true });
    }
    return true;
  }
  if (game.turn !== 0 || game.phase !== 'human' || !humanDiscardReady()) {
    return false;
  }
  const win = currentHandResult();
  if (win?.valid && passesFanThreshold(win, 0, 'tsumo')) {
    showToast('自动和牌：自摸');
    if (ONLINE_MODE) {
      onlineMutate('action', { type: 'tsumo' });
    } else {
      settleWin(0, null, win, 'tsumo');
    }
    return true;
  }
  const selectedIndex = Number.isInteger(state.selectedTile)
    && state.selectedTile >= 0
    && state.selectedTile < game.hands[0].length
    ? state.selectedTile
    : -1;
  let index = selectedIndex;
  if (index < 0) index = onlineDrawnIndex(game, 0);
  if (index < 0 && game.riichi?.[0]) index = game.hands[0].length - 1;
  if (index < 0) {
    const hint = localDiscardHint();
    index = Number.isInteger(hint.index) ? hint.index : -1;
  }
  if (index < 0) return false;
  // A deliberate tile selection is a one-shot instruction. Run exactly that
  // discard, then leave automatic play off so later draws cannot keep playing
  // the hand behind the player's back.
  if (selectedIndex >= 0) {
    rememberAutoWinDiscard(false);
    showToast(`自动出牌：打出${tileName(game.hands[0][selectedIndex])}，自动模式已关闭。`);
  }
  return discardFromHuman(index, { autoWinDiscard: true });
}

function cancelAutoWinDiscardQueue() {
  if (autoWinDiscardTimer !== null) {
    clearTimeout(autoWinDiscardTimer);
    autoWinDiscardTimer = null;
  }
  autoWinDiscardQueued = false;
}

function queueAutoWinDiscard() {
  if (autoWinDiscardQueued || autoWinDiscardEvaluating) return false;
  autoWinDiscardQueued = true;
  autoWinDiscardTimer = setTimeout(() => {
    autoWinDiscardTimer = null;
    autoWinDiscardQueued = false;
    if (!autoWinDiscardEnabled() || autoWinDiscardEvaluating) return;
    autoWinDiscardEvaluating = true;
    try {
      autoWinDiscardAction();
    } finally {
      autoWinDiscardEvaluating = false;
    }
  }, paced(AUTO_ACTION_DELAY_MS));
  return true;
}

function scheduleTurn(seat, delay = 520) {
  if (ONLINE_MODE) return;
  const token = state.timerToken;
  setTimeout(() => {
    if (!state.game || token !== state.timerToken || state.match?.ended) return;
    runTurn(seat);
  }, paced(delay));
}

function runTurn(seat) {
  if (!state.game || state.game.phase === 'result' || state.match?.ended) return;
  if (seat === 0 && !seatUsesBotLogic(seat)) {
    if (state.game.hands[0].length % 3 === 1) {
      const drawn = drawTileFor(0);
      if (drawn === null) {
        finishExhaustiveDraw();
        return;
      }
    }
    state.game.hands[0] = sortTiles(state.game.hands[0]);
    state.game.turn = 0;
    state.game.phase = 'human';
    state.game.drawn = true;
    const tsumo = currentHandResult();
    if (state.game.riichi[0] && !(tsumo?.valid && passesFanThreshold(tsumo, 0, 'tsumo'))) {
      state.selectedTile = riichiTsumogiriIndex(0);
    }
    render();
    armDecisionWindow('discard', seat);
    return;
  }
  state.game.turn = seat;
  state.game.phase = 'ai';
  render();

  const drawn = state.game.drawn ? state.game.drawnValue : drawTileFor(seat);
  if (drawn === null) {
    finishExhaustiveDraw();
    return;
  }
  if (!state.game.skipTsumo) {
    const winResult = evaluateHand(seat, state.game.hands[seat], 'tsumo');
    if (winResult.valid && passesFanThreshold(winResult, seat, 'tsumo')) {
      settleWin(seat, null, winResult, 'tsumo');
      return;
    }
  }
  setTimeout(() => {
    if (!state.game || state.game.phase === 'result' || state.match?.ended
      || !seatUsesBotLogic(seat) || state.game.turn !== seat || state.game.phase !== 'ai') return;
    const botKan = botSelfKanOptions(seat);
    if (botKan.length && state.game.totalKans < 4) {
      performBotSelfKan(seat, botKan[0]);
      return;
    }
    const riichiIndex = botRiichiDiscardIndex(seat);
    if (riichiIndex !== null && Math.random() < 0.48) {
      state.room.players[seat].score -= 1000;
      state.match.sticks += 1;
      state.game.riichi[seat] = true;
      state.game.doubleRiichi[seat] = state.game.drawCounts[seat] === 1 && !state.game.callsMade;
      const riichiHand = [...state.game.hands[seat]];
      riichiHand.splice(riichiIndex, 1);
      state.game.riichiWaits[seat] = winningTiles(riichiHand, state.game.melds[seat], seat)
        .map((entry) => entry.tile)
        .sort((a, b) => a - b);
      state.game.ippatsu[seat] = true;
      recordEvent('立直', `${state.room.players[seat].name}宣告立直`);
      playSound('riichi');
    playSound('voice-riichi');
      discardTile(seat, riichiIndex, false, { riichiDeclaration: true });
      return;
    }
    const lockedIndex = state.game.riichi[seat]
      ? onlineDrawnIndex(state.game, seat)
      : -1;
    const discardIndex = lockedIndex >= 0
      ? lockedIndex
      : chooseBotDiscard(state.game.hands[seat]);
    discardTile(seat, discardIndex, false);
  }, paced(380));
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

function whiteBHintRecommendations(hand, melds, recommendations) {
  const game = state.game;
  if (!game || !Array.isArray(recommendations) || !recommendations.length) return null;
  const players = state.room?.players || [];
  const opponents = [1, 2, 3].map((seat) => {
    const openMelds = (game.melds?.[seat] || [])
      .filter((meld) => meld.type !== 'ankan');
    return {
      seat,
      score: Number(players[seat]?.score) || 25000,
      riichi: Boolean(game.riichi?.[seat]),
      discards: [...(game.rivers?.[seat] || [])],
      openMelds: openMelds.length,
      dealer: Number(state.match?.dealer) === seat,
      ippatsu: Boolean(game.ippatsu?.[seat]),
      openTiles: openMelds.flatMap((meld) => meld.tiles || []),
      samples: 0,
      fastClaims: 0,
      earlyHonor: [],
      earlyNumber: [],
    };
  });
  const decision = chooseExhibitionDiscard('speed', {
    hand: [...hand],
    melds: melds.map((meld) => ({ type: meld.type, tiles: [...(meld.tiles || [])] })),
    remaining: Array.from({ length: TILE_COUNT }, (_, tile) => remainingTileCount(tile)),
    ownDiscards: [...(game.rivers?.[0] || [])],
    dora: doraTileValues(game.doraIndicators || []),
    wallCount: Array.isArray(game.wall) ? game.wall.length : 0,
    seatWind: roomWindForSeat(0),
    roundWind: state.match?.roundWind || 'E',
    score: Number(players[0]?.score) || 25000,
    late: state.match?.roundWind === 'W'
      || (state.match?.roundWind === 'S' && Number(state.match?.roundNumber) >= 3),
    opponents,
  }, true);
  if (!Number.isInteger(decision?.index)) return null;
  const preferredIndex = recommendations.findIndex((entry) => (
    entry.index === decision.index || entry.tile === hand[decision.index]
  ));
  if (preferredIndex <= 0) return recommendations.slice(0, 5);
  return [
    recommendations[preferredIndex],
    ...recommendations.slice(0, preferredIndex),
    ...recommendations.slice(preferredIndex + 1),
  ].slice(0, 5);
}

function localDiscardHint() {
  const game = state.game;
  if (!game || game.turn !== 0 || game.phase !== 'human' || state.pendingDiscard) {
    return { available: false, reason: '还没轮到你出牌。' };
  }
  const hand = game.hands?.[0] || [];
  const meldCount = Array.isArray(game.melds?.[0]) ? game.melds[0].length : 0;
  if (!hand.length || hand.length + meldCount * 3 !== 14) {
    return { available: false, reason: '当前手牌不能出牌。' };
  }
  const currentWin = currentHandResult();
  if (currentWin?.valid && passesFanThreshold(currentWin, 0, 'tsumo')) {
    return {
      available: true,
      win: true,
      index: null,
      tile: game.drawnValue ?? hand.at(-1),
      han: currentWin.han,
      fu: currentWin.fu,
      yaku: currentWin.yakuNames || [],
      reason: '当前手牌已经可以和，建议直接自摸。',
    };
  }
  const riichiLocked = Boolean(game.riichi?.[0] && game.drawn);
  if (riichiLocked) {
    const index = riichiTsumogiriIndex(0);
    if (!Number.isInteger(index) || index < 0 || index >= hand.length) {
      return { available: false, reason: '没有找到可打出的牌。' };
    }
    return {
      available: true,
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
  const melds = Array.isArray(game.melds?.[0]) ? game.melds[0] : [];
  const rawRecommendations = recommendDiscards(hand, melds, {
    seatWind: roomWindForSeat(0),
    roundWind: state.match?.roundWind || 'E',
    canRiichi: melds.every((meld) => meld.type === 'ankan') && !game.riichi?.[0],
    remainingCounts: Array.from({ length: 34 }, (_, tile) => remainingTileCount(tile)),
    limit: 34,
  });
  const recommendations = whiteBHintRecommendations(
    hand,
    melds,
    rawRecommendations,
  ) || rawRecommendations.slice(0, 5);
  const best = recommendations[0];
  const index = best?.index;
  if (!Number.isInteger(index) || index < 0 || index >= hand.length) {
    return { available: false, reason: '没有找到可打出的牌。' };
  }
  const validWaits = (best?.waits || []).filter((entry) => entry.valid);
  return {
    available: true,
    index,
    tile: hand[index],
    waits: best?.waits || [],
    pattern: best?.pattern || null,
    shanten: best?.shanten ?? 99,
    fallback: Boolean(best?.fallback),
    recommendations,
    reason: best?.fallback
      ? `白川-B牌效：先切孤张${tileName(hand[index])}`
      : best?.tenpai
      ? validWaits.length
        ? `白川-B：打${tileName(hand[index])}后听${validWaits.length}种，${best.pattern.name}`
        : `白川-B：打${tileName(hand[index])}后形听，${best.pattern.name}`
      : `白川-B：打${tileName(hand[index])}后${Math.max(0, best.shanten)}向听，${best.pattern.name}`,
  };
}

function discardHintHandKey() {
  const game = state.game;
  if (!game) return '';
  return [
    game.startedAt || 0,
    game.turn,
    (game.hands?.[0] || []).join(','),
    (game.melds?.[0] || []).length,
    game.discardSeq || 0,
  ].join('|');
}

function applyHintRecommendation(recommendations, cycle, handKey) {
  const hand = state.game?.hands?.[0] || [];
  if (!Array.isArray(recommendations) || !recommendations.length) return false;
  const total = recommendations.length;
  const position = ((Number(cycle) || 0) % total + total) % total;
  const recommendation = recommendations[position];
  let index = Number(recommendation?.index);
  if (!Number.isInteger(index) || index < 0 || hand[index] !== recommendation?.tile) {
    // A poll can replace the hand between the hint request and its response.
    // Fall back to the tile value so the recommendation still points at a
    // legal copy of the same tile, or report that the hint went stale.
    index = hand.lastIndexOf(recommendation?.tile);
  }
  if (!Number.isInteger(index) || index < 0 || hand[index] !== recommendation?.tile) {
    showToast('推荐结果已过期，请再点一次提示。');
    return false;
  }
  const pattern = recommendation.pattern || { name: '', han: 0, fu: 0 };
  state.hintAdvice = {
    index,
    tile: recommendation.tile,
    pattern,
    shanten: recommendation.shanten,
    tenpai: Boolean(recommendation.tenpai),
    furiten: Boolean(recommendation.furiten),
    fallback: Boolean(recommendation.fallback),
    cycle: position,
    total,
    handKey,
    recommendations,
    reason: recommendation.reason || '',
  };
  state.selectedTile = index;
  render();
  if (recommendation.fallback) {
    return true;
  }
  return true;
}

async function requestDiscardHint() {
  if (!state.game || state.game.turn !== 0 || state.game.phase !== 'human'
    || state.pendingDiscard) {
    showToast('还没轮到你出牌。');
    return;
  }
  const handKey = discardHintHandKey();
  const cached = state.hintAdvice;
  if (cached && !cached.win && cached.handKey === handKey
    && Array.isArray(cached.recommendations) && cached.recommendations.length) {
    // This button asks White-B for one answer. Repeating the request must not
    // silently replace that answer with a generic alternative recommendation.
    applyHintRecommendation(
      cached.recommendations,
      0,
      handKey,
    );
    return;
  }
  if (state.online.hintBusy) return;
  state.online.hintBusy = true;
  const button = document.querySelector('[data-action="hint"]');
  if (button) {
    button.disabled = true;
    button.textContent = '白川-B思考中';
  }
  try {
    const advice = ONLINE_MODE
      ? await onlineRequest(
        `/api/v1/rooms/${encodeURIComponent(state.online.canonicalId)}/hint`,
        { method: 'POST', body: {} },
      )
      : localDiscardHint();
    if (!advice?.available) {
      showToast(advice?.reason || '当前没有可推荐的出牌。');
      return;
    }
    if (advice.win) {
      state.hintAdvice = {
        win: true,
        tile: advice.tile,
        han: Number(advice.han || 0),
        fu: Number(advice.fu || 0),
        reason: advice.reason || '当前已可和，建议自摸。',
      };
      state.selectedTile = null;
      render();
      return;
    }
    const recommendations = Array.isArray(advice.recommendations) && advice.recommendations.length
      ? advice.recommendations
      : [{
        index: advice.index,
        tile: advice.tile,
        pattern: advice.pattern || { name: advice.reason || '按牌形效率推荐', han: 0, fu: 0 },
        shanten: advice.shanten,
        tenpai: Number(advice.shanten) === 0,
        waits: advice.waits || [],
        fallback: Boolean(advice.fallback),
      }];
    const primary = {
      ...recommendations[0],
      reason: recommendations[0]?.reason || advice.reason || '',
    };
    applyHintRecommendation([primary], 0, discardHintHandKey());
  } catch (error) {
    showToast(`提示不可用：${error?.message || '请稍后重试'}`);
  } finally {
    state.online.hintBusy = false;
  }
}

function botRiichiDiscardIndex(seat) {
  if (!state.game || (seat === 0 && !seatUsesBotLogic(seat))
    || state.game.riichi[seat] || state.game.skipTsumo) return null;
  const melds = state.game.melds[seat];
  // A concealed kan does not open the hand. It still occupies one meld slot,
  // so compare the structural hand count rather than requiring 14 concealed
  // tiles or rejecting every meld.
  if (melds.some((meld) => meld.type !== 'ankan')
    || state.room.players[seat].score < 1000) return null;
  const hand = state.game.hands[seat];
  if (hand.length + melds.length * 3 !== 14) return null;
  let furitenFallback = null;
  for (let index = 0; index < hand.length; index += 1) {
    const test = [...hand];
    test.splice(index, 1);
    if (!isTenpai(test, melds)) continue;
    if (!wouldBeFuritenAfterDiscard(seat, test, melds, hand[index])) return index;
    if (furitenFallback === null) furitenFallback = index;
  }
  return furitenFallback;
}

function discardTile(seat, index, human = true, options = {}) {
  if (!state.game) return false;
  const hand = state.game.hands[seat];
  if (!hand || index < 0 || index >= hand.length || state.game.phase === 'result') return false;
  // Repeated pointer and dblclick events become idempotent once the hand is no
  // longer a complete turn. This prevents one gesture from discarding twice.
  if (hand.length + state.game.melds[seat].length * 3 !== 14) return false;
  if (state.game.turn !== seat) return false;
  if (seat === 0 && state.game.phase !== 'human') return false;
  if (state.game.riichi[seat] && !options.riichiDeclaration
    && hand[index] !== state.game.drawnValue) return false;
  if (human && !options.timeout) registerHumanDecision(seat);
  const [tile] = hand.splice(index, 1);
  state.game.hands[seat] = sortTiles(hand);
  state.game.rivers[seat].push(tile);
  state.game.discardSeq = Number(state.game.discardSeq || 0) + 1;
  state.game.discardLog ||= [];
  state.game.discardLog.push({
    seq: state.game.discardSeq,
    seat,
    tile,
    index: state.game.rivers[seat].length - 1,
    riichi: Boolean(options.riichiDeclaration),
  });
  if (options.riichiDeclaration) {
    state.game.riichiDiscardIndices ||= [null, null, null, null];
    state.game.riichiDiscardIndices[seat] = state.game.rivers[seat].length - 1;
  } else if (state.game.riichi[seat] && state.game.riichiDiscardIndices?.[seat] === -1) {
    state.game.riichiDiscardIndices[seat] = state.game.rivers[seat].length - 1;
  }
  state.game.lastDiscard = { tile, seat };
  state.game.firstTurn = false;
  state.game.drawn = false;
  state.game.replacementDraw = false;
  // Ippatsu covers the next uninterrupted draw and win decision. It remains
  // live through the riichi declaration discard, then closes when that player
  // completes their next discard without winning.
  if (!options.riichiDeclaration && state.game.ippatsu[seat]) {
    state.game.ippatsu[seat] = false;
  }
  refreshRiverFuriten(seat);
  recordEvent('出牌', `${state.room.players[seat].name}打出${tileName(tile)}`);
  playSound('discard');
  if (human) {
    state.selectedTile = null;
    state.fanPanelCollapsed = true;
    render();
    afterDiscard(seat);
    return true;
  }
  render();
  afterDiscard(seat);
  return true;
}

function presentHumanClaim(claim, seat = 0) {
  if (!state.game || seatUsesBotLogic(seat)) return false;
  state.game.pendingClaim = claim;
  state.game.phase = 'claim';
  render();
  armDecisionWindow('claim', seat);
  return true;
}

function afterDiscard(seat) {
  if (!state.game) return;
  const discard = state.game.lastDiscard;
  if (!discard) return;
  state.game.phase = 'ai';
  const ronClaims = findRonClaims(discard.tile, seat);
  // Head bump is resolved by turn order from the discarder. Only the closest
  // eligible winner may act; a farther human ron cannot pre-empt a bot.
  const priorityRon = ronClaims[0];
  if (priorityRon?.seat === 0 && !seatUsesBotLogic(0)) {
    const ronOption = {
      kind: 'ron',
      label: '荣和',
      result: priorityRon.result,
    };
    presentHumanClaim({
      type: 'ron',
      tile: discard.tile,
      from: seat,
      // The final discard only supports ron, even when the same tile could
      // form a pon, chi or kan in the hand.
      options: state.game.wall.length === 0
        ? [ronOption]
        : buildHumanClaimOptions(discard.tile, seat, ronOption),
    });
    return;
  }
  if (priorityRon) {
    settleWin(priorityRon.seat, seat, priorityRon.result, 'ron', { winTile: discard.tile });
    return;
  }

  // The final discard may only be won by ron. With no live-wall tile left,
  // chi, pon and kan would otherwise create an extra turn after houtei.
  if (state.game.wall.length === 0) {
    finishExhaustiveDraw();
    return;
  }

  const ponKan = findPonKanClaim(discard.tile, seat);
  if (ponKan) {
    if (!seatUsesBotLogic(ponKan.seat)) {
      presentHumanClaim({
        type: 'call',
        tile: discard.tile,
        from: seat,
        // A callable discard can also complete a chi. Present every legal
        // human choice instead of stopping at the strongest pon/kan option.
        options: buildHumanClaimOptions(discard.tile, seat),
      }, ponKan.seat);
    } else {
      scheduleBotClaim(ponKan.seat, ponKan.options[0], seat, discard.tile);
    }
    return;
  }

  const chiSeat = (seat + 1) % 4;
  const chiOptions = claimOptionsFor(chiSeat, discard.tile, seat)
    .filter((option) => option.kind === 'chi');
  if (chiOptions.length && (!seatUsesBotLogic(chiSeat) || botWantsCall(chiSeat, 'chi'))) {
    if (!seatUsesBotLogic(chiSeat)) {
      presentHumanClaim({
        type: 'call',
        tile: discard.tile,
        from: seat,
        options: chiOptions,
      }, chiSeat);
    } else {
      scheduleBotClaim(chiSeat, chiOptions[0], seat, discard.tile);
    }
    return;
  }

  state.game.firstTurn = false;
  advanceAfterDiscard(chiSeat, chiSeat === 0 ? 420 : 500);
}

function advanceAfterDiscard(nextSeat, delay) {
  if (!state.game || state.game.phase === 'result') return;
  // Once the live wall is empty, the last discard has already had its ron and
  // call opportunities resolved. Settle immediately instead of waiting for a
  // timer to attempt a draw that cannot happen.
  if (state.game.wall.length === 0) {
    finishExhaustiveDraw();
    return;
  }
  state.game.turn = nextSeat;
  render();
  scheduleTurn(nextSeat, delay);
}

function findRonClaims(tile, fromSeat) {
  if (!state.game) return [];
  const claims = [];
  for (let offset = 1; offset < 4; offset += 1) {
    const seat = (fromSeat + offset) % 4;
    if (isFuriten(seat) || state.game.passedRon[seat]) continue;
    const result = evaluateHand(seat, [...state.game.hands[seat], tile], 'ron', fromSeat, {
      winTile: tile,
    });
    if (result.valid && passesFanThreshold(result, seat, 'ron', { winTile: tile })) {
      claims.push({ seat, result });
    }
  }
  return claims;
}

function findRonClaim(tile, fromSeat) {
  const claims = findRonClaims(tile, fromSeat);
  return claims.find((entry) => entry.seat === 0) || claims[0] || null;
}

function findPonKanClaim(tile, fromSeat, excludeSeat = null) {
  if (!state.game) return null;
  for (let offset = 1; offset < 4; offset += 1) {
    const seat = (fromSeat + offset) % 4;
    if (seat === excludeSeat) continue;
    const options = claimOptionsFor(seat, tile, fromSeat)
      .filter((option) => option.kind === 'pon' || option.kind === 'kan');
    if (!options.length) continue;
    if (!seatUsesBotLogic(seat)) return { seat, options };
    if (botWantsCall(seat, options[0].kind)) return { seat, options };
  }
  return null;
}

function botExhibitionView(seat) {
  const game = state.game;
  const hand = [...(game.hands?.[seat] || [])];
  const melds = (game.melds?.[seat] || [])
    .map((meld) => ({ type: meld.type, tiles: [...(meld.tiles || [])] }));
  const opponents = state.room.players.map((player, other) => {
    const openMelds = (game.melds?.[other] || []).filter((meld) => meld.type !== 'ankan');
    return {
      seat: other,
      score: Number(player.score) || 25000,
      riichi: Boolean(game.riichi?.[other]),
      discards: [...(game.rivers?.[other] || [])],
      openMelds: openMelds.length,
      dealer: Number(state.match?.dealer) === other,
      ippatsu: Boolean(game.ippatsu?.[other]),
      openTiles: openMelds.flatMap((meld) => meld.tiles || []),
      samples: 0,
      fastClaims: 0,
      earlyHonor: [],
      earlyNumber: [],
    };
  }).filter((opponent) => opponent.seat !== seat);
  return {
    hand,
    melds,
    remaining: Array.from({ length: TILE_COUNT }, (_, tile) => remainingTileCount(tile)),
    ownDiscards: [...(game.rivers?.[seat] || [])],
    dora: doraTileValues(game.doraIndicators || []),
    wallCount: Array.isArray(game.wall) ? game.wall.length : 0,
    seatWind: roomWindForSeat(seat),
    roundWind: state.match?.roundWind || 'E',
    score: Number(state.room.players?.[seat]?.score) || 25000,
    late: state.match?.roundWind === 'W'
      || (state.match?.roundWind === 'S' && Number(state.match?.roundNumber) >= 3),
    opponents,
  };
}

// Claims run through the same policy as discards: the call must lower shanten,
// keep a live yaku (yakuhai / tanyao / honitsu / chinitsu), and must not break a
// closed 0-shanten hand that can simply riichi. The old version claimed every
// kan and 72% of pons with no yaku check at all.
function botWantsCall(seat, kind) {
  if (!state.game || (seat === 0 && !seatUsesBotLogic(seat))) return false;
  const discard = state.game.lastDiscard;
  if (!discard || !Number.isInteger(discard.tile)) return false;
  const options = claimOptionsFor(seat, discard.tile, discard.seat)
    .filter((option) => option.kind === kind);
  if (!options.length) return false;
  const choice = chooseExhibitionCall('speed', botExhibitionView(seat), options, true);
  return Boolean(choice);
}

const CLAIM_KIND_PRIORITY = {
  ron: 4,
  kan: 3,
  pon: 3,
  chi: 2,
};

function sortClaimOptions(options) {
  return [...options].sort((a, b) => (CLAIM_KIND_PRIORITY[b.kind] || 0)
    - (CLAIM_KIND_PRIORITY[a.kind] || 0));
}

function claimOptionsFor(seat, tile, fromSeat) {
  if (!state.game || state.game.phase === 'result' || state.game.match?.ended) return [];
  const options = [];
  const hand = state.game.hands[seat];
  const counts = countsOf(hand);
  if (state.game.riichi[seat]) return options;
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
    options.push({ kind: 'pon', label: `碰·${tileName(tile)}`, use: [tile, tile], tiles: [tile, tile, tile], called: tile });
  }
  if (counts[tile] >= 3 && canStartKan()) {
    options.push({ kind: 'kan', label: `杠·${tileName(tile)}`, use: [tile, tile, tile], tiles: [tile, tile, tile, tile], called: tile });
  }
  // A call that can be either a pon/kan or a chi must present the stronger
  // claim first. Ron is resolved in a separate phase above all calls.
  return sortClaimOptions(options);
}

function buildHumanClaimOptions(tile, fromSeat, ronOption = null) {
  const options = sortClaimOptions([
    ...(ronOption ? [ronOption] : []),
    ...claimOptionsFor(0, tile, fromSeat),
  ]);
  const seen = new Set();
  return options.filter((option) => {
    const key = `${option.kind}:${option.label}:${(option.tiles || []).join(',')}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function executeBotClaim(seat, option, fromSeat, tile) {
  if (!state.game || !option) return;
  if (!seatUsesBotLogic(seat)) return;
  state.game.phase = 'ai';
  state.game.pendingClaim = null;
  executeClaim(seat, option, fromSeat, tile);
}

function scheduleBotClaim(seat, option, fromSeat, tile) {
  const token = state.timerToken;
  setTimeout(() => {
    if (!state.game || token !== state.timerToken || state.match?.ended
      || state.game.phase === 'result' || state.game.pendingClaim) return;
    const discard = state.game.lastDiscard;
    if (discard?.tile !== tile || discard?.seat !== fromSeat) return;
    // A player may return and cancel auto-play while the bot reaction is
    // pending. Rebuild that decision instead of claiming on their behalf.
    if (!seatUsesBotLogic(seat)) {
      afterDiscard(fromSeat);
      return;
    }
    executeBotClaim(seat, option, fromSeat, tile);
  }, paced(BOT_CLAIM_REACTION_DELAY));
}

function announceCall(seat, kind, tile) {
  if (!state.game) return;
  const labels = {
    chi: '吃',
    pon: '碰',
    kan: '杠',
    kakan: '加杠',
    ankan: '暗杠',
  };
  const text = labels[kind] || '鸣牌';
  const game = state.game;
  const melds = game.melds?.[seat] || [];
  const meldIndex = kind === 'kakan'
    ? Math.max(0, melds.findLastIndex((meld) => (
      meld.type === 'kakan' && (meld.tiles || []).includes(tile)
    )))
    : Math.max(0, melds.length - 1);
  const meld = melds[meldIndex];
  const tileIndex = kind === 'kakan' && Array.isArray(meld?.tiles)
    ? Math.max(0, meld.tiles.length - 1)
    : Array.isArray(meld?.tiles)
      ? Math.max(0, meld.tiles.indexOf(tile))
      : 0;
  const id = ++state.callAnnouncementSeq;
  game.callAnnouncement = {
    id,
    seat,
    kind,
    tile,
    meldIndex,
    tileIndex,
    text,
    detail: `${state.room.players[seat].name} · ${tileName(tile)}`,
    expiresAt: Date.now() + CALL_ANNOUNCEMENT_DURATION,
  };
  setTimeout(() => {
    if (state.game !== game || state.game.callAnnouncement?.id !== id) return;
    state.game.callAnnouncement = null;
    render();
  }, paced(CALL_ANNOUNCEMENT_DURATION));
}

function executeClaim(seat, option, fromSeat, tile) {
  if (!option || (option.kind === 'kan' && !canStartKan())) {
    const discard = state.game.lastDiscard;
    state.game.pendingClaim = null;
    state.game.phase = 'ai';
    if (discard) {
      afterDiscardPassed({ type: 'call', tile: discard.tile, from: discard.seat });
    } else {
      render();
    }
    return false;
  }
  const hand = state.game.hands[seat];
  for (const usedTile of option.use) {
    const removeIndex = hand.indexOf(usedTile);
    if (removeIndex >= 0) hand.splice(removeIndex, 1);
  }
  state.game.hands[seat] = sortTiles(hand);
  refreshRiverFuriten(seat);
  const river = state.game.rivers[fromSeat];
  if (river.at(-1) === tile) {
    const claimedRiichiDiscard =
      state.game.riichiDiscardIndices?.[fromSeat] === river.length - 1;
    river.pop();
    if (claimedRiichiDiscard) {
      state.game.riichiDiscardIndices[fromSeat] = state.game.riichi[fromSeat] ? -1 : null;
    }
  }
  state.game.melds[seat].push({
    type: option.kind,
    tiles: [...option.tiles],
    from: fromSeat,
    called: Number.isInteger(option.called) ? option.called : tile,
    concealed: false,
  });
  state.game.lastDiscard = null;
  state.game.pendingClaim = null;
  state.game.callsMade = true;
  state.game.ippatsu = [false, false, false, false];
  state.game.turn = seat;
  state.game.phase = seatUsesBotLogic(seat) ? 'ai' : 'human';
  // The called tile came from another player's discard. Do not retain that
  // player's draw value as the caller's own "just drawn" tile.
  state.game.drawn = false;
  state.game.drawnValue = null;
  state.game.replacementDraw = false;
  state.game.skipTsumo = option.kind !== 'kan';
  announceCall(seat, option.kind, tile);
  const callName = option.kind === 'kan'
    ? '杠'
    : option.kind === 'pon' ? '碰' : option.kind === 'chi' ? '吃' : option.kind;
  recordEvent('鸣牌', `${state.room.players[seat].name}${callName}${tileName(tile)}`);

  if (option.kind === 'kan') {
    const fourKanDraw = registerKan(seat);
    if (fourKanDraw) {
      finishExhaustiveDraw('four-kan');
      return;
    }
    const replacement = drawTileFor(seat, true);
    if (replacement === null) {
      finishExhaustiveDraw('four-kan');
      return;
    }
    if (state.game.hands[seat].length === 14) {
      const winResult = evaluateHand(seat, state.game.hands[seat], 'tsumo');
      if (winResult.valid && passesFanThreshold(winResult, seat, 'tsumo')) {
        settleWin(seat, null, winResult, 'tsumo');
        return;
      }
    }
  } else {
    playSound('call');
    playSound(option.kind === 'chi' ? 'voice-chi' : 'voice-pon');
  }

  render();
  if (seatUsesBotLogic(seat)) {
    scheduleTurn(seat, BOT_AFTER_CALL_DELAY);
  } else if (state.game.phase === 'human') {
    armDecisionWindow('discard', seat);
  }
  return true;
}

function claimOption(key, options = {}) {
  if (ONLINE_MODE) {
    state.selectedTile = null;
    onlineMutate('action', { type: 'claim', key });
    render();
    return;
  }
  if (!state.game?.pendingClaim) return;
  const claim = state.game.pendingClaim;
  if (!options.timeout) registerHumanDecision(0);
  if (key === 'pass') {
    if (claim.type === 'ron' || claim.type === 'chankan') {
      markRonPassIfOffered(0, claim.options);
    }
    state.game.pendingClaim = null;
    state.game.phase = 'ai';
    render();
    afterDiscardPassed(claim);
    return;
  }
  const [kind, optionIndex] = key.split(':');
  if (kind === 'ron') {
    const option = claim.options.find((entry) => entry.kind === 'ron');
    if (option) {
      settleWin(0, claim.from, option.result, 'ron', {
        winTile: claim.tile,
        chankan: claim.type === 'chankan',
      });
    }
    return;
  }
  const candidates = claim.options.filter((entry) => entry.kind === kind);
  const option = candidates[Number(optionIndex)] || candidates[0];
  if (!option) return;
  // A call is still a pass on the winning discard. The winning shape has been
  // declined, so temporary furiten must apply until this player's next draw.
  markRonPassIfOffered(0, claim.options);
  executeClaim(0, option, claim.from, claim.tile);
}

function afterDiscardPassed(claim) {
  if (!state.game) return;
  if (claim.type === 'chankan') {
    const nextChankan = findChankanClaims(claim.from, claim.tile)[0];
    if (nextChankan) {
      settleWin(nextChankan.seat, claim.from, nextChankan.result, 'ron', {
        winTile: claim.tile,
        chankan: true,
      });
      return;
    }
    finishKakan(claim.from, claim.tile);
    return;
  }
  const ronClaims = findRonClaims(claim.tile, claim.from);
  if (ronClaims.length) {
    const ron = ronClaims[0];
    settleWin(ron.seat, claim.from, ron.result, 'ron', { winTile: claim.tile });
    return;
  }
  if (state.game.wall.length === 0) {
    finishExhaustiveDraw();
    return;
  }
  const ponKan = findPonKanClaim(claim.tile, claim.from, 0);
  if (ponKan && seatUsesBotLogic(ponKan.seat)) {
    scheduleBotClaim(ponKan.seat, ponKan.options[0], claim.from, claim.tile);
    return;
  }
  const chiSeat = (claim.from + 1) % 4;
  const chiOptions = claimOptionsFor(chiSeat, claim.tile, claim.from)
    .filter((option) => option.kind === 'chi');
  if (chiOptions.length && seatUsesBotLogic(chiSeat) && botWantsCall(chiSeat, 'chi')) {
    scheduleBotClaim(chiSeat, chiOptions[0], claim.from, claim.tile);
    return;
  }
  state.game.phase = seatUsesBotLogic(chiSeat) ? 'ai' : 'human';
  advanceAfterDiscard(chiSeat, chiSeat === 0 ? 420 : 500);
}

function addKanDora() {
  const nextIndex = state.game.kanCount + 5;
  const nextUraIndex = state.game.kanCount + 10;
  const nextIndicator = state.game.deadWall[nextIndex];
  if (nextIndicator === undefined) return;
  state.game.doraIndicators.push(nextIndicator);
  if (Number.isInteger(state.game.deadWall[nextUraIndex])) {
    state.game.uraIndicators.push(state.game.deadWall[nextUraIndex]);
  }
  state.game.kanCount += 1;
  const nonce = Date.now();
  state.game.doraFlash = {
    type: 'kan',
    index: state.game.doraIndicators.length - 1,
    nonce,
  };
  setTimeout(() => {
    if (state.game?.doraFlash?.nonce === nonce) {
      state.game.doraFlash = null;
      render();
    }
  }, 1250);
}

function registerKan(seat) {
  if (!state.game) return false;
  state.game.totalKans += 1;
  state.game.kanOwners.push(seat);
  addKanDora();
  playSound('kan');
  playSound('voice-kan');
  return state.game.totalKans >= 4 && new Set(state.game.kanOwners).size > 1;
}

function canStartKan() {
  return Boolean(state.game
    && state.game.totalKans < MAX_KANS
    && state.game.rinshanIndex < MAX_KANS
    && state.game.wall.length > 0
    && state.game.deadWall?.[state.game.rinshanIndex] !== undefined);
}

function riichiAnkanKeepsWait(seat, tile) {
  if (!state.game?.riichi?.[seat]) return true;
  const declared = state.game.riichiWaits?.[seat];
  if (!Array.isArray(declared) || !declared.length) return false;
  const hand = state.game.hands[seat];
  if (hand.filter((entry) => entry === tile).length !== 4) return false;
  const nextHand = hand.filter((entry) => entry !== tile);
  const nextMelds = [
    ...state.game.melds[seat],
    { type: 'ankan', tiles: [tile, tile, tile, tile], concealed: true },
  ];
  const nextWaits = winningTiles(nextHand, nextMelds, seat)
    .map((entry) => entry.tile)
    .sort((a, b) => a - b);
  return nextWaits.length === declared.length
    && nextWaits.every((entry, index) => entry === declared[index]);
}

function canDeclareSelfKanNow(seat) {
  return Boolean(state.game
    && state.game.turn === seat
    && state.game.drawn
    && !state.game.skipTsumo
    && canStartKan());
}

function selfKanOptions() {
  if (!canDeclareSelfKanNow(0)) return [];
  const options = [];
  const counts = countsOf(state.game.hands[0]);
  for (let tile = 0; tile < TILE_COUNT; tile += 1) {
    if (counts[tile] === 4 && riichiAnkanKeepsWait(0, tile)) {
      options.push({ kind: 'ankan', tile });
    }
  }
  if (!state.game.riichi[0]) {
    for (const [meldIndex, meld] of state.game.melds[0].entries()) {
      if (meld.type === 'pon' && counts[meld.tiles[0]] >= 1) {
        options.push({ kind: 'kakan', tile: meld.tiles[0], meldIndex });
      }
    }
  }
  return options;
}

function botSelfKanOptions(seat) {
  if (!canDeclareSelfKanNow(seat)) return [];
  const options = [];
  const counts = countsOf(state.game.hands[seat]);
  for (let tile = 0; tile < TILE_COUNT; tile += 1) {
    if (counts[tile] === 4 && riichiAnkanKeepsWait(seat, tile)) {
      options.push({ kind: 'ankan', tile });
    }
  }
  if (!state.game.riichi[seat]) {
    for (const [meldIndex, meld] of state.game.melds[seat].entries()) {
      if (meld.type === 'pon' && counts[meld.tiles[0]] >= 1) {
        options.push({ kind: 'kakan', tile: meld.tiles[0], meldIndex });
      }
    }
  }
  return options;
}

function isFuritenForChankan(seat) {
  if (!state.game) return true;
  if (state.game.permanentFuriten?.[seat] || state.game.passedRon?.[seat]) {
    return true;
  }
  const waits = new Set(winningTiles(
    state.game.hands[seat],
    state.game.melds[seat],
    seat,
    { chankan: true },
  ).map((entry) => entry.tile));
  return (state.game.rivers?.[seat] || []).some((tile) => waits.has(tile));
}

function inspectChankanClaims(kanSeat, tile) {
  if (!state.game) return [];
  const candidates = [];
  for (let offset = 1; offset < 4; offset += 1) {
    const seat = (kanSeat + offset) % 4;
    const result = evaluateHand(seat, [...state.game.hands[seat], tile], 'ron', kanSeat, {
      winTile: tile,
      chankan: true,
    });
    const thresholdPassed = passesFanThreshold(result, seat, 'ron', {
      winTile: tile,
      chankan: true,
    });
    // Re-evaluate river furiten against the current waits. The cached flag is
    // useful for ordinary discard prompts, but a stale cache must never hide a
    // legal chankan after the hand's wait shape has changed.
    const furiten = isFuritenForChankan(seat);
    candidates.push({
      seat,
      result,
      thresholdPassed,
      furiten,
      eligible: result.valid && thresholdPassed && !furiten,
    });
  }
  return candidates;
}

function findChankanClaims(kanSeat, tile) {
  return inspectChankanClaims(kanSeat, tile)
    .filter((entry) => entry.eligible)
    .map(({ seat, result }) => ({ seat, result }));
}

function checkChankanAgainstKakan(kanSeat, tile) {
  const candidates = inspectChankanClaims(kanSeat, tile);
  const claims = candidates.filter((entry) => entry.eligible);
  const human = candidates.find((entry) => entry.seat === 0);
  let humanBlockReason = null;
  if (human && !human.result.valid) {
    humanBlockReason = 'no-shape';
  } else if (human && !human.thresholdPassed) {
    humanBlockReason = 'fan-lock';
  } else if (human && human.furiten) {
    humanBlockReason = 'furiten';
  } else if (human && !human.eligible) {
    humanBlockReason = 'ineligible';
  }
  state.game.chankanAudit = {
    kanSeat,
    tile,
    humanBlockReason,
    candidates: candidates.map(({ seat, result, thresholdPassed, furiten, eligible }) => ({
      seat,
      valid: Boolean(result.valid),
      han: result.han,
      fu: result.fu,
      yaku: result.yakuNames,
      thresholdPassed,
      furiten,
      eligible,
    })),
  };
  // Do not let an earlier CPU claimant consume the human's turn before the
  // prompt is shown. If the human passes, afterDiscardPassed() resumes with the
  // remaining CPU claimant in seat order.
  const claim = claims.find((entry) => entry.seat === 0) || claims[0];
  if (!claim) {
    if (human?.result.valid && human.thresholdPassed && human.furiten) {
      showToast(`电脑加杠${tileName(tile)}：你处于振听，不能抢杠。`);
    } else if (human?.result.valid && !human.thresholdPassed) {
      showToast(`电脑加杠${tileName(tile)}：当前手牌不足${state.room.settings.minHan}番，不能抢杠。`);
    }
    return false;
  }
  if (!seatUsesBotLogic(claim.seat)) {
    state.game.pendingClaim = {
      type: 'chankan',
      tile,
      from: kanSeat,
      options: [{ kind: 'ron', label: '抢杠', result: claim.result }],
    };
    state.game.phase = 'claim';
    render();
    armDecisionWindow('claim', claim.seat);
  } else {
    settleWin(claim.seat, kanSeat, claim.result, 'ron', { winTile: tile, chankan: true });
  }
  return true;
}

function performSelfKan(option) {
  if (!state.game || !option) return;
  if (!canStartKan()) {
    showToast(`本局已完成 ${MAX_KANS} 次杠，不能继续杠牌。`);
    render();
    return;
  }
  if (!canDeclareSelfKanNow(0)) {
    showToast('吃碰后必须先出牌，当前回合不能开杠。');
    render();
    return;
  }
  if (state.game.riichi[0]
    && (option.kind !== 'ankan' || !riichiAnkanKeepsWait(0, option.tile))) {
    showToast('立直后只能暗杠且必须保持和牌等待不变。');
    render();
    return;
  }
  const hand = state.game.hands[0];
  if (option.kind === 'ankan') {
    for (let i = 0; i < 4; i += 1) hand.splice(hand.indexOf(option.tile), 1);
    state.game.melds[0].push({
      type: 'ankan',
      tiles: [option.tile, option.tile, option.tile, option.tile],
      concealed: true,
    });
    state.game.hands[0] = sortTiles(hand);
    state.game.callsMade = true;
    state.game.ippatsu = [false, false, false, false];
    announceCall(0, 'ankan', option.tile);
    const fourKanDraw = registerKan(0);
    if (fourKanDraw) {
      finishExhaustiveDraw('four-kan');
      return;
    }
    const replacement = drawTileFor(0, true);
    if (replacement === null) {
      finishExhaustiveDraw('four-kan');
      return;
    }
    state.game.phase = 'human';
    state.game.drawn = true;
    recordEvent('杠', `你完成${tileName(option.tile)}暗杠`);
    render();
    armDecisionWindow('discard', 0);
    return;
  }
  if (checkChankanAgainstKakan(0, option.tile)) return;
  finishKakan(0, option.tile);
}

function finishKakan(seat, tile) {
  if (!state.game) return;
  if (!canStartKan()) {
    if (seat === 0) showToast(`本局已完成 ${MAX_KANS} 次杠，不能继续杠牌。`);
    return;
  }
  const meldIndex = state.game.melds[seat].findIndex((meld) => meld.type === 'pon' && meld.tiles[0] === tile);
  if (meldIndex < 0) return;
  const hand = state.game.hands[seat];
  const removeIndex = hand.indexOf(tile);
  if (removeIndex < 0) return;
  hand.splice(removeIndex, 1);
  state.game.hands[seat] = sortTiles(hand);
  const meld = state.game.melds[seat][meldIndex];
  meld.type = 'kakan';
  meld.tiles.push(tile);
  meld.concealed = false;
  state.game.callsMade = true;
  state.game.ippatsu = [false, false, false, false];
  announceCall(seat, 'kakan', tile);
  const fourKanDraw = registerKan(seat);
  if (fourKanDraw) {
    finishExhaustiveDraw('four-kan');
    return;
  }
  const replacement = drawTileFor(seat, true);
  if (replacement === null) {
    finishExhaustiveDraw('four-kan');
    return;
  }
  state.game.turn = seat;
  state.game.phase = seatUsesBotLogic(seat) ? 'ai' : 'human';
  state.game.drawn = true;
  recordEvent('杠', `${state.room.players[seat].name}完成${tileName(tile)}加杠`);
  if (state.game.hands[seat].length === 14) {
    const winResult = evaluateHand(seat, state.game.hands[seat], 'tsumo');
    if (winResult.valid && passesFanThreshold(winResult, seat, 'tsumo')) {
      settleWin(seat, null, winResult, 'tsumo');
      return;
    }
  }
  render();
  if (seatUsesBotLogic(seat)) {
    scheduleTurn(seat, BOT_AFTER_CALL_DELAY);
  } else {
    armDecisionWindow('discard', seat);
  }
}

function performBotSelfKan(seat, option) {
  if (!state.game || !option) return;
  if (!canStartKan()) return;
  if (state.game.riichi[seat]
    && (option.kind !== 'ankan' || !riichiAnkanKeepsWait(seat, option.tile))) return;
  const hand = state.game.hands[seat];
  if (option.kind === 'ankan') {
    for (let i = 0; i < 4; i += 1) hand.splice(hand.indexOf(option.tile), 1);
    state.game.melds[seat].push({
      type: 'ankan',
      tiles: [option.tile, option.tile, option.tile, option.tile],
      concealed: true,
    });
    state.game.hands[seat] = sortTiles(hand);
    state.game.callsMade = true;
    state.game.ippatsu = [false, false, false, false];
    announceCall(seat, 'ankan', option.tile);
    const fourKanDraw = registerKan(seat);
    if (fourKanDraw) {
      finishExhaustiveDraw('four-kan');
      return;
    }
    const replacement = drawTileFor(seat, true);
    if (replacement === null) {
      finishExhaustiveDraw('four-kan');
      return;
    }
    state.game.drawn = true;
    state.game.phase = 'ai';
    recordEvent('杠', `${state.room.players[seat].name}完成${tileName(option.tile)}暗杠`);
    const winResult = evaluateHand(seat, state.game.hands[seat], 'tsumo');
    if (winResult.valid && passesFanThreshold(winResult, seat, 'tsumo')) {
      settleWin(seat, null, winResult, 'tsumo');
      return;
    }
    render();
    scheduleTurn(seat, BOT_AFTER_CALL_DELAY);
    return;
  }
  if (checkChankanAgainstKakan(seat, option.tile)) return;
  finishKakan(seat, option.tile);
}

function evaluateHand(seat, concealed, winType, fromSeat = null, extra = {}) {
  const melds = state.game?.melds?.[seat] || [];
  const winTile = extra.winTile ?? (winType === 'tsumo'
    ? state.game?.drawnValue
    : concealed.at(-1));
  const beforeWinTiles = extra.beforeWinTiles
    ?? (winType === 'ron' ? state.game?.hands?.[seat] : null);
  const base = analyzeHand(concealed, melds, {
    seatWind: roomWindForSeat(seat),
    roundWind: state.match?.roundWind || 'E',
    winType,
    winTile,
    beforeWinTiles,
    riichi: Boolean(state.game?.riichi?.[seat]),
    doubleRiichi: Boolean(state.game?.doubleRiichi?.[seat]),
    ippatsu: Boolean(state.game?.ippatsu?.[seat]),
    honba: state.match?.honba || 0,
    dealer: seat === state.match?.dealer,
    haitei: winType === 'tsumo' && state.game?.wall.length === 0 && !state.game?.replacementDraw,
    houtei: winType === 'ron' && state.game?.wall.length === 0,
    rinshan: winType === 'tsumo' && Boolean(state.game?.replacementDraw),
    chankan: Boolean(extra.chankan),
    tenhou: winType === 'tsumo'
      && seat === state.match?.dealer
      && state.game?.drawCounts?.[seat] === 1
      && !state.game?.callsMade,
    chiihou: winType === 'tsumo'
      && seat !== state.match?.dealer
      && state.game?.drawCounts?.[seat] === 1
      && !state.game?.callsMade,
  });
  return resultWithDora(
    base,
    concealed,
    state.game?.doraIndicators || [],
    melds,
    winType,
    seat,
    extra,
  );
}

function passesFanThreshold(result, winner = null, winType = null, extra = {}) {
  const settings = state.room?.settings || {};
  if (!settings.fanLock) return true;
  const finalResult = Number.isInteger(winner) && winType
    ? resultWithUraDora(result, winner, winType, extra, { reveal: false })
    : result;
  return Number(finalResult?.han || 0) >= Number(settings.minHan || 2);
}

function scoreTransfers(winner, fromSeat, winType, payment) {
  if (winType === 'ron') {
    return [{ from: fromSeat, to: winner, amount: payment.total }];
  }
  if (payment.dealer) {
    return state.room.players
      .map((_, seat) => seat)
      .filter((seat) => seat !== winner)
      .map((seat) => ({ from: seat, to: winner, amount: payment.each }));
  }
  return state.room.players
    .map((_, seat) => seat)
    .filter((seat) => seat !== winner)
    .map((seat) => ({
      from: seat,
      to: winner,
      amount: seat === state.match.dealer ? payment.fromDealer : payment.fromOthers,
    }));
}

function settleWin(winner, fromSeat, result, winType, extra = {}) {
  if (!state.game || !state.match) return;
  clearDecisionClock();
  const settings = state.room.settings;
  const finalResult = resultWithUraDora(result, winner, winType, extra, { reveal: false });
  if (settings.fanLock && finalResult.han < settings.minHan) {
    showToast(`番缚模式：当前 ${result.han} 番，低于 ${settings.minHan} 番，不能和牌。`);
    return;
  }
  result = resultWithUraDora(result, winner, winType, extra);
  const dealer = winner === state.match.dealer;
  const payment = scoreHand(result.han, result.fu, {
    dealer,
    winType,
    honba: state.match.honba,
  });
  const transfers = scoreTransfers(winner, fromSeat, winType, payment);
  if (winType === 'ron') {
    state.room.players[fromSeat].score -= payment.total;
    state.room.players[winner].score += payment.total;
  } else if (dealer) {
    for (let seat = 0; seat < 4; seat += 1) {
      if (seat !== winner) {
        state.room.players[seat].score -= payment.each;
        state.room.players[winner].score += payment.each;
      }
    }
  } else {
    for (let seat = 0; seat < 4; seat += 1) {
      if (seat === winner) continue;
      const amount = seat === state.match.dealer ? payment.fromDealer : payment.fromOthers;
      state.room.players[seat].score -= amount;
      state.room.players[winner].score += amount;
    }
  }
  if (state.match.sticks) {
    state.room.players[winner].score += state.match.sticks * 1000;
    state.match.sticks = 0;
  }
  playSound(winType === 'ron' ? 'ron' : 'win');
  state.localWinDeclarationAudio = playSound(winType === 'ron' ? 'voice-ron' : 'voice-tsumo');
  state.game.phase = 'result';
  resetAutoWinDiscardAfterRound();
  const uraRevealToken = state.game.uraRevealToken || null;
  state.game.roundOutcome = {
    type: 'win',
    winner,
    fromSeat,
    winType,
    winTile: Number.isInteger(extra.winTile)
      ? extra.winTile
      : Number.isInteger(state.game.drawnValue)
        ? state.game.drawnValue
        : state.game.hands[winner]?.at(-1),
    result,
    payment,
    transfers,
    dealerKeeps: dealer,
    honba: state.match.honba,
    chankan: Boolean(extra.chankan),
    uraRevealed: Boolean(state.game.uraRevealed),
    uraDora: Number(result.uraDora || 0),
    uraReveal: uraRevealToken ? {
      token: uraRevealToken,
      normalIndicators: [...(state.game.doraIndicators || [])],
      uraIndicators: [...(state.game.uraIndicators || [])],
      dora: Number(result.uraDora || 0),
    } : null,
    winningHand: [
      ...state.game.hands[winner],
      ...(winType === 'ron' && Number.isInteger(extra.winTile) ? [extra.winTile] : []),
    ],
  };
  state.match.roundsPlayed += 1;
  const record = currentRecord();
  if (record) {
    record.rounds = record.rounds || [];
    record.rounds.push({
      ...roundSnapshot(),
      label: roundLabel(),
      type: 'win',
      winner: state.room.players[winner].name,
      from: fromSeat === null ? null : state.room.players[fromSeat].name,
      han: result.han,
      fu: result.fu,
      yaku: result.yaku.map((item) => item.name),
      points: payment.text,
      transfers,
      scores: state.room.players.map((player) => player.score),
      at: Date.now(),
    });
    saveHistory();
  }
  recordEvent('和牌', `${state.room.players[winner].name} ${result.han}番${result.fu}符，${payment.text}`);
  scheduleLocalWinPresentation(state.game.roundOutcome);
}

function winAnnouncementKey(outcome) {
  if (!outcome || outcome.type !== 'win') return '';
  return [
    state.game?.startedAt || '',
    outcome.winner,
    outcome.fromSeat ?? '',
    outcome.winTile ?? '',
    outcome.result?.han ?? '',
    outcome.result?.fu ?? '',
  ].join(':');
}

function winAnnouncementItems(outcome) {
  const result = outcome?.result || {};
  const yaku = Array.isArray(result.yaku) ? result.yaku : [];
  const yakuNames = yaku.map((item) => String(item?.name || item || ''));
  const items = [];
  const spoken = new Set();
  for (const item of yaku) {
    const name = String(item?.name || '').trim();
    if (!name || name === '宝牌' || name === '里宝牌') continue;
    const key = YAKU_SOUND_KEYS.get(name);
    if (!key || spoken.has(key)) continue;
    spoken.add(key);
    items.push({
      kind: 'yaku',
      key,
      label: name,
      gapBefore: 0,
    });
  }

  if (Number(result.dora || 0) > 0 || yakuNames.includes('宝牌')) {
    items.push({
      kind: 'dora',
      key: 'voice-dora',
      label: '宝牌',
      gapBefore: 0,
    });
  }
  if (Number(result.uraDora || 0) > 0 || yakuNames.includes('里宝牌')) {
    items.push({
      kind: 'dora',
      key: 'voice-uradora',
      label: '里宝牌',
      gapBefore: 0,
    });
  }
  if (Number(result.akaDora || result.redDora || 0) > 0) {
    items.push({
      kind: 'dora',
      key: 'voice-akadora',
      label: '赤宝牌',
      gapBefore: 0,
    });
  }

  const limit = winLimitEffect(result);
  let tierKey = '';
  if (limit.key === 'yakuman') {
    const namedYakuman = yakuNames.some((name) => STANDARD_YAKUMAN_NAMES.has(name));
    tierKey = namedYakuman
      ? (Number(limit.multiplier || 1) >= 2
        ? 'voice-tier-double-yakuman'
        : 'voice-tier-yakuman')
      : 'voice-tier-kazoe-yakuman';
  } else if (['mangan', 'haneman', 'baiman', 'sanbaiman'].includes(limit.key)) {
    tierKey = `voice-tier-${limit.key}`;
  }
  if (tierKey) {
    items.push({
      kind: 'tier',
      key: tierKey,
      label: limit.label || '',
      // Keep individual fan clips contiguous. The limit label is its own
      // broadcast, but the previous two-second pause made the readout drag.
      gapBefore: items.length ? 1000 : 0,
    });
  }
  return items;
}

function beginWinVoiceAnnouncement(outcome, options = {}) {
  const key = winAnnouncementKey(outcome);
  if (!key) {
    options.onDone?.();
    return false;
  }
  if (state.winAnnouncementFinishedKey === key) {
    options.onDone?.();
    return false;
  }
  if (state.winAnnouncement?.key === key) return true;

  const items = winAnnouncementItems(outcome);
  if (items.length && Number(options.initialDelay || 0) > 0) {
    items[0].gapBefore = Math.max(Number(items[0].gapBefore || 0), Number(options.initialDelay));
  }
  if (!state.soundEnabled || !items.length) {
    state.winAnnouncementFinishedKey = key;
    state.winAnnouncement = null;
    options.onDone?.();
    if (options.renderImmediately !== false) render();
    return false;
  }

  state.winAnnouncement = {
    key,
    outcome,
    items,
    index: 0,
  };
  if (options.renderImmediately !== false) render();
  playVoiceSequence(items, {
    onItem(index) {
      if (state.winAnnouncement?.key !== key) return;
      state.winAnnouncement.index = index;
      render();
    },
    onDone() {
      if (state.winAnnouncement?.key !== key) return;
      state.winAnnouncement = null;
      state.winAnnouncementFinishedKey = key;
      options.onDone?.();
      render();
    },
  }).then((completed) => {
    if (completed || state.winAnnouncement?.key !== key) return;
    state.winAnnouncement = null;
    state.winAnnouncementFinishedKey = key;
    options.onDone?.();
    render();
  });
  return true;
}

function scheduleLocalWinPresentation(outcome) {
  if (localWinPresentationClock !== null) {
    clearTimeout(localWinPresentationClock);
    localWinPresentationClock = null;
  }
  const game = state.game;
  const outcomeKey = `${outcome?.winner}:${outcome?.fromSeat}:${outcome?.winTile}`;
  const declarationName = outcome?.winType === 'ron' ? 'voice-ron' : 'voice-tsumo';
  const declarationAudio = state.localWinDeclarationAudio || null;
  state.localWinDeclarationAudio = null;
  const presentationDelayMs = declarationAudio
    ? Math.max(LOCAL_WIN_PRESENTATION_MS, winDeclarationGapMs(declarationAudio, declarationName))
    : LOCAL_WIN_PRESENTATION_MS;
  render();
  updateTableSceneSafely(buildTableSceneSnapshot());
  localWinPresentationClock = setTimeout(() => {
    localWinPresentationClock = null;
    if (!state.game || state.game !== game || !state.game.roundOutcome
      || `${state.game.roundOutcome.winner}:${state.game.roundOutcome.fromSeat}:${state.game.roundOutcome.winTile}`
        !== outcomeKey) return;
    beginWinVoiceAnnouncement(state.game.roundOutcome, {
      onDone: () => {
        if (!state.game || state.game !== game || !state.game.roundOutcome
          || `${state.game.roundOutcome.winner}:${state.game.roundOutcome.fromSeat}:${state.game.roundOutcome.winTile}`
            !== outcomeKey) return;
        beginRoundResult(state.game.roundOutcome);
      },
    });
  }, presentationDelayMs);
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

function finishExhaustiveDraw(reason = 'exhaustive') {
  if (!state.game || !state.match) return;
  clearDecisionClock();
  if (state.game.phase === 'result' && state.game.roundOutcome) return;
  const tenpai = state.game.hands.map((hand, seat) => isExhaustiveDrawTenpai(hand, state.game.melds[seat]));
  const tenpaiCount = tenpai.filter(Boolean).length;
  const scoreBefore = state.room.players.map((player) => Number(player.score) || 0);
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
    for (let seat = 0; seat < 4; seat += 1) {
      state.room.players[seat].score += tenpai[seat] ? gain : -loss;
    }
  }
  const scoreAfter = state.room.players.map((player) => Number(player.score) || 0);
  const dealerKeeps = dealerKeepsAfterDraw(reason, tenpai[state.match.dealer]);
  state.game.phase = 'result';
  resetAutoWinDiscardAfterRound();
  state.game.roundOutcome = {
    type: 'draw',
    reason,
    tenpai,
    dealerKeeps,
    honba: state.match.honba,
    honbaBefore: state.match.honba,
    dealerBefore: state.match.dealer,
    scoreBefore,
    scoreAfter,
    transfers,
    sticksInPot: Number(state.match.sticks) || 0,
  };
  state.match.roundsPlayed += 1;
  const record = currentRecord();
  if (record) {
    record.rounds = record.rounds || [];
    record.rounds.push({
      ...roundSnapshot(),
      label: roundLabel(),
      type: 'draw',
      reason,
      tenpai: state.room.players.filter((_, seat) => tenpai[seat]).map((player) => player.name),
      scoreBefore,
      scores: scoreAfter,
      transfers,
      sticksInPot: Number(state.match.sticks) || 0,
      at: Date.now(),
    });
    saveHistory();
  }
  const drawName = reason === 'four-kan' ? '四杠流局' : '荒牌流局';
  recordEvent(drawName, `听牌：${tenpai.map((value, seat) => value ? state.room.players[seat].name : null).filter(Boolean).join('、') || '无'}`);
  playSound('ryuukyoku');
  playSound('voice-ryuukyoku');
  if (tenpai.some(Boolean)) setTimeout(() => playSound('voice-tenpai'), 650);
  if (tenpai.some((value) => !value)) setTimeout(() => playSound('voice-noten'), 1100);
  beginRoundResult(state.game.roundOutcome);
}

function isAllLastRound(roundWind, roundNumber) {
  return (roundWind === 'S' || roundWind === 'W') && Number(roundNumber) === 4;
}

function dealerHasAgariYameConditions() {
  if (!state.match || !state.room) return false;
  const dealer = state.match.dealer;
  const dealerScore = Number(state.room.players?.[dealer]?.score || 0);
  if (dealerScore < 30000) return false;
  const dealerRank = rankScores(state.room.players.map((player) => Number(player.score || 0)))
    .find((entry) => entry.seat === dealer)?.rank;
  return dealerRank === 1;
}

function shouldAgariYame(outcome) {
  return Boolean(state.match
    && state.room?.settings?.agariYame !== false
    && outcome?.type === 'win'
    && outcome.dealerKeeps
    && isAllLastRound(state.match.roundWind, state.match.roundNumber)
    && dealerHasAgariYameConditions());
}

function willFinishOnContinue(outcome) {
  if (!state.match || !outcome) return false;
  if (shouldAgariYame(outcome)) return true;
  const topScore = Math.max(...state.room.players.map((player) => Number(player.score || 0)));
  if (state.match.roundWind === 'W') {
    if (topScore >= 30000) return true;
    if (isFinalMatchRound(state.match.roundWind, state.match.roundNumber)) {
      return !outcome.dealerKeeps;
    }
  }
  if (state.match.roundWind === 'S' && state.match.roundNumber === 4) {
    return topScore >= 30000;
  }
  return false;
}

function clearResultCloseClock() {
  if (resultCloseClock !== null) {
    clearInterval(resultCloseClock);
    resultCloseClock = null;
  }
}

function resultSeatsAllClosed(closeState = state.game?.roundClose) {
  return Boolean(closeState?.seats?.length === 4 && closeState.seats.every(Boolean));
}

function updateAutoReturnUi() {
  const labels = document.querySelectorAll('[data-auto-return-seconds]');
  if (!labels.length) return;
  const target = Number(state.overlay?.autoReturnAt || state.room?.resultAutoReturnAt || 0);
  const seconds = target ? Math.max(0, Math.ceil((target - onlineServerNow()) / 1000)) : null;
  labels.forEach((label) => {
    label.textContent = seconds === null ? '--' : String(seconds);
  });
}

function updateMatchCloseUi() {
  const closeState = state.overlay?.type === 'match'
    ? state.overlay.matchClose
    : null;
  if (!closeState?.seats?.length) return;
  const hosted = Boolean(state.match?.autoPlay?.[0]);
  const confirmed = Boolean(closeState.seats[0]) && !hosted;
  const closedCount = closeState.seats.filter(Boolean).length;
  const count = document.querySelector('[data-match-closed-count]');
  const timer = document.querySelector('[data-match-close-timer]');
  const button = document.querySelector('[data-continue-room]');
  if (count) count.textContent = `${closedCount}/4`;
  if (timer) {
    const seconds = Math.max(0, Math.ceil((Number(closeState.deadline || 0) - onlineServerNow()) / 1000));
    timer.textContent = closeState.autoClosed
      ? '等待时间已到，正在返回房间'
      : `${seconds}s 后自动返回房间准备`;
  }
  document.querySelectorAll('[data-match-close-seat]').forEach((node) => {
    const seat = Number(node.dataset.matchCloseSeat);
    node.classList.toggle('closed', Boolean(closeState.seats[seat]));
  });
  if (button) {
    button.disabled = Boolean(confirmed || closeState.autoClosed);
    button.textContent = hosted
      ? '取消托管并确认返场'
      : state.online.pendingContinueRoom
        ? '正在确认返场…'
      : confirmed
        ? `等待其他玩家 · ${closedCount}/4`
        : '确认返回房间准备';
    button.dataset.hostedConfirm = hosted ? 'true' : 'false';
  }
}

function updateResultCloseUi() {
  const closeState = state.game?.roundClose;
  if (!closeState || state.overlay?.type !== 'round') return;
  const closedCount = closeState.seats.filter(Boolean).length;
  const seconds = Math.max(0, Math.ceil((closeState.deadline - onlineServerNow()) / 1000));
  const count = document.querySelector('[data-result-closed-count]');
  const timer = document.querySelector('[data-result-close-timer]');
  const button = document.querySelector('[data-continue-round]');
  if (count) count.textContent = `${closedCount}/4`;
  if (timer) {
    timer.textContent = closeState.autoClosed
      ? '等待时间已到，正在关闭'
      : `${seconds}s 后自动关闭`;
  }
  document.querySelectorAll('[data-result-close-seat]').forEach((node) => {
    const seat = Number(node.dataset.resultCloseSeat);
    node.classList.toggle('closed', Boolean(closeState.seats[seat]));
  });
  if (button) {
    button.disabled = Boolean(closeState.seats[0]
      || onlineServerNow() < closeState.inputUnlockAt
      || closeState.closing
      || state.online.pendingContinueRound);
    button.textContent = closeState.seats[0]
      ? `等待其他玩家 · ${closedCount}/4`
      : state.online.pendingContinueRound
        ? '正在确认本局…'
      : closeState.finalRound ? '结算房间' : '继续';
  }
}

function finalizeClosedRound() {
  const closeState = state.game?.roundClose;
  if (!closeState || closeState.closing || !resultSeatsAllClosed(closeState)) return;
  closeState.closing = true;
  clearResultCloseClock();
  updateResultCloseUi();
  advanceFromRoundOutcome();
}

function closeRoundSeat(seat, source = 'manual') {
  const closeState = state.game?.roundClose;
  if (!closeState || closeState.closing || state.overlay?.type !== 'round') return false;
  if (!Number.isInteger(seat) || seat < 0 || seat > 3) return false;
  if (seat === 0 && source === 'manual' && onlineServerNow() < closeState.inputUnlockAt) {
    return false;
  }
  closeState.seats[seat] = true;
  updateResultCloseUi();
  if (resultSeatsAllClosed(closeState)) finalizeClosedRound();
  return true;
}

function tickResultCloseClock(game = state.game, token = game?.roundClose?.token) {
  const closeState = state.game?.roundClose;
  if (!state.game || state.game !== game || closeState?.token !== token
    || state.overlay?.type !== 'round') {
    clearResultCloseClock();
    return;
  }
  if (onlineServerNow() >= closeState.deadline) {
    closeState.seats.fill(true);
    closeState.autoClosed = true;
  }
  updateResultCloseUi();
  if (resultSeatsAllClosed(closeState)) finalizeClosedRound();
}

function scheduleResultClosers(game, token) {
  [0, 1, 2, 3].filter((seat) => seatUsesBotLogic(seat)).forEach((seat, index) => {
    setTimeout(() => {
      if (!state.game || state.game !== game
        || state.game.roundClose?.token !== token
        || state.overlay?.type !== 'round'
        || !seatUsesBotLogic(seat)) return;
      closeRoundSeat(seat, 'bot');
    }, paced(650 + index * 260));
  });
  setTimeout(updateResultCloseUi, paced(460));
}

function beginRoundResult(outcome) {
  clearResultCloseClock();
  clearDecisionClock();
  resultCloseSequence += 1;
  const token = `${Date.now()}-${resultCloseSequence}`;
  const now = Date.now();
  state.game.roundClose = {
    token,
    seats: [false, false, false, false],
    deadline: now + RESULT_AUTO_CLOSE_MS,
    openedAt: now,
    inputUnlockAt: now + 460,
    finalRound: willFinishOnContinue(outcome),
    autoClosed: false,
    closing: false,
  };
  state.overlay = { type: 'round', outcome };
  render();
  scheduleResultClosers(state.game, token);
  clearResultCloseClock();
  resultCloseClock = setInterval(() => tickResultCloseClock(state.game, token), 250);
}

function advanceFromRoundOutcome() {
  if (!state.game?.roundOutcome || !state.match) return;
  state.overlay = null;
  const outcome = state.game.roundOutcome;
  if (willFinishOnContinue(outcome)) {
    finishMatch();
    return;
  }
  if (outcome.type === 'win') {
    if (outcome.dealerKeeps) {
      state.match.honba += 1;
    } else {
      state.match.honba = 0;
      state.match.dealer = (state.match.dealer + 1) % 4;
      advanceRoundNumber();
    }
  } else {
    state.match.honba += 1;
    if (!outcome.dealerKeeps) {
      state.match.dealer = (state.match.dealer + 1) % 4;
      advanceRoundNumber();
    }
  }
  const matchFinished = maybeFinishMatch();
  if (matchFinished) return;
  startRound();
}

function continueFromRound(options = {}) {
  if (ONLINE_MODE) {
    const closeState = state.game?.roundClose;
    if (state.online.sessionLost
      || state.overlay?.type !== 'round'
      || !closeState
      || closeState.closing
      || closeState.seats?.[0]
      || onlineServerNow() < Number(closeState.inputUnlockAt || 0)) {
      return;
    }
    if (state.online.busy) {
      state.online.pendingContinueRound = true;
      updateResultCloseUi();
      showToast('正在同步结算状态，完成后会自动确认本局。');
      return;
    }
    state.online.pendingContinueRound = false;
    onlineMutate('action', { type: 'continue' });
    return;
  }
  const closeState = state.game?.roundClose;
  if (!closeState) return;
  if (options.force) {
    closeState.seats.fill(true);
    finalizeClosedRound();
    return;
  }
  closeRoundSeat(0, 'manual');
}

function advanceRoundNumber() {
  state.match.roundNumber += 1;
  if (state.match.roundNumber > 4) {
    if (state.match.roundWind === 'E') {
      state.match.roundWind = 'S';
      state.match.roundNumber = 1;
    } else if (state.match.roundWind === 'S') {
      const topScore = Math.max(...state.room.players.map((player) => player.score));
      if (topScore >= 30000) {
        finishMatch();
      } else {
        state.match.roundWind = 'W';
        state.match.roundNumber = 1;
        state.match.westEntered = true;
      }
    } else if (state.match.roundWind === 'W') {
      finishMatch();
    }
  }
}

function maybeFinishMatch() {
  if (state.match?.ended) return true;
  if (state.match.roundWind !== 'W' || state.match.roundNumber <= 4) return false;
  finishMatch();
  return true;
}

function provisionalRatingBase(rank) {
  return ({ 1: 30, 2: 10, 3: -10, 4: -30 })[rank] ?? 0;
}

function provisionalPooledRatingBases(order) {
  const bySeat = new Map();
  for (let start = 0; start < order.length;) {
    const score = Number(order[start].score || 0);
    let end = start + 1;
    while (end < order.length && Number(order[end].score || 0) === score) end += 1;
    const pooled = Array.from(
      { length: end - start },
      (_, offset) => provisionalRatingBase(start + offset + 1),
    ).reduce((sum, value) => sum + value, 0);
    const shared = pooled / (end - start);
    for (let index = start; index < end; index += 1) {
      bySeat.set(order[index].seat, shared);
    }
    start = end;
  }
  return bySeat;
}

function provisionalRatingDelta(rank, score, pooledBase = null) {
  const base = Number.isFinite(Number(pooledBase))
    ? Number(pooledBase)
    : provisionalRatingBase(rank);
  const numericScore = Number.isFinite(Number(score)) ? Number(score) : 25000;
  return base + Math.round((numericScore - 25000) / 1000 * 2);
}

function finishMatch() {
  if (!state.match || state.match.ended) return;
  clearResultCloseClock();
  clearDecisionClock();
  state.match.ended = true;
  state.game.phase = 'result';
  const scoresBeforeSticks = state.room.players.map((player) => player.score);
  const awardedSticks = state.match.sticks;
  const scores = awardFinalSticks(scoresBeforeSticks, awardedSticks, state.match.dealer);
  const stickReceiver = scores.findIndex((score, seat) => score !== scoresBeforeSticks[seat]);
  scores.forEach((score, seat) => {
    state.room.players[seat].score = score;
  });
  if (awardedSticks > 0 && stickReceiver >= 0) {
    state.match.sticks = 0;
    recordEvent('供托归属', `${state.room.players[stickReceiver].name}领取场终 ${awardedSticks} 枚立直供托`);
  }
  const order = rankScores(scores);
  const pooledBaseBySeat = provisionalPooledRatingBases(order);
  const winners = order.filter((entry) => entry.rank === 1).map((entry) => state.room.players[entry.seat].name);
  const ratingChanges = order.map((entry) => {
    const player = state.room.players[entry.seat];
    const pooledBase = pooledBaseBySeat.get(entry.seat);
    const delta = provisionalRatingDelta(entry.rank, entry.score, pooledBase);
    const career = player?.career
      || (entry.seat === 0 ? state.career?.career || state.career : null);
    const previous = Number.isFinite(Number(career?.rankScore))
      ? Number(career.rankScore)
      : null;
    return {
      seat: entry.seat,
      rank: entry.rank,
      score: entry.score,
      base: pooledBase,
      delta,
      isBot: Boolean(player?.isBot),
      rankScore: previous === null ? null : previous + delta,
      previousRankScore: previous,
      rankName: career?.rankName || null,
      rankColor: career?.rankColor || null,
    };
  });
  const record = currentRecord();
  if (record) {
    record.status = '已结算';
    record.completed = true;
    record.abandoned = false;
    record.endedAt = Date.now();
    record.currentRound = null;
    record.finalScores = scores;
    record.ranking = order;
    record.winners = winners;
    record.players = playersOrderedBySeat(state.room.players, { recordFormat: true });
    saveHistory();
  }
  state.overlay = {
    type: 'match',
    ranking: order,
    ratingChanges,
    winners,
    awardedSticks,
    stickReceiver,
  };
  render();
  if (allPlayersAreBots()) scheduleAutoRoomDestroy();
}

function abandonMatch() {
  if (!state.game || state.match?.ended) return;
  clearResultCloseClock();
  clearDecisionClock();
  state.timerToken += 1;
  state.game.ended = true;
  removeCurrentRoomRecord();
}

function renderBackHand(count, seat, drawnIndex = null) {
  const plan = seatGroupPlan(
    count,
    state.game?.melds?.[seat] || [],
    drawnIndex,
  );
  const yaw = seatTileYaw(seat);
  return `<div class="pt-back-hand ${state.openingDeal ? 'is-opening-deal' : ''}">${Array.from({ length: count }, (_, index) => {
    const deal = dealAnimationAttributes(seat, index);
    const position = plan.hand[index] || { center: 0 };
    const point = seatTilePoint(position.center, seat);
    const drawFlight = onlineDrawFlightClock(seat, index);
    return `<span class="pt-mount pt-hidden-tile" ${tableTileAttributes(point, yaw, 'stand')} ${deal}>${physicalStandingTile(physicalBackBody())}${drawFlight}</span>`;
  }).join('')}</div>`;
}

function visibleHandForSeat(seat) {
  const game = state.game;
  if (!game) return [];
  // A draw gesture owns the displayed hand until the moving tile reaches the
  // separated slot. If a newer room snapshot arrives during those 500 ms, the
  // authoritative hand may already have advanced; rebuilding from that newer
  // array with the old draw slot is what used to put an unrelated tile in the
  // gap. Keep the captured draw frame stable, then swap atomically on finish.
  if (state.online.drawAnimationKey
    && state.online.drawAnimationSeat === Number(seat)
    && Array.isArray(state.online.drawAnimationHand)) {
    return [...state.online.drawAnimationHand];
  }
  const outcome = game.roundOutcome;
  if (game.phase === 'result'
    && outcome?.type === 'win'
    && outcome.winner === seat
    && Array.isArray(outcome.winningHand)
    && outcome.winningHand.length) {
    // The result is a snapshot. Reuse it for every settlement surface so a
    // concurrent poll cannot swap the table to a live/older hand while the
    // result sheet still shows the complete winning shape.
    return [...outcome.winningHand].sort((left, right) => left - right);
  }
  return game.hands?.[seat] || [];
}

function renderSeatHand(seat, className) {
  const tiles = visibleHandForSeat(seat);
  const drawnIndex = state.game?.phase === 'result'
    ? null
    : visibleDrawnIndexForSeat(seat);
  if (state.game?.phase !== 'result') {
    return `<div class="pt-opponent-hand">${renderBackHand(
      tiles.length,
      seat,
      drawnIndex >= 0 ? drawnIndex : null,
    )}</div>`;
  }
  const plan = seatGroupPlan(tiles.length, state.game?.melds?.[seat] || []);
  const yaw = seatTileYaw(seat);
  const outcome = state.game?.roundOutcome;
  const winTile = outcome?.type === 'win' && outcome.winner === seat
    && Number.isInteger(Number(outcome.winTile))
    ? Number(outcome.winTile)
    : null;
  const winIndex = winTile === null ? -1 : tiles.lastIndexOf(winTile);
  return `<div class="pt-opponent-hand is-open-hand" data-winning-index="${winIndex}">${tiles.map((tile, index) => {
    const position = plan.hand[index] || { center: 0 };
    const point = seatTilePoint(position.center, seat);
    return `<span class="pt-mount pt-open-tile" ${tableTileAttributes(point, yaw, 'flat')} data-hand-index="${index}" data-hand-value="${tile}"${index === winIndex ? ' data-winning-tile="true"' : ''}>${physicalStandingTile(ptFaceImage(tile))}</span>`;
  }).join('')}</div>`;
}

function liveDrawAnimationKey() {
  const game = state.game;
  if (!game || state.replay || state.openingDeal) return '';
  const seat = Number(game.turn);
  if (!Number.isInteger(seat) || seat < 0 || seat > 3) return '';
  if (!(game.drawn && game.phase === 'human'
    && Number.isInteger(game.drawnValue))) {
    return '';
  }
  return [
    game.startedAt || state.match?.startedAt || '',
    seat,
    Number(game.drawCounts?.[seat] || 0),
    onlineDrawnIndex(game, seat),
    game.drawnValue,
    Array.isArray(game.hands?.[seat]) ? game.hands[seat].length : 0,
  ].join(':');
}

function dealAnimationAttributes(seat, index) {
  if (!state.openingDeal || !Number.isInteger(seat)) return '';
  const dealer = Number.isInteger(state.openingDeal.dealer) ? state.openingDeal.dealer : 0;
  const seatOffset = (seat - dealer + 4) % 4;
  const order = index < 13 ? index * 4 + seatOffset : 52 + seatOffset;
  const delay = 80 + order * 22;
  return `data-deal-order="${order}" data-deal-seat="${seat}" data-deal-index="${index}" style="--deal-order:${order};--deal-delay:${delay}ms;"`;
}

function riverTilePosition(
  seatClass,
  index,
  count,
  dense = false,
  riichiDiscardIndices = state.game?.riichiDiscardIndices || [],
) {
  const point = riverTilePoint(seatClass, index, count, dense, riichiDiscardIndices);
  return `left:${point.x.toFixed(2)}%;top:${point.y.toFixed(2)}%`;
}

function riverTilePoint(
  seatClass,
  index,
  count,
  dense = false,
  riichiDiscardIndices = state.game?.riichiDiscardIndices || [],
) {
  const seat = Math.max(0, SEAT_CLASS.indexOf(seatClass));
  const slot = riverSlot(seat, index, riichiDiscardIndices);
  return {
    x: slot.x / 10,
    y: slot.y / 10,
    worldX: slot.x,
    worldY: slot.y,
    horizontal: slot.horizontal,
    row: slot.row,
    column: slot.column,
  };
}

function physicalDiscardFlight(className, tile, key, point, replay = false) {
  const startBySeat = {
    // Start at the concealed-hand edge for each seat. The tile is already on
    // the table, so it must not fade in from an arbitrary point far outside
    // the play area before the camera projects it into view.
    bottom: { x: 50, y: 91 },
    top: { x: 50, y: 9 },
    left: { x: 7, y: 50 },
    right: { x: 93, y: 50 },
  };
  const yawBySeat = {
    bottom: 0,
    top: 180,
    left: 90,
    right: -90,
  };
  const start = startBySeat[className] || startBySeat.bottom;
  // The table world is a fixed 1000 x 1000 composition. Convert percentage
  // coordinates back to world pixels so the carried tile starts at the owner's
  // hand edge and lands on the exact authoritative river slot.
  const startX = (start.x - point.x) * 10;
  const startY = (start.y - point.y) * 10;
  const actionAttr = replay
    ? `data-replay-action-animating="discard" data-replay-animation-key="${esc(key)}"`
    : `data-discard-animating="true" data-discard-animation-key="${esc(key)}"`;
  return `<span class="pt-river-flight pt-river-flight-${className}"
    style="left:${point.x.toFixed(2)}%;top:${point.y.toFixed(2)}%;--flight-start-x:${startX.toFixed(2)}px;--flight-start-y:${startY.toFixed(2)}px;--flight-yaw:${yawBySeat[className] || 0}deg"
    data-discard-flight="true" data-discard-flight-seat="${className}"
    data-table-x="${Number(point.worldX).toFixed(6)}"
    data-table-y="${Number(point.worldY).toFixed(6)}"
    data-table-yaw="${Number(yawBySeat[className] || 0).toFixed(6)}" ${actionAttr}>
    <span class="pt-river-flight-card">${physicalStandingTile(ptFaceImage(tile))}</span>
  </span>`;
}

function onlineDrawFlightClock(seat, index, replay = false) {
  if (replay || !state.online.drawAnimationKey) return '';
  if (Number(seat) !== Number(state.online.drawAnimationSeat)
    || Number(index) !== Number(state.online.drawAnimationHandIndex)) {
    return '';
  }
  // This invisible node is the continuity lock for the live Three.js scene.
  // render() refuses to rebuild the table while this animation is present, so
  // polling cannot detach the canvas halfway through an opponent's draw.
  return `<span class="pt-draw-flight pt-draw-flight-clock" aria-hidden="true"
    data-draw-animating="true" data-draw-animation-key="${esc(state.online.drawAnimationKey)}"></span>`;
}

function watchedHandTile() {
  if (!state.game || state.overlay || !Number.isInteger(state.selectedTile)) return null;
  const tile = state.game.hands?.[0]?.[state.selectedTile];
  return Number.isInteger(tile) ? tile : null;
}

function maybeAutoOpenFanPanelForSelection(index) {
  if (!Number.isInteger(index) || state.hintAdvice) return;
  const selectedHint = discardHints().get(index);
  if (!selectedHint) return;
  const selectionKey = `${discardHintHandKey()}|${index}`;
  if (state.fanAutoOpenKey === selectionKey) return;
  state.fanAutoOpenKey = selectionKey;
  state.fanPanelCollapsed = false;
}

function paintHandTapSelection() {
  const selected = state.selectedTile;
  const watched = watchedHandTile();
  document.querySelectorAll('[data-hand-index]').forEach((node) => {
    const isSelected = Number(node.dataset.handIndex) === selected;
    node.classList.toggle('selected', isSelected);
    node.classList.toggle('is-selected', isSelected);
  });
  const handHint = document.querySelector('.pt-hand-hint');
  if (handHint) {
    handHint.innerHTML = `${renderFuritenNotice()}${handHintMarkup()}`;
  }
  document.querySelectorAll('[data-river-tile]').forEach((node) => {
    const matched = watched !== null
      && Number(node.dataset.riverTile) === watched;
    node.classList.toggle('tile-watch', matched);
    node.classList.toggle('is-watched', matched);
    if (matched) {
      node.dataset.tileWatch = 'true';
    } else {
      delete node.dataset.tileWatch;
    }
  });
  document.querySelectorAll('[data-meld-tile]').forEach((node) => {
    const matched = watched !== null && Number(node.dataset.meldTile) === watched;
    node.classList.toggle('meld-tile-watch', matched);
    node.classList.toggle('is-watched', matched);
  });
  // A single tap must update the wait preview immediately. Waiting for the
  // delayed full render leaves the old drawn-tile preview visible and makes
  // the selected discard look unresponsive while the double-tap window lasts.
  const panel = document.querySelector('[data-fan-panel]');
  const nextPanel = renderFanHintPanel();
  if (panel && nextPanel) panel.outerHTML = nextPanel;
  else if (panel && !nextPanel) panel.remove();
  // Keep the context actions in sync with the first tap as well. The hand
  // button itself stays connected for the native double-tap discard window.
  const rail = document.querySelector('.action-rail');
  if (rail) rail.outerHTML = renderActionRail();
}

function paintHandTapSelectionImmediately() {
  paintHandTapSelection();
  // The 3D tiles are not part of the DOM repaint above. Push the selection
  // snapshot directly so the selected hand tile and every matching river or
  // meld tile glow on the same click instead of waiting for the delayed full
  // render that keeps the native double-tap window stable.
  updateTableSceneSafely(buildTableSceneSnapshot());
}

function renderRiver(seat, className) {
  const river = state.game.rivers[seat] || [];
  const declarationIndex = state.game.riichiDiscardIndices?.[seat];
  const watched = watchedHandTile();
  // A full-length river keeps the six-column reference layout and adds a
  // fourth row toward its owner. The dense class remains a styling hook for
  // the compact mobile tile sizes.
  const dense = river.length > 18;
  const animation = state.online.discardAnimation;
  const pendingDiscardKeys = new Set([
    animation,
    ...state.online.discardQueue,
  ].filter((event) => event
    && event.kind !== 'call'
    && event.kind !== 'draw'
    && Number.isInteger(Number(event.seat))
    && Number.isInteger(Number(event.index)))
    .map((event) => `${Number(event.seat)}:${Number(event.index)}`));
  let animatedIndex = -1;
  if (animation?.kind !== 'draw' && animation?.seat === seat) {
    animatedIndex = Number.isInteger(animation.index)
      ? (river[animation.index] === animation.tile ? animation.index : -1)
      : river.findIndex((tile) => tile === animation.tile);
    if (animatedIndex < 0) {
      // The authoritative river can already contain the new tile before the
      // client applies its animation index (especially after a seat rotation
      // or a concurrent call). Prefer the newest matching tile instead of
      // drawing a ghost beside an already-rendered copy.
      for (let index = river.length - 1; index >= 0; index -= 1) {
        if (river[index] === animation.tile) {
          animatedIndex = index;
          break;
        }
      }
    }
  }
  const ghostIndex = animation?.kind !== 'draw'
    && animation?.seat === seat && animatedIndex < 0
    ? Math.max(0, Number.isInteger(animation.index) ? animation.index : river.length)
    : -1;
  const ghostCount = ghostIndex >= 0 ? Math.max(river.length, ghostIndex + 1) : river.length;
  const ghostDense = ghostCount > 18;
  const flightPoint = animatedIndex >= 0
    ? riverTilePoint(className, animatedIndex, river.length, dense)
    : ghostIndex >= 0
      ? riverTilePoint(className, ghostIndex, ghostCount, ghostDense)
      : null;
  const discardFlight = animation?.seat === seat && flightPoint
    ? physicalDiscardFlight(className, animation.tile, animation.key, flightPoint)
    : '';
  return `<div class="pt-river pt-river-${className} ${dense ? 'is-dense' : ''}" data-river-seat="${seat}" data-river-count="${river.length}" data-river-order="center-to-owner">
    ${river.map((tile, index) => {
      const optimistic = seat === 0
        && Boolean(state.pendingDiscard)
        && index === river.length - 1;
      const animated = animatedIndex === index;
      const pending = !animated
        && pendingDiscardKeys.has(`${seat}:${index}`);
      const point = riverTilePoint(className, index, river.length, dense);
      return `<span class="pt-river-tile ${index === river.length - 1 ? 'is-latest' : ''} ${animated ? 'discard-animating' : ''} ${pending ? 'is-pending-discard' : ''} ${optimistic ? 'is-optimistic' : ''} ${declarationIndex === index ? 'is-riichi-declaration' : ''} ${watched === tile ? 'is-watched' : ''}" data-river-tile="${tile}" style="${riverTilePosition(className, index, river.length, dense)}" ${tableTileAttributes({ x: point.worldX, y: point.worldY }, seatTileYaw(seat, declarationIndex === index ? 90 : 0), 'flat')} ${animated ? `data-discard-animating="true" data-discard-animation-key="${esc(animation.key)}"` : ''} ${optimistic ? 'data-optimistic-discard="true"' : ''} ${declarationIndex === index ? 'data-riichi-declaration' : ''} ${watched === tile ? 'data-tile-watch' : ''}>${physicalFlatTile(ptFaceImage(tile))}</span>`;
    }).join('')}
    ${ghostIndex >= 0 ? (() => {
      const point = riverTilePoint(className, ghostIndex, ghostCount, ghostDense);
      return `<span class="pt-river-tile pt-river-ghost discard-animating" style="${riverTilePosition(className, ghostIndex, ghostCount, ghostDense)}" ${tableTileAttributes({ x: point.worldX, y: point.worldY }, seatTileYaw(seat, point.horizontal ? 90 : 0), 'flat')} data-discard-animating="true" data-discard-animation-key="${esc(animation.key)}" data-discard-ghost="true">${physicalFlatTile(ptFaceImage(animation.tile))}</span>`;
    })() : ''}
    ${discardFlight}
  </div>`;
}

function renderMeldZone(
  seat,
  className,
  compact = false,
  handCount = visibleHandForSeat(seat).length,
  drawnIndex = null,
) {
  const revealConcealedKan = state.game?.phase === 'result';
  const melds = state.game.melds[seat] || [];
  const seatPlan = seatGroupPlan(handCount, melds, drawnIndex);
  const announcement = state.game?.callAnnouncement;
  const publicCall = announcement?.seat === seat
    && ['chi', 'pon', 'kan', 'kakan', 'ankan'].includes(announcement.kind)
    && !state.online.discardAnimation
    && !state.online.callAnimation
    && !state.online.drawAnimationKey
    && !state.openingDeal;
  const winning = announcement?.kind === 'win'
    && announcement.seat === seat
    && state.game?.phase === 'result'
    && state.game.roundOutcome?.type === 'win'
    && state.game.roundOutcome.winner === seat;
  return `<div class="pt-meld-zone" data-event-seat="${seat}">
    ${melds.length ? `<span class="pt-meld-cluster" data-meld-count="${melds.length}">
      ${melds.map((meld, meldIndex) => renderMeld(
        meld,
        compact,
        revealConcealedKan,
        seat,
        seatPlan.melds[meldIndex],
        meldIndex,
      )).join('')}
    </span>` : ''}
  </div>`;
}

function renderPlayerTileRig(
  className,
  handMarkup,
  meldMarkup,
  denseCalls = false,
  handCount = 13,
  ownHand = false,
  melds = [],
  drawnIndex = null,
) {
  // Every seat is assembled in the same table-local frame: a concealed hand
  // centred on the owner's edge and called sets extending to that owner's
  // right. The seat transform and the table camera rotate the finished rigid
  // group. Keeping the hand out of the meld's flex footprint is essential;
  // otherwise a longer called section drags the hand away from the seat axis.
  const plan = seatGroupPlan(handCount, melds, drawnIndex);
  return `<div class="pt-rig pt-rig-${className}${denseCalls ? ' is-dense-calls' : ''}${ownHand ? ' is-own-hand' : ''}" data-rig-seat="${className}" data-group-width="${plan.groupWidth.toFixed(6)}" data-base-group-shift="0" data-group-shift="0" style="--pt-hand-count:${Math.max(0, Number(handCount) || 0)};--pt-hand-width:${plan.handWidth.toFixed(6)}px;--pt-meld-width:${plan.meldWidth.toFixed(6)}px;--pt-group-width:${plan.groupWidth.toFixed(6)}px;--pt-group-shift:0px">
    ${handMarkup}
    ${meldMarkup}
  </div>`;
}

function renderCallAnnouncement() {
  const announcement = state.game?.callAnnouncement;
  if (!announcement) return '';
  const seatClass = Number.isInteger(announcement.seat)
    ? `call-seat-${SEAT_CLASS[announcement.seat] || 'bottom'}`
    : 'call-seat-center';
  return `<div class="call-announcement call-${esc(announcement.kind)} ${seatClass} ${Number.isInteger(announcement.seat) ? '' : 'is-seat-anchored'}" role="status" aria-live="polite" data-call-announcement data-call-announcement-kind="${esc(announcement.kind)}" data-call-announcement-tile="${Number.isInteger(Number(announcement.tile)) ? Number(announcement.tile) : ''}" data-call-announcement-meld-index="${Number.isInteger(Number(announcement.meldIndex)) ? Number(announcement.meldIndex) : ''}" data-call-announcement-tile-index="${Number.isInteger(Number(announcement.tileIndex)) ? Number(announcement.tileIndex) : ''}" data-call-announcement-seat="${Number.isInteger(announcement.seat) ? announcement.seat : ''}" data-call-announcement-id="${esc(announcement.id)}">
    <strong class="call-announcement-text">${esc(announcement.text)}</strong>
    <span>${esc(announcement.detail)}</span>
  </div>`;
}

let announcementPositionFrame = 0;

function unionClientRect(first, second) {
  if (!first) return second || null;
  if (!second) return first;
  const left = Math.min(first.left, second.left);
  const top = Math.min(first.top, second.top);
  const right = Math.max(first.right, second.right);
  const bottom = Math.max(first.bottom, second.bottom);
  return {
    left,
    top,
    right,
    bottom,
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
  };
}

function scheduleSeatAnchoredActionAnnouncements(force = false) {
  if (announcementPositionFrame) cancelAnimationFrame(announcementPositionFrame);
  announcementPositionFrame = requestAnimationFrame(() => {
    announcementPositionFrame = 0;
    positionSeatAnchoredActionAnnouncements(document, { force });
  });
}

function announcementIntegerData(element, names) {
  for (const name of names) {
    if (!element.hasAttribute(name)) continue;
    const raw = element.getAttribute(name);
    if (raw === '') return null;
    const value = Number(raw);
    if (Number.isInteger(value)) return value;
  }
  return null;
}

function announcementMeldTarget(announcement, rig, kind, tile) {
  const meldIndex = announcementIntegerData(announcement, [
    'data-call-announcement-meld-index',
    'data-replay-action-meld-index',
  ]);
  const tileIndex = announcementIntegerData(announcement, [
    'data-call-announcement-tile-index',
    'data-replay-action-tile-index',
  ]);
  const melds = [...rig.querySelectorAll('.pt-meld')];
  let meld = meldIndex === null
    ? null
    : rig.querySelector(`.pt-meld[data-meld-index="${meldIndex}"]`);
  if (!meld && melds.length) {
    if (kind === 'kakan') {
      meld = [...melds].reverse().find((entry) => (
        entry.querySelector('.pt-meld-kakan')
        || entry.classList.contains('pt-meld-kakan')
        || entry.querySelector(`[data-meld-tile="${tile}"]`)
      )) || melds.at(-1);
    } else {
      meld = [...melds].reverse().find((entry) => (
        tile !== null && entry.querySelector(`[data-meld-tile="${tile}"]`)
      )) || melds.at(-1);
    }
  }
  if (!meld) return null;
  if (tileIndex !== null) {
    const indexed = meld.querySelector(
      `.pt-meld-tile[data-tile-index="${tileIndex}"]`,
    );
    if (indexed) return indexed;
  }
  if (kind === 'kakan') {
    const addedTile = [...meld.querySelectorAll('.pt-meld-tile')].at(-1);
    if (addedTile) return addedTile;
  }
  return meld.querySelector('.pt-meld-tile[data-called-tile="true"]')
    || (tile === null
      ? null
      : meld.querySelector(`.pt-meld-tile[data-meld-tile="${tile}"]`))
    || meld.querySelector('.pt-meld-tile');
}

function announcementEventTile(announcement, kind, rig, seat) {
  const tile = announcementIntegerData(announcement, [
    'data-call-announcement-tile',
    'data-replay-action-tile',
  ]);
  if (['chi', 'pon', 'kan', 'kakan', 'ankan'].includes(kind)) {
    const meldTarget = announcementMeldTarget(announcement, rig, kind, tile);
    return meldTarget
      ? { element: meldTarget, kind: 'meld', tile }
      : null;
  }
  if (kind === 'riichi') {
    const river = document.querySelector(
      `.pt-river-${SEAT_CLASS[seat]}`,
    );
    const declaration = river?.querySelector('[data-riichi-declaration]');
    return declaration
      ? { element: declaration, kind: 'riichi', tile }
      : null;
  }
  if (kind === 'win') {
    const exact = rig.querySelector('[data-winning-tile="true"]')
      || (tile === null
        ? null
        : [...rig.querySelectorAll('[data-hand-value], [data-replay-hand-value]')]
          .filter((node) => (
            Number(node.dataset.handValue ?? node.dataset.replayHandValue) === tile
          ))
          .at(-1));
    return exact
      ? { element: exact, kind: 'win', tile }
      : null;
  }
  return null;
}

function positionSeatAnchoredActionAnnouncements(root = document) {
  const announcements = [...root.querySelectorAll(
    '[data-call-announcement-seat], [data-replay-action-seat]',
  )];
  if (!announcements.length) return;
  for (const announcement of announcements) {
    const rawSeat = announcement.hasAttribute('data-call-announcement-seat')
      ? announcement.dataset.callAnnouncementSeat
      : announcement.dataset.replayActionSeat;
    const seat = rawSeat === '' || rawSeat == null ? null : Number(rawSeat);
    const side = Number.isInteger(seat) && seat >= 0 && seat <= 3
      ? SEAT_CLASS[seat]
      : 'center';
    // Event artwork belongs to the acting seat, never to a moving tile. This
    // keeps the same self/right/opposite/left placement on every client and
    // prevents a second measurement from moving an already running cue.
    announcement.classList.remove('is-tile-anchored');
    announcement.classList.add('is-seat-anchored');
    announcement.dataset.actionAnchorSide = side;
    announcement.style.removeProperty('--call-anchor-left');
    announcement.style.removeProperty('--call-anchor-top');
    announcement.style.removeProperty('--call-dx');
    announcement.style.removeProperty('--call-dy');
    announcement.style.removeProperty('--call-lift');
    announcement.dataset.actionAnchorLocked = 'true';
  }
}

function renderMeld(
  meld,
  compact = false,
  revealConcealedKan = false,
  seat = 0,
  meldPlan = null,
  meldIndex = -1,
) {
  const ankan = meld.type === 'ankan';
  const backIndices = new Set(Array.isArray(meld.backIndices) ? meld.backIndices : [0, 3]);
  const doraTiles = doraTileValues(state.game?.doraIndicators || []);
  const watched = watchedHandTile();
  const calledIndex = meldCalledIndex(meld);
  const callAnimation = state.online.callAnimation;
  const pendingCall = callAnimation?.seat === seat
    && callAnimation?.meldIndex === meldIndex;
  return `<span class="pt-meld pt-meld-${esc(meld.type || 'call')}" data-meld-index="${meldIndex}">
    ${meld.tiles.map((tile, index) => {
      const hidden = ankan && !revealConcealedKan && backIndices.has(index);
      const isDora = !hidden && doraTiles.includes(tile);
      const matched = !hidden && watched === tile;
      const isCalled = !hidden && index === calledIndex;
      const pending = pendingCall && callAnimation?.tileIndex === index;
      const placement = meldPlan?.tiles?.[index];
      const horizontal = Boolean(placement?.horizontal);
      const point = placement
        ? toWorldPoint(placement.center, TABLE_GEOMETRY.seatDistance, seat)
        : seatTilePoint(0, seat);
      const orientation = ankan ? (hidden ? 'back' : 'face') : 'face';
      const body = hidden ? physicalBackBody() : ptFaceImage(tile);
      return `<i class="pt-meld-tile ${isDora ? 'is-dora' : ''} ${matched ? 'is-watched' : ''} ${pending ? 'is-pending-call' : ''} ${horizontal ? 'is-horizontal is-called-tile' : ''}" style="--pt-tile-step:${Number(placement?.step || TABLE_GEOMETRY.tileWidth).toFixed(6)}px" ${tableTileAttributes(point, seatTileYaw(seat, horizontal ? 90 : 0), 'flat')} data-meld-index="${meldIndex}" data-tile-index="${index}" data-meld-tile="${tile}" data-ankan-orientation="${orientation}"${isCalled ? ' data-called-tile="true"' : ''}${matched ? ' data-meld-tile-watch' : ''}${pending ? ' data-pending-call-tile="true"' : ''}>${physicalFlatTile(body)}</i>`;
    }).join('')}
  </span>`;
}

function renderResultTile(tile, normalDora, uraDora, tag = 'span') {
  const kinds = [];
  if (normalDora.has(tile)) kinds.push('normal');
  if (uraDora.has(tile)) kinds.push('ura');
  const labels = kinds.map((kind) => kind === 'normal' ? '宝' : '里').join('');
  const marker = labels ? `<b class="result-dora-marker" aria-label="${labels === '宝' ? '宝牌' : labels === '里' ? '里宝牌' : '宝牌与里宝牌'}">${labels}</b>` : '';
  return `<${tag} class="${kinds.length ? 'result-dora-tile' : ''}" data-result-tile="${tile}" data-result-dora-kind="${kinds.join(' ')}">${tileImage(tile)}${marker}</${tag}>`;
}

function renderResultMeld(meld, normalDora, uraDora) {
  return `<span class="meld ${meld.type}">
    ${meld.tiles.map((tile) => renderResultTile(tile, normalDora, uraDora, 'i')).join('')}
  </span>`;
}

function handHintMarkup() {
  if (!state.game) return '';
  const hand = state.game.hands[0];
  const selected = state.selectedTile;
  const lockedIndex = state.game.riichi[0]
    && state.game.turn === 0
    && state.game.phase === 'human'
    && state.game.drawn
    ? riichiTsumogiriIndex(0)
    : null;
  if (lockedIndex !== null) {
    const tsumo = currentHandResult();
    if (tsumo?.valid && passesFanThreshold(tsumo, 0, 'tsumo')) {
      return `<div class="hint-content actual-win riichi-locked-hint" data-riichi-locked="true">
        <b>立直自摸可和</b>
        <span>其他手牌已锁定；可点“自摸”，若选择继续则只能打出刚摸的 ${tileName(state.game.drawnValue)}。</span>
      </div>`;
    }
    const kans = selfKanOptions();
    const waits = (state.game.riichiWaits?.[0] || []).map(tileName).join('、');
    const furiten = furitenStatus(0);
    return `<div class="hint-content riichi-locked-hint" data-riichi-locked="true">
      <b>立直中 · 只能摸切 ${tileName(state.game.drawnValue)}</b>
      <span>${furiten ? `${furiten.title}，${furiten.release}` : '当前未振听'}${waits ? ` · 听 ${waits}` : ''}${kans.length
        ? ` · 可暗杠${kans.map((option) => tileName(option.tile)).join('、')}，且保持听牌`
        : ' · 无合法暗杠'}。</span>
    </div>`;
  }
  const tsumo = currentHandResult();
  if (tsumo?.valid && passesFanThreshold(tsumo, 0, 'tsumo')) {
    const finalPreview = resultWithUraDora(tsumo, 0, 'tsumo', {}, { reveal: false });
    const hiddenUraNeeded = state.room.settings.fanLock
      && tsumo.han < state.room.settings.minHan
      && finalPreview.han >= state.room.settings.minHan;
    const selectedHint = selected !== null ? selectedDiscardInfo() : null;
    const alternateRiichi = selectedHint?.shapeTenpai
      ? riichiDeclarationStatus(selected)
      : null;
    const alternateFuriten = renderSelectedFuritenHint(selectedHint?.furiten);
    const alternate = selectedHint && alternateRiichi?.eligible && !selectedHint.waits.length
      ? `<span class="hint-alternative" data-riichi-no-yaku="true">
          <b>或打 ${tileName(selectedHint.tile)} 可宣言立直</b>
          <span>形听无役${alternateRiichi.furiten ? ` · ${esc(selectedHint.furiten?.label || '振听')}，只能自摸` : ' · 立直得役'}</span>
          ${alternateFuriten}
        </span>`
      : '';
    const winDetail = selected !== null
      ? `${tsumo.han} 番 ${tsumo.fu} 符 · 点“自摸”结算`
      : `${tsumo.han} 番 ${tsumo.fu} 符 · ${esc(tsumo.yaku.filter((item) => item.name !== '宝牌').map((item) => `${item.name} ${item.hanText}`).join('、') || '宝牌')} · ${hiddenUraNeeded ? '番缚按里宝待开后的最终番数判定 · ' : ''}当前手牌已成型，请点击“自摸”结算`;
    return `<div class="hint-content actual-win" data-tsumo-ready="true">
      <b>自摸可和</b>
      <span>${winDetail}</span>
      ${alternate}
    </div>`;
  }
  if (tsumo?.valid && state.room?.settings?.fanLock) {
    const fanLockMin = Number(state.room.settings.minHan || 2);
    const actualHan = Number(tsumo.han || 0);
    if (actualHan < fanLockMin) {
      const yakuText = (tsumo.yaku || [])
        .filter((item) => item.name !== '无役')
        .map((item) => `${item.name} ${item.hanText || `${item.han}番`}`)
        .join('、');
      return `<div class="hint-content no-win" data-hint-fan-lock="true" data-tsumo-fan-lock="true">
        <b>番缚 ${fanLockMin} 番起和 · 当前 ${actualHan} 番</b>
        <span>牌型已成型并识别到 ${esc(yakuText || '宝牌')}，但差 ${fanLockMin - actualHan} 番，不能和牌。可继续做高番或立直补番。</span>
      </div>`;
    }
  }
  if (selected !== null) {
    const hint = selectedDiscardInfo();
    if (!hint) return '<div class="hint-idle">当前不能出牌</div>';
    // A structurally complete hand can still be blocked by a fan-lock room
    // rule. Keep the recognised yaku visible and say exactly how far short the
    // hand is; otherwise the old "形听无役" copy made a legal 1-han hand look
    // like the engine had failed to detect its yaku.
    const structuralWaits = hint.shapeTenpai
      ? winningTiles(hint.concealed, state.game.melds[0], 0, {}, { structural: true })
      : [];
    const bestStructural = structuralWaits.reduce((best, entry) => (
      !best || Number(entry.result?.han || 0) > Number(best.result?.han || 0) ? entry : best
    ), null);
    const fanLockMin = Number(state.room?.settings?.minHan || 2);
    const fanLockBlocked = Boolean(
      state.room?.settings?.fanLock
      && bestStructural
      && Number(bestStructural.result?.han || 0) < fanLockMin,
    );
    const fanLockYakuText = bestStructural
      ? (bestStructural.result?.yaku || [])
        .filter((item) => item.name !== '无役')
        .map((item) => `${item.name} ${item.hanText || `${item.han}番`}`)
        .join('、')
      : '';
    const fanLockMarkup = fanLockBlocked
      ? `<span class="hint-fan-lock" data-hint-fan-lock="true"><b>番缚 ${fanLockMin} 番起和</b> · 当前 ${Number(bestStructural.result?.han || 0)} 番${fanLockYakuText ? `（${esc(fanLockYakuText)}）` : ''}，差 ${fanLockMin - Number(bestStructural.result?.han || 0)} 番</span>`
      : '';
    const aiRecommended = state.hintAdvice?.index === selected
      && state.hintAdvice?.tile === hand[selected];
    const verb = aiRecommended ? '白川-B建议打' : '打';
    const advicePattern = aiRecommended ? state.hintAdvice?.pattern : null;
    const patternText = advicePattern?.name
      ? `<span class="hint-pattern" data-hint-pattern>${esc(advicePattern.name)}${Number(advicePattern.han) > 0 ? ` · ${Number(advicePattern.han)}番` : ''}${hint.furiten ? ` · ${esc(hint.furiten.label)}` : state.hintAdvice?.furiten ? ' · 振听' : ''}</span>`
      : '';
    const shantenText = aiRecommended && Number.isInteger(state.hintAdvice?.shanten)
      ? `<span class="hint-shanten">${state.hintAdvice.shanten <= 0 ? '听牌' : `${Math.max(0, state.hintAdvice.shanten)}向听`}</span>`
      : '';
    const furitenMarkup = renderSelectedFuritenHint(hint.furiten);
    if (hint.waits.length) {
      const exhausted = hint.waits.every((entry) => entry.remaining === 0);
      const title = hint.furiten
        ? `${verb} ${tileName(hint.tile)} · ${hint.furiten.label}`
        : `${verb} ${tileName(hint.tile)} ${exhausted ? '等待已见完' : '可和'}`;
      const waitNames = hint.waits.map((entry) => tileName(entry.tile)).join('、');
      return `<div class="hint-content actual-win ${hint.furiten ? 'has-furiten' : ''}" data-selected-hint-furiten="${hint.furiten?.kind || ''}"${aiRecommended ? ' data-hint-source="white-b"' : ''}>
        <b>${title}</b>
        ${patternText}${shantenText}
        <span>听 ${esc(waitNames)} · 右侧灯泡查看番种与剩余张数</span>
        ${furitenMarkup}
      </div>`;
    }
    const riichi = hint.shapeTenpai
      ? riichiDeclarationStatus(selected)
      : { eligible: false, furiten: false };
    if (riichi.eligible) {
      return `<div class="hint-content no-win ${hint.furiten ? 'has-furiten' : ''}" data-riichi-no-yaku="true" data-selected-hint-furiten="${hint.furiten?.kind || ''}"${aiRecommended ? ' data-hint-source="white-b"' : ''}>
        <b>${verb} ${tileName(hint.tile)} · 可宣言立直${hint.furiten ? ` · ${hint.furiten.label}` : ''}</b>
        ${patternText}
        <span>形听无役，立直后获得役${hint.furiten ? ` · ${hint.furiten.scope}` : ''}</span>
        ${fanLockMarkup}
        ${furitenMarkup}
      </div>`;
    }
    const shapeText = fanLockBlocked
      ? `牌型已成型，但受番缚限制不能和牌`
      : hint.shapeTenpai ? '形听但当前不能立直' : aiRecommended ? '白川-B给出的出牌结果' : '不进听，双击可打出';
    return `<div class="hint-content ${aiRecommended && !fanLockBlocked ? 'actual-win' : 'no-win'} ${hint.furiten ? 'has-furiten' : ''}" data-selected-hint-furiten="${hint.furiten?.kind || ''}"${aiRecommended ? ' data-hint-source="white-b"' : ''}><b>${verb} ${tileName(hint.tile)}${hint.furiten ? ` · ${hint.furiten.label}` : ''}</b>${patternText}${shantenText}<span>${shapeText}</span>${fanLockMarkup}${furitenMarkup}</div>`;
  }
  if (hand.length + state.game.melds[0].length * 3 === 13 && isTenpai(hand, state.game.melds[0])) {
    const waits = winningTiles(hand, state.game.melds[0]);
    if (waits.length) {
      const exhausted = waits.every((entry) => entry.remaining === 0);
      const waitNames = waits.map((entry) => tileName(entry.tile)).join('、');
      return `<div class="hint-content actual-win"><b>${exhausted ? '绝听 · 等待牌已见完' : '听牌'}</b><span>${esc(waitNames)} · 右侧灯泡查看番种与剩余张数</span></div>`;
    }
    const structuralWaits = winningTiles(hand, state.game.melds[0], 0, {}, { structural: true });
    const bestStructural = structuralWaits.reduce((best, entry) => (
      !best || Number(entry.result?.han || 0) > Number(best.result?.han || 0) ? entry : best
    ), null);
    const fanLockMin = Number(state.room?.settings?.minHan || 2);
    if (state.room?.settings?.fanLock
      && bestStructural
      && Number(bestStructural.result?.han || 0) < fanLockMin) {
      const yakuText = (bestStructural.result?.yaku || [])
        .filter((item) => item.name !== '无役')
        .map((item) => `${item.name} ${item.hanText || `${item.han}番`}`)
        .join('、');
      const waitsText = structuralWaits.map((entry) => tileName(entry.tile)).join('、');
      return `<div class="hint-content no-win" data-hint-fan-lock="true"><b>番缚 ${fanLockMin} 番起和 · 当前 ${Number(bestStructural.result?.han || 0)} 番</b><span>已识别 ${esc(yakuText || '宝牌/役种')}，但低于起和番数，不能直接和${waitsText ? ` · 听 ${esc(waitsText)}` : ''}</span></div>`;
    }
    return '<div class="hint-content no-win"><b>形听无役</b><span>摸到或荣和的牌不能直接和</span></div>';
  }
  return '<div class="hint-idle">单击手牌查看听牌与番数，双击出牌</div>';
}

function currentHandResult() {
  if (!state.game) return null;
  const hand = state.game.hands[0];
  const meldTiles = state.game.melds[0].length * 3;
  if (hand.length + meldTiles !== 14 || state.game.skipTsumo) return null;
  return evaluateHand(0, hand, 'tsumo');
}

const LIGHTBULB_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
  <path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.5.4.8 1 .8 1.7V16h5.6v-.5c0-.7.3-1.3.8-1.7A6 6 0 0 0 12 3Z"
    fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

// Build the full tenpai list, including waits whose last copy is already
// visible (remaining 0) and waits that are furiten. winningTiles() normally
// filters a shape-only hand that has no yaku, so keep the structural scan as
// the source of truth for what the player is actually waiting on.
function fanWaitEntries(concealed, melds, options = {}) {
  const seat = Number.isInteger(options.seat) ? options.seat : 0;
  const hypotheticalRiichi = Boolean(options.hypotheticalRiichi);
  const extraContext = hypotheticalRiichi ? { riichi: true } : {};
  const structural = winningTiles(concealed, melds, seat, extraContext, { structural: true });
  const legal = winningTiles(concealed, melds, seat, extraContext);
  const legalByTile = new Map(legal.map((entry) => [entry.tile, entry]));
  const river = new Set(state.game?.rivers?.[seat] || []);
  if (Number.isInteger(options.discardedTile)) river.add(options.discardedTile);
  const permanent = Boolean(
    state.game?.permanentFuriten?.[seat] || state.game?.passedRon?.[seat],
  );
  return structural.map((entry) => {
    const winning = legalByTile.get(entry.tile);
    const remaining = Number.isFinite(Number(entry.remaining))
      ? Math.max(0, Number(entry.remaining))
      : remainingTileCount(entry.tile);
    return {
      tile: entry.tile,
      remaining,
      result: winning?.result || null,
      structuralOnly: !winning,
      furiten: permanent || river.has(entry.tile),
    };
  });
}

function fanHintData() {
  if (!state.game || !state.match) return null;
  const hand = state.game.hands[0];
  const melds = state.game.melds?.[0] || [];
  const selected = state.selectedTile;
  if (selected !== null && humanDiscardPresentationReady()) {
    const hint = selectedDiscardInfo();
    if (hint) {
      const riichiStatus = hint.shapeTenpai
        ? riichiDeclarationStatus(selected)
        : { eligible: false };
      const entries = fanWaitEntries(hint.concealed, melds, {
        hypotheticalRiichi: Boolean(riichiStatus.eligible),
        discardedTile: hint.tile,
      });
      if (entries.length) {
        return {
          mode: 'preview',
          entries,
          tile: hint.tile,
          hypotheticalRiichi: Boolean(riichiStatus.eligible),
        };
      }
    }
  }
  const currentResult = currentHandResult();
  if (currentResult?.valid && passesFanThreshold(currentResult, 0, 'tsumo')) {
    const tile = Number.isInteger(state.game.drawnValue)
      ? state.game.drawnValue
      : hand.at(-1);
    return {
      mode: 'win',
      tile,
      entries: [{
        tile,
        remaining: remainingTileCount(tile),
        result: currentResult,
        structuralOnly: false,
        furiten: false,
      }],
    };
  }
  const total = hand.length + melds.length * 3;
  if (total === 13 && isTenpai(hand, melds)) {
    const entries = fanWaitEntries(hand, melds, {});
    if (entries.length) {
      return {
        mode: state.game.riichi?.[0] ? 'riichi' : 'tenpai',
        entries,
      };
    }
  }
  // A live turn holds fourteen tiles. When the drawn tile can be cut and the
  // hand stays tenpai, keep the wait sheet visible as the player decides.
  // This is also the exact discard the auto-and-tsumogiri flow would make.
  if (total === 14 && state.game.turn === 0 && state.game.drawn) {
    const drawnIndex = onlineDrawnIndex(state.game, 0);
    if (drawnIndex >= 0) {
      const drawnTile = hand[drawnIndex];
      const concealed = [...hand];
      concealed.splice(drawnIndex, 1);
      if (isTenpai(concealed, melds)) {
        const entries = fanWaitEntries(concealed, melds, {});
        if (entries.length) {
          return {
            mode: 'tenpai',
            entries,
            tile: drawnTile,
          };
        }
      }
    }
  }
  const declared = state.game.riichiWaits?.[0];
  if (state.game.riichi?.[0] && Array.isArray(declared) && declared.length) {
    const river = new Set(state.game.rivers?.[0] || []);
    return {
      mode: 'riichi',
      entries: declared.map((tile) => ({
        tile,
        remaining: remainingTileCount(tile),
        result: null,
        structuralOnly: true,
        furiten: river.has(tile) || isFuriten(0),
      })),
    };
  }
  return null;
}

function renderFanWaitCard(entry, data) {
  const flags = [];
  if (entry.furiten) flags.push('振听');
  if (entry.remaining === 0) flags.push('绝听');
  if (entry.structuralOnly) {
    flags.push(data.hypotheticalRiichi ? '立直后成役' : '形听无役');
  }
  const tone = entry.remaining === 0
    ? 'is-dead'
    : entry.furiten ? 'is-furiten' : entry.structuralOnly ? 'is-structural' : 'is-live';
  const result = entry.result;
  const yaku = result?.yaku
    ? result.yaku.slice().sort((a, b) => Number(b.han || 0) - Number(a.han || 0))
    : [];
  const scoreText = result
    ? `${Number(result.han || 0)}番 <small>${Number(result.fu || 0)}符</small>`
    : '形听';
  return `<article class="fan-wait-card ${tone}" data-wait-tile="${entry.tile}" data-fan-wait-remaining="${entry.remaining}" data-fan-wait-furiten="${entry.furiten ? 'true' : 'false'}">
    <div class="fan-wait-main">
      <span class="fan-wait-tile">
        <span class="fan-wait-tile-frame">${tileImage(entry.tile)}<b class="fan-wait-remaining" aria-label="剩余 ${entry.remaining} 张" title="剩余 ${entry.remaining} 张 · 4 张中可见 ${visibleTileBreakdown(entry.tile).total}（手牌 ${visibleTileBreakdown(entry.tile).hand}／牌河 ${visibleTileBreakdown(entry.tile).river}／副露 ${visibleTileBreakdown(entry.tile).meld}／指示牌 ${visibleTileBreakdown(entry.tile).dora}）">${entry.remaining}</b></span>
        <b class="fan-wait-name">${tileName(entry.tile)}</b>
      </span>
      <div class="fan-wait-detail">
        <div class="fan-wait-title"><strong>${scoreText}</strong></div>
        <div class="fan-hint-list">${yaku.length
          ? yaku.map((item) => `<span><b>${esc(item.name)}</b><em>${esc(item.hanText)}</em></span>`).join('')
          : `<em>${result ? '宝牌' : '当前无役'}</em>`}</div>
        ${flags.length ? `<div class="fan-wait-flags">${flags.map((flag) => `<span>${esc(flag)}</span>`).join('')}</div>` : ''}
        ${result ? `<small>宝牌 ${Number(result.dora || 0)} 番</small>` : ''}
      </div>
    </div>
  </article>`;
}

function renderFanHintPanel() {
  // Settlement owns the interaction layer. Do not even create the persistent
  // wait sheet while a round/match result is open or being inspected.
  if (state.overlay || state.game?.phase === 'result' || state.resultInspect) return '';
  // The centre recommendation already contains the selected discard and its
  // complete route. Rendering the persistent wait sheet simultaneously produces
  // a second copy of the same answer on the opposite side of the table.
  if (state.hintAdvice) return '';
  const data = fanHintData();
  if (!data?.entries?.length) return '';
  const entries = data.entries;
  const visibleTotal = entries.reduce((total, entry) => total + entry.remaining, 0);
  const title = data.mode === 'win'
    ? '当前自摸牌型'
    : data.mode === 'preview'
      ? `${data.hypotheticalRiichi ? '立直后' : '打出后'} ${tileName(data.tile)}`
      : data.mode === 'riichi' ? '立直中 · 听牌' : '听牌常驻';
  const subtitle = data.mode === 'preview'
    ? `${entries.length} 种 · 剩余 ${visibleTotal} 张`
    : `${entries.length} 种 · 剩余 ${visibleTotal} 张`;
  const collapsed = Boolean(state.fanPanelCollapsed);
  const autoWinDiscard = Boolean(state.autoWinDiscard);
  if (collapsed) {
    return `<section class="fan-hint is-collapsed" data-fan-panel data-wait-count="${entries.length}" data-fan-mode="${data.mode}">
      <button type="button" class="fan-hint-bulb-button" data-toggle-fan-panel
        aria-expanded="false" aria-label="展开听牌与番种面板，共 ${entries.length} 种">
        <span class="fan-hint-bulb-icon">${LIGHTBULB_ICON}</span>
        <b>${entries.length}</b>
      </button>
    </section>`;
  }
  return `<section class="fan-hint is-expanded ${entries.length > 1 ? 'is-multi' : ''}"
    data-fan-panel data-wait-count="${entries.length}" data-fan-mode="${data.mode}">
    <div class="fan-hint-head">
      <button type="button" class="fan-hint-bulb-button" data-toggle-fan-panel
        aria-expanded="true" aria-label="把听牌面板缩成灯泡按钮">
        <span class="fan-hint-bulb-icon">${LIGHTBULB_ICON}</span>
      </button>
      <span class="fan-hint-heading"><b>${title}</b><small>${subtitle}</small></span>
      <button type="button" class="fan-auto-toggle ${autoWinDiscard ? 'is-on' : ''}"
        data-toggle-auto-win-discard aria-pressed="${autoWinDiscard}"
        aria-label="自动摸切，当前${autoWinDiscard ? '已开启' : '已关闭'}">
        <span>自动摸切</span><b>${autoWinDiscard ? '开' : '关'}</b>
      </button>
    </div>
    <div class="fan-wait-list" data-scroll-key="fan-wait-list">${entries.map((entry) => renderFanWaitCard(entry, data)).join('')}</div>
  </section>`;
}

function riichiRiskForIndex(index) {
  if (!state.game || !Number.isInteger(index)) return null;
  const hand = state.game.hands[0];
  const tile = hand[index];
  if (!Number.isInteger(tile)) return null;
  const concealed = [...hand];
  concealed.splice(index, 1);
  const status = riichiDeclarationStatus(index);
  const entries = fanWaitEntries(concealed, state.game.melds[0], {
    hypotheticalRiichi: true,
    discardedTile: tile,
  });
  return {
    index,
    tile,
    entries,
    dead: entries.length > 0 && entries.every((entry) => entry.remaining === 0),
    furiten: entries.some((entry) => entry.furiten),
    eligible: Boolean(status.eligible),
  };
}

function renderRiichiConfirm() {
  const risk = state.riichiConfirm;
  if (!risk || !risk.eligible) return '';
  const waitText = risk.entries.length
    ? risk.entries.map((entry) => tileName(entry.tile)).join('、')
    : '无可见听牌';
  const reasons = [];
  if (risk.dead) reasons.push('所有可听牌的剩余张数都是 0（绝听）');
  if (risk.furiten) reasons.push('牌河或已放弃荣和包含所听牌（振听，只能自摸）');
  const heading = risk.dead && risk.furiten
    ? '立直后是绝听且振听'
    : risk.dead ? '立直后是绝听' : '立直后是振听';
  return `<div class="modal-backdrop riichi-confirm-backdrop" data-riichi-confirm>
    <section class="riichi-confirm-card" role="dialog" aria-modal="true" aria-labelledby="riichi-confirm-title">
      <div class="round-modal-kicker">立直二次确认</div>
      <h2 id="riichi-confirm-title">${heading}</h2>
      <p>打出 <b>${tileName(risk.tile)}</b> 后听 <b>${esc(waitText)}</b>。</p>
      <div class="riichi-confirm-waits">
        ${risk.entries.map((entry) => {
          const flags = [
            entry.remaining === 0 ? '绝听' : '',
            entry.furiten ? '振听' : '',
          ].filter(Boolean).join(' · ');
          return `<span class="riichi-confirm-wait ${entry.remaining === 0 ? 'is-dead' : ''} ${entry.furiten ? 'is-furiten' : ''}">
            <i>${tileImage(entry.tile)}<b class="fan-wait-remaining" aria-label="剩余 ${entry.remaining} 张">${entry.remaining}</b></i>
            <em>${tileName(entry.tile)}${flags ? ` · ${flags}` : ''}</em>
          </span>`;
        }).join('')}
      </div>
      <ul class="riichi-confirm-reasons">${reasons.map((reason) => `<li>${esc(reason)}</li>`).join('')}</ul>
      <div class="riichi-confirm-actions">
        <button type="button" class="btn ghost" data-cancel-riichi>取消立直</button>
        <button type="button" class="btn gold" data-confirm-riichi>仍然立直</button>
      </div>
    </section>
  </div>`;
}

function renderDecisionTimer(kind) {
  if (state.game?.decisionKind !== kind || !state.game?.decisionDeadline) return '';
  const seconds = Math.max(0, Math.ceil((state.game.decisionDeadline - onlineServerNow()) / 1000));
  return `<span class="decision-timer" data-decision-timer data-urgent="${seconds <= 5}" aria-label="剩余 ${seconds} 秒">${seconds}s</span>`;
}

function renderDecisionHud(activeSeat = activeTurnSeat()) {
  const kind = state.game?.decisionKind;
  const deadline = visibleDecisionDeadline();
  if (!kind || !deadline) return '';
  const seconds = Math.max(0, Math.ceil((deadline - onlineServerNow()) / 1000));
  // A claim countdown is only shown to the unresolved claimant. Other seats
  // keep seeing the ordinary discard countdown, including its zero hold.
  const isClaim = kind === 'claim'
    && state.game?.phase === 'claim'
    && Boolean(state.game?.pendingClaim);
  const hudKind = isClaim ? 'claim' : 'discard';
  const turnSeat = Number.isInteger(Number(activeSeat)) ? Number(activeSeat) : '';
  return `<aside class="decision-countdown${isClaim ? ' is-claim' : ''}" data-decision-hud="${hudKind}" data-turn-seat="${turnSeat}" aria-label="${isClaim ? '鸣牌决策倒计时' : '出牌决策倒计时'}">
    <b data-decision-timer data-urgent="${seconds <= 5}" aria-label="剩余 ${seconds} 秒">${seconds}s</b>
  </aside>`;
}

function roundWindName(wind) {
  return wind === 'S' ? '南' : wind === 'W' ? '西' : '东';
}

function renderCenterStickSlots(
  occupied,
  sourceSeats = [0, 1, 2, 3],
  replay = false,
  animatedSeat = null,
) {
  const sides = ['bottom', 'right', 'top', 'left'];
  return `<div class="center-riichi-slots" aria-label="立直点棒槽位">
    ${sides.map((side, visualSeat) => {
      const hasStick = Boolean(occupied?.[visualSeat]);
      const sourceSeat = Number.isInteger(sourceSeats[visualSeat])
        ? sourceSeats[visualSeat]
        : visualSeat;
      const animate = Number.isInteger(animatedSeat) && animatedSeat === sourceSeat;
      return `<span class="riichi-stick-slot slot-${side}${hasStick ? ' is-occupied' : ''}" data-riichi-slot="${visualSeat}" aria-hidden="true">
        ${hasStick ? `<span class="riichi-stick center-riichi-stick${animate ? ' replay-riichi-animating' : ''}" ${replay ? `data-replay-riichi="${sourceSeat}"` : `data-riichi-seat="${sourceSeat}"`}><i></i></span>` : '<i class="slot-groove"></i>'}
      </span>`;
    }).join('')}
  </div>`;
}

function seatWindLabel(sourceSeat, dealerSeat) {
  const source = Number(sourceSeat);
  const dealer = Number(dealerSeat);
  const index = Number.isInteger(source)
    ? (source - (Number.isInteger(dealer) ? dealer : 0) + 4) % 4
    : 0;
  return WIND_LABELS[index] || '东';
}

function renderCenterWinds(activeSeat, seatWinds, inactive) {
  const corners = [['br', 0], ['tr', 1], ['tl', 2], ['bl', 3]];
  return corners.map(([corner, visual]) => {
    const lit = !inactive && Number(activeSeat) === visual;
    return `<b class="pt-wind pt-wind-${corner}${lit ? ' is-on is-active' : ''}" data-turn-arrow="${visual}" data-seat-wind="${visual}">${seatWinds[visual] || ''}</b>`;
  }).join('');
}

function renderRoundCenter({
  activeSeat = null,
  roundWind = 'E',
  roundNumber = 1,
  dealerName = '',
  honba = 0,
  wallCount = '--',
  riichi = [false, false, false, false],
  sourceSeats = [0, 1, 2, 3],
  seatWinds = null,
  timerMarkup = '',
  replay = false,
  riichiAnimationSeat = null,
  inactive = false,
  waitingLabel = '',
}) {
  const open = false;
  const waiting = Boolean(waitingLabel);
  const centerTheme = normalizedCenterTheme(clientProfile().centerTheme);
  const attrs = replay ? 'data-replay-wall-count' : 'data-wall-count';
  const winds = Array.isArray(seatWinds) && seatWinds.length === 4
    ? seatWinds
    : sourceSeats.map((sourceSeat, visual) => seatWindLabel(
      Number.isInteger(sourceSeat) ? sourceSeat : visual,
      state.match?.dealer ?? 0,
    ));
  return `<section class="pt-center${replay ? ' is-replay' : ''}" data-table-center data-center-open="false" role="group" aria-label="桌心">
    <div class="pt-center-plate" data-plate-theme="${centerTheme}">
      <i class="pt-center-side pt-center-n"></i>
      <i class="pt-center-side pt-center-s"></i>
      <i class="pt-center-side pt-center-w"></i>
      <i class="pt-center-side pt-center-e"></i>
      <div class="pt-center-face">
        <img class="pt-center-art" src="${centerThemeAsset(centerTheme)}" alt="">
        <div class="pt-center-readout${waiting ? ' is-waiting' : ''}">
          <div class="pt-center-round"><b>${roundWindName(roundWind)}${roundNumber}局</b><small>${honba}本场</small></div>
          ${waiting
            ? `<div class="pt-center-waiting" data-preparing-center>${esc(waitingLabel)}</div>`
            : timerMarkup}
          <div class="pt-center-wall">${waiting && wallCount === '' ? '牌墙 --' : `余${wallCount}`}</div>
        </div>
        ${renderCenterWinds(activeSeat, winds, waiting || inactive)}
        ${renderCenterStickSlots(riichi, sourceSeats, replay, riichiAnimationSeat)}
      </div>
    </div>
    <div class="pt-center-info" data-center-info aria-hidden="true">
      <div class="round-pill-main">
        <b>${roundWindName(roundWind)}${roundNumber}局</b>
        <span class="round-dealer">庄 ${esc(dealerName || '未记录')}</span>
        <span>${honba}本场</span>
      </div>
      <span class="wall-count-label" ${attrs}>剩余 <b>${wallCount}</b> 张</span>
    </div>
  </section>`;
}

function renderActionRail() {
  if (!state.game) return '';
  if (state.pendingDiscard) {
    return '';
  }
  if (state.game.phase === 'claim' && state.game.pendingClaim) {
    const claim = state.game.pendingClaim;
    if (claim.responded) {
      return '';
    }
    const ron = claim.options.find((option) => option.kind === 'ron');
    const hasPon = claim.options.some((option) => option.kind === 'pon');
    const hasKan = claim.options.some((option) => option.kind === 'kan');
    const hasPonKanChoice = hasPon && hasKan;
    return `<div class="action-rail claim-actions ${claim.type === 'chankan' ? 'chankan-actions' : ''} ${hasPonKanChoice ? 'has-pon-kan-choice' : ''}" data-claim-kind="${claim.type}">
      <span class="rail-label">${claim.type === 'chankan' ? `抢杠机会 · ${tileName(claim.tile)}` : `${esc(state.room.players[claim.from].name)}打出 ${tileName(claim.tile)}`}</span>
      ${hasPonKanChoice ? '<span class="claim-choice-hint" role="note">可任选碰或杠</span>' : ''}
      ${ron ? `<div class="claim-preview">
        <b>${ron.result.han}番 ${ron.result.fu}符</b>
        <div>${ron.result.yaku.slice().sort((a, b) => Number(b.han || 0) - Number(a.han || 0)).map((item) => `<span>${esc(item.name)} <em>${esc(item.hanText)}</em></span>`).join('')}</div>
      </div>` : ''}
      ${(() => {
        const kindIndexes = new Map();
        return claim.options.map((option) => {
          const index = kindIndexes.get(option.kind) || 0;
          kindIndexes.set(option.kind, index + 1);
          return `<button class="action-btn ${option.kind === 'ron' ? 'gold' : ''}" data-claim="${option.kind}:${index}">${esc(option.label)}</button>`;
        }).join('');
      })()}
      <button class="action-btn muted-action" data-claim="pass">过</button>
    </div>`;
  }
  if (state.game.phase === 'claim') {
    return '';
  }
  if (state.match?.autoPlay?.[0]) {
    return '';
  }
  if (state.game.turn !== 0 || state.game.phase !== 'human') {
    return '';
  }
  const tsumo = currentHandResult();
  const canTsumo = tsumo?.valid && passesFanThreshold(tsumo, 0, 'tsumo');
  const selected = state.selectedTile;
  const riichiLocked = state.game.riichi[0] && state.game.drawn;
  const riichiState = selected === null
    ? { eligible: false, furiten: false }
    : riichiDeclarationStatus(selected);
  const canRiichi = riichiState.eligible;
  const kans = selfKanOptions();
  const riichiStatus = state.game.ippatsu[0] ? '立直 · 一发' : '立直';
  return `<div class="action-rail turn-actions">
    ${state.game.riichi[0] ? `<span class="riichi-status"><i></i>${riichiStatus}</span>` : ''}
    ${riichiState.furiten ? '<span class="riichi-furiten"><i></i>振听立直 · 只能自摸</span>' : ''}
    ${canTsumo ? '<button class="action-btn gold" data-action="tsumo">自摸</button>' : ''}
    ${canRiichi ? '<button class="action-btn riichi-btn" data-action="riichi" aria-label="宣言立直">立直</button>' : ''}
    ${kans.map((option, index) => `<button class="action-btn" data-action="kan" data-kan-index="${index}" data-kan-kind="${option.kind}" data-kan-tile="${option.tile}" data-kan-meld="${option.meldIndex ?? ''}" aria-label="${option.kind === 'ankan' ? '暗杠' : '加杠'}${tileName(option.tile)}">${option.kind === 'ankan' ? '暗杠' : '加杠'}·${tileName(option.tile)}</button>`).join('')}
    <button class="action-btn hint-btn" data-action="hint" aria-label="询问白川-B该打哪张牌" title="询问白川-B；提示卡直接显示白川-B给出的出牌结果">问白川-B</button>
    ${!canTsumo && !canRiichi && !riichiState.furiten && !kans.length && !riichiLocked ? '<div class="rail-idle"><b>请出牌</b><small>双击手牌</small></div>' : ''}
  </div>`;
}

function wouldBeFuritenAfterDiscard(seat, concealedAfterDiscard, melds, discardedTile) {
  return Boolean(selectedFuritenStatus(
    seat,
    concealedAfterDiscard,
    melds,
    discardedTile,
  ));
}

function riichiDeclarationStatus(selectedIndex) {
  if (!state.game || selectedIndex === null
    || state.game.melds[0].some((meld) => meld.type !== 'ankan')) {
    return { eligible: false, furiten: false, tenpai: false };
  }
  const hand = state.game.hands[0];
  const melds = state.game.melds[0];
  if (state.game.riichi[0] || hand.length + melds.length * 3 !== 14) {
    return { eligible: false, furiten: false, tenpai: false };
  }
  if (state.room.players[0].score < 1000) {
    return { eligible: false, furiten: false, tenpai: false };
  }
  const copy = [...hand];
  copy.splice(selectedIndex, 1);
  if (!isTenpai(copy, melds)) {
    return { eligible: false, furiten: false, tenpai: false };
  }
  const furitenInfo = selectedFuritenStatus(0, copy, melds, hand[selectedIndex]);
  // Furiten only disables ron. It does not make an otherwise legal tenpai
  // declaration illegal; riichi players may still win by self-draw.
  return { eligible: true, furiten: Boolean(furitenInfo), furitenInfo, tenpai: true };
}

function canDeclareRiichi(selectedIndex) {
  return riichiDeclarationStatus(selectedIndex).eligible;
}

function renderDoraPanel() {
  const kanDora = Math.max(0, state.game.doraIndicators.length - 1);
  const normalTiles = state.game.doraIndicators.map((tile, index) => {
    const isNew = state.game.doraFlash?.type === 'kan'
      && state.game.doraFlash.index === index;
    return `<span class="dora-indicator ${isNew ? 'is-new' : ''}" data-dora-kind="normal" data-dora-index="${index}">
      ${tileImage(tile)}
    </span>`;
  }).join('');
  const uraTiles = (state.game.uraIndicators || []).map((tile, index) => {
    const revealed = state.game.uraRevealed;
    return `<span class="dora-indicator ${revealed ? 'is-ura-revealed' : 'is-ura-hidden'}" data-dora-kind="ura" data-dora-index="${index}">
      ${revealed ? tileImage(tile) : tileBackImage('back-image')}
      <b>${revealed ? '里' : '?'}</b>
    </span>`;
  }).join('');
  return `<section class="dora-panel" data-ura-revealed="${Boolean(state.game.uraRevealed)}">
    <div class="dora-row">
      <span class="dora-row-label">表</span>
      <div class="dora-tiles">${normalTiles}</div>
    </div>
    <div class="dora-row ura-row">
      <span class="dora-row-label">里</span>
      <div class="dora-tiles">${uraTiles}</div>
    </div>
    <small>杠宝牌 ${kanDora}${state.game.uraRevealed ? ` · 里宝牌 ${state.game.uraIndicators.length}` : ' · 里宝待开'}</small>
  </section>`;
}

function goldenFingerStatus() {
  const game = state.game;
  const enabled = Boolean(state.room?.settings?.goldenFinger ?? game?.goldenFinger?.enabled);
  const used = Boolean(game?.goldenFinger?.used ?? game?.goldenFingerUsed?.[0]);
  // Bot seats and temporarily hosted seats have no golden finger permission.
  // The server enforces the same rule, this only keeps the control out of the
  // non-human turn flow.
  const viewerIsBot = seatUsesBotLogic(0);
  const myTurn = Boolean(game && !viewerIsBot && game.turn === 0 && game.phase === 'human');
  const available = Boolean(
    enabled
    && !viewerIsBot
    && myTurn
    && !used
    && !game?.riichi?.[0]
    && !game?.roundOutcome
    && !game?.roundClose
    && game?.goldenFinger?.available !== false,
  );
  const serverOptions = Array.isArray(game?.goldenFinger?.options)
    ? game.goldenFinger.options
    : [];
  const liveOptions = available
    ? [...new Set([
      ...serverOptions,
      ...(ONLINE_MODE ? [] : (game?.wall || [])),
    ].filter((tile) => Number.isInteger(tile) && tile >= 0 && tile < TILE_COUNT))].sort((a, b) => a - b)
    : [];
  // Freeze the wall list for as long as the picker is on screen. A poll that
  // arrives mid-selection must never reshuffle the choices under the player's
  // finger; the server still validates the final pick on confirm.
  const options = available && state.goldenFingerOpen && Array.isArray(state.goldenFingerOptions)
    ? state.goldenFingerOptions
    : liveOptions;
  return { enabled, used, available, options };
}

function renderFanHintToolButton() {
  if (!state.fanPanelCollapsed || state.overlay
    || state.game?.phase === 'result' || state.resultInspect || state.hintAdvice) {
    return '';
  }
  const data = fanHintData();
  if (!data?.entries?.length) return '';
  return `<button type="button" class="fan-hint-tool-button" data-toggle-fan-panel
    aria-expanded="false" aria-label="展开听牌与番种面板"
    title="听牌提示 · ${data.entries.length} 种">
    <span class="fan-hint-bulb-icon">${LIGHTBULB_ICON}</span>
    <b>${data.entries.length}</b>
  </button>`;
}

function renderTableTools() {
  const golden = goldenFingerStatus();
  return `<div class="table-tools">${renderFanHintToolButton()}
    <button data-table-panel="rules" title="查看完整规则" aria-label="查看完整规则"><img src="${uiArt('icon-only/icon-settings.png')}" alt=""><span>规则</span></button>
    <button data-table-panel="info" title="展开房间信息与排名" aria-label="展开房间信息与排名" aria-expanded="${state.drawer === 'info'}"><img src="${uiArt('icon-only/icon-room-info.png')}" alt=""><span>房间信息</span></button>
    <button data-table-panel="chat" title="打开房间聊天" aria-label="打开房间聊天"><img src="${uiArt('icon-only/icon-chat.png')}" alt=""><span>聊天</span></button>
    <button class="${state.soundEnabled ? '' : 'is-muted'}" data-toggle-sound title="${state.soundEnabled ? '关闭音效' : '开启音效'}" aria-label="${state.soundEnabled ? '关闭音效' : '开启音效'}" aria-pressed="${state.soundEnabled}"><img src="${uiArt('icon-only/icon-audio.png')}" alt=""><span>音效</span></button>
    ${state.match?.ended || state.overlay?.type === 'match' ? '' : `<button class="danger-text" data-leave-match title="退出当前房间" aria-label="退出当前房间"><img src="${uiArt('icon-only/act-exit-room.png')}" alt=""><span>退出</span></button>`}
    ${golden.enabled ? `<button class="golden-finger-tool ${golden.available ? '' : 'is-disabled'}" data-golden-finger title="${golden.available ? '把手牌换成牌墙中的任意一张' : golden.used ? '本巡已经使用过金手指' : '轮到自己出牌时才能使用'}" aria-label="金手指" aria-disabled="${golden.available ? 'false' : 'true'}"><b aria-hidden="true">✦</b><span>金手指</span></button>` : ''}
  </div>`;
}

function renderGoldenFingerPanel() {
  if (!state.goldenFingerOpen) return '';
  const golden = goldenFingerStatus();
  const hand = state.game?.hands?.[0] || [];
  if (!golden.available || !hand.length) return '';
  const selectedIndex = Number.isInteger(state.goldenFingerIndex) ? state.goldenFingerIndex : null;
  const selectedTile = Number.isInteger(state.goldenFingerTile) ? state.goldenFingerTile : null;
  return `<div class="golden-finger-backdrop" data-golden-finger-backdrop>
    <section class="golden-finger-panel" data-golden-finger-panel role="dialog" aria-label="金手指">
      <header>
        <div><b>✦ 金手指</b><small>每巡一次 · 只把一张手牌换成牌墙里还剩的牌</small></div>
        <button type="button" data-golden-finger-close aria-label="关闭金手指">×</button>
      </header>
      <div class="golden-finger-body">
        <div class="golden-finger-step golden-finger-hand-step">
          <h3>1 · 选择要换掉的手牌</h3>
          <div class="golden-finger-hand">
            ${hand.map((tile, index) => `<button type="button" class="golden-finger-card ${selectedIndex === index ? 'selected' : ''}" data-golden-hand-index="${index}" aria-pressed="${selectedIndex === index}">${tileImage(tile)}<span>${esc(tileName(tile))}</span></button>`).join('')}
          </div>
        </div>
        <div class="golden-finger-step golden-finger-wall-step">
          <h3>2 · 选择牌墙中要换入的牌${selectedTile ? ` · 已选 ${esc(tileName(selectedTile))}` : ''}</h3>
          <div class="golden-finger-wall" data-golden-finger-wall>
            ${golden.options.map((tile) => `<button type="button" class="golden-finger-wall-tile ${selectedTile === tile ? 'selected' : ''}" data-golden-wall-tile="${tile}" aria-pressed="${selectedTile === tile}">${tileImage(tile)}<span>${esc(tileName(tile))}</span></button>`).join('') || '<p class="golden-finger-empty">牌墙里已没有可替换的牌。</p>'}
          </div>
        </div>
      </div>
      <footer>
        <span>${selectedIndex === null ? '先选手牌' : `换掉 ${esc(tileName(hand[selectedIndex] ?? 0))}`}${selectedTile ? ` → ${esc(tileName(selectedTile))}` : ' → 再选牌墙牌'}</span>
        <button type="button" class="btn gold" data-golden-finger-confirm ${selectedIndex === null || selectedTile === null ? 'disabled' : ''}>确认替换</button>
      </footer>
    </section>
  </div>`;
}

function renderDrawer() {
  if (!state.drawer) return '';
  if (state.drawer === 'rules') {
    return `<div class="table-drawer rules-drawer">
      <div class="drawer-head"><h2>局内规则</h2><button type="button" data-close-drawer aria-label="关闭局内规则">×</button></div>
      <div class="drawer-scroll">${RULE_SECTIONS.map((section) => `<section><h3>${esc(section.title)}</h3>${section.items.map((item) => `<p>${esc(item)}</p>`).join('')}</section>`).join('')}</div>
    </div>`;
  }
  if (state.drawer === 'info') {
    const standings = state.room.players
      .map((player, seat) => ({ player, seat }))
      .sort((a, b) => Number(b.player.score) - Number(a.player.score));
    return `<div class="table-drawer info-drawer">
      <div class="drawer-head"><h2>房间信息</h2><button type="button" data-close-drawer aria-label="关闭房间信息">×</button></div>
      <div class="drawer-scroll">
        <div class="info-summary"><span>房间</span><b>${state.room.id}</b><span>场次</span><b>${roundLabel()}</b><span>番缚</span><b>${state.room.settings.fanLock ? `${state.room.settings.minHan}番起和` : '关闭'}</b></div>
        ${competitiveRulesDisabled() ? `<div class="custom-rules-rating-note is-table-note" data-non-ranked-notice><b>本局不计排位分</b><span>${esc(nonCompetitiveRuleNames().join('、'))}已开启</span></div>` : ''}
        <h3>当前排名</h3>
        <div class="score-table room-ranking" data-room-ranking>${standings.map(({ player, seat }, index) => `<div class="${index === 0 ? 'leader' : ''}" data-rank="${index + 1}"><span><em>${index + 1}</em> ${WIND_LABELS[roomWindForSeat(seat)]} ${esc(player.name)}</span><b>${Number(player.score).toLocaleString()}</b></div>`).join('')}</div>
        <h3>牌局记录</h3>
        <div class="round-log">${(currentRecord()?.rounds || []).slice(-8).reverse().map((round) => `<p><b>${esc(round.label)}</b> ${round.type === 'win' ? `${esc(round.winner)} ${round.han}番 ${esc(round.points || '')}` : `流局 · ${esc((round.tenpai || []).join('、') || '无人听牌')}`}</p>`).join('') || '<p>本局尚未结束</p>'}</div>
      </div>
    </div>`;
  }
  return `<div class="table-drawer chat-drawer">
    <div class="drawer-head"><h2>房间聊天</h2><button type="button" data-close-drawer aria-label="关闭房间聊天">×</button></div>
    <div class="chat-list" data-scroll-key="table-chat-list">${state.chat.slice(-20).map((message) => `<p>${esc(message)}</p>`).join('')}</div>
    <form class="chat-form" data-chat-form><input name="message" value="${esc(state.chatDraft)}" maxlength="120" placeholder="输入消息…" autocomplete="off"><button class="btn gold">发送</button></form>
  </div>`;
}

function renderOpeningDeal() {
  const deal = state.openingDeal;
  if (!deal || state.overlay || !state.match) return '';
  return `<div class="opening-deal-overlay" data-opening-deal
    data-opening-deal-id="${esc(deal.id)}" data-opening-deal-dealer="${deal.dealer}"
    aria-live="polite">
    <div class="opening-deal-vignette" aria-hidden="true"></div>
    <div class="opening-deal-banner">
      <small>${esc(deal.roundLabel)}</small>
      <b>配牌</b>
      <span>四家各十三张 · 庄家先摸</span>
    </div>
  </div>`;
}

function renderTablePage() {
  if (!state.game || !state.match) return renderShell();
  const hints = discardHints();
  const riichiHints = riichiDiscardHints(hints);
  const selected = state.selectedTile;
  const hand = visibleHandForSeat(0);
  const adviceIndex = state.hintAdvice
    && Number.isInteger(state.hintAdvice.index)
    && hand[state.hintAdvice.index] === state.hintAdvice.tile
    ? state.hintAdvice.index
    : -1;
  const doraTiles = doraTileValues(state.game.doraIndicators);
  const activeDrawnIndex = visibleDrawnIndexForSeat(0);
  const drawAnimatingOwnHand = Boolean(
    state.online.drawAnimationKey
    && state.online.drawAnimationSeat === 0
    && activeDrawnIndex >= 0,
  );
  const drawnIndex = drawAnimatingOwnHand
    ? activeDrawnIndex
    : state.game.drawn && !state.game.skipTsumo
      && state.game.turn === 0 && state.game.phase === 'human'
      ? activeDrawnIndex
      : -1;
  const drawAnimationKey = drawAnimatingOwnHand
    ? state.online.drawAnimationKey
    : drawnIndex >= 0 ? liveDrawAnimationKey() : '';
  const animateDrawArrival = drawAnimatingOwnHand;
  // The hand is authoritative and must be visible even before an optional
  // draw animation starts. Only the active flight may hide its target tile.
  const drawHiddenUntilArrival = animateDrawArrival;
  const riichiLockedIndex = state.game.riichi[0]
    && state.game.turn === 0
    && state.game.phase === 'human'
    && state.game.drawn
    ? riichiTsumogiriIndex(0)
    : null;
  if (!Array.isArray(state.game.dice) || state.game.dice.length !== 2) {
    state.game.dice = rollDice();
  }
  const dice = state.game.dice.map((value) => Math.min(6, Math.max(1, Number(value) || 1)));
  const centerActionSeat = state.game.phase === 'claim'
    ? (state.game.pendingClaim?.from ?? state.game.lastDiscard?.seat ?? state.game.turn)
    : state.game.turn;
  const centerInactive = !Number.isInteger(centerActionSeat)
    || ['dealing', 'between', 'result'].includes(state.game.phase);
  const phaseText = state.game.phase === 'dealing'
    ? `正在发牌 · 第 ${state.game.dealRound + 1} 巡`
    : state.game.phase === 'claim' && state.game.pendingClaim
      ? '选择鸣牌动作'
      : state.game.turn === 0
        ? '轮到你出牌'
        : `${state.room.players[state.game.turn].name} · 摸打`;
  const ownSeatPlan = seatGroupPlan(
    hand.length,
    state.game.melds[0] || [],
    activeDrawnIndex >= 0 ? activeDrawnIndex : null,
  );
  const ownHandOrder = onlineHandDisplayOrder(
    0,
    hand,
    activeDrawnIndex >= 0 ? activeDrawnIndex : -1,
  );
  const ownHandPose = state.game.phase === 'result' ? 'flat' : 'stand';
  const ownWinTile = state.game.phase === 'result'
    && state.game.roundOutcome?.type === 'win'
    && state.game.roundOutcome.winner === 0
    && Number.isInteger(Number(state.game.roundOutcome.winTile))
    ? Number(state.game.roundOutcome.winTile)
    : null;
  const ownWinIndex = ownWinTile === null ? -1 : hand.lastIndexOf(ownWinTile);
  const liveHandZone = `<div class="pt-hand-zone">
    <div class="pt-hand-row">
      ${ownHandOrder.map((index) => {
        const tile = hand[index];
        const justDrawn = index === drawnIndex;
        const isDora = doraTiles.includes(tile);
        const riichiLocked = riichiLockedIndex !== null && index !== riichiLockedIndex;
        const riichiCandidate = riichiHints.has(index);
        const hint = hints.get(index);
        const tenpaiDiscard = Boolean(hint);
        const deadWait = hint?.dead === true;
        const furitenDiscard = !deadWait && hint?.furiten === true;
        const liveTenpaiDiscard = tenpaiDiscard && !deadWait && !furitenDiscard;
        const deal = dealAnimationAttributes(0, index);
        const faceMarkerItems = [
          isDora ? '<span class="dora-marker" aria-hidden="true">宝</span>' : '',
          justDrawn ? '<span class="draw-marker" aria-hidden="true">摸</span>' : '',
          deadWait
            ? '<span class="dead-wait-marker" data-dead-wait-marker="true" aria-label="打出后绝听">绝</span>'
            : furitenDiscard
              ? '<span class="furiten-discard-marker" data-furiten-marker="true" aria-label="打出后振听">振</span>'
              : riichiCandidate
                ? '<span class="riichi-marker" data-riichi-marker="true" aria-label="打出后可立直">立</span>'
                : tenpaiDiscard
                  ? '<span class="tenpai-marker" data-tenpai-marker="true" aria-label="打出后听牌">听</span>'
                  : '',
          adviceIndex === index ? '<span class="hint-marker" aria-hidden="true">荐</span>' : '',
        ].filter(Boolean);
        const drawTargetPending = justDrawn && drawHiddenUntilArrival && !state.openingDeal;
        const faceMarkers = !drawTargetPending && faceMarkerItems.length
          ? `<span class="tile-marker-stack">${faceMarkerItems.join('')}</span>`
          : '';
        const handBody = state.openingDeal
          ? physicalStandingTile(physicalBackBody())
          : drawTargetPending
            ? ''
            : physicalStandingTile(ptFaceImage(tile), faceMarkers);
        const ownPosition = ownSeatPlan.hand[index] || { center: 0 };
        const ownPoint = seatTilePoint(ownPosition.center, 0);
        // The 3D renderer owns the tile that travels with the arm. Keep an
        // invisible animation clock here for DOM continuity and the
        // animationend fallback; drawing a second tile here makes the DOM
        // tile appear to reach the slot before the 3D hand.
        const drawFlight = justDrawn && animateDrawArrival && !state.openingDeal
          ? onlineDrawFlightClock(0, index)
          : '';
        return `<button class="pt-mount pt-hand-button ${state.openingDeal ? 'is-opening-deal' : ''} ${justDrawn && animateDrawArrival ? 'is-draw-arriving' : ''} ${tenpaiDiscard ? 'is-tenpai-discard' : ''} ${liveTenpaiDiscard ? 'is-live-tenpai-discard' : ''} ${riichiCandidate ? 'is-riichi-candidate' : ''} ${furitenDiscard ? 'is-furiten-discard' : ''} ${deadWait ? 'is-dead-wait-discard' : ''} ${selected === index ? 'is-selected' : ''} ${adviceIndex === index ? 'is-recommended' : ''} ${justDrawn ? 'is-drawn' : ''} ${isDora ? 'is-dora' : ''} ${riichiLocked ? 'is-riichi-locked' : ''} ${state.game.turn === 0 && state.game.phase === 'human' ? '' : 'is-waiting'}" ${tableTileAttributes(ownPoint, seatTileYaw(0), ownHandPose)} data-hand-index="${index}" data-hand-value="${tile}"${index === ownWinIndex ? ' data-winning-tile="true"' : ''} ${tenpaiDiscard ? 'data-tenpai-discard="true"' : ''} ${liveTenpaiDiscard ? 'data-live-tenpai-discard="true"' : ''} ${riichiCandidate ? 'data-riichi-candidate="true"' : ''} ${furitenDiscard ? 'data-furiten-discard="true"' : ''} ${deadWait ? 'data-dead-wait-discard="true"' : ''} ${adviceIndex === index ? 'data-hint-recommended="true"' : ''} ${deal} ${riichiLocked ? 'disabled aria-disabled="true"' : ''} aria-label="${state.openingDeal ? '正在配牌' : tileName(tile)}${justDrawn ? '，刚摸到' : ''}${isDora ? '，宝牌' : ''}${deadWait ? '，打出后绝听' : ''}${furitenDiscard ? '，打出后振听' : ''}${riichiCandidate ? '，弃牌后无役可立直' : ''}${tenpaiDiscard ? '，打出后听牌' : ''}${riichiLocked ? '，立直中已锁定' : ''}">
          ${handBody}
          ${drawFlight}
        </button>`;
      }).join('')}
    </div>
  </div>`;
  const bottomDenseCalls = hand.length + (state.game.melds[0] || []).length * 3 > 15;
  const handsPose = state.game.phase === 'result' ? 'flat' : 'stand';
  const tableArt = tableThemeAsset(clientProfile().tableTheme);
  return `<main class="table-page physical-table-page ${state.resultInspect ? 'is-inspecting-result' : ''}" data-table-root data-physical-pose="${handsPose}" data-ui-layout="saved-current" style="${tableLayoutStyle()};${geometryCssVariables()}${state.openingDeal ? `;--deal-elapsed:${Math.max(0, Date.now() - Number(state.openingDeal.startedAt || 0))}ms` : ''}">
    <div class="physical-stage">
      <img class="physical-bg" src="${roomTableBackground()}" alt="">
      <div class="physical-camera" data-table-camera>
        <div class="physical-orbit" data-table-orbit style="--physical-orbit-yaw:0deg">
          <div class="physical-felt"${state.openingDeal ? ' data-dealing="true"' : ''}>
            <img class="physical-table-art" src="${tableArt}" alt="">
            <div class="physical-table-world" data-physical-table>
        ${renderPlayerTileRig(
          'bottom',
          liveHandZone,
          renderMeldZone(
            0,
            'bottom',
            false,
            hand.length,
            activeDrawnIndex >= 0 ? activeDrawnIndex : null,
          ),
          bottomDenseCalls,
          hand.length,
          true,
          state.game.melds[0] || [],
          activeDrawnIndex >= 0 ? activeDrawnIndex : null,
        )}
        ${renderPlayerTileRig('right', renderSeatHand(1, 'right'), renderMeldZone(1, 'right', true, visibleHandForSeat(1).length, visibleDrawnIndexForSeat(1) >= 0 ? visibleDrawnIndexForSeat(1) : null), false, visibleHandForSeat(1).length, false, state.game.melds[1] || [], visibleDrawnIndexForSeat(1) >= 0 ? visibleDrawnIndexForSeat(1) : null)}
        ${renderPlayerTileRig('top', renderSeatHand(2, 'top'), renderMeldZone(2, 'top', true, visibleHandForSeat(2).length, visibleDrawnIndexForSeat(2) >= 0 ? visibleDrawnIndexForSeat(2) : null), false, visibleHandForSeat(2).length, false, state.game.melds[2] || [], visibleDrawnIndexForSeat(2) >= 0 ? visibleDrawnIndexForSeat(2) : null)}
        ${renderPlayerTileRig('left', renderSeatHand(3, 'left'), renderMeldZone(3, 'left', true, visibleHandForSeat(3).length, visibleDrawnIndexForSeat(3) >= 0 ? visibleDrawnIndexForSeat(3) : null), false, visibleHandForSeat(3).length, false, state.game.melds[3] || [], visibleDrawnIndexForSeat(3) >= 0 ? visibleDrawnIndexForSeat(3) : null)}
        ${renderRiver(0, 'bottom')}
        ${renderRiver(1, SEAT_CLASS[1])}
        ${renderRiver(2, SEAT_CLASS[2])}
        ${renderRiver(3, SEAT_CLASS[3])}
        ${renderRoundCenter({
          dice,
          activeSeat: centerActionSeat,
          roundWind: state.match.roundWind,
          roundNumber: state.match.roundNumber,
          dealerName: state.room.players[state.match.dealer].name,
          honba: state.match.honba,
          wallCount: state.game.wall.length,
          riichi: state.game.riichi,
          riichiAnimationSeat: state.online.discardAnimation?.riichi
            && Number.isInteger(state.online.discardAnimation.seat)
            ? state.online.discardAnimation.seat
            : null,
          timerMarkup: renderDecisionHud(centerActionSeat),
          inactive: centerInactive,
        })}
            </div>
          </div>
        </div>
      </div>
    </div>
    <div class="table-ui-layer" data-table-ui-layer>
      ${renderOpeningDeal()}
      <div class="table-scene-hud">
        <div class="table-identity"><b>雀牌传说</b><span>房间 ${state.room.id}</span></div>
        <div class="pt-hand-hint table-status-hint ${state.hintAdvice && selected !== null && adviceIndex === selected ? 'has-discard-advice' : ''}" aria-live="polite">${renderFuritenNotice()}${handHintMarkup()}</div>
        ${state.match?.autoPlay?.[0] ? `<div class="autoplay-banner" role="status" aria-live="polite">
          <div class="autoplay-banner-inner">
          <span class="autoplay-banner-icon" aria-hidden="true">AI</span>
          <span class="autoplay-banner-copy"><b>临时托管中</b><small>机器人正在继续对局</small></span>
          <button type="button" class="autoplay-cancel" data-cancel-autoplay>取消托管</button>
        </div>
        </div>` : ''}
        ${playerAvatar(state.room.players[0], 0)}
        ${playerAvatar(state.room.players[1], 1)}
        ${playerAvatar(state.room.players[2], 2)}
        ${playerAvatar(state.room.players[3], 3)}
        ${renderDoraPanel()}
        ${renderFanHintPanel()}
        ${renderActionRail()}
      </div>
      ${renderTableTools()}
    </div>
    ${renderResultInspect()}
    ${renderCallAnnouncement()}
    ${renderDrawer()}
    ${renderTableModal()}
    ${renderRiichiConfirm()}
    ${renderGoldenFingerPanel()}
    ${renderOverlay()}
  </main>`;
}

const WIN_LIMIT_TIERS = {
  normal: {
    label: '和牌',
    english: 'WIN',
    detail: '低于满贯',
  },
  mangan: {
    label: '满贯',
    english: 'MANGAN',
    detail: '5番以上 · 4番40符 · 3番70符',
  },
  haneman: {
    label: '跳满',
    english: 'HANEMAN',
    detail: '6–7番',
  },
  baiman: {
    label: '倍满',
    english: 'BAIMAN',
    detail: '8–10番',
  },
  sanbaiman: {
    label: '三倍满',
    english: 'SANBAIMAN',
    detail: '11–12番',
  },
  yakuman: {
    label: '役满',
    english: 'YAKUMAN',
    detail: '13番以上',
  },
};

function winLimitEffect(result) {
  const han = Math.max(0, Number(result?.han) || 0);
  const fu = Math.max(0, Number(result?.fu) || 0);
  let key = 'normal';
  if (han >= 13) key = 'yakuman';
  else if (han >= 11) key = 'sanbaiman';
  else if (han >= 8) key = 'baiman';
  else if (han >= 6) key = 'haneman';
  else if (han >= 5 || (han === 4 && fu >= 40) || (han === 3 && fu >= 70)) key = 'mangan';
  const tier = WIN_LIMIT_TIERS[key];
  if (key !== 'yakuman') return { key, ...tier };
  const multiplier = Math.max(1, Math.floor(han / 13));
  const label = multiplier === 1
    ? '役满'
    : multiplier === 2 ? '双倍役满' : multiplier === 3 ? '三倍役满' : `${multiplier}倍役满`;
  return {
    key,
    ...tier,
    label,
    detail: multiplier === 1 ? '13番以上' : `${multiplier * 13}番以上`,
    multiplier,
  };
}

function renderLimitEffect(info) {
  if (!info) return '';
  const sparkCount = info.key === 'normal' ? 14 : 32;
  const sparks = Array.from({ length: sparkCount }, (_, index) => {
    const angle = Math.round(index * 360 / sparkCount);
    const delay = (index % 11) * 0.035;
    const distance = 120 + (index % 8) * 24;
    return `<i style="--angle:${angle}deg;--delay:${delay.toFixed(3)}s;--distance:-${distance}px"></i>`;
  }).join('');
  return `<div class="limit-celebration" data-limit-effect="${info.key}" aria-hidden="true">
    <div class="limit-streaks"><span></span><span></span><span></span><span></span></div>
    <div class="limit-particles">${sparks}</div>
    <div class="limit-seal"><small>${esc(info.english)}</small><strong>${esc(info.label)}</strong><span>${esc(info.detail)}</span></div>
  </div>`;
}

function renderResultDoraReveal(outcome) {
  if (!outcome.uraRevealed || !outcome.uraReveal) return '';
  const normal = outcome.uraReveal.normalIndicators || [];
  const ura = outcome.uraReveal.uraIndicators || [];
  const pairs = normal.map((normalTile, index) => {
    const uraTile = ura[index];
    return `<div class="result-dora-pair" style="--dora-index:${index}">
      <span class="result-dora-tile normal-tile">${tileImage(normalTile)}</span>
      <i aria-hidden="true">→</i>
      <span class="result-dora-tile ura-tile">
        <span class="ura-flipper">
          <span class="ura-face ura-back">${tileBackImage('back-image')}</span>
          <span class="ura-face ura-front">${Number.isInteger(uraTile) ? tileImage(uraTile) : tileBackImage('back-image')}</span>
        </span>
      </span>
    </div>`;
  }).join('');
  return `<section class="result-dora-reveal" data-ura-revealed="true" data-ura-animating="false" data-reveal-token="${esc(outcome.uraReveal.token)}">
    <div class="result-dora-head">
      <span>立直和牌 · 翻开里宝牌</span>
      <b>里宝牌 ${outcome.uraReveal.dora || 0} 番</b>
    </div>
    <div class="result-dora-pairs">${pairs}</div>
  </section>`;
}

function renderDrawScoreFlow(outcome) {
  const before = Array.isArray(outcome.scoreBefore) ? outcome.scoreBefore : [];
  const after = Array.isArray(outcome.scoreAfter) ? outcome.scoreAfter : [];
  const transfers = Array.isArray(outcome.transfers) ? outcome.transfers : [];
  const rows = state.room.players.map((player, seat) => {
    const start = Number.isFinite(Number(before[seat]))
      ? Number(before[seat])
      : Number(player.score);
    const end = Number.isFinite(Number(after[seat]))
      ? Number(after[seat])
      : Number(player.score);
    const delta = end - start;
    const tenpai = Boolean(outcome.tenpai?.[seat]);
    return `<li class="${delta > 0 ? 'receiver' : delta < 0 ? 'payer' : 'neutral'}" data-draw-score-seat="${seat}" data-draw-tenpai="${tenpai}">
      <span class="score-flow-avatar"><img src="${avatarAsset(player.avatar, SEAT_AVATAR[seat])}" alt=""></span>
      <span class="score-flow-player"><b>${esc(player.name)}</b>
        <small>${WIND_LABELS[roomWindForSeat(seat)]}家 · ${tenpai ? '听牌' : '未听'} · ${start.toLocaleString()} → ${end.toLocaleString()}点</small>
      </span>
      <em>${delta > 0 ? '+' : ''}${delta.toLocaleString()}</em>
    </li>`;
  }).join('');
  const pairs = transfers.map((entry) => `<span class="draw-transfer-pair">
    <b>${esc(state.room.players[entry.from]?.name || `玩家${entry.from + 1}`)}</b>
    <i aria-hidden="true">→</i>
    <b>${esc(state.room.players[entry.to]?.name || `玩家${entry.to + 1}`)}</b>
    <em>${Number(entry.amount).toLocaleString()}点</em>
  </span>`).join('');
  const total = transfers.reduce((sum, entry) => sum + Number(entry.amount || 0), 0);
  const sticks = Number(outcome.sticksInPot || 0);
  return `<section class="score-flow draw-score-flow" aria-label="流局点数流动">
    <header class="draw-score-head">
      <span>${outcome.reason === 'four-kan' ? '四杠流局' : '荒牌流局'} · 点数流动</span>
      <b>${total > 0 ? `支付合计 ${total.toLocaleString()}点` : '本局无点数支付'}</b>
    </header>
    <ul class="draw-score-rows">${rows}</ul>
    ${pairs ? `<div class="draw-transfer-list" aria-label="逐笔支付">
      <span class="draw-transfer-caption">逐笔支付明细</span>${pairs}
    </div>` : ''}
    <p class="draw-sticks-note">${sticks
      ? `供托 ${sticks} 枚 · ${(sticks * 1000).toLocaleString()} 点继续留在桌上，由下一局和牌者取得。`
      : '桌上没有剩余供托。'}</p>
  </section>`;
}

function renderScoreFlow(outcome) {
  if (outcome?.type === 'draw') return renderDrawScoreFlow(outcome);
  const transfers = outcome.transfers || [];
  if (!transfers.length) return '';
  const payers = [...new Set(transfers.map((entry) => entry.from))];
  const received = transfers.reduce((sum, entry) => sum + entry.amount, 0);
  const playerLine = (seat, amount, label) => {
    const player = state.room.players[seat];
    return `<li class="${amount < 0 ? 'payer' : 'receiver'}" data-score-seat="${seat}">
      <span class="score-flow-avatar"><img src="${avatarAsset(player.avatar, SEAT_AVATAR[seat])}" alt=""></span>
      <span class="score-flow-player"><b>${esc(player.name)}</b><small>${WIND_LABELS[roomWindForSeat(seat)]}家 · ${esc(label)} · ${Number(player.score).toLocaleString()}点</small></span>
      <em>${amount > 0 ? '+' : ''}${amount.toLocaleString()}</em>
    </li>`;
  };
  const payerRows = payers.map((seat) => {
    const amount = transfers
      .filter((entry) => entry.from === seat)
      .reduce((sum, entry) => sum + entry.amount, 0);
    return playerLine(seat, -amount, outcome.winType === 'ron' ? '放铳' : '支付');
  }).join('');
  return `<section class="score-flow" aria-label="点数流向">
    <div class="score-flow-side payers-side">
      <header><span>支付方</span><b>-${payers.reduce((sum, seat) => sum + transfers
        .filter((entry) => entry.from === seat)
        .reduce((part, entry) => part + entry.amount, 0), 0).toLocaleString()}</b></header>
      <ul>${payerRows}</ul>
    </div>
    <div class="score-flow-arrow" aria-hidden="true"><i></i><span>点数流向</span></div>
    <div class="score-flow-side receivers-side">
      <header><span>收取方</span><b>+${received.toLocaleString()}</b></header>
      <ul>${playerLine(outcome.winner, received, '和牌')}</ul>
    </div>
  </section>`;
}

function renderResultCloseStatus() {
  const closeState = state.game?.roundClose;
  if (!closeState) return '';
  const closedCount = closeState.seats.filter(Boolean).length;
  const seconds = Math.max(0, Math.ceil((closeState.deadline - onlineServerNow()) / 1000));
  return `<div class="result-close-status" data-result-close-status>
    <div class="result-close-heading">
      <span>四家确认</span>
      <b><span data-result-closed-count>${closedCount}/4</span> 已关闭</b>
    </div>
    <div class="result-close-seats" aria-label="玩家关闭状态">
      ${state.room.players.map((player, seat) => `<span class="result-close-seat ${closeState.seats[seat] ? 'closed' : ''}" data-result-close-seat="${seat}">
        <i>${WIND_LABELS[roomWindForSeat(seat)]}</i>${esc(player.name)}
      </span>`).join('')}
    </div>
    <span class="result-close-timer" data-result-close-timer>${seconds}s 后自动关闭</span>
  </div>`;
}

function renderMatchCloseStatus() {
  const closeState = state.overlay?.matchClose;
  if (!closeState?.seats?.length || state.overlay?.autoDestroyAt) return '';
  const closedCount = closeState.seats.filter(Boolean).length;
  const seconds = Math.max(0, Math.ceil((Number(closeState.deadline || 0) - onlineServerNow()) / 1000));
  return `<div class="result-close-status" data-match-close-status>
    <div class="result-close-heading">
      <span>返场确认</span>
      <b><span data-match-closed-count>${closedCount}/4</span> 已确认</b>
    </div>
    <div class="result-close-seats" aria-label="玩家返场确认状态">
      ${state.room.players.map((player, seat) => `<span class="result-close-seat ${closeState.seats[seat] ? 'closed' : ''}" data-match-close-seat="${seat}">
        <i>${WIND_LABELS[roomWindForSeat(seat)]}</i>${esc(player.name)}
      </span>`).join('')}
    </div>
    <span class="result-close-timer" data-match-close-timer>${closeState.autoClosed
      ? '等待时间已到，正在返回房间'
      : `${seconds}s 后自动返回房间准备`}</span>
  </div>`;
}

function renderInspectButton() {
  if (!state.game) return '';
  return `<button class="btn ghost inspect-hands-btn" data-inspect-hands
    aria-label="查看四家手牌">查看四家手牌</button>`;
}

function enterResultInspect(seat = 0) {
  if (!state.game || !state.overlay) return;
  if (state.overlay.type !== 'round' && state.overlay.type !== 'match') return;
  state.resultInspect = {
    seat: Number.isInteger(seat) ? Math.max(0, Math.min(3, seat)) : 0,
  };
  render();
}

function exitResultInspect() {
  if (!state.resultInspect) return;
  state.resultInspect = null;
  render();
}

function renderResultInspect() {
  if (!state.resultInspect || !state.game || !state.overlay) return '';
  const focused = Number.isInteger(state.resultInspect.seat)
    ? Math.max(0, Math.min(3, state.resultInspect.seat))
    : 0;
  const rows = state.room.players.map((player, seat) => {
    const hand = [...visibleHandForSeat(seat)].sort((left, right) => left - right);
    const melds = state.game.melds?.[seat] || [];
    const concealedTiles = hand
      .map((tile) => `<i class="inspect-tile">${tileImage(tile)}</i>`)
      .join('');
    const meldMarkup = melds.map((meld, meldIndex) => {
      const type = String(meld.type || 'meld');
      const typeLabel = ({
        chi: '吃', pon: '碰', kan: '杠', ankan: '暗杠', kakan: '加杠',
      })[type] || '副露';
      const tiles = (meld.tiles || [])
        .map((tile) => `<i class="inspect-tile inspect-meld-tile">${tileImage(tile)}</i>`)
        .join('');
      return `<span class="inspect-meld-group ${esc(type)}"
        data-inspect-meld="${seat}-${meldIndex}" data-inspect-meld-type="${esc(type)}"
        aria-label="${typeLabel} ${(meld.tiles || []).map(tileName).join('、')}">
        <small>${typeLabel}</small>${tiles}
      </span>`;
    }).join('');
    const meldTileCount = melds.reduce((total, meld) => total + (meld.tiles?.length || 0), 0);
    const tileCount = hand.length + meldTileCount;
    return `<button type="button" class="inspect-hand-row ${seat === focused ? 'is-focus' : ''}"
      data-inspect-seat="${seat}" data-inspect-tile-count="${tileCount}"
      aria-label="${esc(player.name)} 的手牌 ${hand.length} 张，${melds.length} 组副露">
      <span class="inspect-hand-name"><i>${WIND_LABELS[roomWindForSeat(seat)]}</i>${esc(player.name)}</span>
      <span class="inspect-hand-tiles">
        ${concealedTiles || '<em>无门清牌</em>'}
        ${melds.length ? `<span class="inspect-meld-section" data-inspect-melds="${seat}">
          <em>副露</em>${meldMarkup}
        </span>` : ''}
      </span>
      <b>${hand.length}张${melds.length ? ` · ${melds.length}副露` : ''}</b>
    </button>`;
  }).join('');
  return `<section class="result-inspect" data-result-inspect aria-label="四家手牌">
    <div class="result-inspect-head">
      <div><b>查看四家完整牌型</b><span>门清牌与全部副露同列展示 · 结算倒计时仍在继续</span></div>
      <button type="button" class="btn gold small" data-exit-inspect>回到结算</button>
    </div>
    <div class="result-inspect-list">${rows}</div>
  </section>`;
}

function renderAutoplayResumeButton() {
  if (!state.match?.autoPlay?.[0]) return '';
  return '<button class="btn ghost result-resume" data-cancel-autoplay>取消托管</button>';
}

function renderMatchRatingChanges() {
  const changes = Array.isArray(state.overlay?.ratingChanges)
    ? state.overlay.ratingChanges.slice().sort((left, right) => left.rank - right.rank)
    : [];
  const nonRankedRules = Array.isArray(state.overlay?.nonCompetitiveRules)
    ? state.overlay.nonCompetitiveRules
    : nonCompetitiveRuleNames();
  if (state.overlay?.nonRanked || nonRankedRules.length) {
    return `<section class="match-rating-changes is-non-ranked" data-non-ranked-notice>
      <div class="match-rating-head"><b>娱乐局 · 不计排位与胜率</b><small>${esc(nonRankedRules.join('、') || '自定义规则')}已开启；本局不写入段位分、历史最大番与役满收藏</small></div>
    </section>`;
  }
  if (!changes.length) return '';
  return `<section class="match-rating-changes" data-match-rating>
    <div class="match-rating-head"><b>段位分变化</b><small>同分合并名次分后平分 + 点数差；无保护</small></div>
    <div class="match-rating-list">
      ${changes.map((change) => {
        const player = state.room.players[change.seat];
        const delta = Number(change.delta) || 0;
        const tone = change.isBot ? 'is-bot' : delta > 0 ? 'is-up' : delta < 0 ? 'is-down' : 'is-flat';
        const after = Number.isFinite(Number(change.rankScore)) ? Number(change.rankScore) : null;
        const rankTone = rankToneClass({ rankColor: change.rankColor });
        return `<div class="match-rating-row ${tone}" data-rating-seat="${change.seat}" data-rating-delta="${delta}">
          <span class="match-rating-place">${change.rank}位</span>
          <img src="${avatarAsset(player?.avatar, SEAT_AVATAR[change.seat])}" alt="">
          <span class="match-rating-copy">
            <b>${esc(player?.name || '玩家')}</b>
            <small class="${rankTone}">${change.isBot
              ? '人机 · 不计段位分'
              : `${rankBadgeMarkup(change.rankName || '排位段位分', 'xs')}${after === null ? '' : ` · ${after.toLocaleString()}`}`}</small>
          </span>
          <b class="match-rating-delta">${change.isBot ? '—' : `${delta >= 0 ? '+' : ''}${delta}`}</b>
        </div>`;
      }).join('')}
    </div>
  </section>`;
}

function renderTableModal() {
  if (!state.overlay) return '';
  // The yaku / dora / limit announcer is a non-blocking strip that keeps the
  // table visible while the hand is read out. It is not a second settlement:
  // hold the round sheet until the voice sequence has finished, otherwise the
  // settlement backdrop and the announcer are both mounted at once.
  if (state.winAnnouncement) return '';
  // Only the round and match sheets belong to the table modal slot. Profile
  // and other dialogs are owned by renderOverlay(); returning them here as
  // well produced two identical backdrops and two copies of the same dialog.
  if (state.overlay.type !== 'round' && state.overlay.type !== 'match') return '';
  // Long-pressing the settlement control hides this sheet so the table (with
  // every seat's now-public hand) can be studied. The round/room timers keep
  // running on the server, and state.resultInspect is cleared on the next
  // authoritative transition.
  if (state.resultInspect
    && (state.overlay.type === 'round' || state.overlay.type === 'match')) {
    return '';
  }
  if (state.overlay.type === 'round') {
    const outcome = state.overlay.outcome;
    const agariYame = shouldAgariYame(outcome);
    const finalRound = willFinishOnContinue(outcome);
    const roundWindLabel = state.match?.roundWind === 'E' ? '东' : state.match?.roundWind === 'S' ? '南' : '西';
    if (outcome.type === 'win') {
      const result = outcome.result;
      const yaku = result.yaku.slice().sort((a, b) => Number(b.han || 0) - Number(a.han || 0));
      const limit = winLimitEffect(result);
      const normalDora = new Set(doraTileValues(state.game?.doraIndicators || []));
      const uraDora = outcome.uraRevealed
        ? new Set(doraTileValues(state.game?.uraIndicators || []))
        : new Set();
      const effectClass = !limit
        ? ''
        : limit.key === 'normal'
          ? ' normal-win-backdrop limit-normal'
          : ` limit-win-backdrop limit-${limit.key}`;
      return `<div class="modal-backdrop${effectClass}"${limit ? ` data-limit-tier="${limit.key}"` : ''}>
        ${renderLimitEffect(limit)}
        <section class="round-modal${limit ? ' limit-win-modal' : ''}" data-final-round="${finalRound}">
          <div class="round-modal-body" tabindex="0" role="region" aria-label="本局结算详情" data-settlement-scroll>
            <div class="round-modal-kicker">${outcome.winType === 'tsumo' ? '自摸和牌' : '荣和'}</div>
            ${limit ? `<div class="limit-tier-badge">
              <small>${esc(limit.english)}</small>
              <strong>${esc(limit.label)}</strong>
              <span>${esc(limit.detail)}</span>
            </div>` : ''}
            <h2>${esc(state.room.players[outcome.winner].name)}</h2>
            ${renderResultDoraReveal(outcome)}
            <div class="round-hand">${visibleHandForSeat(outcome.winner).map((tile) => renderResultTile(tile, normalDora, uraDora)).join('')}</div>
            ${state.game.melds[outcome.winner].length ? `<div class="round-melds">${state.game.melds[outcome.winner].map((meld) => renderResultMeld(meld, normalDora, uraDora)).join('')}</div>` : ''}
            <div class="round-yaku">${yaku.map((item) => `<span><b>${esc(item.name)}</b><em>${esc(item.hanText)}</em></span>`).join('')}</div>
            <div class="round-total"><b>${result.han}番 ${result.fu}符</b><span>${outcome.payment.text}</span></div>
            ${renderScoreFlow(outcome)}
            <p>表宝牌 ${result.dora || 0} 番 · 里宝牌 ${result.uraDora || 0} 番 · ${agariYame
              ? `${roundWindLabel}四局和牌即止成立：庄家取得一位且达到 30000 点，房间立即结算。`
              : finalRound ? `${roundWindLabel}四局结束，本房间按当前点数结算。`
                : outcome.dealerKeeps ? '庄家和牌，自动连庄并增加本场数。' : '闲家和牌，轮庄并清空本场数。'}</p>
            <div class="settlement-scroll-hint">上下滑动查看完整结算</div>
          </div>
          <div class="round-modal-actions">
            ${renderResultCloseStatus()}
            ${renderAutoplayResumeButton()}
            ${renderInspectButton()}
            <button class="btn ghost settlement-scroll-btn" data-scroll-settlement="page">翻页查看更多 ↓</button>
            <button class="btn gold large" data-continue-round ${state.game.roundClose?.seats?.[0] || onlineServerNow() < state.game.roundClose?.inputUnlockAt ? 'disabled' : ''}>${state.game.roundClose?.seats?.[0]
              ? `等待其他玩家 · ${state.game.roundClose.seats.filter(Boolean).length}/4`
              : finalRound ? '结算房间' : '继续'}</button>
          </div>
        </section>
      </div>`;
    }
    return `<div class="modal-backdrop">
      <section class="round-modal" data-final-round="${finalRound}">
        <div class="round-modal-body" tabindex="0" role="region" aria-label="本局结算详情" data-settlement-scroll>
          <div class="round-modal-kicker">${finalRound
            ? `${roundWindLabel}四局结束`
            : outcome.reason === 'four-kan' ? '四杠流局' : '荒牌流局'}</div>
          <h2>${finalRound
            ? `${roundWindLabel}四局结束 · 房间结算`
            : outcome.reason === 'four-kan'
              ? '多人四杠 · 庄家连庄'
              : outcome.dealerKeeps ? '庄家听牌 · 连庄' : '庄家未听牌 · 轮庄'}</h2>
          ${finalRound
            ? `<p>${roundWindLabel}四局庄家未听牌，发生轮庄，本房间按当前点数结算。</p>`
            : outcome.reason === 'four-kan' ? '<p>四杠流局不进行听牌点数结算；庄家保留庄位，本场数递增。</p>' : ''}
          ${renderScoreFlow(outcome)}
          <p>听牌：${outcome.tenpai.map((value, seat) => value ? state.room.players[seat].name : null).filter(Boolean).join('、') || '无人听牌'}</p>
          <div class="settlement-scroll-hint">上下滑动查看完整结算</div>
        </div>
        <div class="round-modal-actions">
          ${renderResultCloseStatus()}
            ${renderAutoplayResumeButton()}
          ${renderInspectButton()}
          <button class="btn ghost settlement-scroll-btn" data-scroll-settlement="page">翻页查看更多 ↓</button>
          <button class="btn gold large" data-continue-round ${state.game.roundClose?.seats?.[0] || onlineServerNow() < state.game.roundClose?.inputUnlockAt ? 'disabled' : ''}>${state.game.roundClose?.seats?.[0]
            ? `等待其他玩家 · ${state.game.roundClose.seats.filter(Boolean).length}/4`
            : finalRound ? '结算房间' : '继续'}</button>
        </div>
      </section>
    </div>`;
  }
  if (state.overlay.type === 'match') {
    const matchClose = state.overlay.matchClose;
    const matchConfirmed = Boolean(matchClose?.seats?.[0]);
    const matchClosedCount = (matchClose?.seats || []).filter(Boolean).length;
    const ratingBySeat = new Map(
      (Array.isArray(state.overlay.ratingChanges) ? state.overlay.ratingChanges : [])
        .map((change) => [Number(change.seat), change]),
    );
    const nonRankedMatch = Boolean(
      state.overlay.nonRanked
      || (Array.isArray(state.overlay.nonCompetitiveRules)
        && state.overlay.nonCompetitiveRules.length),
    );
    return `<div class="modal-backdrop">
      <section class="match-modal">
        <div class="match-modal-body" tabindex="0" role="region" aria-label="房间最终结算详情" data-settlement-scroll>
          <div class="round-modal-kicker">房间结束</div>
          <h2>${state.overlay.winners.map(esc).join(' · ')} 获胜</h2>
          <div class="final-ranking">
            ${state.overlay.ranking.map((entry) => {
              const rating = ratingBySeat.get(Number(entry.seat));
              const delta = Number(rating?.delta);
              const deltaTone = rating?.isBot
                ? 'is-bot'
                : Number.isFinite(delta) && delta > 0 ? 'is-up' : Number.isFinite(delta) && delta < 0 ? 'is-down' : 'is-flat';
              const deltaText = rating?.isBot
                ? '—'
                : nonRankedMatch ? '不计'
                : Number.isFinite(delta) ? `${delta >= 0 ? '+' : ''}${delta}` : '—';
              return `<div class="${entry.rank === 1 ? 'winner' : ''}" data-rank="${entry.rank}">
              <span aria-hidden="true"></span>
              <img src="${avatarAsset(state.room.players[entry.seat]?.avatar, SEAT_AVATAR[entry.seat])}" alt="">
              <b>${esc(state.room.players[entry.seat].name)}</b>
              <em>${entry.score.toLocaleString()}</em>
              <span class="final-rating-delta ${deltaTone}" title="段位分变化">${deltaText}</span>
            </div>`;
            }).join('')}
          </div>
          ${renderMatchRatingChanges()}
          ${state.overlay.awardedSticks
            ? `<p data-final-sticks>场终供托：${state.overlay.awardedSticks} 枚归 ${esc(state.room.players[state.overlay.stickReceiver]?.name || '一位')}，合计 ${(state.overlay.awardedSticks * 1000).toLocaleString()} 点。</p>`
            : ''}
          <p>同分并列第一；中途退出不计入胜率。</p>
          <div class="settlement-scroll-hint">上下滑动查看完整结算</div>
        </div>
        <div class="match-modal-actions">
          ${renderMatchCloseStatus()}
          ${renderInspectButton()}
          <button class="btn ghost settlement-scroll-btn" data-scroll-settlement="page">翻页查看更多 ↓</button>
          ${state.overlay.autoDestroyAt || state.room?.autoDestroyAt
            ? '<div class="auto-room-close" data-auto-room-close>全机器人房间结算后会自动销毁。</div>'
            : `<div class="auto-room-return" data-room-auto-return>
                <b><span data-auto-return-seconds>--</span>s 后自动返回房间准备</b>
                <small>四家确认或倒计时结束后返回准备，再次准备后开始下一场。</small>
              </div>
              <button class="btn gold large" data-continue-room ${matchConfirmed || matchClose?.autoClosed ? 'disabled' : ''}>${matchConfirmed
                ? `等待其他玩家 · ${matchClosedCount}/4`
                : '确认返回房间准备'}</button>`}
          ${state.match?.autoPlay?.[0] ? '<button class="btn ghost" data-cancel-autoplay>\u53d6\u6d88\u6258\u7ba1\u5e76\u8fd4\u56de\u724c\u684c</button>' : ''}
        </div>
      </section>
    </div>`;
  }
  return '';
}

function dismissOverlayFromClick(event) {
  const dismissControl = event.target.closest('[data-overlay-dismiss]');
  const backdropClick = event.target.matches('[data-overlay-backdrop]');
  if (!dismissControl && !backdropClick) return false;
  const pendingOverlay = state.online.pendingServerOverlay;
  state.online.pendingServerOverlay = null;
  state.overlay = pendingOverlay || null;
  render();
  return true;
}

function toggleCenterInfo(event) {
  const center = event.target.closest('[data-table-center]');
  if (!center) return false;
  event.preventDefault();
  event.stopPropagation();
  // The centre is a read-only table object. Consume the click so it cannot
  // open the retired info sheet, replay an animation, or fall through to a
  // hand/river interaction.
  state.centerInfoOpen = false;
  return true;
}

function applyLocalGoldenFinger(index, tile) {
  const game = state.game;
  if (!state.room?.settings?.goldenFinger || !game) return;
  if (seatUsesBotLogic(0)) {
    showToast('机器人座位不能使用金手指。');
    return;
  }
  if (!(game.turn === 0 && game.phase === 'human')) {
    showToast('只有轮到自己出牌时才能使用金手指。');
    return;
  }
  const hand = game.hands?.[0];
  if (!Array.isArray(hand) || !Number.isInteger(index) || index < 0 || index >= hand.length) {
    showToast('请选择一张自己的手牌。');
    return;
  }
  const wallIndex = (game.wall || []).findIndex((entry) => entry === tile);
  if (wallIndex < 0) {
    showToast('牌墙里已经没有这张牌。');
    return;
  }
  if (game.goldenFingerUsed?.[0]) {
    showToast('本巡已经使用过金手指，下一巡才能再次使用。');
    return;
  }
  const previous = hand[index];
  const drawnIndex = onlineDrawnIndex(game, 0);
  hand[index] = tile;
  game.hands[0] = sortTiles(hand);
  game.wall[wallIndex] = previous;
  if (drawnIndex === index) game.drawnValue = tile;
  if (game.drawn && Number.isInteger(game.drawnValue)) {
    game.drawnIndex = game.hands[0].lastIndexOf(game.drawnValue);
  }
  game.goldenFingerUsed ||= [false, false, false, false];
  game.goldenFingerUsed[0] = true;
  // The hand was re-sorted, so every cached index is stale now. Clearing them
  // prevents a later click from discarding or declaring riichi on a tile the
  // player never selected.
  state.selectedTile = null;
  state.lastHandTap = null;
  state.hintAdvice = null;
  recordEvent('金手指', `你把${tileName(previous)}换成${tileName(tile)}`);
  showToast(`金手指：${tileName(previous)} → ${tileName(tile)}`);
  render();
}

function submitGoldenFinger() {
  const index = Number(state.goldenFingerIndex);
  const tile = Number(state.goldenFingerTile);
  if (!Number.isInteger(index) || !Number.isInteger(tile)) {
    showToast('请先选择手牌和牌墙里的牌。');
    return;
  }
  state.goldenFingerOpen = false;
  state.goldenFingerIndex = null;
  state.goldenFingerTile = null;
  state.goldenFingerOptions = null;
  if (ONLINE_MODE) {
    onlineMutate('action', { type: 'golden-finger', index, tile });
    return;
  }
  applyLocalGoldenFinger(index, tile);
}

function bindTable() {
  document.onfocusout = (event) => {
    if (event.target.matches('[data-chat-form] input[name="message"]')
      && chatRenderDeferred) {
      chatRenderDeferred = false;
      setTimeout(() => {
        if (!document.activeElement?.matches?.('[data-chat-form] input[name="message"]')) render();
      }, 0);
    }
  };
  document.oninput = (event) => {
    if (event.target.matches('[data-chat-form] input[name="message"]')) {
      state.chatDraft = event.target.value;
    }
  };
  document.onclick = (event) => {
    if (toggleCenterInfo(event)) return;
    if (state.drawer
      && state.page === 'table'
      && !event.target.closest('.table-drawer')
      && !event.target.closest('[data-table-panel]')) {
      state.drawer = null;
      render();
      return;
    }
    const expandedFanPanel = document.querySelector('.fan-hint.is-expanded');
    if (expandedFanPanel && !event.target.closest('.fan-hint')) {
      // A click outside the wait sheet is both a dismissal and a normal page
      // interaction. Set the collapsed state immediately and let the target
      // handler (tile, action button, blank table) render the closed panel.
      state.fanPanelCollapsed = true;
      queueMicrotask(() => {
        if (state.page === 'table' && !state.replay
          && state.fanPanelCollapsed
          && document.querySelector('.fan-hint.is-expanded')) {
          render();
        }
      });
    }
    const leaderboardProfile = event.target.closest('[data-leaderboard-profile]');
    if (leaderboardProfile) {
      showLeaderboardProfile(leaderboardProfile.dataset.leaderboardProfile);
      return;
    }
    if (state.resultInspect) {
      if (event.target.closest('[data-exit-inspect]')) {
        exitResultInspect();
        return;
      }
      const inspectedSeat = event.target.closest('[data-inspect-seat]');
      if (inspectedSeat) {
        state.resultInspect = { seat: Number(inspectedSeat.dataset.inspectSeat) || 0 };
        render();
        return;
      }
      if (!event.target.closest('[data-result-inspect]')) {
        // Tapping the table itself cycles to the next player's hand.
        state.resultInspect.seat = ((state.resultInspect.seat || 0) + 1) % 4;
        render();
      }
      return;
    }
    if (event.target.closest('[data-toggle-fan-panel]')) {
      state.fanPanelCollapsed = !state.fanPanelCollapsed;
      render();
      return;
    }
    if (event.target.closest('[data-toggle-auto-win-discard]')) {
      if (state.replay || state.page !== 'table') return;
      rememberAutoWinDiscard(!state.autoWinDiscard);
      if (state.autoWinDiscard) {
        showToast('自动摸切已开启：有和牌立即和，无和牌立即摸切。', { tone: 'success' });
      } else {
        cancelAutoWinDiscardQueue();
        showToast('自动摸切已关闭。', { tone: 'success' });
      }
      syncAutoWinDiscardControls();
      render();
      return;
    }
    if (event.target.closest('[data-confirm-riichi]')) {
      const index = state.riichiConfirm?.index;
      if (Number.isInteger(index)) performRiichiDeclaration(index);
      return;
    }
    if (event.target.closest('[data-cancel-riichi]')) {
      state.riichiConfirm = null;
      render();
      return;
    }
    if (event.target.closest('[data-edit-profile]')) {
      openProfileEditor();
      return;
    }
    const friendButton = event.target.closest('[data-add-friend]');
    if (friendButton) {
      socialAction('friend', friendButton.dataset.addFriend);
      return;
    }
    const directMessage = event.target.closest('[data-player-message]');
    if (directMessage) {
      openDirectMessageComposer(directMessage.dataset.playerMessage, directMessage.dataset.messageName);
      return;
    }
    if (event.target.closest('[data-direct-message-close]')) {
      state.overlay = state.overlay?.returnOverlay || null;
      render();
      return;
    }
    const sendDirectMessage = event.target.closest('[data-send-direct-message]');
    if (sendDirectMessage) {
      const input = document.querySelector('[data-direct-message-input]');
      const text = String(input?.value || '').trim();
      const userId = state.overlay?.userId;
      if (!text) {
        showToast('私聊内容不能为空。');
        return;
      }
      if (!userId || state.socialBusy) return;
      sendDirectMessage.disabled = true;
      sendDirectMessage.textContent = '发送中…';
      socialAction('message', userId, text, { closeComposer: true }).finally(() => {
        if (state.overlay?.type === 'direct-message') render();
      });
      return;
    }
    if (event.target.closest('[data-inspect-hands]')) {
      enterResultInspect(0);
      return;
    }
    if (dismissOverlayFromClick(event)) return;
    if (event.target.closest('[data-cancel-autoplay]')) {
      cancelSeatAutoPlay(0);
      return;
    }
    if (event.target.closest('[data-golden-finger]')) {
      const golden = goldenFingerStatus();
      if (!golden.available) {
        showToast(golden.used ? '本巡已经使用过金手指。' : '轮到自己出牌时才能使用金手指。');
        return;
      }
      state.goldenFingerOpen = true;
      state.goldenFingerIndex = null;
      state.goldenFingerTile = null;
      state.goldenFingerOptions = [...golden.options];
      if (ONLINE_MODE) {
        onlineMutate('action', { type: 'golden-finger-open' });
      } else if (state.game) {
        state.game.decisionDeadline = Math.max(
          Number(state.game.decisionDeadline) || 0,
          Date.now() + 60_000,
        );
      }
      render();
      return;
    }
    if (event.target.closest('[data-golden-finger-close]')) {
      state.goldenFingerOpen = false;
      state.goldenFingerIndex = null;
      state.goldenFingerTile = null;
      state.goldenFingerOptions = null;
      render();
      return;
    }
    const goldenHandTile = event.target.closest('[data-golden-hand-index]');
    if (goldenHandTile) {
      state.goldenFingerIndex = Number(goldenHandTile.dataset.goldenHandIndex);
      render();
      return;
    }
    const goldenWallTile = event.target.closest('[data-golden-wall-tile]');
    if (goldenWallTile) {
      state.goldenFingerTile = Number(goldenWallTile.dataset.goldenWallTile);
      render();
      return;
    }
    if (event.target.closest('[data-golden-finger-confirm]')) {
      submitGoldenFinger();
      return;
    }
    if (state.goldenFingerOpen && !event.target.closest('[data-golden-finger-panel]')) {
      state.goldenFingerOpen = false;
      state.goldenFingerIndex = null;
      state.goldenFingerTile = null;
      state.goldenFingerOptions = null;
      render();
      return;
    }
    const handTile = event.target.closest('[data-hand-index]');
    if (handTile) {
      if (state.openingDeal) return;
      const index = Number(handTile.dataset.handIndex);
      if (!state.game) return;
      if (!(state.game.turn === 0 && state.game.phase === 'human')) {
        // Tapping your own tile outside your turn only inspects it: matching
        // discards and melds light up so you can judge how safe the tile is.
        state.lastHandTap = null;
        state.selectedTile = state.selectedTile === index ? null : index;
        maybeAutoOpenFanPanelForSelection(state.selectedTile);
        paintHandTapSelectionImmediately();
        return;
      }
      {
        if (state.game.riichi[0]) {
          const lockedIndex = riichiTsumogiriIndex(0);
          if (lockedIndex === null || index !== lockedIndex) {
            state.lastHandTap = null;
            state.selectedTile = lockedIndex;
            showToast('立直后只能摸切，不能改张。');
            paintHandTapSelectionImmediately();
            return;
          }
        }
        if (state.lastHandTap?.index === index && Date.now() - state.lastHandTap.at < 380) {
          state.lastHandTap = null;
          state.lastHandDiscardAt = Date.now();
          clearTimeout(state.handTapRenderTimer);
          discardFromHuman(index);
          return;
        }
        state.lastHandTap = { index, at: Date.now() };
        state.selectedTile = state.selectedTile === index ? null : index;
        maybeAutoOpenFanPanelForSelection(state.selectedTile);
        // Paint the selection and matching calls immediately, then rebuild.
        // Keep this DOM alive through the native double-click window so the
        // second click and dblclick both resolve to the original hand button.
        paintHandTapSelectionImmediately();
        clearTimeout(state.handTapRenderTimer);
        state.handTapRenderTimer = setTimeout(() => {
          if (Date.now() - Number(state.lastHandTap?.at || 0) >= 380) render();
        }, 390);
      }
      return;
    }
    const player = event.target.closest('[data-player-seat]');
    if (player) {
      state.overlay = { type: 'player', seat: Number(player.dataset.playerSeat) };
      render();
      return;
    }
    const action = event.target.closest('[data-action]');
    if (action) {
      handleTableAction(action.dataset.action, action.dataset);
      return;
    }
    const claim = event.target.closest('[data-claim]');
    if (claim) {
      claimOption(claim.dataset.claim);
      return;
    }
    if (event.target.closest('[data-toggle-sound]')) {
      state.soundEnabled = !state.soundEnabled;
      safeWrite(SOUND_KEY, state.soundEnabled);
      state.replaySoundKey = '';
      syncSoundControls();
      if (state.soundEnabled) {
        primeAudio();
      }
      render();
      return;
    }
    const panel = event.target.closest('[data-table-panel]');
    if (panel) {
      const next = panel.dataset.tablePanel;
      state.drawer = state.drawer === next ? null : next;
      render();
      return;
    }
    if (event.target.closest('[data-close-drawer]')) {
      state.drawer = null;
      render();
      return;
    }
    if (event.target.closest('[data-continue-round]')) {
      continueFromRound();
      return;
    }
    if (event.target.closest('[data-scroll-settlement]')) {
      const body = event.target.closest('[data-settlement-scroll]')
        || document.querySelector('[data-settlement-scroll]');
      if (body) {
        const atBottom = body.scrollTop + body.clientHeight >= body.scrollHeight - 6;
        body.scrollTop = atBottom ? 0 : Math.min(
          body.scrollHeight - body.clientHeight,
          body.scrollTop + body.clientHeight * 0.72,
        );
      }
      return;
    }
    if (event.target.closest('[data-continue-room]')) {
      continueRoomFromSettlement();
      return;
    }
    if (event.target.closest('[data-leave-match]')) {
      leaveTableForLobby();
      return;
    }
  };
  document.ondblclick = (event) => {
    const handTile = event.target.closest('[data-hand-index]');
    if (state.openingDeal) return;
    if (!handTile || !state.game || state.game.turn !== 0 || state.game.phase !== 'human') return;
    if (Date.now() - Number(state.lastHandDiscardAt || 0) < 450) return;
    const index = Number(handTile.dataset.handIndex);
    clearTimeout(state.handTapRenderTimer);
    if (state.game.riichi[0]) {
      const selectedTile = state.game.hands[0][index];
      if (selectedTile !== state.game.drawnValue) {
        showToast('立直后只能摸切。');
        return;
      }
    }
    discardFromHuman(index);
  };
  document.onchange = (event) => {
    if (event.target.matches('[data-avatar-file]')) {
      handleAvatarFileInput(event.target);
      return;
    }
    if (event.target.matches('[data-profile-form] input[name="avatar"]')) {
      handleAvatarChoiceInput(event.target);
      return;
    }
    rememberProfileAppearance(event.target);
  };
  document.onsubmit = (event) => {
    const profileForm = event.target.closest('[data-profile-form]');
    if (profileForm) {
      event.preventDefault();
      saveProfile(profileForm);
      return;
    }
    const form = event.target.closest('[data-chat-form]');
    if (!form) return;
    event.preventDefault();
    const input = form.elements.message;
    const value = input.value.trim();
    if (!value) return;
    if (ONLINE_MODE) {
      chatRenderDeferred = false;
      input.value = '';
      state.chatDraft = '';
      input.blur();
      onlineMutate('action', { type: 'chat', text: value });
      return;
    }
    state.chat.push(`你：${value}`);
    state.chat = state.chat.slice(-100);
    state.chatDraft = '';
    safeWrite(CHAT_KEY, state.chat);
    chatRenderDeferred = false;
    input.blur();
    render();
  };
}

function handleTableAction(action, data) {
  if (!state.game) return;
  if (action === 'hint') {
    requestDiscardHint();
    return;
  }
  if (action === 'riichi') {
    if (state.selectedTile === null) {
      showToast('先选中一张可立直宣言牌。');
      return;
    }
    const index = state.selectedTile;
    if (!canDeclareRiichi(index)) {
      showToast('选中的牌打出后没有形成门前听牌。');
      return;
    }
    const risk = riichiRiskForIndex(index);
    if (risk && (risk.dead || risk.furiten)) {
      state.riichiConfirm = risk;
      render();
      return;
    }
    performRiichiDeclaration(index);
    return;
  }
  if (ONLINE_MODE) {
    if (action === 'tsumo') {
      onlineMutate('action', { type: 'tsumo' });
      return;
    }
    if (action === 'kan') {
      onlineMutate('action', {
        type: 'kan',
        kind: data.kanKind,
        tile: Number(data.kanTile),
      });
    }
    return;
  }
  registerHumanDecision(0);
  if (action === 'tsumo') {
    const result = currentHandResult();
    if (result?.valid) settleWin(0, null, result, 'tsumo');
    else showToast('当前手牌不能和牌。');
    return;
  }
  if (action === 'kan') {
    const option = selfKanOptions()[Number(data.kanIndex)];
    if (!option) {
      showToast('杠选项已失效，请重新选择。');
      render();
      return;
    }
    performSelfKan(option);
  }
}

function performRiichiDeclaration(index) {
  if (!state.game || !canDeclareRiichi(index)) {
    state.riichiConfirm = null;
    showToast('立直条件已变化，请重新选择宣言牌。');
    render();
    return;
  }
  state.riichiConfirm = null;
  if (ONLINE_MODE) {
    state.selectedTile = null;
    onlineMutate('action', { type: 'riichi', index });
    render();
    return;
  }
  registerHumanDecision(0);
  {
    state.room.players[0].score -= 1000;
    state.match.sticks += 1;
    state.game.riichi[0] = true;
    state.game.doubleRiichi[0] = state.game.drawCounts[0] === 1 && !state.game.callsMade;
    const riichiHand = [...state.game.hands[0]];
    riichiHand.splice(index, 1);
    state.game.riichiWaits[0] = winningTiles(riichiHand, state.game.melds[0], 0)
      .map((entry) => entry.tile)
      .sort((a, b) => a - b);
    state.game.ippatsu[0] = true;
    state.lastHandTap = null;
    recordEvent('立直', '你支付1000点并宣告立直');
    discardFromHuman(index, { riichiDeclaration: true });
  }
}

function bindShell() {
  document.onclick = (event) => {
    if (toggleCenterInfo(event)) return;
    const ruleYakuItem = event.target.closest('[data-rule-yaku]');
    if (ruleYakuItem) {
      const name = ruleYakuItem.dataset.ruleYaku;
      if (state.ruleYakuName !== name) {
        updateRuleYakuSample(name);
      }
      return;
    }
    if (state.ruleYakuName) {
      updateRuleYakuSample(null);
      return;
    }
    const roomBotChoice = event.target.closest('[data-room-bot-choice]');
    if (roomBotChoice && !roomBotChoice.disabled && state.overlay?.type === 'room-bot-picker') {
      addBot(state.overlay.seat, roomBotChoice.dataset.roomBotChoice);
      return;
    }
    if (event.target.closest('[data-open-room-kick]') && state.overlay?.playerId) {
      state.overlay = { type: 'room-kick', playerId: state.overlay.playerId, roomId: state.room.canonicalId };
      render();
      return;
    }
    if (event.target.closest('[data-confirm-room-kick]') && state.overlay?.type === 'room-kick') {
      onlineMutate('kick', { playerId: state.overlay.playerId });
      return;
    }
    if (event.target.closest('[data-room-invite-copy]')) {
      copyRoomInvite();
      return;
    }
    if (event.target.closest('[data-room-invite-share]')) {
      shareRoomInvite();
      return;
    }
    const leaderboardProfile = event.target.closest('[data-leaderboard-profile]');
    if (leaderboardProfile) {
      showLeaderboardProfile(leaderboardProfile.dataset.leaderboardProfile);
      return;
    }
    if (event.target.closest('[data-edit-profile]')) {
      openProfileEditor();
      return;
    }
    const nav = event.target.closest('[data-nav]');
    if (nav) {
      navigate(nav.dataset.nav);
      return;
    }
    const emptyRoomSeat = event.target.closest('[data-empty-room-seat]');
    if (emptyRoomSeat) {
      state.roomSeatMenu = Number(emptyRoomSeat.dataset.emptyRoomSeat);
      render();
      return;
    }
    const roomSeatBot = event.target.closest('[data-room-seat-bot]');
    if (roomSeatBot) {
      openRoomBotPicker(Number(roomSeatBot.dataset.roomSeatBot));
      return;
    }
    const roomSeatInvite = event.target.closest('[data-room-invite-seat]');
    if (roomSeatInvite) {
      state.roomSeatMenu = null;
      state.overlay = { type: 'room-invite', seat: Number(roomSeatInvite.dataset.roomInviteSeat) };
      render();
      return;
    }
    if (event.target.closest('[data-close-room-seat-menu]')) {
      state.roomSeatMenu = null;
      render();
      return;
    }
    if (event.target.closest('[data-room-invite]')) {
      state.roomSeatMenu = null;
      state.overlay = { type: 'room-invite' };
      render();
      return;
    }
    if (event.target.closest('[data-room-settings-toggle]')) {
      state.roomSettingsOpen = !state.roomSettingsOpen;
      render();
      return;
    }
    const roomPlayerSeat = event.target.closest('[data-room-player-seat]');
    if (roomPlayerSeat) {
      const seat = Number(roomPlayerSeat.dataset.roomPlayerSeat);
      const player = state.room?.seatSlots?.[seat] || state.room?.players?.find((entry) => Number(entry.seat) === seat);
      state.overlay = { type: 'player', seat, playerId: player?.id };
      render();
      return;
    }
    const publicRoom = event.target.closest('[data-public-room-code]');
    if (publicRoom) {
      onlineJoinRoom(publicRoom.dataset.publicRoomCode, publicRoom);
      return;
    }
    const spectatorRoom = event.target.closest('[data-spectate-room]');
    if (spectatorRoom) {
      primeAudio();
      openBotSpectator(spectatorRoom.dataset.spectateRoom, spectatorRoom);
      return;
    }
    if (event.target.closest('[data-refresh-public-rooms]')) {
      loadPublicRooms({ force: true, button: event.target.closest('[data-refresh-public-rooms]') });
      return;
    }
    if (event.target.closest('[data-find-match]')) {
      onlineMatchmakingAction(false, event.target.closest('[data-find-match]'));
      return;
    }
    const refreshServices = event.target.closest('[data-refresh-services]');
    if (refreshServices) {
      if (state.page === 'leaderboard') refreshLeaderboardWithFeedback(refreshServices);
      else refreshHistoryRecordsWithFeedback(refreshServices);
      return;
    }
    const leaderboardSeason = event.target.closest('[data-leaderboard-season]');
    if (leaderboardSeason) {
      selectLeaderboardSeason(leaderboardSeason.dataset.leaderboardSeason, leaderboardSeason);
      return;
    }
    if (event.target.closest('[data-ai-training-start]')) {
      setAiTraining('start', event.target.closest('[data-ai-training-start]'));
      return;
    }
    if (event.target.closest('[data-ai-training-stop]')) {
      setAiTraining('stop', event.target.closest('[data-ai-training-stop]'));
      return;
    }
    const profileStatsTab = event.target.closest('[data-profile-stats]');
    if (profileStatsTab) {
      const view = profileStatsTab.dataset.profileStats === 'career' ? 'career' : 'season';
      if (state.profileStatsView !== view) {
        state.profileStatsView = view;
        render();
      }
      return;
    }
    if (event.target.closest('[data-cancel-matchmaking]')) {
      onlineMatchmakingAction(true, event.target.closest('[data-cancel-matchmaking]'));
      return;
    }
    const yakuman = event.target.closest('[data-yakuman-name]');
    if (yakuman) {
      openYakumanMuseum(yakuman.dataset.yakumanName);
      return;
    }
    if (event.target.closest('[data-close-museum]')) {
      state.museum = null;
      render();
      return;
    }
    if (event.target.closest('[data-jump-profile-museum]')) {
      const museum = document.querySelector('[data-profile-museum]');
      museum?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      museum?.querySelector('button')?.focus({ preventScroll: true });
      return;
    }
    const acceptFriend = event.target.closest('[data-accept-friend]');
    if (acceptFriend) {
      socialAction('accept', acceptFriend.dataset.acceptFriend);
      return;
    }
    const messageFriend = event.target.closest('[data-message-friend]');
    if (messageFriend) {
      openDirectMessageComposer(messageFriend.dataset.messageFriend, messageFriend.dataset.messageName);
      return;
    }
    const replayButton = event.target.closest('[data-open-replay]');
    if (replayButton) {
      state.replayRound = 0;
      state.replayStep = 0;
      openReplay(replayButton.dataset.openReplay, state.replayView, state.replaySeat, replayButton);
      return;
    }
    const favoriteButton = event.target.closest('[data-favorite-replay]');
    if (favoriteButton) {
      toggleReplayFavorite(favoriteButton.dataset.favoriteReplay, favoriteButton.dataset.favorite === '1');
      return;
    }
    const deleteButton = event.target.closest('[data-delete-replay]');
    if (deleteButton) {
      deleteReplay(deleteButton.dataset.deleteReplay);
      return;
    }
    if (event.target.closest('[data-toggle-replay-rounds]')) {
      state.replayRoundsOpen = !state.replayRoundsOpen;
      render();
      return;
    }
    if (event.target.closest('[data-close-replay]')) {
      pauseBotSpectator();
      if (REQUESTED_BOT_SPECTATOR) {
        window.location.replace(APP_QUERY.get('source') === 'league-stats' ? './league-stats.html' : './game.html?v=311');
        return;
      }
      state.replay = null;
      state.replaySoundKey = '';
      state.replayPlayedAnimations = {};
      state.page = state.replayReturnPage || 'lobby';
      state.replayRound = 0;
      state.replayStep = 0;
      render();
      return;
    }
    if (event.target.closest('[data-bot-spectator-play]')) {
      if (botSpectatorTimer) pauseBotSpectator();
      else {
        const rounds = state.replay.replay.rounds;
        if (state.replayRound === rounds.length - 1 && state.replayStep === rounds.at(-1).events.length - 1) {
          state.replayRound = 0;
          state.replayStep = 0;
          render();
        }
        scheduleBotSpectator();
      }
      return;
    }
    if (event.target.closest('[data-replay-round], [data-replay-first], [data-replay-prev], [data-replay-next], [data-replay-last]')) {
      pauseBotSpectator();
    }
    const replayViewButton = event.target.closest('[data-replay-view]');
    if (replayViewButton) {
      const nextView = replayViewButton.dataset.replayView === 'player' ? 'player' : 'god';
      if (nextView === state.replayView) return;
      openReplay(state.replay.recordKey, nextView, state.replaySeat, replayViewButton);
      return;
    }
    const replayRound = event.target.closest('[data-replay-round]');
    if (replayRound) {
      state.replayRound = Number(replayRound.dataset.replayRound);
      state.replayStep = 0;
      state.replayPlayedAnimations = {};
      render();
      return;
    }
    if (event.target.closest('[data-replay-first]')) {
      primeAudio();
      state.replayStep = 0;
      state.replayPlayedAnimations = {};
      render();
      return;
    }
    if (event.target.closest('[data-replay-prev]')) {
      primeAudio();
      state.replayStep = Math.max(0, (Number(state.replayStep) || 0) - 1);
      state.replayPlayedAnimations = {};
      render();
      return;
    }
    if (event.target.closest('[data-replay-next]')) {
      primeAudio();
      const round = state.replay?.replay?.rounds?.[Number(state.replayRound) || 0];
      const maxStep = Math.max(0, (round?.events?.length || 0) - 1);
      state.replayStep = Math.min(maxStep, (Number(state.replayStep) || 0) + 1);
      state.replayPlayedAnimations = {};
      render();
      return;
    }
    if (event.target.closest('[data-replay-last]')) {
      primeAudio();
      const round = state.replay?.replay?.rounds?.[Number(state.replayRound) || 0];
      state.replayStep = Math.max(0, (round?.events?.length || 0) - 1);
      state.replayPlayedAnimations = {};
      render();
      return;
    }
    const friendButton = event.target.closest('[data-add-friend]');
    if (friendButton) {
      socialAction('friend', friendButton.dataset.addFriend);
      return;
    }
    const directMessage = event.target.closest('[data-player-message]');
    if (directMessage) {
      openDirectMessageComposer(directMessage.dataset.playerMessage, directMessage.dataset.messageName);
      return;
    }
    if (event.target.closest('[data-create-room]')) {
      makeRoom(event.target.closest('[data-create-room]'));
      return;
    }
    if (event.target.closest('[data-resume-session]')) {
      resumeActiveSession();
      return;
    }
    if (event.target.closest('[data-add-bot]')) {
      openRoomBotPicker();
      return;
    }
    if (event.target.closest('[data-fill-bots]')) {
      fillBots();
      return;
    }
    if (event.target.closest('[data-toggle-ready]')) {
      toggleReady(0);
      return;
    }
    if (event.target.closest('[data-start-match]')) {
      startMatch();
      return;
    }
    if (event.target.closest('[data-leave-room]')) {
      if (ONLINE_MODE) {
        leaveOnlineRoom(event.target.closest('[data-leave-room]'));
        return;
      }
      removeCurrentRoomRecord();
      clearActiveSession();
      state.room = null;
      state.page = 'lobby';
      state.tab = 'lobby';
      render();
      return;
    }
    if (event.target.closest('[data-copy-room]')) {
      navigator.clipboard?.writeText(state.room?.id || '').then(() => showToast('房间号已复制。')).catch(() => showToast(state.room?.id || ''));
      return;
    }
    const ruleJump = event.target.closest('[data-rule-jump]');
    if (ruleJump) {
      const target = document.getElementById(ruleJump.dataset.ruleJump);
      target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    const detail = event.target.closest('[data-yaku-detail]');
    if (detail) {
      state.study.detail = detail.dataset.yakuDetail;
      render();
      return;
    }
    const add = event.target.closest('[data-sim-add]');
    if (add) {
      event.stopPropagation();
      const name = add.dataset.simAdd;
      if (!state.study.selected.includes(name)) state.study.selected.push(name);
      state.study.detail = name;
      state.study.result = simulateYaku(state.study.selected);
      render();
      return;
    }
    if (event.target.closest('[data-clear-sim]')) {
      state.study.selected = [];
      state.study.result = simulateYaku([]);
      render();
      return;
    }
    if (dismissOverlayFromClick(event)) return;
  };
  document.onchange = (event) => {
    if (event.target.matches('[data-bot-spectator-match]')) {
      openBotSpectator(BOT_EXHIBITION_ROOM, null, Number(event.target.value));
      return;
    }
    rememberProfileAppearance(event.target);
    if (event.target.matches('[data-avatar-file]')) {
      handleAvatarFileInput(event.target);
      return;
    }
    if (event.target.matches('[data-profile-form] input[name="avatar"]')) {
      handleAvatarChoiceInput(event.target);
    }
    if (event.target.matches('[data-replay-seat]')) {
      openReplay(state.replay.recordKey, 'player', Number(event.target.value), event.target);
      return;
    }
    if (event.target.matches('[data-replay-step]')) {
      pauseBotSpectator();
      applyReplayStepToStage(Number(event.target.value));
      render();
      return;
    }
    if (event.target.matches('[data-agari-yame]')) {
      if (ONLINE_MODE) {
        onlineMutate('settings', { agariYame: event.target.checked });
        return;
      }
      state.room.settings.agariYame = event.target.checked;
      updateRoomRecord();
      render();
      return;
    }
    if (event.target.matches('[data-golden-finger-setting]')) {
      if (ONLINE_MODE) {
        onlineMutate('settings', { goldenFinger: event.target.checked });
        return;
      }
      state.room.settings.goldenFinger = event.target.checked;
      updateRoomRecord();
      render();
      return;
    }
    if (event.target.matches('[data-fan-lock]')) {
      if (ONLINE_MODE) {
        onlineMutate('settings', { fanLock: event.target.checked });
        return;
      }
      state.room.settings.fanLock = event.target.checked;
      updateRoomRecord();
      render();
      return;
    }
    if (event.target.matches('[data-min-han]')) {
      if (ONLINE_MODE) {
        onlineMutate('settings', { minHan: Number(event.target.value) });
        return;
      }
      state.room.settings.minHan = Number(event.target.value);
      updateRoomRecord();
      render();
    }
  };
  document.onfocusout = (event) => {
    if (event.target.matches('[data-chat-form] input[name="message"]')
      && chatRenderDeferred) {
      chatRenderDeferred = false;
      setTimeout(() => {
        if (!document.activeElement?.matches?.('[data-chat-form] input[name="message"]')) render();
      }, 0);
    }
  };
  document.oninput = (event) => {
    if (event.target.matches('[data-chat-form] input[name="message"]')) {
      state.chatDraft = event.target.value;
      return;
    }
    if (event.target.matches('[data-yaku-search]')) {
      filterStudyCatalog(event.target.value);
      return;
    }
    if (!event.target.matches('[data-replay-step]')) return;
    applyReplayStepToStage(Number(event.target.value));
  };
  document.onsubmit = (event) => {
    const profileForm = event.target.closest('[data-profile-form]');
    if (profileForm) {
      event.preventDefault();
      saveProfile(profileForm);
      return;
    }
    const joinForm = event.target.closest('[data-join-form]');
    if (joinForm) {
      event.preventDefault();
      joinRoom(
        joinForm.elements.roomCode.value.trim(),
        joinForm.querySelector('button[type="submit"]'),
      );
    }
  };
  // The portrait board still swaps its layout axes so it stays playable while
  // the phone is held upright. Off-table pages are never rotated, so their
  // touch scrolling uses plain screen coordinates. For the board, Chrome may
  // cancel native panning as soon as the transformed subtree starts moving;
  // touch gestures therefore own the motion: the first move is consumed, every
  // move follows the finger without a second threshold, and the release
  // carries momentum.
  if (!pageScrollBound) {
    pageScrollBound = true;
    const horizontalSelector = [
      '.main-nav',
      '.leaderboard-season-tabs',
      '.season-history-list',
      '.museum-winning-layout',
      '.replay-toolbar-actions',
      '.round-hand',
    ].join(',');
    const namedScrollerSelector = [
      '[data-settlement-scroll]',
      '.round-modal-body',
      '.match-modal-body',
      '.fan-wait-list',
      '.result-inspect-list',
      '.replay-round-list',
      '.drawer-scroll',
      '.chat-list',
      '.profile-modal',
      '.catalog-list',
      '.museum-detail',
    ].join(',');
    const maxTop = (element) => Math.max(0, element.scrollHeight - element.clientHeight);
    const liveScrollerByKey = (key) => (
      key
        ? [...document.querySelectorAll('[data-scroll-key]')]
          .find((element) => element.dataset.scrollKey === key) || null
        : null
    );
    const reacquireScroller = (scroller) => {
      if (scroller?.isConnected) return scroller;
      const key = scroller?.dataset?.scrollKey || '';
      const byKey = liveScrollerByKey(key);
      if (byKey) return byKey;
      if (scroller === app && app.isConnected) return app;
      if (!scroller?.matches) return null;
      for (const selector of namedScrollerSelector.split(',')) {
        if (scroller.matches(selector.trim())) {
          const live = document.querySelector(selector.trim());
          if (live) return live;
        }
      }
      return null;
    };
    const canScrollVertically = (element, delta = 0) => {
      if (!element || element.scrollHeight <= element.clientHeight + 1) return false;
      if (delta > 0) return element.scrollTop < maxTop(element) - 1;
      if (delta < 0) return element.scrollTop > 1;
      return true;
    };
    const chooseVerticalScroller = (target, delta) => {
      const named = reacquireScroller(target.closest?.(namedScrollerSelector));
      if (canScrollVertically(named, delta)) return named;
      if (canScrollVertically(app, delta)) return app;
      if (named && canScrollVertically(named, 0)) return named;
      return null;
    };
    const cancelMomentum = () => {
      if (pageMomentumFrame) cancelAnimationFrame(pageMomentumFrame);
      pageMomentumFrame = 0;
    };
    const startMomentum = (scroller, axis, velocity) => {
      cancelMomentum();
      if (!scroller || Math.abs(velocity) < 0.08) return;
      let speed = velocity;
      let previous = performance.now();
      const tick = (now) => {
        scroller = reacquireScroller(scroller);
        if (!scroller) {
          pageMomentumFrame = 0;
          return;
        }
        const elapsed = Math.min(34, Math.max(0, now - previous));
        previous = now;
        if (axis === 'x') {
          scroller.scrollLeft += -speed * elapsed;
        } else {
          scroller.scrollTop += -speed * elapsed;
        }
        speed *= Math.pow(0.94, elapsed / 16.67);
        const atEdge = axis === 'x'
          ? scroller.scrollLeft <= 0
            || scroller.scrollLeft >= scroller.scrollWidth - scroller.clientWidth - 1
          : scroller.scrollTop <= 0 || scroller.scrollTop >= maxTop(scroller) - 1;
        if (Math.abs(speed) < 0.035 || atEdge) {
          pageMomentumFrame = 0;
          return;
        }
        pageMomentumFrame = requestAnimationFrame(tick);
      };
      pageMomentumFrame = requestAnimationFrame(tick);
    };
    const editableTarget = (target) => Boolean(target.closest?.(
      'input, textarea, select, [contenteditable="true"], [role="slider"]',
    ));
    // A tap that begins on a control must remain a tap. Treating tiny finger
    // movement as the start of a page pan calls preventDefault() on touchmove
    // and suppresses the synthesized click on mobile browsers. Hand tiles are
    // the most visible casualty: mouse input worked while touch input did not.
    const interactiveTouchTarget = (target) => Boolean(target.closest?.(
      'button, a, [role="button"], [data-hand-index]',
    ));
    // Portrait phones render every page in the same forced landscape frame.
    // Their touch axes therefore rotate with the body, including off-table
    // pages and lists.
    const rotatedViewport = () => (
      document.documentElement.dataset.forceLandscape === 'rotate'
      || (
        document.documentElement.dataset.tableRotation === 'auto'
        && Boolean(document.querySelector('.table-page'))
      )
    );
    // The rotated pages can be dragged along either screen axis: screen-Y
    // follows the page's original vertical axis, screen-X follows the visual
    // vertical axis after rotation. Pick one for the whole gesture so a small
    // direction wobble cannot zero out the scroll halfway through.
    const chooseVerticalMode = (dx, dy) => (
      rotatedViewport() && Math.abs(dx) > Math.abs(dy) ? 'rotated-x' : 'screen-y'
    );
    const verticalDelta = (dx, dy, mode) => (mode === 'rotated-x' ? -dx : dy);
    const horizontalDelta = (dx, dy) => (rotatedViewport() ? dy : dx);
    document.addEventListener('wheel', (event) => {
      cancelMomentum();
      // Ctrl/⌘ + wheel is the browser's page-zoom gesture, and a laptop
      // trackpad pinch arrives here as a ctrl-wheel event. The table already
      // owns its layout scale, so swallow those events instead of letting the
      // whole interface jump size while the player is scrolling.
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
      }
      // Normal wheel scrolling is left to the browser so every page keeps its
      // native overflow and trackpad behavior. The previous manual scroll
      // handler swallowed wheel events on transformed pages.
    }, { passive: false });
    document.addEventListener('touchstart', (event) => {
      if (event.touches.length !== 1
        || editableTarget(event.target)
        || interactiveTouchTarget(event.target)) return;
      const touch = event.touches[0];
      const strip = event.target.closest?.(horizontalSelector);
      pageTouch = {
        target: event.target,
        x: touch.clientX,
        y: touch.clientY,
        lastX: touch.clientX,
        lastY: touch.clientY,
        lastAt: performance.now(),
        axis: '',
        scroller: null,
        strip,
        startedAt: performance.now(),
        velocity: 0,
      };
      cancelMomentum();
    }, { passive: true });
    document.addEventListener('touchmove', (event) => {
      const gesture = pageTouch;
      if (!gesture || event.touches.length !== 1) return;
      const touch = event.touches[0];
      const dx = touch.clientX - gesture.x;
      const dy = touch.clientY - gesture.y;
      if (!gesture.axis) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 2) return;
        const horizontalTravel = Math.abs(horizontalDelta(dx, dy));
        const verticalTravel = rotatedViewport() ? Math.abs(dx) : Math.abs(dy);
        gesture.axis = gesture.strip
          && horizontalTravel > verticalTravel
          ? 'x'
          : 'y';
        if (gesture.axis === 'x') {
          if (!gesture.strip || gesture.strip.scrollWidth <= gesture.strip.clientWidth + 1) {
            gesture.axis = 'y';
          } else {
            gesture.scroller = gesture.strip;
            gesture.startLeft = gesture.strip.scrollLeft;
          }
        }
        if (gesture.axis === 'y') {
          gesture.verticalMode = chooseVerticalMode(dx, dy);
          gesture.scroller = chooseVerticalScroller(
            gesture.target,
            -verticalDelta(dx, dy, gesture.verticalMode),
          );
          gesture.startTop = gesture.scroller?.scrollTop || 0;
        }
        if (!gesture.scroller) {
          pageTouch = null;
          return;
        }
      }
      if (event.cancelable) event.preventDefault();
      if (!gesture.scroller?.isConnected) {
        gesture.scroller = reacquireScroller(gesture.scroller);
        if (!gesture.scroller) {
          pageTouch = null;
          return;
        }
      }
      if (gesture.axis === 'x') {
        gesture.scroller.scrollLeft = gesture.startLeft - horizontalDelta(dx, dy);
      } else {
        gesture.scroller.scrollTop = gesture.startTop
          - verticalDelta(dx, dy, gesture.verticalMode);
      }
      const now = performance.now();
      const elapsed = Math.max(1, now - gesture.lastAt);
      const movedX = touch.clientX - gesture.lastX;
      const movedY = touch.clientY - gesture.lastY;
      gesture.velocity = (
        gesture.axis === 'x'
          ? horizontalDelta(movedX, movedY)
          : verticalDelta(movedX, movedY, gesture.verticalMode)
      ) / elapsed;
      gesture.lastX = touch.clientX;
      gesture.lastY = touch.clientY;
      gesture.lastAt = now;
    }, { passive: false });
    const endTouch = () => {
      const gesture = pageTouch;
      pageTouch = null;
      flushDeferredGestureRender();
      if (!gesture || !gesture.scroller || !gesture.axis) return;
      if (performance.now() - gesture.lastAt > 90) return;
      startMomentum(gesture.scroller, gesture.axis, gesture.velocity);
    };
    document.addEventListener('touchend', endTouch, { passive: true });
    document.addEventListener('touchcancel', () => {
      pageTouch = null;
      flushDeferredGestureRender();
    }, { passive: true });

    // Mouse / pen fallback. Touch uses the touch-event path above because
    // pointer events can be cancelled by the browser's native pan gesture.
    const startPointer = (event) => {
      if (event.pointerType === 'touch' || event.button !== 0) return;
      if (editableTarget(event.target)) return;
      const strip = event.target.closest?.(horizontalSelector);
      pagePointer = {
        target: event.target,
        x: event.clientX,
        y: event.clientY,
        axis: '',
        strip,
        lastX: event.clientX,
        lastY: event.clientY,
        lastAt: performance.now(),
        velocity: 0,
      };
      cancelMomentum();
    };
    const movePointer = (event) => {
      const gesture = pagePointer;
      if (!gesture || (event.buttons !== 1 && event.pointerType !== 'pen')) return;
      const dx = event.clientX - gesture.x;
      const dy = event.clientY - gesture.y;
      if (!gesture.axis) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 4) return;
        const horizontalTravel = Math.abs(horizontalDelta(dx, dy));
        const verticalTravel = rotatedViewport() ? Math.abs(dx) : Math.abs(dy);
        gesture.axis = gesture.strip
          && horizontalTravel > verticalTravel
          ? 'x'
          : 'y';
        if (gesture.axis === 'x') {
          if (!gesture.strip || gesture.strip.scrollWidth <= gesture.strip.clientWidth + 1) {
            gesture.axis = 'y';
          } else {
            gesture.scroller = gesture.strip;
            gesture.startLeft = gesture.strip.scrollLeft;
          }
        }
        if (gesture.axis === 'y') {
          gesture.verticalMode = chooseVerticalMode(dx, dy);
          gesture.scroller = chooseVerticalScroller(
            gesture.target,
            -verticalDelta(dx, dy, gesture.verticalMode),
          );
          gesture.startTop = gesture.scroller?.scrollTop || 0;
        }
        if (!gesture.scroller) {
          pagePointer = null;
          return;
        }
      }
      if (event.cancelable) event.preventDefault();
      if (!gesture.scroller?.isConnected) {
        gesture.scroller = reacquireScroller(gesture.scroller);
        if (!gesture.scroller) {
          pagePointer = null;
          return;
        }
      }
      if (gesture.axis === 'x') {
        gesture.scroller.scrollLeft = gesture.startLeft - horizontalDelta(dx, dy);
      } else {
        gesture.scroller.scrollTop = gesture.startTop
          - verticalDelta(dx, dy, gesture.verticalMode);
      }
      const now = performance.now();
      const elapsed = Math.max(1, now - gesture.lastAt);
      const movedX = event.clientX - gesture.lastX;
      const movedY = event.clientY - gesture.lastY;
      gesture.velocity = (
        gesture.axis === 'x'
          ? horizontalDelta(movedX, movedY)
          : verticalDelta(movedX, movedY, gesture.verticalMode)
      ) / elapsed;
      gesture.lastX = event.clientX;
      gesture.lastY = event.clientY;
      gesture.lastAt = now;
    };
    const endPointer = () => {
      const gesture = pagePointer;
      pagePointer = null;
      flushDeferredGestureRender();
      if (!gesture || !gesture.scroller || !gesture.axis) return;
      startMomentum(gesture.scroller, gesture.axis, gesture.velocity);
    };
    document.addEventListener('pointerdown', startPointer, { passive: true });
    document.addEventListener('pointermove', movePointer, { passive: false });
    document.addEventListener('pointerup', endPointer, { passive: true });
    document.addEventListener('pointercancel', endPointer, { passive: true });
  }
}

function applyViewportMetrics() {
  // Layout metrics come from the layout viewport. visualViewport can lag,
  // exclude browser chrome, or report odd values inside the AIOA webview, and
  // a stale pair there makes the rotated frame miss the screen edges and lose
  // its aspect ratio.
  const rootElement = document.documentElement;
  const width = Math.max(1, Math.round(
    rootElement?.clientWidth || window.innerWidth || window.visualViewport?.width || 1,
  ));
  const height = Math.max(1, Math.round(
    rootElement?.clientHeight || window.innerHeight || window.visualViewport?.height || 1,
  ));
  const root = document.documentElement;
  // The complete client uses one landscape coordinate system on phones and
  // tablets. In a portrait viewport the body is rotated as a single surface,
  // so the boot screen, dialogs, lobby, room, account pages and table all keep
  // the same axes and no child receives a second rotation.
  const physicalLandscape = width > height;
  // Phones and tablets are landscape-only and the AIOA webview never grants an
  // orientation lock, so a portrait viewport is filled by rotating the whole
  // surface into a landscape frame. Every page is sized from --app-vh/-vw
  // inside that frame so nothing is laid out against the portrait viewport.
  const designWidth = 960;
  const designHeight = 540;
  const forceLandscape = !physicalLandscape && Math.min(width, height) <= 1100;
  // A short phone already in landscape can still be narrower than the 960px
  // design canvas. Scale that page as a whole instead of letting max-width
  // media queries collapse every wide page into a narrow vertical strip.
  const compactLandscape = physicalLandscape && width < designWidth && height <= 600;
  const landscape = physicalLandscape || forceLandscape;
  let logicalWidth = landscape ? Math.max(width, height) : width;
  let logicalHeight = landscape ? Math.min(width, height) : height;
  if (forceLandscape) {
    // A portrait webview cannot change its media-query viewport even when the
    // whole application is rotated. Give every page one fixed landscape
    // design canvas, then scale that canvas uniformly into the physical
    // screen. This prevents a portrait-height page from being clipped and
    // keeps the UI at the same proportions on every device.
    const frameScale = Math.min(width / designHeight, height / designWidth);
    logicalWidth = designWidth;
    logicalHeight = designHeight;
    root.style.setProperty('--frame-scale', frameScale.toFixed(6));
    root.style.setProperty('--frame-left', `${((width + designHeight * frameScale) / 2).toFixed(3)}px`);
    root.style.setProperty('--frame-top', `${((height - designWidth * frameScale) / 2).toFixed(3)}px`);
  }
  const cameraDesignWidth = 1440;
  const controlScale = landscape && width >= 1100
    ? Math.min(1.22, Math.max(1, width / 1440))
    : 1;
  root.style.setProperty('--app-vw', `${logicalWidth}px`);
  root.style.setProperty('--app-vh', `${logicalHeight}px`);
  root.style.setProperty('--ui-scale', '1');
  root.style.setProperty('--ui-control-scale', controlScale.toFixed(4));
  // Desktop browsers have plenty of physical pixels but the game is laid out
  // against a compact landscape canvas. Scale the out-of-game surfaces as one
  // unit so a 1440p/4K monitor does not show a tiny 960px UI. The table keeps
  // its own camera and is deliberately excluded.
  const desktopScale = landscape && !forceLandscape
    ? Math.min(1.6, Math.max(1, width / 1200))
    : 1;
  root.style.setProperty('--desktop-scale', desktopScale.toFixed(4));
  root.style.setProperty('--desktop-inv-scale', (1 / desktopScale).toFixed(6));
  root.dataset.desktopScale = desktopScale > 1.01 ? 'on' : 'off';
  const compositionWidth = logicalWidth;
  const physicalCameraScale = compositionWidth / cameraDesignWidth;
  root.style.setProperty('--physical-camera-scale', physicalCameraScale.toFixed(6));
  root.style.setProperty('--physical-camera-base-scale', physicalCameraScale.toFixed(6));
  root.style.setProperty('--physical-camera-shift-x', '0px');
  root.style.setProperty('--physical-camera-shift-y', '0px');
  root.dataset.viewportOrientation = landscape ? 'landscape' : 'portrait';
  root.dataset.deviceOrientation = physicalLandscape ? 'landscape' : 'portrait';
  if (forceLandscape) {
    root.dataset.forceLandscape = 'rotate';
  } else if (compactLandscape) {
    root.dataset.forceLandscape = 'wide';
  } else {
    delete root.dataset.forceLandscape;
  }
  root.dataset.landscapeGate = 'hidden';
  const landscapeGate = document.getElementById('landscape-gate');
  if (landscapeGate) landscapeGate.hidden = true;
  root.dataset.tableRotation = 'none';
  applyPhysicalTableCamera({
    viewportWidth: logicalWidth,
    viewportHeight: logicalHeight,
  });
  scheduleReplayRoundDrawerPosition();
}

// Phones open in landscape. The CSS shell already rotates a portrait viewport
// so every page, dialog and the boot screen keep one landscape coordinate
// system. Where the browser allows it, ask the device itself to turn so the
// system chrome matches the game frame; a refusal simply keeps the CSS frame.
const deviceLandscapeAttempt = { started: false, settled: false };

function isTouchFormFactor() {
  return Boolean(
    window.matchMedia?.('(pointer: coarse)')?.matches
    || Number(navigator.maxTouchPoints) > 0,
  );
}

function isDeviceLandscape() {
  const type = window.screen?.orientation?.type;
  if (typeof type === 'string' && type) return type.startsWith('landscape');
  return window.innerWidth > window.innerHeight;
}

async function requestDeviceLandscape() {
  if (deviceLandscapeAttempt.started) return;
  deviceLandscapeAttempt.started = true;
  if (isDeviceLandscape()) {
    deviceLandscapeAttempt.settled = true;
    return;
  }
  try {
    if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
      await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    }
    await window.screen?.orientation?.lock?.('landscape');
  } catch {
    // Blocked by the browser or unsupported (for example iOS Safari). The
    // rotated body frame below still presents every page in landscape.
  } finally {
    deviceLandscapeAttempt.settled = true;
    applyViewportMetrics();
  }
}

function applyPhysicalTableCamera(viewport = {}) {
  const root = document.documentElement;
  // fitPhysicalTableToViewport() runs after resize, load and font readiness
  // without explicit dimensions. Those calls must keep using the logical
  // landscape canvas; reading window.innerWidth there would use the phone's
  // physical portrait size and overwrite the camera fit with a hugely zoomed
  // projection.
  const rootStyle = root.style;
  const logicalWidth = Number.parseFloat(rootStyle.getPropertyValue('--app-vw'));
  const logicalHeight = Number.parseFloat(rootStyle.getPropertyValue('--app-vh'));
  const viewportWidth = Math.max(1,
    Number(viewport.viewportWidth)
      || (logicalWidth > 0 ? logicalWidth : 0)
      || Number(visualViewport?.width)
      || window.innerWidth,
  );
  const viewportHeight = Math.max(1,
    Number(viewport.viewportHeight)
      || (logicalHeight > 0 ? logicalHeight : 0)
      || Number(visualViewport?.height)
      || window.innerHeight,
  );
  const rotated = root.dataset.tableRotation === 'auto';
  // In portrait the whole physical table is rotated into a landscape frame.
  // Build its projection in that unrotated frame so it matches the tuned
  // landscape preview on both desktop and phones.
  const stageWidth = rotated ? viewportHeight : viewportWidth;
  const stageHeight = rotated ? viewportWidth : viewportHeight;
  const projection = tableCameraProjection({
    viewportWidth: stageWidth,
    viewportHeight: stageHeight,
    screenLeft: TABLE_GEOMETRY.screenLeft,
    screenUp: TABLE_GEOMETRY.screenUp,
    cameraDistance: TABLE_GEOMETRY.cameraDistance,
    pitchDegrees: TABLE_GEOMETRY.pitchDegrees,
    verticalFovDegrees: TABLE_GEOMETRY.verticalFovDegrees,
  });
  const css3d = projection.css3d;
  root.style.setProperty('--physical-camera-perspective', `${css3d.perspective.toFixed(4)}px`);
  root.style.setProperty('--physical-camera-origin-y', `${css3d.perspectiveOriginY.toFixed(4)}px`);
  root.style.setProperty('--physical-camera-scale-x', css3d.cameraScaleX.toFixed(8));
  root.style.setProperty('--physical-camera-scale-y', css3d.cameraScaleY.toFixed(8));
  root.style.setProperty('--physical-camera-anchor-y', `${css3d.cameraAnchorY.toFixed(4)}px`);
  root.dataset.tableCameraMode = 'four-bot-reference';
  return projection;
}

let physicalTableFitFrame = 0;

function centerPhysicalSeatGroups() {
  document.querySelectorAll('.physical-table-page .pt-rig').forEach((rig) => {
    const hand = rig.querySelector(':scope > .pt-hand-zone, :scope > .pt-opponent-hand');
    const meld = rig.querySelector(':scope > .pt-meld-zone');
    if (!hand) return;
    const rigStyle = getComputedStyle(rig);
    const tileWidth = Number.parseFloat(rigStyle.getPropertyValue('--tile-w'))
      || TABLE_GEOMETRY.tileWidth;
    const callGap = Number.parseFloat(rigStyle.getPropertyValue('--pt-call-gap'))
      || TABLE_GEOMETRY.handMeldGap;
    const handCount = Math.max(0, Number(rig.style.getPropertyValue('--pt-hand-count')) || 0);
    const plannedHandWidth = Number.parseFloat(
      rig.style.getPropertyValue('--pt-hand-width'),
    ) || handCount * tileWidth;
    const declaredMeldWidth = Number.parseFloat(
      rig.style.getPropertyValue('--pt-meld-width'),
    );
    const handWidth = plannedHandWidth || Number(hand.offsetWidth) || 0;
    // seatGroupPlan's --pt-meld-width already includes the hand-to-meld gap.
    // Adding --pt-call-gap again made the invisible centring lane wider than
    // the rendered group, shifting hands with calls away from the seat axis.
    const meldWidth = Number.isFinite(declaredMeldWidth) && declaredMeldWidth > 0
      ? declaredMeldWidth
      : (meld?.offsetWidth ? callGap + meld.offsetWidth : 0);
    const groupWidth = handWidth + meldWidth;
    const shift = 0;
    rig.style.setProperty('--pt-group-width', `${groupWidth.toFixed(3)}px`);
    rig.style.setProperty('--pt-group-shift', `${shift.toFixed(3)}px`);
    rig.dataset.groupWidth = groupWidth.toFixed(3);
    rig.dataset.baseGroupShift = shift.toFixed(3);
    rig.dataset.groupShift = shift.toFixed(3);
  });
}

function alignPhysicalSeatGroupsToTableCenter() {
  const table = document.querySelector('.physical-table-page .physical-table-art');
  if (!table) return;
  const center = document.querySelector('.physical-table-page [data-table-center]');
  const rigs = [...document.querySelectorAll('.physical-table-page .pt-rig')];
  if (!rigs.length) return;
  const unionRect = (rig) => {
    const hand = rig.querySelector(':scope > .pt-hand-zone, :scope > .pt-opponent-hand');
    const meld = rig.querySelector(':scope > .pt-meld-zone');
    const handRect = hand?.getBoundingClientRect();
    const meldRect = meld?.getBoundingClientRect();
    if (!handRect) return null;
    if (!meldRect || (!meldRect.width && !meldRect.height)) return handRect;
    return {
      left: Math.min(handRect.left, meldRect.left),
      right: Math.max(handRect.right, meldRect.right),
      top: Math.min(handRect.top, meldRect.top),
      bottom: Math.max(handRect.bottom, meldRect.bottom),
      width: Math.max(handRect.right, meldRect.right) - Math.min(handRect.left, meldRect.left),
      height: Math.max(handRect.bottom, meldRect.bottom) - Math.min(handRect.top, meldRect.top),
    };
  };
  const tableRect = table.getBoundingClientRect();
  const centerRect = center?.getBoundingClientRect();
  // A perspective-projected table image is a trapezoid, so the midpoint of
  // its bounding rectangle is not the table's physical centre. Keep the outer
  // seat rows symmetric around the rendered centre marker instead.
  const hasCenterMarker = Boolean(centerRect?.width && centerRect?.height);
  const targetX = hasCenterMarker
    ? centerRect.left + centerRect.width / 2
    : tableRect.left + tableRect.width / 2;
  const targetY = hasCenterMarker
    ? centerRect.top + centerRect.height / 2
    : tableRect.top + tableRect.height / 2;
  const rotated = document.documentElement.dataset.tableRotation === 'auto';
  for (let pass = 0; pass < 4; pass += 1) {
    let remaining = 0;
    for (const rig of rigs) {
      const group = unionRect(rig);
      if (!group) continue;
      const seat = rig.dataset.rigSeat;
      const alongHorizontalTableEdge = seat === 'bottom' || seat === 'top';
      const horizontal = rotated ? !alongHorizontalTableEdge : alongHorizontalTableEdge;
      const projectedSpan = horizontal ? group.width : group.height;
      const groupWidth = Number(rig.dataset.groupWidth) || projectedSpan;
      if (!(projectedSpan > 0)) continue;
      const error = horizontal
        ? targetX - (group.left + group.right) / 2
        : targetY - (group.top + group.bottom) / 2;
      if (Math.abs(error) < .3) continue;
      const direction = seat === 'top'
        || (rotated ? seat === 'left' : seat === 'right')
        ? -1
        : 1;
      const delta = Math.max(-48, Math.min(48,
        error * (groupWidth / projectedSpan) * direction,
      ));
      const current = Number(rig.dataset.groupShift)
        || Number(rig.dataset.baseGroupShift)
        || 0;
      const next = current + delta;
      rig.dataset.groupShift = next.toFixed(3);
      rig.style.setProperty('--pt-group-shift', `${next.toFixed(3)}px`);
      remaining = Math.max(remaining, Math.abs(error));
    }
    if (remaining < .3) break;
  }
}

function schedulePhysicalTableFit() {
  if (physicalTableFitFrame) cancelAnimationFrame(physicalTableFitFrame);
  physicalTableFitFrame = requestAnimationFrame(() => {
    physicalTableFitFrame = 0;
    fitPhysicalTableToViewport();
  });
}

function fitPhysicalTableToViewport() {
  centerPhysicalSeatGroups();
  applyPhysicalTableCamera();
}

function handleTableAnimationEnd(event) {
  const node = event.target?.closest?.('.pt-draw-flight[data-draw-animation-key]');
  if (!node || node !== event.target) return;
  if (event.animationName && event.animationName !== 'pt-draw-flight-motion') return;
  finishOnlineDrawAnimation(node.dataset.drawAnimationKey);
}

document.addEventListener('animationend', handleTableAnimationEnd, true);
document.addEventListener('animationcancel', handleTableAnimationEnd, true);
window.addEventListener('resize', applyViewportMetrics, { passive: true });
window.addEventListener('resize', scheduleSeatAnchoredActionAnnouncements, { passive: true });
window.addEventListener('resize', schedulePhysicalTableFit, { passive: true });
window.addEventListener('load', schedulePhysicalTableFit, { once: true });
// Keep the centre countdown and timer-driven strips alive independently of
// page renders. The per-render clock is cleared whenever the table DOM is
// rebuilt, which used to freeze the clock until the next server event.
setInterval(() => {
  if (!state.game && !state.overlay) return;
  try {
    enforceOnlineDrawPresentationDeadline();
    updateDecisionTimerUi();
    updateResultCloseUi();
    updateAutoReturnUi();
    updateMatchCloseUi();
  } catch {
    // A page transition can drop the target nodes mid-tick.
  }
}, 250);
document.fonts?.ready.then(schedulePhysicalTableFit).catch(() => {});
document.addEventListener('pointerdown', () => {
  primeAudio();
  if (!pendingSoundName) return;
  const queued = pendingSoundName;
  pendingSoundName = '';
  playSound(queued);
}, true);
// Fullscreen plus an orientation lock may only be requested from a user
// gesture, so the first tap arms the real landscape mode.
document.addEventListener('pointerdown', () => {
  if (isTouchFormFactor()) requestDeviceLandscape();
}, { capture: true, once: true });
document.addEventListener('click', (event) => {
  if (!event.target.closest?.('[data-landscape-lock]')) return;
  deviceLandscapeAttempt.started = false;
  deviceLandscapeAttempt.settled = false;
  requestDeviceLandscape();
});
window.screen?.orientation?.addEventListener?.('change', applyViewportMetrics);
window.addEventListener('orientationchange', () => {
  requestAnimationFrame(applyViewportMetrics);
  requestAnimationFrame(scheduleSeatAnchoredActionAnnouncements);
  requestAnimationFrame(schedulePhysicalTableFit);
  setTimeout(applyViewportMetrics, 120);
  setTimeout(scheduleSeatAnchoredActionAnnouncements, 120);
  setTimeout(schedulePhysicalTableFit, 120);
  setTimeout(applyViewportMetrics, 360);
  setTimeout(scheduleSeatAnchoredActionAnnouncements, 360);
  setTimeout(schedulePhysicalTableFit, 360);
});
window.visualViewport?.addEventListener('resize', applyViewportMetrics, { passive: true });
window.visualViewport?.addEventListener('resize', schedulePhysicalTableFit, { passive: true });
window.matchMedia?.('(orientation: landscape)').addEventListener?.('change', applyViewportMetrics);
document.addEventListener('visibilitychange', () => {
  if (!ONLINE_MODE) return;
  if (document.visibilityState === 'hidden') {
    // Background tabs throttle timers and requestAnimationFrame. Drop every
    // optional gesture and keep the last authoritative server snapshot.
    resetOnlineDiscardAnimation(state.game);
    return;
  }
  resetOnlineDiscardAnimation(state.game);
  recoverClientVisualLock();
  if (state.page === 'table' && state.game) render();
  if (state.online.canonicalId) onlineRefresh();
});

// Page zoom changes the CSS pixel size of every work area, so the board and the
// compact landscape pages start clipping. Swallow the browser zoom gestures
// (Ctrl/⌘ + wheel on desktop, pinch on touchpads and phones) at capture time so
// this runs before any other scroll handler and on every page.
['gesturestart', 'gesturechange', 'gestureend'].forEach((type) => {
  document.addEventListener(type, (event) => event.preventDefault(), { passive: false });
});
document.addEventListener('wheel', (event) => {
  if (event.ctrlKey || event.metaKey) event.preventDefault();
}, { passive: false, capture: true });



applyViewportMetrics();
window.addEventListener('keydown', (event) => {
  if ((event.key === 'Enter' || event.key === ' ')
    && event.target.closest?.('[data-table-center]')) {
    event.preventDefault();
    return;
  }
  if (event.key !== 'Enter') return;
  if (!humanDiscardReady()) return;
  if (state.selectedTile === null) return;
  event.preventDefault();
  discardFromHuman(state.selectedTile);
});

if (new URLSearchParams(window.location.search).has('qa')) {
  window.__riichiQA = {
    state,
    analyzeHand,
    afterDiscard,
    applyOnlineSnapshot,
    armDecisionWindow,
    announceCall,
    beginRoundResult,
    beginOnlineDrawAnimation,
    autoWinDiscardAction,
    cancelAutoWinDiscardQueue,
    queueAutoWinDiscard,
    botRiichiDiscardIndex,
    botAfterCallDelay: BOT_AFTER_CALL_DELAY,
    botClaimReactionDelay: BOT_CLAIM_REACTION_DELAY,
    autoActionDelay: AUTO_ACTION_DELAY_MS,
    botSelfKanOptions,
    cancelSeatAutoPlay,
    checkChankanAgainstKakan,
    claimOption,
    claimOptionsFor,
    clearActiveSession,
    closeRoundSeat,
    continueFromRound,
    continueRoomFromSettlement,
    decisionTimeoutMs: DECISION_TIMEOUT_MS,
    onlineDrawSettleMs: ONLINE_DRAW_SETTLE_MS,
    pendingOnlineDrawAnimation,
    queueOnlineDiscardAnimations,
    onlineDrawAnimationInfo,
    discardFromHuman,
    discardHints,
    discardTile,
    drawTileFor,
    enforceOnlineDrawPresentationDeadline,
    evaluateHand,
    expireDecisionWindow,
    executeBotClaim,
    executeClaim,
    findChankanClaims,
    findPonKanClaim,
    findRonClaims,
    finishExhaustiveDraw,
    finishMatch,
    getRendererState: () => tableSceneRenderer.getRendererState(),
    getSceneState: () => tableSceneRenderer.getSceneState(),
    getSceneState: () => tableSceneRenderer.getSceneState(),
    inspectChankanClaims,
    isFuriten,
    isFuritenForChankan,
    isTenpai,
    leaveTableForLobby,
    navigate,
    resumeActiveSession,
    saveActiveSession,
    refreshRiverFuriten,
    remainingTileCount,
    resetOnlineDiscardAnimation,
    runTurn,
    registerKan,
    recoverClientVisualLock,
    performSelfKan,
    prepareOnlineDrawAnimation,
    render,
    replaySceneSnapshot,
    renderYakumanPanel,
    riichiTsumogiriIndex,
    riichiDeclarationStatus,
    resultWithDora,
    resultWithUraDora,
    selectedDiscardInfo,
    selfKanOptions,
    settleWin,
    showErrorDialog,
    sortAllHands,
    sortTiles,
    startMatch,
    startNextOnlineDiscard,
    syncOnlineDecisionAnchor,
    startRound,
    tileName,
    tickResultCloseClock,
    toggleReady,
    wouldBeFuritenAfterDiscard,
    winLimitEffect,
    winningTiles,
  };
}

if (APP_QUERY.has('css-tuner')) {
  const openCssTunerScene = async (scene) => {
    const target = String(scene || 'lobby');
    if (state.game && !state.game.ended) await leaveTableForLobby();
    if (target === 'room' || target === 'table') {
      state.replay = null;
      state.overlay = null;
      state.drawer = null;
      state.match = null;
      state.game = null;
      state.room = null;
      state.page = 'lobby';
      state.tab = 'lobby';
      render();
      makeRoom();
      fillBots();
      if (target === 'table' && state.room?.players.length === 4) {
        state.room.ready.fill(true);
        startMatch();
      }
      return true;
    }
    if (target === 'replay') {
      const record = state.history.find((entry) => entry?.replay?.rounds?.length);
      if (!record) {
        navigate('history');
        return false;
      }
      state.replay = record;
      state.replayReturnPage = 'history';
      state.replayRoundsOpen = window.innerWidth >= 1000;
      state.replayView = 'god';
      state.replaySeat = 0;
      state.replayRound = 0;
      state.replayStep = 0;
      state.page = 'replay';
      render();
      return true;
    }
    state.replay = null;
    state.overlay = null;
    state.room = null;
    state.match = null;
    state.game = null;
    navigate(target);
    return true;
  };

  window.__riichiCssTuner = {
    app,
    addBot,
    fillBots,
    makeRoom,
    navigate,
    openCssTunerScene,
    openReplay,
    render,
    state,
    startMatch,
    startRound,
    leaveTableForLobby,
    openRoomBotPicker,
    renderShell,
  };
}

if (ONLINE_MODE) {
  window.__riichiOnline = {
    applyOnlineSnapshot,
    beginOnlineDrawAnimation,
    navigate,
    prepareOnlineDrawAnimation,
    render,
    resetOnlineDiscardAnimation,
    getRendererState: () => tableSceneRenderer.getRendererState(),
    getSceneState: () => tableSceneRenderer.getSceneState(),
    onlineAction: (payload) => onlineMutate('action', payload),
    onlineCreateRoom,
    onlineJoinRoom,
    beginOwnDiscardAnimation,
    queueOnlineDiscardAnimations,
    onlineRefresh,
    riverTilePosition,
    state,
  };
  ensureOnlineLogin().then(() => bootstrapOnline()).catch(async (error) => {
    if (isOnlineSessionFailure(error)) {
      handleOnlineSessionFailure(error);
      render();
      await preloadClientAssets();
      await prewarmPageStructures();
      markBootReady();
      return;
    }
    console.error('[riichi] initial bootstrap failed', error);
    setBootStatus('连接服务暂时不可用，正在进入离线界面');
    render();
    await preloadClientAssets();
    await prewarmPageStructures();
    markBootReady();
  });
} else {
  render();
  preloadClientAssets()
    .then(() => prewarmPageStructures())
    .then(markBootReady);
}


