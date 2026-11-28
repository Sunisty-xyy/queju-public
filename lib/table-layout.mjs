// Shared UI layout for the live table and replay. Coordinates are authored on
// the 1440x810 layout-editor board and converted to percentages so the HUD
// scales with the viewport without maintaining a second mobile arrangement.
export const TABLE_LAYOUT = Object.freeze({
  version: 1,
  board: Object.freeze({ width: 1440, height: 810 }),
  pieces: Object.freeze({
    center: Object.freeze({ name: '中央桌心', x: 720, y: 404, rot: 0, scale: 1, z: 60, opacity: 1, visible: true }),
    rigBottom: Object.freeze({ name: '自家手牌+副露', x: 719, y: 692, rot: 0, scale: 1, z: 80, opacity: 1, visible: true }),
    rigTop: Object.freeze({ name: '对家手牌+副露', x: 720, y: 150, rot: 180, scale: 1, z: 40, opacity: 1, visible: true }),
    rigLeft: Object.freeze({ name: '上家手牌+副露', x: 250, y: 404, rot: 90, scale: 1, z: 40, opacity: 1, visible: true }),
    rigRight: Object.freeze({ name: '下家手牌+副露', x: 1190, y: 404, rot: -90, scale: 1, z: 40, opacity: 1, visible: true }),
    riverBottom: Object.freeze({ name: '自家牌河', x: 720, y: 520, rot: 0, scale: 1, z: 50, opacity: 1, visible: true }),
    riverTop: Object.freeze({ name: '对家牌河', x: 720, y: 262, rot: 180, scale: 1, z: 50, opacity: 1, visible: true }),
    riverLeft: Object.freeze({ name: '上家牌河', x: 474, y: 404, rot: 90, scale: 1, z: 50, opacity: 1, visible: true }),
    riverRight: Object.freeze({ name: '下家牌河', x: 966, y: 404, rot: -90, scale: 1, z: 50, opacity: 1, visible: true }),
    // The four player anchors are exact reflections around the centre of the
    // square table. Seat-local tiles can differ in width, but the identity
    // anchors never drift or appear to belong to a different edge.
    plateSelf: Object.freeze({ name: '自家信息', x: 120, y: 760, rot: 0, scale: 1, z: 120, opacity: 1, visible: true }),
    plateTop: Object.freeze({ name: '对家信息', x: 1320, y: 50, rot: 0, scale: 1, z: 120, opacity: 1, visible: true }),
    plateLeft: Object.freeze({ name: '上家信息', x: 120, y: 50, rot: 0, scale: 1, z: 120, opacity: 1, visible: true }),
    plateRight: Object.freeze({ name: '下家信息', x: 1320, y: 760, rot: 0, scale: 1, z: 120, opacity: 1, visible: true }),
    statusHint: Object.freeze({ name: '状态提示槽', x: 720, y: 766, rot: 0, scale: 1, z: 150, opacity: 1, visible: true }),
    callSlot: Object.freeze({ name: '事件宣告槽', x: 720, y: 188, rot: 0, scale: 1, z: 155, opacity: 1, visible: true }),
    toastSlot: Object.freeze({ name: '短提示槽', x: 720, y: 529, rot: 0, scale: 1, z: 200, opacity: 1, visible: true }),
    actions: Object.freeze({ name: '操作按钮', x: 720, y: 628, rot: 0, scale: 1, z: 130, opacity: 1, visible: true }),
    fanBulb: Object.freeze({ name: '听牌灯泡', x: 961, y: 547, rot: 0, scale: 1, z: 140, opacity: 1, visible: true }),
    fanPanel: Object.freeze({ name: '听牌面板', x: 1104, y: 546, rot: 0, scale: 1, z: 139, opacity: 1, visible: true }),
  }),
  table: Object.freeze({ pitch: 44, scale: 0.99 }),
});

const cssPercent = (value, total) => `${(Number(value) / total * 100).toFixed(4)}%`;

export function tableLayoutStyle(layout = TABLE_LAYOUT) {
  const width = layout.board.width;
  const height = layout.board.height;
  const pieces = layout.pieces;
  const x = (piece) => cssPercent(piece.x, width);
  const y = (piece) => cssPercent(piece.y, height);
  return [
    `--layout-player-bottom-x:${x(pieces.plateSelf)}`,
    `--layout-player-bottom-y:${y(pieces.plateSelf)}`,
    `--layout-player-top-x:${x(pieces.plateTop)}`,
    `--layout-player-top-y:${y(pieces.plateTop)}`,
    `--layout-player-left-x:${x(pieces.plateLeft)}`,
    `--layout-player-left-y:${y(pieces.plateLeft)}`,
    `--layout-player-right-x:${x(pieces.plateRight)}`,
    `--layout-player-right-y:${y(pieces.plateRight)}`,
    `--layout-status-x:${x(pieces.statusHint)}`,
    `--layout-status-y:${y(pieces.statusHint)}`,
    `--layout-call-x:${x(pieces.callSlot)}`,
    `--layout-call-y:${y(pieces.callSlot)}`,
    `--layout-toast-x:${x(pieces.toastSlot)}`,
    `--layout-toast-y:${y(pieces.toastSlot)}`,
    `--layout-actions-x:${x(pieces.actions)}`,
    `--layout-actions-y:${y(pieces.actions)}`,
    `--layout-fan-bulb-x:${x(pieces.fanBulb)}`,
    `--layout-fan-bulb-y:${y(pieces.fanBulb)}`,
    `--layout-fan-panel-x:${x(pieces.fanPanel)}`,
    `--layout-fan-panel-y:${y(pieces.fanPanel)}`,
  ].join(';');
}
