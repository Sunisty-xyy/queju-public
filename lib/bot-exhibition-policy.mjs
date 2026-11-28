import {
  handShanten,
  recommendDiscards,
  scoreHand,
  specialHandRoutes,
} from './rules.js?v=20261127-hint-white-b';

export { specialHandRoutes };

export const EXHIBITION_STYLES = [
  { name: '月影', style: '新手基线', policy: 'legacy' },
  { name: '白川', style: '牌效型', policy: 'speed' },
  { name: '青岚', style: '心转手试验', policy: 'balance' },
  { name: '苍羽', style: '上层试验', policy: 'adaptive' },
  { name: '墨竹', style: '守备型', policy: 'guard' },
  { name: '绯月', style: '打点型', policy: 'value' },
  { name: '霁雪', style: '大牌型', policy: 'yakuman' },
  { name: '松风', style: '门清型', policy: 'closed' },
];

const simple = (tile) => tile < 27 && tile % 9 > 0 && tile % 9 < 8;

function riskFor(tile, view, adaptive) {
  return Math.max(0, ...view.opponents.map((opp) => {
    if (opp.discards.includes(tile)) return 0;
    const openThreat = opp.openMelds >= 2 && opp.discards.length >= 7;
    if (!opp.riichi && !openThreat) return 0;
    let risk = opp.riichi ? 1 : 0.48;
    if (adaptive && opp.samples >= 4 && !opp.riichi) {
      risk *= 0.65 + 1.15 * (opp.fastClaims + 1) / (opp.samples + 2);
    }
    if (opp.riichi && view.late && opp.score < view.score && view.score - opp.score < 14000) risk *= 1.2;
    if (tile >= 27) return risk * (0.12 + 0.22 * view.remaining[tile]);
    return risk * ((tile % 9 === 0 || tile % 9 === 8 ? 0.7 : 1) + (view.dora.includes(tile) ? 0.25 : 0));
  }));
}

export function costlyThreats(view) {
  return view.opponents.flatMap(opp => {
    const exposed = opp.openTiles ?? [];
    const dora = exposed.reduce((sum, tile) => sum + view.dora.filter(value => value === tile).length, 0);
    const suits = new Set(exposed.filter(tile => tile < 27).map(tile => Math.floor(tile / 9)));
    const flush = opp.openMelds >= 2 && suits.size === 1 ? [...suits][0] : null;
    const flushSignal = flush !== null && opp.discards.filter(t => t < 27 && Math.floor(t / 9) !== flush).length >= 6;
    const severity = opp.riichi ? (opp.dealer ? 1.08 : 0.6) + (opp.ippatsu ? 0.38 : 0)
      : opp.discards.length >= 6 && (dora >= 2 || flushSignal)
        ? (dora >= 2 ? 0.92 : 0.68) + (opp.dealer ? 0.18 : 0) : 0;
    return severity ? [{ opp, severity, flush: !opp.riichi && flushSignal ? flush : null }] : [];
  });
}

export function costlyDiscardRisk(tile, view, threats) {
  return Math.max(0, ...threats.map(({ opp, severity, flush }) => {
    if (opp.discards.includes(tile)) return 0;
    if (flush !== null && tile < 27 && Math.floor(tile / 9) !== flush) return 0;
    const doraRisk = view.dora.includes(tile) ? 0.22 : 0;
    if (tile >= 27) return severity * (0.12 + 0.23 * view.remaining[tile] + doraRisk);
    const rank = tile % 9;
    const suji = (rank >= 3 && opp.discards.includes(tile - 3)) || (rank <= 5 && opp.discards.includes(tile + 3));
    return severity * ((rank === 0 || rank === 8 ? 0.68 : 1) * (suji ? 0.76 : 1) + doraRisk);
  }));
}

function improvedDiscardScore(policy, view, plan, { tile, shanten, risk, live, ownFuriten, han, leading, targeted }) {
  const gap = Math.max(...view.opponents.map((opp) => opp.score)) - view.score;
  const validWaits = (plan?.waits ?? []).filter((wait) => wait.valid && wait.remaining > 0);
  const payouts = validWaits.map((wait) => ({
    copies: wait.remaining,
    points: scoreHand(wait.han, wait.fu || 30, { dealer: view.seatWind === 0 }).total,
  }));
  const expected = payouts.reduce((sum, w) => sum + w.copies * w.points, 0);
  const goodWait = shanten === 0 && live >= 4 && !ownFuriten;
  const threatening = view.opponents.some((opp) => opp.riichi || (opp.openMelds >= 2 && opp.discards.length >= 7));
  if (policy === 'speed') return threatening && risk >= 0.7 && !goodWait
    ? -(leading && view.late ? 90 : shanten > 0 ? 46 : 23) * risk : 0;
  if (policy === 'guard') return goodWait && !(view.late && leading) ? 112 * risk + 12 : 0;
  if (policy === 'value') return -Math.min(13, han) * 4 + Math.min(expected / (ownFuriten ? 3200 : 1600), 28);
  if (policy === 'yakuman') return 0;
  if (policy === 'adaptive') return -targeted * 0.55 + (view.late && leading ? -30 * risk : 0);
  if (policy === 'balance') {
    if (!view.late) return 0;
    if (leading) return -40 * risk + (live > 0 && shanten === 0 ? 5 : 0);
    return shanten === 0 && payouts.some((w) => w.points >= gap)
      ? 14 + (goodWait ? 12 * risk : 0) : 0;
  }
  if (policy === 'closed') return view.late && leading && shanten === 0 && han >= 2 ? -30 * risk : 0;
  return 0;
}

export function chooseExhibitionDiscard(policy, view, improved = false, costlyDefense = false) {
  const { hand, melds, remaining, seatWind, roundWind } = view;
  const plans = new Map(recommendDiscards(hand, melds, {
    seatWind, roundWind, remainingCounts: remaining, canRiichi: melds.every((meld) => meld.type === 'ankan'), limit: 34,
  }).map((plan) => [plan.tile, plan]));
  const speed = policy === 'speed';
  const threats = speed && !improved && costlyDefense ? costlyThreats(view) : [];
  const leading = view.score >= Math.max(...view.opponents.map((opp) => opp.score));
  const best = [...new Set(hand)].map((tile) => {
    const index = hand.indexOf(tile);
    const rest = hand.filter((_, i) => i !== index);
    const plan = plans.get(tile);
    const shanten = plan?.shanten ?? handShanten(rest, melds);
    const routeLimit = improved && (policy === 'legacy' || policy === 'speed')
      && (view.wallCount >= 35 || shanten >= 3) ? 3
      : improved && policy === 'yakuman' && view.wallCount >= 40 ? 2 : 1;
    const route = specialHandRoutes(rest, melds, remaining, routeLimit).sort((a, b) => a.shanten - b.shanten)[0];
    const waits = plan?.waits ?? [];
    const ownFuriten = waits.some((wait) => view.ownDiscards.includes(wait.tile));
    const usableWaits = waits.filter((wait) => wait.valid !== false && Number(wait.remaining) > 0);
    const live = usableWaits.reduce((sum, wait) => sum + Number(wait.remaining || 0), 0);
    const deadWait = shanten === 0 && usableWaits.length === 0;
    const risk = riskFor(tile, view, policy === 'adaptive');
    const han = plan?.effectiveHan ?? 0;
    const viableWait = !ownFuriten && waits.filter(w => w.valid).reduce((sum, w) => sum + w.remaining, 0) >= 3;
    const costlyPenalty = threats.length
      ? Math.max(0, costlyDiscardRisk(tile, view, threats) - 0.55) * (shanten > 0 ? 75 : viableWait ? 12 : 42) : 0;
    const bias = speed ? 0 : policy === 'guard' ? (view.late ? 225 : 175)
      : (view.late && leading ? 160 : shanten > 0 ? 125 : 29);
    const targeted = policy === 'adaptive' && shanten === 0 && !ownFuriten
      ? view.opponents.reduce((total, opp) => total + waits.reduce((sum, wait) => {
        if (opp.samples < 4 || opp.riichi || wait.remaining <= 0) return sum;
        const pool = wait.tile >= 27 ? opp.earlyHonor : opp.earlyNumber;
        return sum + (pool.filter((value) => value === wait.tile).length / Math.max(1, pool.length)) * 25;
      }, 0), 0) : 0;
    const beforeClosing = !improved || policy !== 'yakuman' || view.wallCount >= 18 || route?.shanten === 0;
    const routeMultiplier = route?.name === '大三元' ? 3
      : route?.name === '国士无双' || route?.name === '九莲宝灯' ? 2.5 : 1;
    const routeBonus = beforeClosing && route
      && (route.shanten <= shanten || (!improved && policy === 'yakuman'))
      ? (route.shanten === 0 ? (speed ? 48 : 24) : (speed ? 26 : 13))
        * routeMultiplier * (policy === 'yakuman' ? 3 : 1)
      : 0;
    const push = -shanten * 34 + Math.min(30, plan?.ukeire ?? 0) * (speed ? 1.05 : 0.48)
      + (speed ? 0 : Math.min(13, han) * (policy === 'value' ? 5 : 1.4) + targeted + routeBonus)
      + (shanten !== 0 ? 0 : deadWait ? -185 : live * 1.25 - (ownFuriten ? 14 : 0))
      - (view.dora.includes(tile) ? 10 : 0) - bias * risk - costlyPenalty
      + (improved ? improvedDiscardScore(policy, view, plan, { tile, shanten, risk, live, ownFuriten, han, leading, targeted }) : 0);
    const reason = !speed && risk === 0 && bias >= 125 && view.opponents.some((opp) => opp.riichi)
      ? '优先防守' : routeBonus ? `${route.name}路线` : targeted >= 1 ? '按对手公开弃牌选听口'
        : speed ? '优先有效牌' : '综合牌效与打点';
    return { index, shanten, live, risk, ownFuriten, han, push, reason, deadWait };
  }).sort((a, b) => b.push - a.push || a.index - b.index)[0];
  return { ...best, riichi: best.shanten === 0 && best.live > 0 && !best.ownFuriten && !best.deadWait
    && (speed ? best.live >= 2 : best.risk < 0.8 && !(view.late && leading && best.han >= 3)) };
}

export function chooseExhibitionCall(policy, view, options, improved = false) {
  const leading = view.score >= Math.max(...view.opponents.map((opp) => opp.score));
  if (policy === 'closed' && !(improved && view.late && leading)) return null;
  const before = handShanten(view.hand, view.melds);
  if (specialHandRoutes(view.hand, view.melds, view.remaining).length) return null;
  const values = new Set([31, 32, 33, 27 + view.seatWind, view.roundWind === 'S' ? 28 : view.roundWind === 'W' ? 29 : 27]);
  const ownsYaku = view.melds.some((meld) => values.has(meld.tiles[0]) && meld.tiles.every((tile) => tile === meld.tiles[0]));
  const choice = options.flatMap((option) => {
    if (!['pon', 'chi', 'kan'].includes(option.kind)) return [];
    if (option.kind === 'kan' && before > 1) return [];
    const after = [...view.hand];
    for (const tile of option.use) after.splice(after.indexOf(tile), 1);
    const melds = [...view.melds, { type: option.kind, tiles: option.tiles }];
    const valueCall = option.kind === 'pon' && values.has(option.called);
    const discards = after.map((tile, index) => ({ tile, rest: after.filter((_, j) => j !== index) }));
    return discards.flatMap(({ tile, rest }) => {
      const shanten = handShanten(rest, melds);
      // A yakuhai pon is worth taking while the hand is still within reach
      // even when it does not shave a shanten; everything else must improve.
      if (shanten >= before && !(valueCall && shanten <= 2)) return [];
      const everyTile = [...rest, ...melds.flatMap((meld) => meld.tiles)];
      const allSimples = everyTile.every(simple);
      const suitList = everyTile.filter((tile) => tile < 27).map((tile) => Math.floor(tile / 9));
      const oneSuit = suitList.length > 0 && suitList.every((suit) => suit === suitList[0]);
      const flushCall = oneSuit && everyTile.length >= 7;
      if (!valueCall && !ownsYaku && !allSimples && !flushCall) return [];
      if (before === 0 && view.melds.length === 0) return [];
      const risk = riskFor(tile, view, policy === 'adaptive');
      if (policy !== 'speed' && risk > 0.55 && ((policy === 'guard' && !improved) || shanten > 0 || view.late)) return [];
      if (policy === 'value' && !valueCall && !ownsYaku && !(improved && allSimples && shanten === 0)) return [];
      if (policy === 'closed' && (shanten !== 0 || risk > 0.35)) return [];
      return [{ option, priority: (before - shanten) * 10 + (valueCall ? 3 : 0) - risk * 2 }];
    });
  }).sort((a, b) => b.priority - a.priority)[0];
  return choice?.option ?? null;
}
