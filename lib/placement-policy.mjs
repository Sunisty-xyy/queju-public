import { analyzeHand, handShanten, isCompleteShape, recommendDiscards, scoreHand } from './rules.js';
import { costlyDiscardRisk, costlyThreats, specialHandRoutes } from './bot-exhibition-policy.mjs';

export const PLACEMENT_BOT = Object.freeze({ id: 'bot:training-guiyi', name: '归一', style: '终局顺位型',
  family: '归一', variant: 'C', policy: 'placement', avatar: 'east', score: 25000, isBot: true });

const rankPoints = [30, 10, -10, -30];
const likelihood = x => 1 / (1 + Math.exp(-x));
const remainingHands = view => view.roundWind === 'E' ? 8 - view.roundNumber : view.roundWind === 'S'
  ? 4 - view.roundNumber : 0;
const valueTile = (tile, roundWind, seatWind) => tile >= 31 || tile === 27 + seatWind || tile === 27 + 'ESWN'.indexOf(roundWind);
const searchProfiles = {
  tempo: { first: 88, topTwo: 94, defense: 1.03, speed: 1.18, riskDecay: 0.55 },
  pressure: { first: 117, topTwo: 69, defense: 0.82, speed: 1.00, riskDecay: 0.74 },
};

export function placementValue(scores, seat, hands, terminal = false) {
  const mine = scores[seat];
  if (terminal) {
    const rank = scores.filter(score => score > mine).length;
    const delta = rankPoints[rank] + Math.round((mine - 25000) / 500);
    return { first: Number(rank === 0), topTwo: Number(rank < 2), nonnegative: Number(delta >= 0), delta };
  }
  const spread = 3200 + 3200 * Math.sqrt(Math.max(0, hands));
  let ranks = [1];
  for (const other of scores.filter((_, s) => s !== seat)) {
    const p = likelihood((other - mine) / spread);
    const next = Array(ranks.length + 1).fill(0);
    ranks.forEach((weight, rank) => { next[rank] += weight * (1 - p); next[rank + 1] += weight * p; });
    ranks = next;
  }
  const delta = ranks.reduce((sum, p, i) => sum + p * (rankPoints[i] + (mine - 25000) / 500), 0);
  const nonnegative = ranks.reduce((sum, p, i) => sum + p * likelihood((mine - (25000 - rankPoints[i] * 500)) / spread), 0);
  return { first: ranks[0], topTwo: ranks[0] + ranks[1], nonnegative, delta };
}

function utility(scores, view, winner = null) {
  const closable = view.roundWind === 'W' || (view.roundWind === 'S' && view.roundNumber === 4);
  const terminal = winner !== null && closable && (Math.max(...scores) >= 30000
    || (view.roundWind === 'W' && view.roundNumber === 4 && winner !== view.dealer));
  const v = placementValue(scores, view.seat, remainingHands(view), terminal);
  const search = searchProfiles[view.placementSearch];
  if (search) return search.first * v.first + search.topTwo * v.topTwo + Math.max(-95, Math.min(95, v.delta)) * 0.17;
  if (view.topTwoPlacement) return 110 * v.topTwo + 66 * v.first + Math.max(-95, Math.min(95, v.delta)) * 0.18;
  return 100 * v.first + 34 * v.nonnegative + Math.max(-95, Math.min(95, v.delta)) * 0.27;
}

export function projectPayment(view, winner, source, payment, riichi = false) {
  const scores = view.scores.slice();
  const sticks = view.sticks + Number(riichi);
  if (riichi) scores[view.seat] -= 1000;
  if (source !== null) scores[source] -= payment.total;
  else scores.forEach((_, s) => {
    if (s !== winner) scores[s] -= payment.each ?? (s === view.dealer ? payment.fromDealer : payment.fromOthers);
  });
  scores[winner] += payment.total + 1000 * sticks;
  return scores;
}

function rankIn(scores, seat) {
  return 1 + scores.filter(score => score > scores[seat]).length;
}

function closingGain(scores, view) {
  if (!(view.roundWind === 'W' || (view.roundWind === 'S' && view.roundNumber === 4))) return 0;
  if (Math.max(...scores) < 30000 && !(view.roundWind === 'W' && view.roundNumber === 4 && view.seat !== view.dealer)) return 0;
  const rank = rankIn(scores, view.seat);
  return rank === 1 ? 12 : rank === 2 ? 3 : -14;
}

function ronChance(tile, opponent) {
  if (opponent.riichi) return 1;
  if (opponent.samples < 4) return 1;
  const prior = tile >= 27 ? opponent.earlyHonor : opponent.earlyNumber;
  return 0.85 + Math.min(0.75, prior.filter(t => t === tile).length * 10 / (prior.length + 8));
}

export function publicRonWeight(tile, opponent, view) {
  if (opponent.riichi) return 1;
  const history = opponent.discardProfile;
  const inferred = history ? (history.counts[tile] + 2) / (history.total / 34 + 2) : 1;
  const fit = Math.min(1.65, Math.max(0.55, inferred));
  const riskOfHolding = view.dora.includes(tile) ? 0.72 : 1;
  const repeated = opponent.discards.includes(tile) ? 1.18 : 1;
  return Math.min(1.8, fit * riskOfHolding * repeated);
}

export function readOpenHand(opp, view) {
  const exposed = opp.melds ?? [];
  const tiles = exposed.flatMap(m => m.tiles);
  const suits = new Set(tiles.filter(t => t < 27).map(t => Math.floor(t / 9)));
  const sequences = exposed.filter(m => m.type === 'chi').map(m => Math.min(...m.tiles));
  const numbered = opp.discards.filter(t => t < 27);
  const suit = suits.size === 1 ? [...suits][0] : null;
  const outside = suit === null ? 0 : numbered.filter(t => Math.floor(t / 9) !== suit).length;
  const flush = suit !== null && exposed.length >= 2 && numbered.length >= 6 && outside >= 0.8 * numbered.length ? suit : null;
  const valueTiles = new Set([31, 32, 33, 27 + opp.seatWind, 27 + 'ESWN'.indexOf(view.roundWind)]);
  const valueMelds = exposed.filter(m => m.type !== 'chi' && valueTiles.has(m.tiles[0])).length;
  const dora = tiles.reduce((n, t) => n + view.dora.filter(d => d === t).length, 0);
  const outsideHand = exposed.length >= 2 && exposed.every(m => m.tiles.some(t => t >= 27 || t % 9 === 0 || t % 9 === 8));
  const straight = sequences.some(a => sequences.some(b => a !== b && Math.floor(a / 9) === Math.floor(b / 9) && a % 3 === 0 && b % 3 === 0));
  const mixedTriple = sequences.some(a => sequences.some(b => a !== b && a % 9 === b % 9));
  return { flush, valueMelds, dora, outsideHand, straight, mixedTriple,
    allSimplesPossible: tiles.every(t => t < 27 && t % 9 > 0 && t % 9 < 8) };
}

export function readDiscardRisk(tile, view, threat) {
  const { opp, severity } = threat;
  if (opp.discards.includes(tile) || opp.passedAfterRiichi?.includes(tile)) return 0;
  const read = threat.read ?? readOpenHand(opp, view);
  const copies = view.remaining[tile];
  let shape = (copies >= 1 ? 0.36 : 0.05) + (copies >= 2 ? 0.22 : 0);
  if (tile < 27) {
    const rank = tile % 9;
    const viable = (offset, other) => offset.every(d => view.remaining[tile + d] > 0)
      && (other === null || !opp.discards.includes(tile + other));
    if (rank <= 6 && viable([1, 2], rank <= 5 ? 3 : null)) shape += rank <= 5 ? 0.65 : 0.25;
    if (rank >= 2 && viable([-2, -1], rank >= 3 ? -3 : null)) shape += rank >= 3 ? 0.65 : 0.25;
    if (rank >= 1 && rank <= 7 && viable([-1, 1], null)) shape += 0.32;
    if (read.flush !== null) shape *= Math.floor(tile / 9) === read.flush ? 1.3 : 0.3;
    if (read.outsideHand && rank >= 3 && rank <= 5) shape *= 0.76;
  }
  return severity * (Math.min(1.5, shape) + (view.dora.includes(tile) ? 0.16 : 0));
}

function evaluateWait(rest, melds, wait, view, riichi, furiten, baseline) {
  const hand = [...rest, wait.tile];
  const dealer = view.seat === view.dealer;
  const dora = [...hand, ...melds.flatMap(meld => meld.tiles)].reduce((n, t) => n + view.dora.filter(d => d === t).length, 0);
  const score = winType => {
    const result = analyzeHand(hand, melds, { seatWind: view.seatWind, roundWind: view.roundWind,
      winTile: wait.tile, beforeWinTiles: rest, winType, riichi });
    return result.valid ? scoreHand(result.han + (result.han >= 13 ? 0 : dora), result.fu,
      { dealer, winType, honba: view.honba }) : null;
  };
  let quality = 0;
  const settle = (source, payment) => {
    const scores = projectPayment(view, view.seat, source, payment, riichi);
    return utility(scores, view, view.seat) - baseline
      + (['shape', 'shapeGuard', 'finish'].includes(view.placementSearch) ? closingGain(scores, view) : 0);
  };
  const tsumo = score('tsumo');
  if (tsumo) quality += 0.38 * settle(null, tsumo);
  const ron = furiten ? null : score('ron');
  if (ron) for (const opp of view.opponents) {
    const tendency = view.placementSearch === 'publicRead' ? publicRonWeight(wait.tile, opp, view) : ronChance(wait.tile, opp);
    const weight = 0.2 * tendency * (riichi && !opp.riichi ? 0.68 : 1);
    quality += weight * settle(opp.seat, ron);
  }
  return quality;
}

function usefulFutureWait(rest, melds, view, discarded, cache) {
  let value = 0;
  const unique = new Set(rest);
  const improving = [];
  for (let draw = 0; draw < view.remaining.length; draw++) {
    const copies = view.remaining[draw];
    if (!copies) continue;
    const nextHand = [...rest, draw];
    if (handShanten(nextHand, melds) === 0) for (let i = 0; i < copies; i++) improving.push(draw);
  }
  const sample = Math.min(5, improving.length);
  for (let i = 0; i < sample; i++) {
    const draw = improving[Math.floor((i + 0.5) * improving.length / sample)];
    const nextHand = [...rest, draw];
    let best = 0;
    for (const discard of unique) {
      const next = nextHand.toSpliced(nextHand.indexOf(discard), 1).sort((a, b) => a - b);
      if (handShanten(next, melds) !== 0) continue;
      const key = next.join(',');
      let waits = cache.get(key);
      if (!waits) {
        waits = [];
        const counts = new Map();
        for (const t of next) counts.set(t, (counts.get(t) ?? 0) + 1);
        for (let t = 0; t < view.remaining.length; t++) {
          if ((counts.get(t) ?? 0) < 4 && handShanten([...next, t], melds) === -1) waits.push(t);
        }
        cache.set(key, waits);
      }
      const furiten = waits.some(t => t === discard || t === discarded || view.ownDiscards.includes(t));
      const live = waits.reduce((n, t) => n + Math.max(0, view.remaining[t] - Number(t === draw)), 0);
      best = Math.max(best, live * (furiten ? 0.45 : 1));
    }
    value += best;
  }
  return sample ? value / sample : 0;
}

function searchWaitingValue(rest, melds, waits, view, riichi, furiten, baseline, threats) {
  const dealer = view.seat === view.dealer;
  const totalTurns = Math.max(0, view.wallCount) / 4;
  const remainingUnknown = Math.max(1, view.remaining.reduce((sum, n) => sum + n, 0));
  let value = 0;
  let rate = 0;
  let live = 0;
  for (const { tile, remaining } of waits) {
    const hand = [...rest, tile];
    const dora = [...hand, ...melds.flatMap(m => m.tiles)].reduce((n, t) => n + view.dora.filter(d => d === t).length, 0);
    const analyses = {};
    let usable = false;
    for (const source of [null, ...view.opponents.map(opp => opp.seat)]) {
      if (source !== null && furiten) continue;
      const winType = source === null ? 'tsumo' : 'ron';
      const result = analyses[winType] ??= analyzeHand(hand, melds, { seatWind: view.seatWind, roundWind: view.roundWind,
        winTile: tile, beforeWinTiles: rest, winType, riichi });
      if (!result.valid) continue;
      usable = true;
      const opp = view.opponents.find(p => p.seat === source);
      let weight = 1;
      if (opp) {
        const safe = opp.riichi || opp.discards.includes(tile) || view.dora.includes(tile) || tile >= 27;
        weight = Math.min(0.70, (safe ? 0.46 : 0.34) * ronChance(tile, opp));
        if (riichi && !opp.riichi) weight *= safe ? 0.87 : 0.58;
      }
      const han = result.han + (result.han >= 13 ? 0 : dora);
      const settle = n => utility(projectPayment(view, view.seat, source, scoreHand(n, result.fu,
        { dealer, winType, honba: view.honba }), riichi), view, view.seat);
      const basic = settle(han);
      const payout = riichi && result.han < 13 ? 0.67 * basic + 0.28 * settle(han + 1) + 0.05 * settle(han + 2) : basic;
      const chance = remaining * weight / remainingUnknown;
      rate += chance;
      value += chance * (payout - baseline);
    }
    if (usable) live += remaining;
  }
  const usefulTurns = Math.min(totalTurns, threats.some(x => x.opp.riichi) ? 5.0 : 8.5);
  const probability = 1 - Math.exp(-rate * usefulTurns);
  const lockCost = riichi ? (threats.length ? 2.8 : 0.9) + (1 - probability) * 1.2 : 0;
  return { value: (rate ? value * probability / rate : 0) - lockCost, live, probability };
}

function earlyRouteGain(plan, handDora, view, baseline) {
  if (!plan?.ukeire || plan.shanten < 1 || plan.shanten > 3) return 0;
  const han = Math.max(1, Math.min(6, plan.effectiveHan + handDora));
  const dealer = view.seat === view.dealer;
  const ron = scoreHand(han, 30, { dealer, honba: view.honba });
  const tsumo = scoreHand(han, 30, { dealer, honba: view.honba, winType: 'tsumo' });
  const gain = source => utility(projectPayment(view, view.seat, source, source === null ? tsumo : ron), view, view.seat) - baseline;
  const weightedGain = 0.4 * gain(null) + 0.2 * view.opponents.reduce((sum, opp) => sum + gain(opp.seat), 0);
  const tempo = Math.min(1, plan.ukeire / 20) * Math.min(1, view.wallCount / (10 + 7 * plan.shanten));
  return weightedGain * tempo * [0, 0.48, 0.28, 0.14][plan.shanten];
}

function sanshokuOutlook(hand, melds, remaining) {
  const held = new Set(hand);
  let best = 0;
  for (let rank = 0; rank < 7; rank++) {
    let complete = 0;
    let missing = 0;
    let thin = 1;
    for (let suit = 0; suit < 3; suit++) {
      const start = rank + suit * 9;
      if (melds.some(m => m.type === 'chi' && Math.min(...m.tiles) === start)) { complete++; continue; }
      let filled = 0;
      for (let t = start; t < start + 3; t++) {
        if (held.has(t)) filled++;
        else { missing++; thin *= Math.min(1, remaining[t] / 2); }
      }
      if (filled === 3) complete++;
    }
    if (complete >= 2 && missing <= 2) best = Math.max(best, (1 - missing * 0.23) * thin);
  }
  return best;
}

function honorFeedCost(tile, view) {
  if (tile < 27 || view.remaining[tile] < 2) return 0;
  const hidden = view.remaining.reduce((sum, n) => sum + n, 0);
  if (hidden < 2) return 0;
  const pairs = view.remaining[tile] * (view.remaining[tile] - 1) / 2;
  return view.opponents.reduce((cost, opp) => {
    if (opp.riichi || !valueTile(tile, view.roundWind, opp.seatWind)) return cost;
    const handSize = 13 - 3 * opp.openMelds;
    const pairChance = pairs * handSize * (handSize - 1) / (hidden * (hidden - 1));
    const scoreWeight = opp.score >= view.score && opp.score - view.score <= 12000 ? 1.25 : 0.85;
    return cost + pairChance * scoreWeight * (opp.dealer ? 30 : 23);
  }, 0);
}

const outsideTiles = [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33];
const outsideSequences = [0, 6, 9, 15, 18, 24];

function outsideRouteTarget(view) {
  if (view.roundWind !== 'S' || view.wallCount < 30 || view.melds.length) return false;
  const dealer = view.seat === view.dealer;
  const rank = han => rankIn(projectPayment(view, view.seat, null,
    scoreHand(han, 30, { dealer, honba: view.honba, winType: 'tsumo' })), view.seat);
  return rank(5) <= 2 && rank(5) < rank(3);
}

export function outsideRouteBonus(rest, view) {
  const held = new Map();
  for (const tile of rest) held.set(tile, (held.get(tile) ?? 0) + 1);
  let best = 0;
  for (const start of [0, 6]) {
    const anchor = [start, start + 9, start + 18];
    if (anchor.filter(t => held.has(t) && held.has(t + 1) && held.has(t + 2)).length < 2) continue;
    for (const extra of outsideSequences) {
      const groups = [...anchor, extra];
      for (const pair of outsideTiles) {
        if (!held.has(pair)) continue;
        const required = new Map([[pair, 2]]);
        for (const group of groups) for (let i = 0; i < 3; i++) {
          const tile = group + i;
          required.set(tile, (required.get(tile) ?? 0) + 1);
        }
        let missing = 0;
        let live = 1;
        for (const [tile, copies] of required) {
          const deficit = copies - (held.get(tile) ?? 0);
          if (deficit <= 0) continue;
          missing += deficit;
          if (missing > 3 || deficit > view.remaining[tile]) { live = 0; break; }
          live *= Math.min(1, (view.remaining[tile] - deficit + 1) / 2);
        }
        if (live) best = Math.max(best, live * [0, 0, 3.8, 2.4][missing]);
      }
    }
  }
  return best;
}

export function choosePlacementDiscard(view) {
  const { hand, melds } = view;
  const search = searchProfiles[view.placementSearch];
  const guarded = view.placementSearch === 'shapeGuard';
  const routeAware = view.placementSearch === 'routes';
  const chaseOutside = ['rankRoutes', 'publicRead'].includes(view.placementSearch) && outsideRouteTarget(view);
  const shape = guarded || view.placementSearch === 'shape';
  const finish = shape || view.placementSearch === 'finish';
  const closed = melds.every(m => m.type === 'ankan');
  const baseline = utility(view.scores, view);
  const topTwoChance = view.topTwoPlacement ? placementValue(view.scores, view.seat, remainingHands(view)).topTwo : 0.5;
  const riskScale = view.topTwoPlacement ? 0.76 + 0.57 * topTwoChance : 1;
  const threats = costlyThreats(view);
  if (view.earlyPlacement) for (const opp of view.opponents) {
    const read = readOpenHand(opp, view);
    const existing = threats.find(threat => threat.opp === opp);
    if (existing) existing.read = read;
    else if ((opp.openMelds >= 2 && opp.discards.length >= 7) || (search && opp.openMelds && opp.discards.length >= 13)) {
      threats.push({ opp, severity: Math.min(0.68, 0.29 + (opp.openMelds - 2) * 0.16 + (opp.dealer ? 0.10 : 0)
        + (read.valueMelds || read.straight || read.mixedTriple ? 0.08 : 0)), read, routineOpen: true });
    }
  }
  const plans = recommendDiscards(hand, melds, { seatWind: view.seatWind, roundWind: view.roundWind,
    remainingCounts: view.remaining, canRiichi: closed, limit: 34 });
  const byTile = new Map(plans.map(plan => [plan.tile, plan]));
  const candidates = [];
  let best = null;
  for (const tile of new Set(hand)) {
    const index = hand.indexOf(tile);
    const rest = hand.toSpliced(index, 1);
    const plan = byTile.get(tile);
    const shanten = plan?.shanten ?? handShanten(rest, melds);
    const waits = plan?.waits ?? [];
    const live = waits.reduce((n, w) => n + w.remaining, 0);
    const deadDiscards = (search || finish) && shanten === 0 ? [tile, ...new Set(view.ownDiscards)].filter(t => view.remaining[t] === 0) : [];
    const furiten = waits.some(w => w.tile === tile || view.ownDiscards.includes(w.tile))
      || deadDiscards.some(t => rest.filter(x => x === t).length < 4 && isCompleteShape([...rest, t], melds));
    const risk = view.earlyPlacement ? Math.max(0, ...threats.map(threat => readDiscardRisk(tile, view, threat)))
      : costlyDiscardRisk(tile, view, threats);
    let loss = 0;
    let placementDrop = 0;
    for (const threat of threats) {
      const opp = threat.opp;
      const chance = view.earlyPlacement ? readDiscardRisk(tile, view, threat) : costlyDiscardRisk(tile, view, [threat]);
      if (chance === 0) continue;
      const read = threat.read;
      const han = read && !opp.riichi ? Math.min(8, Math.max(threat.routineOpen ? 2 : 3,
        read.valueMelds + read.dora + (read.flush !== null ? 2 : 0))) : opp.ippatsu ? 4 : 3;
      const payment = scoreHand(han, 40, { dealer: opp.dealer, honba: view.honba });
      const after = projectPayment(view, opp.seat, view.seat, payment);
      loss += Math.max(0, baseline - utility(after, view, opp.seat)) * chance;
      if (guarded && view.roundWind !== 'E' && rankIn(view.scores, view.seat) <= 2 && rankIn(after, view.seat) > 2) {
        placementDrop += 11 * chance;
      }
    }
    const special = shanten > 0 && view.wallCount >= 30 && specialHandRoutes(rest, melds, view.remaining, 1).length ? 4 : 0;
    const handDora = view.earlyPlacement
      ? [...rest, ...melds.flatMap(meld => meld.tiles)].reduce((n, tile) => n + view.dora.filter(d => d === tile).length, 0)
      : rest.filter(t => view.dora.includes(t)).length;
    let routeGain = view.earlyPlacement ? earlyRouteGain(plan, handDora, view, baseline) : 0;
    if (routeAware && shanten > 0 && shanten <= 2 && view.wallCount >= 24) {
      const outlook = sanshokuOutlook(rest, melds, view.remaining);
      if (outlook && plan) {
        const improvedPlan = { ...plan, effectiveHan: (plan.effectiveHan || 1) + (closed ? 2 : 1) };
        routeGain += outlook * (earlyRouteGain(improvedPlan, handDora, view, baseline) - routeGain) * 0.6;
        if (!rest.some((t, i) => rest.indexOf(t) < i) && rest.some(t => t >= 27 && view.remaining[t] >= 2)) routeGain += 1.6 * outlook;
      }
    }
    const feedCost = routeAware && shanten > 0 && view.wallCount >= 16 ? honorFeedCost(tile, view) : 0;
    const outside = chaseOutside && shanten === 1 && risk <= 0.25 ? outsideRouteBonus(rest, view) : 0;
    for (const riichi of live && !furiten && closed && view.canRiichi ? [false, true] : [false]) {
      if (search) {
        const waiting = shanten === 0 ? searchWaitingValue(rest, melds, waits, view, riichi, furiten, baseline, threats) : null;
        const speed = search.speed * (-20 * shanten + Math.min(38, plan?.ukeire ?? 0) * (shanten > 0 ? 0.83 : 0));
        const attack = waiting ? waiting.value * 1.48 + 1.7 * waiting.live - (waiting.live ? 0 : 27)
          : routeGain * 0.55 + handDora * 3.0 + special;
        const defense = search.defense * (loss * (waiting?.live ? 0.42 : 0.92) + 11 * risk)
          * (0.62 + search.riskDecay * topTwoChance);
        const score = speed + attack - defense;
        if (!best || score > best.score) best = { index, score, riichi, shanten, live: waiting?.live ?? 0, risk, routeGain,
          reason: riichi ? '按可和张数和顺位收益选择立直' : '比较有效进攻与顺位风险' };
        continue;
      }
      const gains = shanten === 0 && live ? waits.reduce((n, w) => n + w.remaining * evaluateWait(rest, melds, w,
        view, riichi, furiten, baseline), 0) / live : 0;
      const score = -29 * shanten + Math.min(30, plan?.ukeire ?? 0) * 0.75 + live * 1.25 + special
        + (shanten > 0 ? handDora * (view.earlyPlacement ? 3 : 6) : 0) + routeGain - (shanten === 0 && !live ? 26 : 0)
        + gains * Math.min(0.92, 0.35 + live * 0.09) - (loss * (shanten > 0 ? 2.0 : 0.82) + 11 * risk) * riskScale
        - (riichi ? 4 + risk * 4 * riskScale : 0) - (furiten ? 8 : 0) - placementDrop - feedCost + outside;
      const pick = { index, score, riichi, shanten, live, risk, routeGain,
        reason: risk < 0.2 && threats.length ? '终局顺位：优先控制放铳风险' : riichi ? '终局顺位：立直争取更好名次'
          : view.earlyPlacement && shanten > 0 ? '终局顺位：比较进张速度和成牌打点' : '终局顺位：比较和牌收益与放铳代价' };
      if (shape && closed && shanten === 1 && view.wallCount >= 22 && risk <= 0.4) candidates.push(pick);
      if (!best || score > best.score) best = pick;
    }
  }
  if (shape && best?.shanten === 1 && candidates.length > 1) {
    const cache = new Map();
    const cutoff = best.score - 10;
    const shortlist = candidates.sort((a,b) => b.score - a.score).filter(p => p.score >= cutoff).slice(0,3);
    for (const pick of shortlist) {
      const next = hand.toSpliced(pick.index, 1);
      const waitValue = usefulFutureWait(next, melds, view, hand[pick.index], cache);
      const candidate = { ...pick, score: pick.score + 2.0 * waitValue, reason: '终局顺位：比较进张后的有效听口' };
      if (candidate.score > best.score) best = candidate;
    }
  }
  return best;
}

export function choosePlacementCall(view, options) {
  const before = handShanten(view.hand, view.melds);
  if (before < 1 || specialHandRoutes(view.hand, view.melds, view.remaining).length) return null;
  const base = utility(view.scores, view);
  let best = null;
  for (const option of options) {
    if (!['chi', 'pon'].includes(option.kind)) continue;
    const hand = view.hand.slice();
    for (const t of option.use) hand.splice(hand.indexOf(t), 1);
    const next = { ...view, hand, melds: [...view.melds, { type: option.kind, tiles: option.tiles }], canRiichi: false };
    const pick = choosePlacementDiscard(next);
    if (pick.shanten >= before || pick.risk > 0.9) continue;
    const rest = hand.toSpliced(pick.index, 1);
    const known = new Set([31, 32, 33, 27 + view.seatWind, view.roundWind === 'E' ? 27 : view.roundWind === 'S' ? 28 : 29]);
    const hasYaku = next.melds.some(m => known.has(m.tiles[0]) && m.tiles.every(t => t === m.tiles[0]));
    const allSimple = [...rest, ...next.melds.flatMap(m => m.tiles)].every(t => t < 27 && t % 9 > 0 && t % 9 < 8);
    if (searchProfiles[view.placementSearch] && pick.shanten === 0) {
      if (pick.live < 2 || pick.score < 2) continue;
      if (!best || pick.score > best.score) best = { option, score: pick.score };
      continue;
    }
    if (!hasYaku && !allSimple) continue;
    if (pick.shanten === 0 ? pick.live < 2 || pick.score < -6
      : before < 2 || !hasYaku || pick.risk > 0.4 || (base > (view.topTwoPlacement ? 120 : 90) && pick.score < -22)) continue;
    if (!best || pick.score > best.score) best = { option, score: pick.score };
  }
  return best?.option ?? null;
}
