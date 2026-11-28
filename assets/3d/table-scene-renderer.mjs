import * as THREE from 'three';
import { GLTFLoader } from './vendor/GLTFLoader.js';

const TILE_ATLAS_URL = './assets/3d/tiles/face-atlas.png?v=20261124-3d';
const TILE_ATLAS_INDEX_URL = './assets/3d/tiles/face-atlas.json?v=20261124-3d';
const TILE_MODEL_URL = './assets/3d/tiles/mahjong-tile.glb?v=20261124-3d';
const ARM_MODEL_URL = './assets/3d/players/riichi-female-arm-rigged.glb?v=20261124-3d';

const WIND_LABELS = ['东', '南', '西', '北'];
const SEAT_YAW = [0, Math.PI / 2, Math.PI, -Math.PI / 2];
const TABLE_LAYOUT = Object.freeze({
  screenLeft: 0,
  screenUp: .44,
  cameraDistance: 4.65,
  cameraPitchDegrees: 30,
});
const TABLE_TOP_Y = .0175;
const TILE_SCALE = 8.08;
const TILE_W = .019 * TILE_SCALE;
const TILE_H = .026 * TILE_SCALE;
const TILE_D = .016 * TILE_SCALE;
const HAND_SPACING = TILE_W;
const DRAWN_TILE_GAP = TILE_W * .5;
// Reserve three full tile widths between the concealed hand and the first
// called set. The rightmost hand slot owns the freshly drawn tile, so this
// space keeps the draw gesture, its half-tile separation and the following
// discard gesture from crossing into a meld.
const MELD_GAP = TILE_W * 3;
const MELD_GROUP_GAP = .08;
const SEAT_EDGE = 1.55;
const CENTER_SIZE = 1.06;
const CENTER_THICKNESS = .12;
const RIICHI_STICK_LENGTH = CENTER_SIZE * .46;
const RIICHI_STICK_WIDTH = CENTER_SIZE * .052;
const RIICHI_STICK_HEIGHT = .018;
const RIICHI_STICK_SLOT_OFFSET = CENTER_SIZE * .412;
const RIICHI_STICK_SURFACE_Y = TABLE_TOP_Y + CENTER_THICKNESS + .012;
const CENTER_WALL_COUNT_FONT_PX = 74;
const DISCARDS_COLUMNS = 6;
// applyArmPose reaches the exact destination at 42% and holds there through
// 58%. The authoritative destination tile is revealed on the next rendered
// frame after 42%, while the carried tile is still in the hand.
const ARM_REACH_PROGRESS = .42;
// The hand reaches the slot at 42% and holds through 58%. The carried tile
// settles into the exact static hand slot before this release point, then the
// hand holds for a short beat so the swap cannot read as a final-position jump.
const DRAW_RELEASE_PROGRESS = .48;
// A riichi declaration is two complete gestures: discard and withdraw, then
// reach in again with the point stick and withdraw. Keep the renderer clock
// explicit so the client presentation timer can stay in lockstep with it.
const DISCARD_ANIMATION_MS = 600;
const DRAW_ANIMATION_MS = 624;
const RIICHI_ANIMATION_MS = 1680;
const CARRY_RELEASE_PROGRESS = .48;
const CENTER_MATERIAL_THEMES = Object.freeze({
  amber: { side: '#9a5c24', top: '#5b3515' },
  green: { side: '#247a60', top: '#0c4939' },
  pink: { side: '#b83468', top: '#6a1d3e' },
});
const ARM_START_POSITIONS = [
  new THREE.Vector3(0, 1.05, 4.8),
  new THREE.Vector3(4.8, 1.05, 0),
  new THREE.Vector3(0, 1.05, -4.8),
  new THREE.Vector3(-4.8, 1.05, 0),
];

function numberOr(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function integerOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isInteger(number) ? number : null;
}

function finiteNumberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function roundWindName(wind) {
  return wind === 'S' ? '南' : wind === 'W' ? '西' : '东';
}

function roundNumberName(number) {
  return ['一', '二', '三', '四'][Number(number) - 1] || String(number || 1);
}

function seatWindLabel(seat, dealer) {
  const safeDealer = Number.isInteger(Number(dealer)) ? Number(dealer) : 0;
  return WIND_LABELS[(Number(seat) - safeDealer + 4) % 4] || WIND_LABELS[0];
}

function tileAssetName(tile) {
  const value = Number(tile);
  if (value < 9) return `man_${value + 1}`;
  if (value < 18) return `pin_${value - 8}`;
  if (value < 27) return `sou_${value - 17}`;
  return ['east', 'south', 'west', 'north', 'white', 'green', 'red'][value - 27]
    || 'white';
}

function finiteArray(value, length, fallback = []) {
  return Array.from({ length }, (_, index) => (
    Array.isArray(value?.[index]) ? value[index] : fallback[index] || []
  ));
}

function booleanArray(value, length, fallback = false) {
  return Array.from({ length }, (_, index) => (
    typeof value?.[index] === 'boolean' ? value[index] : fallback
  ));
}

function disposeGroup(group) {
  group.traverse((node) => {
    if (node.isMesh) node.material?.dispose?.();
  });
  group.clear();
}

function meldCalledIndex(meld) {
  const tiles = Array.isArray(meld?.tiles) ? meld.tiles : [];
  if (!tiles.length || meld?.type === 'ankan') return -1;
  if (meld?.type === 'kakan') return tiles.length - 1;
  const explicit = integerOrNull(meld.calledIndex);
  if (explicit !== null && explicit >= 0 && explicit < tiles.length) {
    return explicit;
  }
  const called = integerOrNull(meld.called);
  if (called !== null) {
    const matched = tiles.indexOf(called);
    if (matched >= 0) return matched;
  }
  return tiles.length - 1;
}

function isHorizontalMeldTile(meld, index) {
  return meld?.type !== 'ankan' && meldCalledIndex(meld) === index;
}

function meldTileStep(meld, index) {
  return isHorizontalMeldTile(meld, index) ? TILE_H : TILE_W;
}

function handDisplayOrder(hand, drawnIndex = null, requestedOrder = null) {
  const indices = Array.from(
    { length: Array.isArray(hand) ? hand.length : 0 },
    (_, index) => index,
  );
  if (Array.isArray(requestedOrder)
    && requestedOrder.length === indices.length
    && new Set(requestedOrder).size === indices.length
    && requestedOrder.every((index) => indices.includes(index))) {
    return [...requestedOrder];
  }
  // The server sorts the concealed hand before projecting it. Keep that
  // authoritative order here so every device sees the same left-to-right
  // hand. Only the freshly drawn tile moves to the separated slot.
  return indices
    .filter((index) => index !== drawnIndex)
    .concat(drawnIndex !== null ? [drawnIndex] : []);
}

function seatPlan(handCount, melds, drawnIndex = null) {
  const tiles = Math.max(0, Number(handCount) || 0);
  const safeMelds = Array.isArray(melds) ? melds : [];
  const safeDrawnIndex = integerOrNull(drawnIndex);
  const separatedDrawnIndex = safeDrawnIndex !== null
    && safeDrawnIndex >= 0
    && safeDrawnIndex < tiles
    ? safeDrawnIndex
    : -1;
  const baseHandCount = separatedDrawnIndex >= 0 ? Math.max(0, tiles - 1) : tiles;
  const handCenters = [];
  let handCursor = 0;
  for (let slot = 0; slot < baseHandCount; slot += 1) {
    handCenters.push(handCursor + TILE_W / 2);
    handCursor += HAND_SPACING;
  }
  // Keep every existing hand tile and called set at the position it occupied
  // before the draw. The drawn tile alone occupies a separated slot after the
  // old right edge.
  const baseHandWidth = handCursor;
  if (separatedDrawnIndex >= 0) {
    handCursor += DRAWN_TILE_GAP;
    handCenters.push(handCursor + TILE_W / 2);
    handCursor += HAND_SPACING;
  }
  const displayHandWidth = handCursor;
  const handWidth = baseHandWidth;
  const widths = safeMelds.map((meld) => (
    (meld?.tiles || []).reduce((sum, _tile, index) => (
      sum + meldTileStep(meld, index)
    ), 0)
  ));
  const meldSpan = widths.reduce((sum, width) => sum + width, 0)
    + MELD_GROUP_GAP * Math.max(0, widths.length - 1);
  const meldSectionWidth = widths.length ? MELD_GAP + meldSpan : 0;
  const groupWidth = handWidth + meldSectionWidth;
  const left = -groupWidth / 2;
  // Local hand slots are built from zero. Offset the complete concealed-hand
  // run into the combined hand + meld bounding box. Without this, the first
  // tile starts at world X=0 (screen centre) and the entire hand grows to the
  // right instead of being centred on the player's side.
  for (let index = 0; index < handCenters.length; index += 1) {
    if (Number.isFinite(handCenters[index])) handCenters[index] += left;
  }
  return {
    tiles,
    handWidth,
    displayHandWidth,
    totalWidth: Math.max(displayHandWidth, groupWidth),
    groupWidth,
    left,
    handCenters,
    meldStart: left + handWidth + MELD_GAP,
    widths,
  };
}

function toWorldPoint(localX, localZ, seat) {
  const angle = SEAT_YAW[seat] || 0;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return {
    x: localX * cos + localZ * sin,
    z: -localX * sin + localZ * cos,
  };
}

function riichiStickPoint(seat) {
  const offset = RIICHI_STICK_SLOT_OFFSET;
  const point = toWorldPoint(0, offset, seat);
  return new THREE.Vector3(point.x, RIICHI_STICK_SURFACE_Y, point.z);
}

function isSidewaysTile(riichiDiscardIndices, seat, index) {
  const declaredIndex = integerOrNull(riichiDiscardIndices?.[seat]);
  return declaredIndex !== null && declaredIndex >= 0 && declaredIndex === Number(index);
}

function riverSlot(seat, index, snapshot) {
  const row = Math.floor(index / DISCARDS_COLUMNS);
  const rowStart = row * DISCARDS_COLUMNS;
  const rowEnd = Math.min(rowStart + DISCARDS_COLUMNS, index + 1);
  let cursor = 0;
  let localX = 0;
  for (let slotIndex = rowStart; slotIndex < rowEnd; slotIndex += 1) {
    const step = isSidewaysTile(snapshot.riichiDiscardIndices, seat, slotIndex)
      ? TILE_H
      : TILE_W;
    if (slotIndex === index) localX = cursor + step / 2;
    cursor += step;
  }
  const rowLeft = -(DISCARDS_COLUMNS * TILE_W) / 2;
  const localZ = CENTER_SIZE / 2 + TILE_H - TILE_W / 2 + row * TILE_H;
  return toWorldPoint(rowLeft + localX, localZ, seat);
}

function callMeldIndex(melds, animation) {
  const safeMelds = Array.isArray(melds) ? melds : [];
  const explicit = integerOrNull(animation?.meldIndex);
  if (explicit !== null && explicit >= 0 && explicit < safeMelds.length) {
    return explicit;
  }
  for (let index = safeMelds.length - 1; index >= 0; index -= 1) {
    const meld = safeMelds[index];
    if (meld?.type === animation?.callKind) return index;
  }
  for (let index = safeMelds.length - 1; index >= 0; index -= 1) {
    if ((safeMelds[index]?.tiles || []).includes(Number(animation?.tile))) {
      return index;
    }
  }
  return -1;
}

function callTilePlacement(handCount, melds, animation, seat) {
  const safeMelds = Array.isArray(melds) ? melds : [];
  const meldIndex = callMeldIndex(safeMelds, animation);
  if (meldIndex < 0) return null;
  const meld = safeMelds[meldIndex];
  const tiles = Array.isArray(meld?.tiles) ? meld.tiles : [];
  if (!tiles.length) return null;
  const explicitTileIndex = integerOrNull(animation?.tileIndex);
  const calledIndex = meldCalledIndex(meld);
  const tileIndex = explicitTileIndex !== null
    && explicitTileIndex >= 0
    && explicitTileIndex < tiles.length
    ? explicitTileIndex
    : animation?.callKind === 'kakan'
      ? Math.max(0, tiles.lastIndexOf(Number(animation?.tile)))
      : calledIndex >= 0 ? calledIndex : 0;
  const plan = seatPlan(handCount, safeMelds);
  let cursor = plan.meldStart;
  for (let index = 0; index < meldIndex; index += 1) {
    cursor += plan.widths[index] + MELD_GROUP_GAP;
  }
  for (let index = 0; index < tileIndex; index += 1) {
    cursor += meldTileStep(meld, index);
  }
  const step = meldTileStep(meld, tileIndex);
  const point = toWorldPoint(cursor + step / 2, SEAT_EDGE, seat);
  return {
    meldIndex,
    tileIndex,
    horizontal: isHorizontalMeldTile(meld, tileIndex)
      || animation?.callKind === 'kakan',
    point,
  };
}

function normalizeSnapshot(value) {
  if (!value) return null;
  const hands = finiteArray(value.hands, 4);
  const melds = finiteArray(value.melds, 4);
  const rivers = finiteArray(value.rivers, 4);
  return {
    ...value,
    hands,
    melds,
    rivers,
    handOrders: Array.from(
      { length: 4 },
      (_, seat) => Array.isArray(value.handOrders?.[seat])
        ? value.handOrders[seat].map(Number)
        : null,
    ),
    revealSeats: booleanArray(value.revealSeats, 4, false),
    flatHands: Boolean(value.flatHands),
    flatSeats: booleanArray(value.flatSeats, 4, false),
    riichi: booleanArray(value.riichi, 4, false),
    riichiDiscardIndices: Array.from(
      { length: 4 },
      (_, seat) => integerOrNull(value.riichiDiscardIndices?.[seat]),
    ),
    dealer: Number.isInteger(Number(value.dealer)) ? Number(value.dealer) : 0,
    activeSeat: integerOrNull(value.activeSeat),
    roundWind: value.roundWind === 'S' || value.roundWind === 'W'
      ? value.roundWind
      : 'E',
    roundNumber: Math.max(1, Number(value.roundNumber) || 1),
    honba: Math.max(0, Number(value.honba) || 0),
    wallCount: Math.max(0, Number(value.wallCount) || 0),
    selectedIndex: integerOrNull(value.selectedIndex),
    recommendedIndex: integerOrNull(value.recommendedIndex),
    watchedTile: integerOrNull(value.watchedTile),
    drawnIndex: integerOrNull(value.drawnIndex),
    drawnSeat: integerOrNull(value.drawnSeat),
    drawnValue: integerOrNull(value.drawnValue),
    doraIndices: Array.isArray(value.doraIndices)
      ? value.doraIndices.map(Number).filter((index) => Number.isInteger(index) && index >= 0)
      : [],
    doraTiles: Array.isArray(value.doraTiles)
      ? value.doraTiles.map(Number).filter((tile) => Number.isInteger(tile) && tile >= 0)
      : [],
    hintDiscardIndices: Array.isArray(value.hintDiscardIndices)
      ? value.hintDiscardIndices.map(Number).filter((index) => Number.isInteger(index) && index >= 0)
      : [],
    liveTenpaiDiscardIndices: Array.isArray(value.liveTenpaiDiscardIndices)
      ? value.liveTenpaiDiscardIndices.map(Number).filter((index) => Number.isInteger(index) && index >= 0)
      : [],
    riichiHintIndices: Array.isArray(value.riichiHintIndices)
      ? value.riichiHintIndices.map(Number).filter((index) => Number.isInteger(index) && index >= 0)
      : [],
    furitenDiscardIndices: Array.isArray(value.furitenDiscardIndices)
      ? value.furitenDiscardIndices.map(Number).filter((index) => Number.isInteger(index) && index >= 0)
      : [],
    deadWaitIndices: Array.isArray(value.deadWaitIndices)
      ? value.deadWaitIndices.map(Number).filter((index) => Number.isInteger(index) && index >= 0)
      : [],
    hiddenRiverSlots: Array.isArray(value.hiddenRiverSlots)
      ? value.hiddenRiverSlots.map(String)
      : [],
    cameraAzimuth: numberOr(value.cameraAzimuth, 0),
    cameraPitch: numberOr(value.cameraPitch, TABLE_LAYOUT.cameraPitchDegrees),
    countdown: finiteNumberOrNull(value.countdown) === null
      ? null
      : Math.max(0, Math.ceil(finiteNumberOrNull(value.countdown))),
    countdownEndsAt: finiteNumberOrNull(value.countdownEndsAt),
    drawPending: value.drawPending
      && integerOrNull(value.drawPending.seat) !== null
      && integerOrNull(value.drawPending.index) !== null
      ? {
          key: String(value.drawPending.key || [
            value.drawPending.seat,
            value.drawPending.index,
          ].join(':')),
          seat: integerOrNull(value.drawPending.seat),
          index: integerOrNull(value.drawPending.index),
          tile: integerOrNull(value.drawPending.tile),
        }
      : null,
    discardAnimation: value.discardAnimation
      && integerOrNull(value.discardAnimation.seat) !== null
      && integerOrNull(value.discardAnimation.tile) !== null
      && integerOrNull(value.discardAnimation.index) !== null
      ? {
          key: String(value.discardAnimation.key || [
            value.discardAnimation.seat,
            value.discardAnimation.tile,
            value.discardAnimation.index,
          ].join(':')),
          kind: value.discardAnimation.kind === 'call'
            ? 'call'
            : value.discardAnimation.kind === 'draw' ? 'draw' : 'discard',
          callKind: String(value.discardAnimation.callKind || ''),
          seat: integerOrNull(value.discardAnimation.seat),
          tile: integerOrNull(value.discardAnimation.tile),
          index: Math.max(0, integerOrNull(value.discardAnimation.index)),
          meldIndex: integerOrNull(value.discardAnimation.meldIndex),
          tileIndex: integerOrNull(value.discardAnimation.tileIndex),
          riichi: Boolean(value.discardAnimation.riichi),
          sideways: Boolean(value.discardAnimation.sideways),
        }
      : null,
    winAnimation: value.winAnimation
      && integerOrNull(value.winAnimation.winner) !== null
      && integerOrNull(value.winAnimation.tile) !== null
      ? {
          key: String(value.winAnimation.key || [
            value.winAnimation.winner,
            value.winAnimation.fromSeat,
            value.winAnimation.tile,
            value.winAnimation.winType,
          ].join(':')),
          winner: integerOrNull(value.winAnimation.winner),
          fromSeat: integerOrNull(value.winAnimation.fromSeat),
          tile: integerOrNull(value.winAnimation.tile),
          index: integerOrNull(value.winAnimation.index),
          winType: value.winAnimation.winType === 'ron' ? 'ron' : 'tsumo',
          startedAgoMs: Math.max(0, numberOr(value.winAnimation.startedAgoMs, 0)),
        }
      : null,
  };
}

export function createTableSceneRenderer(options = {}) {
  const canvas = document.createElement('canvas');
  canvas.className = 'table-3d-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  const hitLayer = document.createElement('div');
  hitLayer.className = 'table-3d-hand-hit-layer';
  hitLayer.setAttribute('aria-hidden', 'true');
  const stageHost = () => document.querySelector('.physical-table-page .physical-stage');

  const compactViewport = Math.min(window.innerWidth || 1, window.innerHeight || 1) < 900;

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: false,
  });
  const renderPixelRatio = () => {
    const density = window.devicePixelRatio || 1;
    return Math.min(density, compactViewport ? 1.6 : 2);
  };
  renderer.setPixelRatio(renderPixelRatio());
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = compactViewport ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog('#1a1215', 7.6, 15);
  const loader = new THREE.TextureLoader();
  let maxAnisotropy = 1;

  const hemi = new THREE.HemisphereLight('#fff0e8', '#111b16', 1.55);
  scene.add(hemi);
  const keyLight = new THREE.DirectionalLight('#ffe6ce', 3.35);
  keyLight.position.set(-3.8, 6.3, 4.4);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(compactViewport ? 1024 : 1536, compactViewport ? 1024 : 1536);
  keyLight.shadow.camera.left = -5;
  keyLight.shadow.camera.right = 5;
  keyLight.shadow.camera.top = 5;
  keyLight.shadow.camera.bottom = -5;
  keyLight.shadow.bias = -.0003;
  scene.add(keyLight);
  const warmRim = new THREE.DirectionalLight('#ffc8ad', 1.4);
  warmRim.position.set(4.5, 3.2, -4.0);
  scene.add(warmRim);

  const camera = new THREE.PerspectiveCamera(34, 1, .03, 30);
  const cameraTarget = new THREE.Vector3(
    TABLE_LAYOUT.screenLeft,
    .3 - TABLE_LAYOUT.screenUp,
    0,
  );
  const cameraState = {
    azimuth: 0,
    desiredAzimuth: 0,
    elevation: THREE.MathUtils.degToRad(TABLE_LAYOUT.cameraPitchDegrees),
    desiredElevation: THREE.MathUtils.degToRad(TABLE_LAYOUT.cameraPitchDegrees),
  };

  const tableGroup = new THREE.Group();
  scene.add(tableGroup);
  const tableBaseMaterial = new THREE.MeshPhysicalMaterial({
    color: '#402b25',
    roughness: .4,
    metalness: .04,
    clearcoat: .35,
  });
  const tableBase = new THREE.Mesh(
    new THREE.BoxGeometry(4.35, .16, 4.35),
    tableBaseMaterial,
  );
  tableBase.position.y = -.087;
  tableBase.receiveShadow = true;
  tableBase.castShadow = true;
  tableGroup.add(tableBase);

  const tabletopMaterial = new THREE.MeshStandardMaterial({
    transparent: true,
    alphaTest: .04,
    roughness: .74,
    side: THREE.DoubleSide,
  });
  const tabletop = new THREE.Mesh(
    new THREE.PlaneGeometry(4.22, 4.35),
    tabletopMaterial,
  );
  tabletop.rotation.x = -Math.PI / 2;
  tabletop.position.y = TABLE_TOP_Y;
  tabletop.receiveShadow = true;
  tableGroup.add(tabletop);

  const centerSideMaterial = new THREE.MeshPhysicalMaterial({
    color: '#155a47',
    roughness: .36,
    metalness: .16,
    clearcoat: .34,
  });
  const centerTopMaterial = new THREE.MeshStandardMaterial({
    color: '#0c4939',
    roughness: .68,
    metalness: .04,
    side: THREE.FrontSide,
  });
  const centerPlate = new THREE.Mesh(
    new THREE.BoxGeometry(CENTER_SIZE, CENTER_THICKNESS, CENTER_SIZE),
    [
      centerSideMaterial,
      centerSideMaterial,
      centerTopMaterial,
      centerSideMaterial,
      centerSideMaterial,
      centerSideMaterial,
    ],
  );
  centerPlate.position.y = TABLE_TOP_Y + CENTER_THICKNESS / 2;
  centerPlate.castShadow = true;
  centerPlate.receiveShadow = true;
  tableGroup.add(centerPlate);

  function applyCenterMaterialTheme(url = '') {
    const match = String(url).match(/center_plate_(amber|green|pink)(?:[.?#]|$)/i);
    const theme = CENTER_MATERIAL_THEMES[match?.[1]?.toLowerCase()]
      || CENTER_MATERIAL_THEMES.green;
    centerSideMaterial.color.set(theme.side);
    centerTopMaterial.color.set(theme.top);
    centerSideMaterial.needsUpdate = true;
    centerTopMaterial.needsUpdate = true;
  }

  const centerCanvas = document.createElement('canvas');
  centerCanvas.width = 768;
  centerCanvas.height = 768;
  const centerContext = centerCanvas.getContext('2d');
  const centerReadoutTexture = new THREE.CanvasTexture(centerCanvas);
  centerReadoutTexture.colorSpace = THREE.SRGBColorSpace;
  const centerFaceRoot = new THREE.Group();
  centerFaceRoot.rotation.x = -Math.PI / 2;
  centerFaceRoot.position.set(
    0,
    TABLE_TOP_Y + CENTER_THICKNESS + .002,
    0,
  );
  const centerFaceTurn = new THREE.Group();
  centerFaceRoot.add(centerFaceTurn);
  tableGroup.add(centerFaceRoot);
  const centerFaceMaterial = new THREE.MeshStandardMaterial({
    roughness: .68,
    metalness: .04,
    side: THREE.DoubleSide,
  });
  const centerFace = new THREE.Mesh(
    new THREE.PlaneGeometry(CENTER_SIZE * .995, CENTER_SIZE * .995),
    centerFaceMaterial,
  );
  centerFace.position.z = .001;
  centerFaceTurn.add(centerFace);
  const centerReadout = new THREE.Mesh(
    new THREE.PlaneGeometry(CENTER_SIZE * .995, CENTER_SIZE * .995),
    new THREE.MeshBasicMaterial({
      map: centerReadoutTexture,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  centerReadout.position.z = .003;
  centerFaceRoot.add(centerReadout);

  const centerInfoCanvas = document.createElement('canvas');
  centerInfoCanvas.width = 720;
  centerInfoCanvas.height = 520;
  const centerInfoContext = centerInfoCanvas.getContext('2d');
  const centerInfoTexture = new THREE.CanvasTexture(centerInfoCanvas);
  centerInfoTexture.colorSpace = THREE.SRGBColorSpace;
  const centerInfo = new THREE.Mesh(
    new THREE.PlaneGeometry(CENTER_SIZE * .55, CENTER_SIZE * .44),
    new THREE.MeshBasicMaterial({
      map: centerInfoTexture,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  centerInfo.position.z = .005;
  centerFaceTurn.add(centerInfo);

  const handRoot = new THREE.Group();
  const meldRoot = new THREE.Group();
  const riverRoot = new THREE.Group();
  const stickRoot = new THREE.Group();
  tableGroup.add(handRoot, meldRoot, riverRoot, stickRoot);
  const carriedRoot = new THREE.Group();
  scene.add(carriedRoot);

  let roomTexture = null;
  let atlasTexture = null;
  let backTexture = null;
  let atlasFaces = new Map();
  let tileTemplate = null;
  let ready = false;
  let started = false;
  let currentSnapshot = null;
  let geometrySignature = '';
  let centerSignature = '';
  let frameHandle = 0;
  let idleFrameTimer = null;
  let animationWatchdogHandle = null;
  let hasPresentedFrame = false;
  let resizeObserver = null;
  let currentTableUrl = '';
  let currentBackUrl = '';
  let currentCenterUrl = '';
  const tableTextures = new Map();
  const backTextures = new Map();
  const centerTextures = new Map();
  const sharedUniforms = {
    atlas: { value: null },
    back: { value: null },
  };
  const riverTiles = [[], [], [], []];
  const handTiles = [[], [], [], []];
  let armRoot = null;
  let armModel = null;
  let forearmBone = null;
  let forearmBaseQuaternion = null;
  let tileSocket = null;
  let middleSocket = null;
  let armBaseQuaternion = new THREE.Quaternion();
  let armScale = 1;
  let carriedTile = null;
  let carriedStick = null;
  let discardAnimation = null;
  let winAnimation = null;
  let hiddenCallTile = null;
  let hiddenDrawTile = null;
  let hiddenWinTile = null;
  const hiddenRiverTiles = new Map();
  let lastDiscardKey = '';
  let lastWinKey = '';
  let lastFrameTime = performance.now();
  let lastHitSignature = '';

  const tileVertexShader = `
    varying vec3 vLocal;
    varying vec3 vNormal;
    varying vec3 vViewNormal;
    void main() {
      vLocal = position;
      vNormal = normal;
      vViewNormal = normalize(normalMatrix * normal);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `;
  const tileFragmentShader = `
    uniform sampler2D uFaceAtlas;
    uniform sampler2D uBackTexture;
    uniform vec4 uFaceRect;
    uniform float uFaceUp;
    uniform float uWidth;
    uniform float uHeight;
    uniform float uHighlight;
    varying vec3 vLocal;
    varying vec3 vNormal;
    varying vec3 vViewNormal;
    void main() {
      vec3 normal = normalize(vNormal);
      float broadFace = abs(normal.z);
      vec2 plane = vec2(vLocal.x / uWidth + .5, vLocal.y / uHeight);
      vec3 color;
      if (broadFace > .52) {
        if (normal.z > 0.0 && uFaceUp > .5) {
          vec2 uv = vec2(
            mix(uFaceRect.x, uFaceRect.z, plane.x),
            mix(uFaceRect.y, uFaceRect.w, plane.y)
          );
          color = texture2D(uFaceAtlas, uv).rgb;
        } else {
          color = texture2D(uBackTexture, vec2(1.0 - plane.x, plane.y)).rgb;
        }
      } else {
        float shade = clamp(normal.y * .22 + normal.x * .17 + .83, .66, 1.04);
        color = vec3(.96, .925, .84) * shade;
      }
      float light = clamp(
        .7 + dot(normalize(vViewNormal), normalize(vec3(.32, .66, .68))) * .28,
        .58,
        1.0
      );
      color *= light;
      if (uHighlight > 6.5 && uHighlight < 7.5) {
        // 绝听：牌面中间保持可读，四周压出一圈实心黑边。
        float rim = smoothstep(.34, .495, max(abs(plane.x - .5), abs(plane.y - .5)));
        color = mix(color, vec3(.02, .02, .03), rim * .96);
        color *= .92;
      } else if (uHighlight > .5) {
        float edge = smoothstep(.26, .49, max(abs(plane.x - .5), abs(plane.y - .5)));
        vec3 trim = uHighlight < 1.5
          ? vec3(1.0, .84, .26)       // 选中 / 同牌对照 · 黄
          : uHighlight < 2.5
            ? vec3(1.0, .66, .20)     // 推荐 · 橙
            : uHighlight < 3.5
              ? vec3(.26, .93, .50)   // 宝牌 · 绿
              : uHighlight < 4.5
                ? vec3(.72, .45, 1.0) // 打出听牌 · 紫
                : uHighlight < 5.5
                  ? vec3(.28, .66, 1.0) // 可立直 · 蓝
                  : uHighlight < 6.5
                    ? vec3(.96, .24, .24) // 振听 · 红
                    : vec3(.90, .95, 1.0); // 最新舍牌 · 冷白
        float tintStrength = uHighlight < 2.5
          ? .40
          : uHighlight < 3.5 ? .22 : uHighlight > 7.5 ? .10 : .34;
        float edgeStrength = uHighlight < 2.5
          ? .68
          : uHighlight < 3.5 ? .42 : uHighlight > 7.5 ? .40 : .62;
        color = mix(color, trim, edge * edgeStrength);
        color = mix(color, trim, tintStrength);
      }
      gl_FragColor = vec4(color, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }
  `;

  function createTileMaterial(tile, faceUp, highlight = 0) {
    const rect = atlasFaces.get(tileAssetName(tile)) || [0, 0, 1, 1];
    return new THREE.ShaderMaterial({
      uniforms: {
        uFaceAtlas: sharedUniforms.atlas,
        uBackTexture: sharedUniforms.back,
        uFaceRect: { value: new THREE.Vector4(...rect) },
        uFaceUp: { value: faceUp ? 1 : 0 },
        uWidth: { value: .019 },
        uHeight: { value: .026 },
        uHighlight: { value: Number(highlight) || 0 },
      },
      vertexShader: tileVertexShader,
      fragmentShader: tileFragmentShader,
      side: THREE.DoubleSide,
    });
  }

  function createTile(tile, { faceUp = true, flat = false, highlight = 0 } = {}) {
    const root = new THREE.Group();
    const mesh = new THREE.Mesh(
      tileTemplate.geometry,
      createTileMaterial(tile, faceUp, highlight),
    );
    mesh.scale.setScalar(TILE_SCALE);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    if (flat) {
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.z = TILE_H / 2;
      root.position.y = TABLE_TOP_Y + TILE_D / 2;
    } else {
      root.position.y = TABLE_TOP_Y;
    }
    root.add(mesh);
    root.userData.tile = tile;
    root.userData.faceUp = faceUp;
    return root;
  }

  function createRiichiStick(seat = null) {
    const root = new THREE.Group();
    const bodyMaterial = new THREE.MeshPhysicalMaterial({
      color: '#fff3d4',
      roughness: .32,
      metalness: .03,
      clearcoat: .26,
      clearcoatRoughness: .36,
    });
    const dotMaterial = new THREE.MeshPhysicalMaterial({
      color: '#c92835',
      emissive: '#6c0710',
      emissiveIntensity: .14,
      roughness: .3,
      metalness: .05,
      clearcoat: .35,
    });
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(
        RIICHI_STICK_LENGTH,
        RIICHI_STICK_HEIGHT,
        RIICHI_STICK_WIDTH,
      ),
      bodyMaterial,
    );
    body.castShadow = true;
    body.receiveShadow = true;
    root.add(body);

    const dot = new THREE.Mesh(
      new THREE.CylinderGeometry(
        RIICHI_STICK_WIDTH * .34,
        RIICHI_STICK_WIDTH * .34,
        .005,
        24,
      ),
      dotMaterial,
    );
    dot.position.y = RIICHI_STICK_HEIGHT / 2 + .002;
    dot.castShadow = true;
    root.add(dot);

    root.userData.seat = Number.isInteger(seat) ? seat : null;
    root.userData.length = RIICHI_STICK_LENGTH;
    root.userData.width = RIICHI_STICK_WIDTH;
    return root;
  }

  function textureFrom(url, { pixelated = false, mipmaps = pixelated } = {}) {
    return loader.loadAsync(url).then((texture) => {
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = maxAnisotropy;
      texture.minFilter = mipmaps
        ? THREE.LinearMipmapLinearFilter
        : THREE.LinearFilter;
      texture.magFilter = THREE.LinearFilter;
      texture.wrapS = THREE.ClampToEdgeWrapping;
      texture.wrapT = THREE.ClampToEdgeWrapping;
      texture.generateMipmaps = true;
      return texture;
    });
  }

  async function preloadTextureMap(urls, target, textureOptions = {}) {
    const unique = [...new Set(urls.map((url) => new URL(url, location.href).href)
      .filter(Boolean))];
    await Promise.all(unique.map(async (url) => {
      target.set(url, await textureFrom(url, textureOptions));
    }));
  }

  function mount() {
    const stage = stageHost();
    if (!stage) {
      canvas.remove();
      hitLayer.remove();
      hitLayer.replaceChildren();
      return false;
    }
    if (canvas.parentElement !== stage) stage.appendChild(canvas);
    if (hitLayer.parentElement !== stage) stage.appendChild(hitLayer);
    return true;
  }

  function resize() {
    const stage = stageHost();
    if (!stage) return;
    const width = Math.max(1, stage.clientWidth);
    const height = Math.max(1, stage.clientHeight);
    renderer.setPixelRatio(renderPixelRatio());
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }

  function updateCenter(snapshot, now = performance.now()) {
    if (!snapshot) return;
    const liveCountdown = Number.isFinite(snapshot.countdownEndsAt)
      ? Math.max(0, Math.ceil((snapshot.countdownEndsAt - now) / 1000))
      : snapshot.countdown;
    const deferredRiichiSeat = discardAnimation?.kind === 'discard'
      && discardAnimation.riichi
      && !discardAnimation.placed
      ? discardAnimation.seat
      : -1;
    const visibleRiichi = snapshot.riichi.map((occupied, seat) => (
      occupied && seat !== deferredRiichiSeat
    ));
    const signature = [
      snapshot.dealer,
      snapshot.activeSeat,
      snapshot.roundWind,
      snapshot.roundNumber,
      snapshot.honba,
      snapshot.wallCount,
      liveCountdown,
      visibleRiichi.join(','),
      snapshot.phase,
    ].join('|');
    if (signature === centerSignature) return;
    centerSignature = signature;

    const ctx = centerContext;
    ctx.clearRect(0, 0, centerCanvas.width, centerCanvas.height);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const corners = [
      [679, 679, 0, 0],
      [679, 89, -Math.PI / 2, 1],
      [89, 89, Math.PI, 2],
      [89, 679, Math.PI / 2, 3],
    ];
    corners.forEach(([x, y, rotation, seat]) => {
      const active = snapshot.activeSeat === seat && snapshot.phase !== 'result';
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rotation);
      ctx.fillStyle = active ? '#ffe39a' : 'rgba(225,241,229,.84)';
      ctx.font = `900 ${active ? 124 : 118}px "Microsoft YaHei", sans-serif`;
      const label = seatWindLabel(seat, snapshot.dealer);
      const metrics = ctx.measureText(label);
      const opticalX = (metrics.actualBoundingBoxLeft - metrics.actualBoundingBoxRight) / 2;
      const opticalY = (metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2;
      ctx.shadowColor = active ? 'rgba(255,219,126,.9)' : 'rgba(0,0,0,.55)';
      ctx.shadowBlur = active ? 16 : 5;
      ctx.fillText(label, opticalX, opticalY);
      ctx.restore();
    });

    centerReadoutTexture.needsUpdate = true;

    const info = centerInfoContext;
    info.clearRect(0, 0, centerInfoCanvas.width, centerInfoCanvas.height);
    info.textAlign = 'center';
    info.textBaseline = 'middle';
    info.shadowColor = 'rgba(0,0,0,.72)';
    info.shadowBlur = 10;
    info.fillStyle = '#fff0c3';
    info.font = '900 58px "Microsoft YaHei", sans-serif';
    info.fillText(
      `${roundWindName(snapshot.roundWind)}${roundNumberName(snapshot.roundNumber)}局 ${snapshot.honba}本场`,
      360,
      88,
    );
    if (Number.isFinite(liveCountdown)) {
      info.fillStyle = liveCountdown <= 5 ? '#ffd0a8' : '#d8f6e2';
      info.font = '900 104px "Microsoft YaHei", sans-serif';
      info.fillText(String(liveCountdown), 360, 258);
    }
    info.shadowBlur = 0;
    info.fillStyle = '#c7e6d2';
    info.font = `900 ${CENTER_WALL_COUNT_FONT_PX}px "Microsoft YaHei", sans-serif`;
    info.fillText(`余 ${snapshot.wallCount}`, 360, 402);
    centerInfoTexture.needsUpdate = true;
  }

  function clearHandsAndRivers() {
    hiddenCallTile = null;
    hiddenDrawTile = null;
    hiddenWinTile = null;
    hiddenRiverTiles.clear();
    disposeGroup(handRoot);
    disposeGroup(meldRoot);
    disposeGroup(riverRoot);
    disposeGroup(stickRoot);
    for (const seat of [0, 1, 2, 3]) {
      riverTiles[seat].length = 0;
      handTiles[seat].length = 0;
    }
  }

  function renderHands(snapshot) {
    for (let seat = 0; seat < 4; seat += 1) {
      const hand = snapshot.hands[seat] || [];
      const melds = snapshot.melds[seat] || [];
      const winTarget = winAnimation?.winner === seat ? winAnimation : null;
      // The winning tile belongs to the winner's own hand slot. Prefer that
      // immutable index over the live draw slot so a ron hand can never hide
      // or animate a tile from the discarder's seat.
      let drawnIndex = winTarget
        && winTarget.index !== null
        && winTarget.index >= 0
        && winTarget.index < hand.length
        ? winTarget.index
        : seat === snapshot.drawnSeat
          ? snapshot.drawnIndex
          : null;
      const expectedDrawnTile = winTarget?.tile ?? (
        seat === snapshot.drawnSeat ? snapshot.drawnValue : null
      );
      if (drawnIndex !== null
        && Number.isInteger(expectedDrawnTile)
        && hand[drawnIndex] !== expectedDrawnTile) {
        const recovered = hand.lastIndexOf(expectedDrawnTile);
        drawnIndex = recovered >= 0 ? recovered : null;
      }
      const plan = seatPlan(hand.length, melds, drawnIndex);
      let cursor = plan.meldStart;
      const reveal = Boolean(snapshot.revealSeats[seat]);
      const watchedTile = integerOrNull(snapshot.watchedTile);
      const animatedDraw = discardAnimation?.kind === 'draw'
        && discardAnimation.seat === seat
        ? discardAnimation
        : null;
      const doraIndices = new Set(
        seat === 0 ? snapshot.doraIndices : [],
      );
      const doraTiles = new Set(snapshot.doraTiles || []);
      const hintDiscardIndices = new Set(
        seat === 0 ? snapshot.hintDiscardIndices : [],
      );
      const liveTenpaiDiscardIndices = new Set(
        seat === 0 ? snapshot.liveTenpaiDiscardIndices : [],
      );
      const riichiHintIndices = new Set(
        seat === 0 ? snapshot.riichiHintIndices : [],
      );
      const furitenDiscardIndices = new Set(
        seat === 0 ? snapshot.furitenDiscardIndices : [],
      );
      const deadWaitIndices = new Set(
        seat === 0 ? snapshot.deadWaitIndices : [],
      );
      const displaySlots = plan.handCenters;
      const displayOrder = handDisplayOrder(
        hand,
        drawnIndex,
        snapshot.handOrders?.[seat],
      );
      for (let slot = 0; slot < displayOrder.length; slot += 1) {
        const index = displayOrder[slot];
        const tileValue = Number(hand[index]);
        const selected = seat === 0 && snapshot.selectedIndex === index;
        const recommended = seat === 0 && snapshot.recommendedIndex === index;
        const isDora = seat === 0 && doraIndices.has(index);
        // 风险提示逐张覆盖：绝听 > 振听 > 选中 > 推荐 > 立直 > 活听 > 宝牌。
        const highlight = deadWaitIndices.has(index)
          ? 7
          : furitenDiscardIndices.has(index)
            ? 6
            : selected
              ? 1
              : recommended
                ? 2
                : riichiHintIndices.has(index)
                  ? 5
                  : liveTenpaiDiscardIndices.has(index)
                    ? 4
                    : isDora ? 3 : 0;
        const tile = createTile(tileValue, {
          faceUp: reveal,
          flat: snapshot.flatHands
            || Boolean(snapshot.flatSeats[seat])
            || Boolean(winTarget?.flatSeat),
          highlight,
        });
        const center = displaySlots[slot] ?? 0;
        const point = toWorldPoint(center, SEAT_EDGE, seat);
        tile.position.x = point.x;
        tile.position.z = point.z;
        tile.rotation.y = SEAT_YAW[seat];
        tile.userData.seat = seat;
        tile.userData.handIndex = index;
        if (animatedDraw
          && index === animatedDraw.index
          && !discardAnimation.placed) {
          tile.visible = false;
          hiddenDrawTile = tile;
        } else if (winTarget
          && index === drawnIndex
          && !winTarget.placed) {
          tile.visible = false;
          hiddenWinTile = tile;
        }
        handRoot.add(tile);
        handTiles[seat].push(tile);
      }
      if (!melds.length) continue;
      const animatedCall = discardAnimation?.kind === 'call'
        && discardAnimation.seat === seat
        ? callTilePlacement(hand.length, melds, discardAnimation, seat)
        : null;
      melds.forEach((meld, meldIndex) => {
        const tiles = Array.isArray(meld?.tiles) ? meld.tiles : [];
        const hidden = new Set(
          Array.isArray(meld?.backIndices)
            ? meld.backIndices.map(Number)
            : meld?.type === 'ankan' ? [0, Math.max(0, tiles.length - 1)] : [],
        );
        tiles.forEach((tileValue, tileIndex) => {
          const step = meldTileStep(meld, tileIndex);
          const point = toWorldPoint(cursor + step / 2, SEAT_EDGE, seat);
          cursor += step;
          const tile = createTile(Number(tileValue), {
            faceUp: !hidden.has(tileIndex),
            flat: true,
            // 暗杠不再叠淡色（会被看成一层灰影）；只保留同牌黄色与宝牌绿色。
            highlight: Number(tileValue) === watchedTile
              ? 1
              : doraTiles.has(Number(tileValue)) ? 3 : 0,
          });
          tile.position.x = point.x;
          tile.position.z = point.z;
          tile.rotation.y = SEAT_YAW[seat]
            + (isHorizontalMeldTile(meld, tileIndex) ? Math.PI / 2 : 0);
          if (animatedCall?.meldIndex === meldIndex
            && animatedCall.tileIndex === tileIndex
            && !discardAnimation.placed) {
            tile.visible = false;
            hiddenCallTile = tile;
          }
          meldRoot.add(tile);
        });
        if (meldIndex < melds.length - 1) cursor += MELD_GROUP_GAP;
      });
    }
  }

  function renderRivers(snapshot) {
    const watchedTile = integerOrNull(snapshot.watchedTile);
    for (let seat = 0; seat < 4; seat += 1) {
      const river = snapshot.rivers[seat] || [];
      for (let index = 0; index < river.length; index += 1) {
        const riverTileValue = Number(river[index]);
        const tile = createTile(riverTileValue, {
          faceUp: true,
          flat: true,
          highlight: riverTileValue === watchedTile
            ? 1
            : index === river.length - 1 ? 8 : 0,
        });
        const point = riverSlot(seat, index, snapshot);
        tile.position.x = point.x;
        tile.position.z = point.z;
        tile.rotation.y = SEAT_YAW[seat]
          + (isSidewaysTile(snapshot.riichiDiscardIndices, seat, index)
            ? Math.PI / 2
            : 0);
        tile.userData.seat = seat;
        tile.userData.riverIndex = index;
        // Future authoritative discards are hidden until their own gesture
        // reaches the target. This prevents a riichi tsumogiri tile from
        // appearing in the river before the draw has been shown.
        const slotKey = `${seat}:${index}`;
        const activeDiscard = discardAnimation?.kind === 'discard'
          && discardAnimation.seat === seat
          && discardAnimation.index === index;
        // During riichi, placing the stick rebuilds the river while the
        // same discard animation is still active. Once the tile has reached
        // its slot, keep it visible through that rebuild. The previous check
        // hid it again from hiddenRiverSlots, causing a brief disappear /
        // reappear exactly while the stick was being placed.
        const hiddenBySnapshot = snapshot.hiddenRiverSlots.includes(slotKey)
          && !(activeDiscard && discardAnimation.placed);
        if (hiddenBySnapshot || (activeDiscard && !discardAnimation.placed)) {
          tile.visible = false;
          hiddenRiverTiles.set(slotKey, tile);
        }
        riverRoot.add(tile);
        riverTiles[seat].push(tile);
      }
    }
  }

  function renderRiichiSticks(snapshot) {
    const deferredSeat = discardAnimation?.riichi && !discardAnimation.riichiStickPlaced
      ? discardAnimation.seat
      : -1;
    for (let seat = 0; seat < 4; seat += 1) {
      if (!snapshot.riichi[seat] || seat === deferredSeat) continue;
      const stick = createRiichiStick(seat);
      const point = riichiStickPoint(seat);
      stick.position.copy(point);
      stick.rotation.y = SEAT_YAW[seat];
      stick.userData.slotPoint = {
        x: point.x,
        y: point.y,
        z: point.z,
      };
      stickRoot.add(stick);
    }
  }

  function rebuildTableGeometry(snapshot) {
    clearHandsAndRivers();
    renderHands(snapshot);
    renderRivers(snapshot);
    renderRiichiSticks(snapshot);
    lastHitSignature = '';
  }

  function geometryKey(snapshot) {
    return JSON.stringify({
      hands: snapshot.hands,
      melds: snapshot.melds.map((melds) => (melds || []).map((meld) => ({
        type: meld?.type,
        tiles: meld?.tiles,
        called: meld?.called,
        calledIndex: meld?.calledIndex,
        backIndices: meld?.backIndices,
      }))),
      rivers: snapshot.rivers,
      revealSeats: snapshot.revealSeats,
      flatHands: snapshot.flatHands,
      flatSeats: snapshot.flatSeats,
      selectedIndex: snapshot.selectedIndex,
      recommendedIndex: snapshot.recommendedIndex,
      watchedTile: snapshot.watchedTile,
      drawnIndex: snapshot.drawnIndex,
      drawnSeat: snapshot.drawnSeat,
      handOrders: snapshot.handOrders,
      doraIndices: snapshot.doraIndices,
      doraTiles: snapshot.doraTiles,
      hintDiscardIndices: snapshot.hintDiscardIndices,
      liveTenpaiDiscardIndices: snapshot.liveTenpaiDiscardIndices,
      riichiHintIndices: snapshot.riichiHintIndices,
      furitenDiscardIndices: snapshot.furitenDiscardIndices,
      deadWaitIndices: snapshot.deadWaitIndices,
      hiddenRiverSlots: snapshot.hiddenRiverSlots,
      drawPending: snapshot.drawPending?.key || '',
      riichi: snapshot.riichi,
      riichiDiscardIndices: snapshot.riichiDiscardIndices,
      winAnimation: snapshot.winAnimation?.key || '',
    });
  }

  function positionArmToward(seat, target, move, travelPhase = 0, activeAnimation = null) {
    const safeMove = THREE.MathUtils.clamp(move, 0, 1);
    const start = ARM_START_POSITIONS[seat] || ARM_START_POSITIONS[0];
    const carriedObject = carriedStick || carriedTile;
    const carriedPlaced = carriedStick
      ? Boolean(activeAnimation?.riichiStickPlaced)
      : Boolean(activeAnimation?.placed);
    // A live draw is carried as an upright hand tile. The replay god view
    // opens every hand flat, so its draw animation must use the same flat
    // transport pose or the hand jumps when the tile reaches the table.
    const isUprightCarry = Boolean(
      carriedTile
      && activeAnimation
      && activeAnimation.kind === 'draw'
      && activeAnimation.uprightCarry,
    );
    const settleTarget = target.clone();
    if (isUprightCarry) settleTarget.y = TABLE_TOP_Y;
    else if (carriedTile) settleTarget.y = TABLE_TOP_Y + TILE_D / 2;
    if (!armRoot || !tileSocket || !middleSocket) {
      // The draw/discard gesture owns the tile even if the optional arm model
      // has not resolved yet. Keep the tile motion as the fallback so a slow
      // resource never turns the action into a sudden teleport.
      if (carriedObject) {
        carriedRoot.position.lerpVectors(start, settleTarget, safeMove);
        carriedObject.rotation.y = SEAT_YAW[seat]
          + (carriedTile && activeAnimation?.horizontal ? Math.PI / 2 : 0);
        carriedRoot.visible = !carriedPlaced;
      }
      canvas.dataset.armProgress = safeMove.toFixed(3);
      return;
    }
    armRoot.quaternion.copy(armBaseQuaternion);
    armRoot.position.set(0, 0, 0);
    armRoot.updateMatrixWorld(true);
    const endpoint = new THREE.Vector3();
    tileSocket.getWorldPosition(endpoint);
    const socketOffset = endpoint.clone().sub(armRoot.position);
    const baseHeading = Math.atan2(-socketOffset.z, socketOffset.x);
    const desiredHeading = Math.atan2(-(target.z - start.z), target.x - start.x);
    const entry = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      desiredHeading - baseHeading,
    );
    const rotatedOffset = socketOffset.clone().applyQuaternion(entry);
    const holdTarget = target.clone();
    holdTarget.y += TILE_D * .58;
    const finalPosition = holdTarget.clone().sub(rotatedOffset);
    armRoot.position.lerpVectors(start, finalPosition, safeMove);
    armRoot.quaternion.copy(entry).multiply(armBaseQuaternion);
    if (forearmBone && forearmBaseQuaternion) {
      forearmBone.quaternion
        .copy(forearmBaseQuaternion)
        .multiply(new THREE.Quaternion().setFromAxisAngle(
          new THREE.Vector3(-.228, .323, .919).normalize(),
          travelPhase * THREE.MathUtils.degToRad(7),
        ));
    }
    if (carriedObject) {
      armRoot.updateMatrixWorld(true);
      const grip = new THREE.Vector3();
      tileSocket.getWorldPosition(grip);
      carriedRoot.position.copy(grip);
      // Put the tile just beyond the palm instead of burying it inside the
      // hand mesh. The small forward offset also keeps the face readable while
      // the arm travels from the owner's screen edge toward the hand slot.
      const approach = target.clone().sub(grip);
      approach.y = 0;
      if (approach.lengthSq() > 1e-8) {
        approach.normalize().multiplyScalar(TILE_D * .72);
        carriedRoot.position.add(approach);
      }
      carriedRoot.position.y -= TILE_D * .58;
      // During the last part of the approach, converge the held tile onto the
      // exact destination transform. The static target is revealed only after
      // this carried tile is flush with its final slot, so the handoff cannot
      // produce a small final adjustment.
      const settle = THREE.MathUtils.smoothstep(safeMove, .78, 1);
      carriedRoot.position.lerp(settleTarget, settle);
      carriedObject.rotation.y = SEAT_YAW[seat]
        + (carriedTile && activeAnimation?.horizontal ? Math.PI / 2 : 0);
      // Keep the tile in the hand through the whole approach. It is swapped
      // with the authoritative table tile on the frame after the hand reaches
      // its target, never halfway through the gesture.
      carriedRoot.visible = !carriedPlaced;
    }
    armRoot.visible = safeMove > .001;
    canvas.dataset.armProgress = safeMove.toFixed(3);
  }

  function setCarriedTileOrientation(animation, layProgress = 0) {
    if (!carriedTile) return;
    const mesh = carriedTile.children[0];
    if (!mesh) return;
    const lay = THREE.MathUtils.clamp(Number(layProgress) || 0, 0, 1);
    mesh.rotation.x = -Math.PI / 2 * lay;
    mesh.position.z = TILE_H / 2 * lay;
    const material = mesh.material;
    if (material?.uniforms?.uFaceUp) {
      const carryFaceUp = animation?.kind === 'draw'
        && Boolean(carriedTile.userData.faceUp);
      material.uniforms.uFaceUp.value = carryFaceUp ? 1 : 0;
    }
    carriedTile.userData.layProgress = lay;
  }

  function applyArmPose(seat, target, progress, activeAnimation = discardAnimation) {
    const p = THREE.MathUtils.clamp(progress, 0, 1);
    let move;
    let travelPhase;
    if (p <= .42) {
      move = 1 - Math.pow(1 - p / .42, 3);
      travelPhase = 1 - p / .42;
    } else if (p < .58) {
      move = 1;
      travelPhase = 0;
    } else {
      move = Math.pow(1 - (p - .58) / .42, 3);
      travelPhase = (p - .58) / .42;
    }
    positionArmToward(seat, target, move, travelPhase, activeAnimation);
  }

  function beginDiscardAnimation(animation, snapshot) {
    if (!animation) return;
    if (discardAnimation && discardAnimation.key === animation.key) return;
    if (discardAnimation) {
      disposeGroup(carriedRoot);
      carriedTile = null;
      carriedStick = null;
    }
    const callTarget = animation.kind === 'call'
      ? callTilePlacement(
        (snapshot.hands[animation.seat] || []).length,
        snapshot.melds[animation.seat] || [],
        animation,
        animation.seat,
      )
      : null;
    if (animation.kind === 'call' && !callTarget) {
      endDiscardAnimationVisual();
      return;
    }
    const drawPlan = animation.kind === 'draw'
      ? seatPlan(
        (snapshot.hands[animation.seat] || []).length,
        snapshot.melds[animation.seat] || [],
        animation.index,
      )
      : null;
    const drawCenter = drawPlan?.handCenters?.at(-1);
    const point = callTarget?.point
      || (Number.isFinite(drawCenter)
        ? toWorldPoint(drawCenter, SEAT_EDGE, animation.seat)
        : riverSlot(animation.seat, animation.index, snapshot));
    const horizontal = animation.kind === 'call'
      ? callTarget.horizontal
      : Boolean(animation.sideways);
    const flatDraw = animation.kind === 'draw'
      && (snapshot.flatHands || Boolean(snapshot.flatSeats?.[animation.seat]));
    const uprightCarry = animation.kind === 'draw' && !flatDraw;
    const target = new THREE.Vector3(
      point.x,
      animation.kind === 'draw'
        ? uprightCarry ? TABLE_TOP_Y + TILE_D * 1.55 : TABLE_TOP_Y + TILE_D / 2
        : TABLE_TOP_Y + TILE_D / 2,
      point.z,
    );
    const settleTarget = target.clone();
    if (animation.kind === 'draw') {
      settleTarget.y = uprightCarry ? TABLE_TOP_Y : TABLE_TOP_Y + TILE_D / 2;
    }
    discardAnimation = {
      ...animation,
      target,
      settleTarget,
      horizontal,
      uprightCarry,
      flatDraw,
      start: performance.now(),
      totalMs: animation.riichi
        ? RIICHI_ANIMATION_MS
        : animation.kind === 'draw' ? DRAW_ANIMATION_MS : DISCARD_ANIMATION_MS,
      placed: false,
      riichiStickPlaced: !animation.riichi,
      releaseQueued: false,
      riichiStage: animation.riichi ? 'discard-approach' : '',
    };
    carriedTile = createTile(animation.tile, {
      faceUp: animation.kind === 'draw'
        ? Boolean(snapshot.revealSeats[animation.seat])
        : animation.kind === 'discard'
          ? Boolean(snapshot.revealSeats[animation.seat])
        : animation.kind === 'call' && animation.callKind === 'ankan'
          ? Boolean(snapshot.revealSeats[animation.seat])
          : false,
      flat: false,
    });
    // The scene-level carrier already supplies the socket's world height.
    // Avoid adding the table height a second time and lifting the tile out of
    // the palm.
    carriedTile.position.y = 0;
    setCarriedTileOrientation(
      discardAnimation,
      discardAnimation.uprightCarry ? 0 : 1,
    );
    carriedTile.traverse((node) => {
      if (!node.isMesh) return;
      node.renderOrder = 12;
      node.frustumCulled = false;
    });
    carriedRoot.add(carriedTile);
    carriedRoot.visible = true;
    if (armRoot) armRoot.visible = true;
    ensureAnimationWatchdog();
  }

  function winHandPoint(animation, snapshot) {
    const hand = snapshot.hands[animation.winner] || [];
    const melds = snapshot.melds[animation.winner] || [];
    const winIndex = Number.isInteger(animation.index)
      && animation.index >= 0
      && animation.index < hand.length
      ? animation.index
      : Math.max(0, hand.length - 1);
    const plan = seatPlan(hand.length, melds, winIndex);
    const order = handDisplayOrder(
      hand,
      winIndex,
      snapshot.handOrders?.[animation.winner],
    );
    const slot = order.indexOf(winIndex);
    const center = slot >= 0 ? plan.handCenters[slot] : plan.handCenters.at(-1);
    if (!Number.isFinite(center)) return null;
    const point = toWorldPoint(center, SEAT_EDGE, animation.winner);
    return new THREE.Vector3(
      point.x,
      TABLE_TOP_Y + TILE_D / 2,
      point.z,
    );
  }

  function beginWinAnimation(animation, snapshot) {
    if (!animation) return;
    if (winAnimation?.key === animation.key) return;
    if (discardAnimation) endDiscardAnimationVisual();
    if (winAnimation) {
      disposeGroup(carriedRoot);
      carriedTile = null;
    }
    const target = winHandPoint(animation, snapshot);
    if (!target) {
      winAnimation = {
        ...animation,
        completed: true,
        placed: true,
        flatSeat: true,
      };
      geometrySignature = '';
      return;
    }
    // Both tsumo and ron finish entirely inside the winner's own hand area.
    // There is deliberately no gesture toward, or pull from, another seat.
    const totalMs = animation.winType === 'ron' ? 1100 : 920;
    const startedAgoMs = Math.max(0, Number(animation.startedAgoMs) || 0);
    winAnimation = {
      ...animation,
      source: target.clone(),
      target,
      start: performance.now() - startedAgoMs,
      totalMs,
      horizontal: false,
      placed: startedAgoMs >= totalMs * .7,
      flatSeat: startedAgoMs >= totalMs * .7,
      completed: startedAgoMs >= totalMs,
    };
    if (!winAnimation.completed) {
      carriedTile = createTile(animation.tile, {
        faceUp: true,
        flat: false,
      });
      carriedRoot.add(carriedTile);
      carriedRoot.visible = true;
      if (armRoot) armRoot.visible = true;
    }
    canvas.dataset.winAnimation = animation.key;
    if (winAnimation.completed || winAnimation.placed) {
      geometrySignature = '';
    }
    ensureAnimationWatchdog();
  }

  function revealWinTarget() {
    if (!winAnimation || winAnimation.placed) return;
    winAnimation.placed = true;
    winAnimation.flatSeat = true;
    carriedRoot.visible = false;
    if (hiddenWinTile) {
      hiddenWinTile.visible = true;
      hiddenWinTile = null;
    }
    if (currentSnapshot) rebuildTableGeometry(currentSnapshot);
  }

  function finishWinAnimation() {
    if (!winAnimation) return;
    winAnimation.completed = true;
    carriedRoot.visible = false;
    if (armRoot) armRoot.visible = false;
    if (carriedTile) {
      carriedRoot.remove(carriedTile);
      carriedTile = null;
    }
    canvas.dataset.armProgress = '0.000';
    stopAnimationWatchdogIfIdle();
  }

  function updateWinAnimation(now) {
    if (!winAnimation || winAnimation.completed) return;
    try {
      const progress = THREE.MathUtils.clamp(
        (now - winAnimation.start) / winAnimation.totalMs,
        0,
        1,
      );
      if (progress < .34) {
        positionArmToward(
          winAnimation.winner,
          winAnimation.target,
          1 - Math.pow(1 - progress / .34, 3),
          0,
          winAnimation,
        );
      } else if (progress < .58) {
        positionArmToward(
          winAnimation.winner,
          winAnimation.target,
          1,
          0,
          winAnimation,
        );
        revealWinTarget();
      } else {
        const retreat = Math.pow((progress - .58) / .42, 2);
        positionArmToward(
          winAnimation.winner,
          winAnimation.target,
          1 - retreat,
          retreat,
          winAnimation,
        );
      }
      if (progress >= 1) finishWinAnimation();
      canvas.dataset.winProgress = progress.toFixed(3);
    } catch (error) {
      console.warn('[riichi] 鍜岀墝鍔ㄧ敾宸茶烦杩囷紝淇濈暀鏈嶅姟绔粨绠楃姸鎬?', error);
      revealWinTarget();
      finishWinAnimation();
    }
  }

  function beginCarryingRiichiStick(seat) {
    if (carriedStick) return;
    if (carriedTile) {
      carriedRoot.remove(carriedTile);
      disposeGroup(carriedTile);
      carriedTile = null;
    }
    carriedStick = createRiichiStick(seat);
    carriedRoot.add(carriedStick);
    carriedRoot.visible = true;
    canvas.dataset.riichiStickCarried = String(seat);
  }

  function revealRiichiStick(animation) {
    if (!animation?.riichi || animation.riichiStickPlaced) return;
    animation.riichiStickPlaced = true;
    carriedRoot.visible = false;
    if (carriedStick) {
      carriedRoot.remove(carriedStick);
      disposeGroup(carriedStick);
      carriedStick = null;
    }
    // Append the point stick in place. Rebuilding every hand and river here
    // used to clear and recreate the just-discarded declaration tile for one
    // frame while the stick landed, which looked like the tile vanished and
    // immediately returned. The existing geometry is already authoritative,
    // so only the newly revealed stick needs to be added.
    const seat = Number(animation.seat);
    if (Number.isInteger(seat) && seat >= 0 && seat <= 3) {
      const stick = createRiichiStick(seat);
      const point = riichiStickPoint(seat);
      stick.position.copy(point);
      stick.rotation.y = SEAT_YAW[seat];
      stick.userData.slotPoint = {
        x: point.x,
        y: point.y,
        z: point.z,
      };
      stickRoot.add(stick);
      centerSignature = '';
    }
    canvas.dataset.riichiStickPlaced = String(animation.seat);
  }

  function revealAnimatedTargetTile(animation) {
    if (animation.kind === 'draw' && hiddenDrawTile) {
      hiddenDrawTile.visible = true;
      hiddenDrawTile = null;
    } else if (animation.kind === 'call' && hiddenCallTile) {
      hiddenCallTile.visible = true;
      hiddenCallTile = null;
    } else {
      const slotKey = `${animation.seat}:${animation.index}`;
      const riverTile = hiddenRiverTiles.get(slotKey);
      if (riverTile) {
        riverTile.visible = true;
        hiddenRiverTiles.delete(slotKey);
      }
    }
    // The carried copy is only a transport proxy. Once the authoritative
    // destination is revealed, hide it for every event, including riichi, so
    // the hand can withdraw empty before the point-stick gesture begins.
    carriedRoot.visible = false;
  }

  function endDiscardAnimationVisual(clearCarried = true) {
    const activeAnimation = discardAnimation;
    if (activeAnimation?.riichi && !activeAnimation.riichiStickPlaced) {
      revealRiichiStick(activeAnimation);
    }
    discardAnimation = null;
    carriedRoot.visible = false;
    if (armRoot) armRoot.visible = false;
    canvas.dataset.armProgress = '0.000';
    if (!clearCarried) return;
    if (carriedTile) {
      carriedRoot.remove(carriedTile);
      carriedTile = null;
    }
    if (carriedStick) {
      carriedRoot.remove(carriedStick);
      disposeGroup(carriedStick);
      carriedStick = null;
    }
    if (hiddenCallTile) hiddenCallTile.visible = true;
    if (hiddenDrawTile) hiddenDrawTile.visible = true;
    if (activeAnimation?.kind === 'discard') {
      const slotKey = `${activeAnimation.seat}:${activeAnimation.index}`;
      const riverTile = hiddenRiverTiles.get(slotKey);
      if (riverTile) riverTile.visible = true;
    }
    hiddenCallTile = null;
    hiddenDrawTile = null;
    stopAnimationWatchdogIfIdle();
  }

  function updateDiscardAnimation(now) {
    if (!discardAnimation) return;
    try {
      const elapsed = now - discardAnimation.start;
      const totalMs = Number(discardAnimation.totalMs) || 500;
      const progress = THREE.MathUtils.clamp(elapsed / totalMs, 0, 1);
      if (!discardAnimation.riichi) {
        applyArmPose(discardAnimation.seat, discardAnimation.target, progress);
        setCarriedTileOrientation(
          discardAnimation,
          discardAnimation.uprightCarry ? 0 : 1,
        );
      } else if (progress < .18) {
        const reach = 1 - Math.pow(1 - progress / .18, 3);
        positionArmToward(
          discardAnimation.seat,
          discardAnimation.target,
          reach,
          1 - progress / .18,
          discardAnimation,
        );
        setCarriedTileOrientation(discardAnimation, 1);
        discardAnimation.riichiStage = 'discard-approach';
      } else if (progress < .22) {
        positionArmToward(
          discardAnimation.seat,
          discardAnimation.target,
          1,
          0,
          discardAnimation,
        );
        setCarriedTileOrientation(discardAnimation, 1);
        discardAnimation.riichiStage = 'discard-place';
      } else if (progress < .42) {
        const retreat = Math.pow((progress - .22) / .20, 2);
        positionArmToward(
          discardAnimation.seat,
          discardAnimation.target,
          1 - retreat,
          retreat,
          discardAnimation,
        );
        discardAnimation.riichiStage = 'discard-withdraw';
      } else {
        if (!discardAnimation.placed) {
          discardAnimation.placed = true;
          discardAnimation.releaseQueued = true;
          revealAnimatedTargetTile(discardAnimation);
        }
        const stickTarget = riichiStickPoint(discardAnimation.seat);
        if (progress < .66) {
          if (!carriedStick) beginCarryingRiichiStick(discardAnimation.seat);
          const reach = 1 - Math.pow(1 - (progress - .42) / .24, 3);
          positionArmToward(
            discardAnimation.seat,
            stickTarget,
            reach,
            1 - (progress - .42) / .24,
            discardAnimation,
          );
          discardAnimation.riichiStage = 'stick-approach';
        } else if (progress < .72) {
          if (!carriedStick && !discardAnimation.riichiStickPlaced) {
            beginCarryingRiichiStick(discardAnimation.seat);
          }
          positionArmToward(
            discardAnimation.seat,
            stickTarget,
            1,
            0,
            discardAnimation,
          );
          discardAnimation.riichiStage = 'stick-place';
        } else {
          const retreat = Math.pow((progress - .72) / .28, 2);
          positionArmToward(
            discardAnimation.seat,
            stickTarget,
            1 - retreat,
            retreat,
            discardAnimation,
          );
          discardAnimation.riichiStage = 'stick-withdraw';
        }
      }
      // The hand reaches its target at .58. Queue the swap for the following
      // frame so the source tile is never replaced while the arm is still
      // travelling toward the table.
      const releaseProgress = discardAnimation.riichi
        ? .22
        : discardAnimation.kind === 'draw'
          ? DRAW_RELEASE_PROGRESS
          : CARRY_RELEASE_PROGRESS;
      if (!discardAnimation.placed && progress >= releaseProgress && !discardAnimation.releaseQueued) {
        discardAnimation.releaseQueued = true;
      } else if (!discardAnimation.placed && discardAnimation.releaseQueued) {
        discardAnimation.placed = true;
        revealAnimatedTargetTile(discardAnimation);
      }
      if (discardAnimation.riichi
        && discardAnimation.placed
        && progress >= .70
        && !discardAnimation.riichiStickPlaced) {
        revealRiichiStick(discardAnimation);
      }
      if (progress >= 1) {
        if (!discardAnimation.placed) {
          discardAnimation.placed = true;
          revealAnimatedTargetTile(discardAnimation);
        }
        if (!discardAnimation.riichiStickPlaced) {
          revealRiichiStick(discardAnimation);
        }
        endDiscardAnimationVisual();
      }
    } catch (error) {
      // A malformed rig or an unavailable animation resource must never keep
      // the board from accepting newer authoritative snapshots.
      console.warn('[riichi] 出牌动画已跳过，继续使用服务端牌河状态', error);
      endDiscardAnimationVisual();
    }
  }

  function convexHull(points) {
    if (points.length <= 1) return points;
    const sorted = points
      .slice()
      .sort((left, right) => left.x - right.x || left.y - right.y);
    const cross = (origin, left, right) => (
      (left.x - origin.x) * (right.y - origin.y)
      - (left.y - origin.y) * (right.x - origin.x)
    );
    const lower = [];
    for (const point of sorted) {
      while (lower.length >= 2
        && cross(lower[lower.length - 2], lower[lower.length - 1], point) <= 0.01) {
        lower.pop();
      }
      lower.push(point);
    }
    const upper = [];
    for (let index = sorted.length - 1; index >= 0; index -= 1) {
      const point = sorted[index];
      while (upper.length >= 2
        && cross(upper[upper.length - 2], upper[upper.length - 1], point) <= 0.01) {
        upper.pop();
      }
      upper.push(point);
    }
    lower.pop();
    upper.pop();
    return lower.concat(upper);
  }

  function projectedTileHull(tile) {
    if (!tile?.visible) return null;
    tile.updateWorldMatrix(true, true);
    const width = renderer.domElement.clientWidth;
    const height = renderer.domElement.clientHeight;
    const points = [];
    const projected = new THREE.Vector3();
    tile.traverse((node) => {
      if (!node.isMesh || node.visible === false || !node.geometry) return;
      const geometry = node.geometry;
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      const box = geometry.boundingBox;
      if (!box || box.isEmpty()) return;
      for (const x of [box.min.x, box.max.x]) {
        for (const y of [box.min.y, box.max.y]) {
          for (const z of [box.min.z, box.max.z]) {
            projected
              .set(x, y, z)
              .applyMatrix4(node.matrixWorld)
              .project(camera);
            if (!Number.isFinite(projected.x)
              || !Number.isFinite(projected.y)
              || !Number.isFinite(projected.z)) continue;
            points.push({
              x: (projected.x * .5 + .5) * width,
              y: (-projected.y * .5 + .5) * height,
            });
          }
        }
      }
    });
    const hull = convexHull(points);
    return hull.length >= 3 ? hull : null;
  }

  function hitHullSignature(hull) {
    return hull
      ? hull.map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(';')
      : '';
  }

  function syncHandHits(snapshot) {
    if (!hitLayer.isConnected || !snapshot) return;
    if (snapshot.interactive === false) {
      hitLayer.replaceChildren();
      hitLayer.style.display = 'none';
      return;
    }
    hitLayer.style.display = 'block';
    const reveal = snapshot.revealSeats[0];
    const hand = snapshot.hands[0] || [];
    const doraIndices = new Set(snapshot.doraIndices || []);
    const hintDiscardIndices = new Set(snapshot.hintDiscardIndices || []);
    const liveTenpaiDiscardIndices = new Set(snapshot.liveTenpaiDiscardIndices || []);
    const riichiHintIndices = new Set(snapshot.riichiHintIndices || []);
    const furitenDiscardIndices = new Set(snapshot.furitenDiscardIndices || []);
    const deadWaitIndices = new Set(snapshot.deadWaitIndices || []);
    const signature = [
      snapshot.selectedIndex,
      snapshot.recommendedIndex,
      snapshot.drawnIndex,
      snapshot.discardAnimation?.key,
      snapshot.discardAnimation?.kind,
      discardAnimation?.placed,
      snapshot.flatSeats?.map(Boolean).join(','),
      winAnimation?.key,
      winAnimation?.placed,
      [...doraIndices].join(','),
      [...hintDiscardIndices].join(','),
      [...liveTenpaiDiscardIndices].join(','),
      [...riichiHintIndices].join(','),
      [...furitenDiscardIndices].join(','),
      [...deadWaitIndices].join(','),
      snapshot.flatHands,
      snapshot.cameraAzimuth,
      reveal,
      hand.join(','),
      handTiles[0].map((tile) => (
        `${tile.visible ? 1 : 0}:${hitHullSignature(projectedTileHull(tile))}`
      )).join('|'),
    ].join('|');
    if (signature === lastHitSignature) return;
    lastHitSignature = signature;
    const fragment = document.createDocumentFragment();
    handTiles[0].forEach((tile) => {
      if (!tile.visible) return;
      const index = Number(tile.userData.handIndex);
      if (!Number.isInteger(index)) return;
      const deadWait = deadWaitIndices.has(index);
      const furiten = !deadWait && furitenDiscardIndices.has(index);
      const liveTenpai = !deadWait && !furiten && liveTenpaiDiscardIndices.has(index);
      const hull = projectedTileHull(tile);
      if (!hull) return;
      const left = Math.min(...hull.map((point) => point.x));
      const top = Math.min(...hull.map((point) => point.y));
      const right = Math.max(...hull.map((point) => point.x));
      const bottom = Math.max(...hull.map((point) => point.y));
      if (right <= left || bottom <= top) return;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `table-3d-hand-hit${snapshot.selectedIndex === index ? ' is-selected' : ''}${liveTenpai ? ' is-live-tenpai-discard' : ''}${furiten ? ' is-furiten-discard' : ''}${deadWait ? ' is-dead-wait-discard' : ''}`;
      button.dataset.handIndex = String(index);
      button.dataset.handValue = String(hand[index]);
      if (liveTenpai) button.dataset.liveTenpaiDiscard = 'true';
      if (furiten) button.dataset.furitenDiscard = 'true';
      if (deadWait) button.dataset.deadWaitDiscard = 'true';
      const markerLabels = [
        snapshot.drawnSeat === 0 && snapshot.drawnIndex === index
          ? ['draw-marker', '摸'] : null,
        doraIndices.has(index) ? ['dora-marker', '宝'] : null,
        deadWait
          ? ['dead-wait-marker', '绝']
          : furiten
            ? ['furiten-discard-marker', '振']
            : riichiHintIndices.has(index)
              ? ['riichi-marker', '立']
              : hintDiscardIndices.has(index) ? ['tenpai-marker', '听'] : null,
        snapshot.recommendedIndex === index ? ['hint-marker', '荐'] : null,
      ].filter(Boolean);
      let markerStack = null;
      if (markerLabels.length) {
        markerStack = document.createElement('span');
        markerStack.className = 'tile-3d-marker-stack';
        markerLabels.forEach(([className, label]) => {
          const marker = document.createElement('span');
          marker.className = className;
          marker.textContent = label;
          markerStack.appendChild(marker);
        });
      }
      const polygon = hull
        .map((point) => `${(point.x - left).toFixed(2)}px ${(point.y - top).toFixed(2)}px`)
        .join(', ');
      button.style.left = `${left}px`;
      button.style.top = `${top}px`;
      button.style.width = `${right - left}px`;
      button.style.height = `${bottom - top}px`;
      button.style.clipPath = `polygon(${polygon})`;
      button.style.webkitClipPath = `polygon(${polygon})`;
      button.setAttribute('aria-label', `${tileAssetName(hand[index])} ${index + 1}`);
      fragment.appendChild(button);
      if (markerStack) {
        // The hit button is clipped to the tile silhouette. Markers must be a
        // sibling so Dora/Draw/Hint badges can extend beyond that silhouette.
        markerStack.style.left = `${Math.max(0, right - 24)}px`;
        markerStack.style.top = `${Math.max(0, top + 2)}px`;
        markerStack.style.right = 'auto';
        fragment.appendChild(markerStack);
      }
    });
    hitLayer.replaceChildren(fragment);
  }

  function presentScene(now = performance.now()) {
    if (!ready || !mount()) return false;
    const delta = Math.min(Math.max(0, now - lastFrameTime) / 1000, .05);
    lastFrameTime = now;
    if (winAnimation && !winAnimation.completed) updateWinAnimation(now);
    else updateDiscardAnimation(now);
    if (currentSnapshot) {
      updateCenter(currentSnapshot, now);
      // Snapshot azimuth is expressed in degrees, like cameraPitch. Convert
      // once at the renderer boundary so seat slots orbit by 90 degrees.
      const targetAzimuth = THREE.MathUtils.degToRad(currentSnapshot.cameraAzimuth);
      const targetElevation = THREE.MathUtils.degToRad(currentSnapshot.cameraPitch);
      cameraState.azimuth += (targetAzimuth - cameraState.azimuth)
        * Math.min(1, delta * 8);
      cameraState.elevation += (targetElevation - cameraState.elevation)
        * Math.min(1, delta * 8);
      centerFaceTurn.rotation.z = cameraState.azimuth;
    }
    const horizontal = Math.cos(cameraState.elevation) * TABLE_LAYOUT.cameraDistance;
    camera.position.set(
      Math.sin(cameraState.azimuth) * horizontal,
      Math.sin(cameraState.elevation) * TABLE_LAYOUT.cameraDistance + .15,
      Math.cos(cameraState.azimuth) * horizontal,
    );
    camera.lookAt(cameraTarget);
    renderer.render(scene, camera);
    syncHandHits(currentSnapshot);
    if (!hasPresentedFrame) {
      // Some mobile WebGL implementations suspend the first compositor update
      // until a user gesture. Flush the first buffer explicitly so the table
      // cannot remain blank until the player taps the screen.
      renderer.getContext()?.flush?.();
      hasPresentedFrame = true;
    }
    canvas.dataset.presentedAt = String(Math.round(now));
    if (currentSnapshot) document.documentElement.dataset.tableScene = 'ready';
    return true;
  }

  function cameraNeedsFrames() {
    if (!currentSnapshot) return false;
    const targetAzimuth = THREE.MathUtils.degToRad(currentSnapshot.cameraAzimuth);
    const targetElevation = THREE.MathUtils.degToRad(currentSnapshot.cameraPitch);
    return Math.abs(targetAzimuth - cameraState.azimuth) > 0.0005
      || Math.abs(targetElevation - cameraState.elevation) > 0.0005;
  }

  function scheduleIdleCountdownFrame() {
    if (idleFrameTimer !== null) return;
    if (!Number.isFinite(Number(currentSnapshot?.countdownEndsAt))) return;
    idleFrameTimer = setTimeout(() => {
      idleFrameTimer = null;
      wake();
    }, 250);
  }

  function renderFrame(now = performance.now()) {
    frameHandle = 0;
    if (!presentScene(now)) return;
    if (hasRunningSceneAnimation() || cameraNeedsFrames()) {
      frameHandle = requestAnimationFrame(renderFrame);
      return;
    }
    // The table is static. Render the centre countdown at 4fps, then stop
    // completely once the countdown disappears.
    scheduleIdleCountdownFrame();
  }

  function hasRunningSceneAnimation() {
    return Boolean(
      discardAnimation
      || (winAnimation && !winAnimation.completed),
    );
  }

  function stopAnimationWatchdogIfIdle() {
    if (hasRunningSceneAnimation() || animationWatchdogHandle === null) return;
    clearInterval(animationWatchdogHandle);
    animationWatchdogHandle = null;
    canvas.dataset.animationWatchdog = 'idle';
  }

  function ensureAnimationWatchdog() {
    if (!ready || !hasRunningSceneAnimation() || animationWatchdogHandle !== null) {
      return;
    }
    // A mobile WebView can keep timers running while suspending
    // requestAnimationFrame. Present directly from the watchdog so a draw,
    // discard, call, or win gesture always reaches its destination and reveals
    // the authoritative tile without requiring a tap or a later poll.
    animationWatchdogHandle = setInterval(() => {
      if (!ready) {
        clearInterval(animationWatchdogHandle);
        animationWatchdogHandle = null;
        return;
      }
      presentScene(performance.now());
      stopAnimationWatchdogIfIdle();
    }, 48);
    canvas.dataset.animationWatchdog = 'running';
  }

  function wake(force = false) {
    if (!ready) return;
    if (idleFrameTimer !== null) {
      clearTimeout(idleFrameTimer);
      idleFrameTimer = null;
    }
    mount();
    resize();
    if (force || !hasPresentedFrame) {
      if (frameHandle) cancelAnimationFrame(frameHandle);
      frameHandle = 0;
      presentScene(performance.now());
    }
    if (frameHandle) return;
    lastFrameTime = performance.now();
    frameHandle = requestAnimationFrame(renderFrame);
  }

  function restoreFrameLoop() {
    if (!ready) return;
    if (frameHandle) cancelAnimationFrame(frameHandle);
    frameHandle = 0;
    wake(true);
    requestAnimationFrame(() => wake(true));
  }

  function update(nextSnapshot) {
    const snapshot = normalizeSnapshot(nextSnapshot);
    currentSnapshot = snapshot;
    if (!ready) return;
    if (!snapshot) {
      if (idleFrameTimer !== null) {
        clearTimeout(idleFrameTimer);
        idleFrameTimer = null;
      }
      if (frameHandle) {
        cancelAnimationFrame(frameHandle);
        frameHandle = 0;
      }
      canvas.style.display = 'none';
      hitLayer.style.display = 'none';
      document.documentElement.dataset.tableScene = 'hidden';
      return;
    }
    canvas.style.display = 'block';
    hitLayer.style.display = 'block';
    document.documentElement.dataset.tableScene = hasPresentedFrame ? 'ready' : 'rendering';
    mount();
    resize();
    const nextGeometryKey = geometryKey(snapshot);
    const geometryChanged = nextGeometryKey !== geometrySignature;
    const winChanged = snapshot.winAnimation?.key !== lastWinKey;
    const animationChanged = snapshot.discardAnimation?.key !== lastDiscardKey;
    let winGeometryDirty = false;
    if (winChanged) {
      lastWinKey = snapshot.winAnimation?.key || '';
      if (snapshot.winAnimation) {
        beginWinAnimation(snapshot.winAnimation, snapshot);
        winGeometryDirty = true;
      } else if (winAnimation) {
        finishWinAnimation();
        winAnimation = null;
        if (hiddenWinTile) hiddenWinTile.visible = true;
        hiddenWinTile = null;
      }
    }
    if (animationChanged && !winAnimation) {
      lastDiscardKey = snapshot.discardAnimation?.key || '';
      if (snapshot.discardAnimation) {
        beginDiscardAnimation(snapshot.discardAnimation, snapshot);
      } else if (discardAnimation) {
        endDiscardAnimationVisual();
      }
    }
    if (geometryChanged || winGeometryDirty || animationChanged) {
      // Draw and call animations both replace a target that may already have
      // been rebuilt from the latest authoritative snapshot. Rebuild whenever
      // the animation key changes so the destination tile is hidden before
      // the hand starts moving. Rebuilding only for calls left a freshly
      // drawn tile visible in its separated slot before the hand arrived.
      geometrySignature = nextGeometryKey;
      rebuildTableGeometry(snapshot);
    }
    if (animationChanged
      && discardAnimation
      && discardAnimation.key === snapshot.discardAnimation?.key) {
      // Geometry/shader work can take longer than a short draw on the first
      // frame. Start the visible gesture after that work, not before it, so the
      // tile cannot skip most of its travel while the scene is being built.
      discardAnimation.start = performance.now();
    }
    updateCenter(snapshot);
    wake(geometryChanged || winGeometryDirty || animationChanged || !hasPresentedFrame);
  }

  async function setBackAsset(url) {
    const absolute = new URL(url, location.href).href;
    const texture = backTextures.get(absolute);
    if (!texture) throw new Error(`牌背材质未在启动阶段加载：${url}`);
    currentBackUrl = absolute;
    backTexture = texture;
    sharedUniforms.back.value = texture;
    wake();
    return url;
  }

  async function setTableAsset(url) {
    const absolute = new URL(url, location.href).href;
    const texture = tableTextures.get(absolute);
    if (!texture) throw new Error(`桌面材质未在启动阶段加载：${url}`);
    currentTableUrl = absolute;
    tabletopMaterial.map = texture;
    tabletopMaterial.needsUpdate = true;
    wake();
    return url;
  }

  async function setCenterAsset(url) {
    const absolute = new URL(url, location.href).href;
    const texture = centerTextures.get(absolute);
    if (!texture) throw new Error(`桌心材质未在启动阶段加载：${url}`);
    currentCenterUrl = absolute;
    centerFaceMaterial.map = texture;
    centerFaceMaterial.needsUpdate = true;
    applyCenterMaterialTheme(absolute);
    wake();
    return url;
  }

  async function start() {
    if (started) return;
    started = true;
    try {
      maxAnisotropy = renderer.capabilities.getMaxAnisotropy();
      const roomAssets = options.roomAssets || [];
      const tableAssets = [...new Set((options.tableAssets || []).map(String).filter(Boolean))];
      const backAssets = [...new Set((options.backAssets || []).map(String).filter(Boolean))];
      const centerAssets = [...new Set((options.centerAssets || []).map(String).filter(Boolean))];
      const [
        loadedRoomTexture,
        loadedAtlas,
        loadedAtlasIndex,
        tileGltf,
        armGltf,
      ] = await Promise.all([
        textureFrom(options.roomAsset || roomAssets[0]),
        textureFrom(TILE_ATLAS_URL, { mipmaps: true }),
        fetch(TILE_ATLAS_INDEX_URL).then((response) => {
          if (!response.ok) throw new Error(`牌面索引读取失败：${response.status}`);
          return response.json();
        }),
        new GLTFLoader().loadAsync(TILE_MODEL_URL),
        new GLTFLoader().loadAsync(ARM_MODEL_URL),
      ]);
      await Promise.all([
        preloadTextureMap(tableAssets, tableTextures),
        preloadTextureMap(backAssets, backTextures, { mipmaps: true }),
        preloadTextureMap(centerAssets, centerTextures),
      ]);
      roomTexture = loadedRoomTexture;
      scene.background = roomTexture;
      scene.backgroundIntensity = .67;
      atlasTexture = loadedAtlas;
      sharedUniforms.atlas.value = atlasTexture;
      atlasFaces = new Map(Object.entries(loadedAtlasIndex.faces || {}));
      tileGltf.scene.traverse((node) => {
        if (node.isMesh && !tileTemplate) tileTemplate = node;
      });
      if (!tileTemplate) throw new Error('麻将 GLB 中没有可绘制网格');

      backTexture = backTextures.get(new URL(
        options.getBackAsset?.() || backAssets[0],
        location.href,
      ).href);
      if (!backTexture) throw new Error('启动阶段没有可用的牌背材质');
      sharedUniforms.back.value = backTexture;
      const tableTexture = tableTextures.get(new URL(
        options.getTableAsset?.() || tableAssets[0],
        location.href,
      ).href);
      const centerTexture = centerTextures.get(new URL(
        options.getCenterAsset?.() || centerAssets[0],
        location.href,
      ).href);
      if (!tableTexture) throw new Error('启动阶段没有可用的桌面材质');
      if (!centerTexture) throw new Error('启动阶段没有可用的桌心材质');
      tabletopMaterial.map = tableTexture;
      tabletopMaterial.needsUpdate = true;
      centerFaceMaterial.map = centerTexture;
      centerFaceMaterial.needsUpdate = true;
      currentCenterUrl = new URL(
        options.getCenterAsset?.() || centerAssets[0],
        location.href,
      ).href;
      applyCenterMaterialTheme(currentCenterUrl || options.getCenterAsset?.() || centerAssets[0]);

      armModel = armGltf.scene;
      armRoot = new THREE.Group();
      armRoot.add(armModel);
      scene.add(armRoot);
      armModel.traverse((node) => {
        if (node.isBone && node.name === 'forearm') {
          forearmBone = node;
          forearmBaseQuaternion = node.quaternion.clone();
        }
        if (node.name === 'TileSocket') tileSocket = node;
        if (node.isMesh) {
          node.material = new THREE.MeshPhysicalMaterial({
            color: '#e7b89d',
            roughness: .5,
            metalness: 0,
            clearcoat: .09,
            clearcoatRoughness: .55,
            sheen: .1,
            sheenColor: new THREE.Color('#ffd7c8'),
            side: THREE.DoubleSide,
          });
          node.castShadow = true;
          node.receiveShadow = true;
          node.frustumCulled = false;
        }
      });
      if (!tileSocket) throw new Error('手部 GLB 缺少 TileSocket');
      const sourceBasis = new THREE.Matrix4().makeBasis(
        new THREE.Vector3(.648880967, -.653167131, .390289879).normalize(),
        new THREE.Vector3(.725969521, .685061591, -.060488607).normalize(),
        new THREE.Vector3(-.227863436, .322588461, .918702857).normalize(),
      );
      const desiredBasis = new THREE.Matrix4().makeBasis(
        new THREE.Vector3(-1, 0, 0),
        new THREE.Vector3(0, 0, -1),
        new THREE.Vector3(0, -1, 0),
      );
      const orientation = desiredBasis.multiply(sourceBasis.clone().transpose());
      armBaseQuaternion.setFromRotationMatrix(orientation);
      armRoot.quaternion.copy(armBaseQuaternion);
      armRoot.updateMatrixWorld(true);
      const bounds = new THREE.Box3().setFromObject(armRoot);
      const size = bounds.getSize(new THREE.Vector3());
      const horizontalLength = Math.max(size.x, size.z);
      armScale = THREE.MathUtils.clamp(2.15 / Math.max(horizontalLength, .01), .75, 1.55);
      armRoot.scale.setScalar(armScale * 1.3);
      armRoot.scale.x *= -1;
      armRoot.updateMatrixWorld(true);
      middleSocket = new THREE.Object3D();
      const middleJoint = armModel.getObjectByName('middle_03');
      if (middleJoint) middleJoint.add(middleSocket);
      armRoot.visible = false;

      ready = true;
      canvas.dataset.renderer = 'three-glb';
      canvas.dataset.ready = 'true';
      document.documentElement.dataset.tableScene = 'rendering';
      if (window.ResizeObserver) {
        resizeObserver = new ResizeObserver(resize);
        const stage = stageHost();
        if (stage) resizeObserver.observe(stage);
      }
      mount();
      resize();
      if (options.getSnapshot) update(options.getSnapshot());
      wake();
      requestAnimationFrame(() => wake(true));
      options.onReady?.();
      window.dispatchEvent(new CustomEvent('riichi:table-scene-ready'));
    } catch (error) {
      ready = false;
      document.documentElement.dataset.tableScene = 'fallback';
      globalThis.__riichiTableSceneError = {
        message: String(error?.message || error),
        stack: String(error?.stack || ''),
      };
      console.error('[riichi] Three.js 牌桌资源加载失败', error);
      canvas.dataset.error = String(error?.message || error);
      throw error;
    }
  }

  window.addEventListener('resize', restoreFrameLoop, { passive: true });
  window.visualViewport?.addEventListener('resize', restoreFrameLoop, { passive: true });
  window.addEventListener('focus', restoreFrameLoop, { passive: true });
  window.addEventListener('pageshow', restoreFrameLoop, { passive: true });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) restoreFrameLoop();
  });
  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    hasPresentedFrame = false;
    document.documentElement.dataset.tableScene = 'rendering';
  });
  canvas.addEventListener('webglcontextrestored', restoreFrameLoop);
  return {
    start,
    update,
    wake,
    resize,
    setBackAsset,
    setTableAsset,
    setCenterAsset,
    getSceneState: () => currentSnapshot,
    getRendererState: () => ({
      ready,
      animationWatchdogActive: animationWatchdogHandle !== null,
      geometrySignature,
      instances: handRoot.children.length
        + meldRoot.children.length
        + riverRoot.children.length,
      armReady: Boolean(armRoot && tileSocket),
      armVisible: Boolean(armRoot?.visible),
      carriedTile: Boolean(carriedTile),
      carriedTileVisible: Boolean(carriedTile?.visible && carriedRoot.visible),
      carriedTilePosition: carriedTile
        ? {
            x: Number(carriedRoot.position.x.toFixed(4)),
            y: Number(carriedRoot.position.y.toFixed(4)),
            z: Number(carriedRoot.position.z.toFixed(4)),
          }
        : null,
      carriedTileScreen: carriedTile && carriedRoot.visible
        ? (() => {
            const projected = new THREE.Vector3();
            carriedRoot.getWorldPosition(projected);
            projected.project(camera);
            return {
              x: Number(((projected.x * .5 + .5) * renderer.domElement.clientWidth).toFixed(2)),
              y: Number(((-projected.y * .5 + .5) * renderer.domElement.clientHeight).toFixed(2)),
              z: Number(projected.z.toFixed(4)),
            };
          })()
        : null,
      carriedTileTarget: discardAnimation?.settleTarget
        ? {
            x: Number(discardAnimation.settleTarget.x.toFixed(4)),
            y: Number(discardAnimation.settleTarget.y.toFixed(4)),
            z: Number(discardAnimation.settleTarget.z.toFixed(4)),
          }
        : null,
      carriedTileSettleDistance: carriedTile && discardAnimation?.settleTarget
        ? Number(carriedRoot.position.distanceTo(discardAnimation.settleTarget).toFixed(4))
        : null,
      carriedTileUpright: Boolean(carriedTile
        && Math.abs(Number(carriedTile.children[0]?.rotation.x || 0)) < .02),
      carriedTileFaceUp: Boolean(
        Number(carriedTile?.children[0]?.material?.uniforms?.uFaceUp?.value || 0) > .5,
      ),
      carriedTileLayProgress: Number(carriedTile?.userData?.layProgress || 0),
      carriedTileDepthTest: Boolean(carriedTile?.children?.[0]?.material?.depthTest),
      carriedStick: Boolean(carriedStick),
      animationKind: discardAnimation?.kind || '',
      animationSeat: Number.isInteger(discardAnimation?.seat) ? discardAnimation.seat : null,
      animationIndex: discardAnimation?.index ?? null,
      animationPlaced: Boolean(discardAnimation?.placed),
      riichiStickAnimating: Boolean(discardAnimation?.riichi),
      riichiStickPlaced: Boolean(discardAnimation?.riichiStickPlaced),
      riichiStage: discardAnimation?.riichiStage || '',
      riichiStickSeats: stickRoot.children
        .map((stick) => Number(stick.userData.seat))
        .filter(Number.isInteger),
      riichiStickPositions: stickRoot.children.reduce((positions, stick) => {
        const seat = Number(stick.userData.seat);
        if (!Number.isInteger(seat)) return positions;
        positions[seat] = {
          x: Number(stick.position.x.toFixed(4)),
          y: Number(stick.position.y.toFixed(4)),
          z: Number(stick.position.z.toFixed(4)),
        };
        return positions;
      }, {}),
      centerWallCountFontPx: CENTER_WALL_COUNT_FONT_PX,
      centerCountdown: currentSnapshot?.countdownEndsAt
        ? Math.max(0, Math.ceil((currentSnapshot.countdownEndsAt - performance.now()) / 1000))
        : Number.isFinite(currentSnapshot?.countdown)
          ? currentSnapshot.countdown
          : null,
      hiddenDrawTilePresent: Boolean(hiddenDrawTile),
      hiddenDrawTileVisible: Boolean(hiddenDrawTile?.visible),
      tableAssets: tableTextures.size,
      backAssets: backTextures.size,
      centerAssets: centerTextures.size,
    }),
    dispose() {
      resizeObserver?.disconnect();
      if (idleFrameTimer !== null) {
        clearTimeout(idleFrameTimer);
        idleFrameTimer = null;
      }
      if (frameHandle) cancelAnimationFrame(frameHandle);
      renderer.dispose();
    },
  };
}
