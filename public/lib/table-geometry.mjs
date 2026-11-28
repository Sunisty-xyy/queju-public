// Shared table geometry for the live room, settlement table and replay.
// All values are expressed in one 1000 x 1000 tabletop world. DOM anchors and
// the WebGL tile renderer consume these exact coordinates, so rendering,
// animation endpoints and hit targets cannot drift into separate layouts.
export const TABLE_GEOMETRY = Object.freeze({
  worldSize: 1000,
  physicalTableSize: 4.35,
  tableWidth: 1000,
  tableHeight: 1000,
  tileWidth: 35.291954,
  tileHeight: 48.294253,
  tileDepth: 29.71954,
  tileHalfWidth: 17.645977,
  tileHalfHeight: 24.1471265,
  drawnTileGap: 17.645977,
  centerSize: 243.678161,
  centerThickness: 27.586207,
  seatDistance: 356.321839,
  // The drawn tile is separated from the sorted hand by half a tile and the
  // following discard gesture crosses this same area. Keep at least three
  // tile widths before the first called set so neither interaction overlaps.
  handMeldGap: 35.291954 * 3,
  meldGroupGap: 18.390805,
  riverColumns: 6,
  pitchDegrees: 30,
  screenLeft: 0,
  screenUp: .44,
  cameraDistance: 4.65,
  cameraTargetHeight: .3,
  cameraHeightBias: .15,
  verticalFovDegrees: 34,
  seatYaw: Object.freeze([0, -90, 180, 90]),
});

const {
  worldSize,
  tileWidth,
  tileHeight,
  drawnTileGap,
  centerSize,
  seatDistance,
  handMeldGap,
  meldGroupGap,
  riverColumns,
  seatYaw,
} = TABLE_GEOMETRY;

const SEAT_ANGLE = Object.freeze([0, Math.PI / 2, Math.PI, -Math.PI / 2]);

function finiteInteger(value, fallback = 0) {
  const number = Number(value);
  return Number.isInteger(number) ? number : fallback;
}

function unit(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

export function meldCalledIndex(meld) {
  const tiles = Array.isArray(meld?.tiles) ? meld.tiles : [];
  if (!tiles.length || meld?.type === 'ankan') return -1;
  if (meld?.type === 'kakan') return tiles.length - 1;
  if (meld?.calledIndex !== null
    && meld?.calledIndex !== undefined
    && meld?.calledIndex !== '') {
    const explicit = Number(meld.calledIndex);
    if (Number.isInteger(explicit) && explicit >= 0 && explicit < tiles.length) {
      return explicit;
    }
  }
  if (Number.isInteger(meld.called)) {
    const matched = tiles.indexOf(meld.called);
    if (matched >= 0) return matched;
  }
  return tiles.length - 1;
}

export function isHorizontalMeldTile(meld, index) {
  return meld?.type !== 'ankan' && meldCalledIndex(meld) === index;
}

export function meldTileStep(meld, index) {
  return isHorizontalMeldTile(meld, index) ? tileHeight : tileWidth;
}

export function meldGroupPlan(meld) {
  const tiles = Array.isArray(meld?.tiles) ? meld.tiles : [];
  const calledIndex = meldCalledIndex(meld);
  let cursor = 0;
  const placements = tiles.map((tile, index) => {
    const horizontal = isHorizontalMeldTile(meld, index);
    const step = horizontal ? tileHeight : tileWidth;
    const center = cursor + step / 2;
    cursor += step;
    return {
      tile,
      index,
      horizontal,
      isCalled: index === calledIndex,
      step,
      center,
    };
  });
  return {
    meld,
    width: cursor,
    calledIndex,
    tiles: placements,
  };
}

export function seatGroupPlan(handCount, melds = [], drawnIndex = null) {
  const safeHandCount = Math.max(0, finiteInteger(handCount, 0));
  const safeMelds = Array.isArray(melds) ? melds.filter(Boolean) : [];
  const parsedDrawnIndex = drawnIndex === null
    || drawnIndex === undefined
    || drawnIndex === ''
    ? Number.NaN
    : Number(drawnIndex);
  const safeDrawnIndex = Number.isInteger(parsedDrawnIndex)
    && parsedDrawnIndex >= 0
    && parsedDrawnIndex < safeHandCount
    ? parsedDrawnIndex
    : -1;
  const hand = Array.from({ length: safeHandCount }, () => null);
  // A draw adds one tile outside the existing hand. It must not widen the
  // centred group, otherwise every already-visible hand tile shifts sideways
  // when the draw starts. Build the original hand lane first, then append the
  // freshly drawn tile with half a tile-width of separation.
  const baseHandCount = safeDrawnIndex >= 0 ? Math.max(0, safeHandCount - 1) : safeHandCount;
  let handCursor = 0;
  for (let index = 0; index < safeHandCount; index += 1) {
    if (index === safeDrawnIndex) continue;
    hand[index] = { index, center: handCursor + tileWidth / 2 };
    handCursor += tileWidth;
  }
  const baseHandWidth = handCursor;
  if (safeDrawnIndex >= 0) {
    handCursor += drawnTileGap;
    hand[safeDrawnIndex] = {
      index: safeDrawnIndex,
      center: handCursor + tileWidth / 2,
    };
    handCursor += tileWidth;
  }
  const displayHandWidth = handCursor;
  const handWidth = baseHandWidth;
  const meldPlans = safeMelds.map(meldGroupPlan);
  const meldSpan = meldPlans.reduce((sum, plan) => sum + plan.width, 0)
    + meldGroupGap * Math.max(0, meldPlans.length - 1);
  const meldWidth = safeMelds.length ? handMeldGap + meldSpan : 0;
  const groupWidth = handWidth + meldWidth;
  const left = -groupWidth / 2;
  for (const placement of hand) {
    if (placement) placement.center += left;
  }
  let cursor = left + handWidth + (safeMelds.length ? handMeldGap : 0);
  const plannedMelds = meldPlans.map((plan) => {
    const groupLeft = cursor;
    const tiles = plan.tiles.map((placement) => ({
      ...placement,
      center: groupLeft + placement.center,
    }));
    cursor += plan.width + meldGroupGap;
    return {
      ...plan,
      left: groupLeft,
      tiles,
    };
  });
  return {
    handCount: safeHandCount,
    drawnIndex: safeDrawnIndex,
    baseHandCount,
    handWidth,
    displayHandWidth,
    meldWidth,
    meldSpan,
    totalWidth: Math.max(displayHandWidth, groupWidth),
    groupWidth,
    left,
    right: left + Math.max(displayHandWidth, groupWidth),
    hand,
    melds: plannedMelds,
  };
}

export function toWorldPoint(localX, localZ, seat) {
  const seatIndex = Math.max(0, Math.min(3, finiteInteger(seat, 0)));
  const angle = SEAT_ANGLE[seatIndex];
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const x = unit(localX) * cos + unit(localZ) * sin;
  const y = -unit(localX) * sin + unit(localZ) * cos;
  return {
    x: worldSize / 2 + x,
    y: worldSize / 2 + y,
  };
}

export function seatTilePoint(localX, seat) {
  return toWorldPoint(localX, seatDistance, seat);
}

export function isSidewaysRiverTile(riichiDiscardIndices, seat, index) {
  if (!Array.isArray(riichiDiscardIndices)) return false;
  const declaration = riichiDiscardIndices[seat];
  if (!Number.isInteger(declaration) || declaration < 0) return false;
  return declaration === Number(index);
}

export function riverTileStep(riichiDiscardIndices, seat, index) {
  return isSidewaysRiverTile(riichiDiscardIndices, seat, index)
    ? tileHeight
    : tileWidth;
}

export function riverSlot(seat, index, riichiDiscardIndices = []) {
  const safeSeat = Math.max(0, Math.min(3, finiteInteger(seat, 0)));
  const safeIndex = Math.max(0, finiteInteger(index, 0));
  const row = Math.floor(safeIndex / riverColumns);
  const rowStart = row * riverColumns;
  const rowEnd = Math.min(rowStart + riverColumns, safeIndex + 1);
  let cursor = 0;
  let localX = 0;
  for (let slotIndex = rowStart; slotIndex < rowEnd; slotIndex += 1) {
    const step = riverTileStep(riichiDiscardIndices, safeSeat, slotIndex);
    if (slotIndex === safeIndex) localX = cursor + step / 2;
    cursor += step;
  }
  const rowLeft = -(riverColumns * tileWidth) / 2;
  const riverStartInset = tileWidth / 2;
  const localZ = centerSize / 2 + tileHeight - riverStartInset + row * tileHeight;
  return {
    ...toWorldPoint(rowLeft + localX, localZ, safeSeat),
    localX: rowLeft + localX,
    localZ,
    row,
    column: safeIndex - rowStart,
    horizontal: isSidewaysRiverTile(riichiDiscardIndices, safeSeat, safeIndex),
  };
}

export function seatTileYaw(seat, rotationOffset = 0) {
  const seatIndex = Math.max(0, Math.min(3, finiteInteger(seat, 0)));
  return seatYaw[seatIndex] + unit(rotationOffset);
}

export function geometryCssVariables() {
  const inset = (worldSize / 2 - seatDistance) / worldSize * 100;
  return [
    `--tile-w:${tileWidth.toFixed(6)}px`,
    `--tile-h:${tileHeight.toFixed(6)}px`,
    `--tile-depth:${TABLE_GEOMETRY.tileDepth.toFixed(6)}px`,
    `--flat-tile-depth:${TABLE_GEOMETRY.tileDepth.toFixed(6)}px`,
    `--center-size:${centerSize.toFixed(6)}px`,
    `--center-thickness:${TABLE_GEOMETRY.centerThickness.toFixed(6)}px`,
    `--pt-seat-inset-top:${inset.toFixed(6)}%`,
    `--pt-seat-inset-bottom:${inset.toFixed(6)}%`,
    `--pt-seat-inset-x:${inset.toFixed(6)}%`,
    `--pt-call-gap:${handMeldGap.toFixed(6)}px`,
    `--pt-meld-group-gap:${meldGroupGap.toFixed(6)}px`,
    `--physical-pitch:${TABLE_GEOMETRY.pitchDegrees}deg`,
    `--physical-camera-distance:${TABLE_GEOMETRY.cameraDistance}`,
    `--physical-screen-up:${TABLE_GEOMETRY.screenUp}`,
    `--physical-screen-left:${TABLE_GEOMETRY.screenLeft}`,
  ].join(';');
}
