import { analyzeHand, handShanten, recommendDiscards, scoreHand } from '../rules.js';
import {
  placementValue,
  projectPayment,
  publicRonWeight,
  readDiscardRisk,
} from './placement-policy.mjs';

// AIOA 的 AI 决策层：
// 1) 用役种/向听/有效张算出进攻路线；
// 2) 用对手听牌威胁、牌河读牌和宝牌风险算出放铳风险；
// 3) 把「这一手之后的终局顺位期望」作为总目标打分；
// 4) 用每局积累的对手数据微调进攻/防守比例，而不是固定权重。
export const DEFAULT_AI_WEIGHTS = Object.freeze({
  // 400 场离线自对弈后的最优参数（第 3 组：终局分 185、前二率 48%）。
  offense: 1,
  defense: 1.11,
  speed: 1.03,
  attackBias: 0.61,
  first: 143,
  topTwo: 75,
  riichiRisk: 1.03,
  openCost: 4.09,
});

export const AI_WEIGHT_LIMITS = Object.freeze({
  offense: [0.4, 2.2],
  defense: [0.3, 2.6],
  speed: [0.5, 2],
  attackBias: [0.28, 0.9],
  first: [70, 190],
  topTwo: [40, 130],
  riichiRisk: [0.35, 1.5],
  openCost: [0, 12],
});

export function normalizeWeights(weights = {}) {
  const next = {};
  for (const [key, fallback] of Object.entries(DEFAULT_AI_WEIGHTS)) {
    const [min, max] = AI_WEIGHT_LIMITS[key] || [-Infinity, Infinity];
    const value = Number(weights?.[key]);
    next[key] = clamp(Number.isFinite(value) ? value : fallback, min, max);
  }
  return next;
}

export const AI_COMPANION_PROFILE = Object.freeze({
  id: 'companion:aioa',
  name: 'AIOA',
  style: 'AI对局型',
  family: 'AIOA',
  variant: 'AI',
  policy: 'ai',
  avatar: 'north',
});

const RANK_POINTS = [30, 10, -10, -30];
const RISK_CAP = 1.6;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function remainingHands(view) {
  if (view.roundWind === 'E') return Math.max(0, 8 - Number(view.roundNumber || 1));
  if (view.roundWind === 'S') return Math.max(0, 4 - Number(view.roundNumber || 1));
  return 0;
}

function placementUtility(scores, view, weights) {
  const value = placementValue(scores, view.seat, remainingHands(view));
  return weights.first * value.first + weights.topTwo * value.topTwo
    + clamp(value.delta, -95, 95) * 0.2
    + value.nonnegative * 18;
}

function threatList(view) {
  return (view.opponents || [])
    .filter((opp) => opp.riichi || Number(opp.openMelds || 0) >= 2)
    .map((opp) => ({
      opp,
      severity: opp.riichi ? 1 : 0.62,
      routineOpen: !opp.riichi,
    }));
}

function discardDanger(tile, view, threats) {
  if (!threats.length) return 0;
  let worst = 0;
  for (const threat of threats) {
    const risk = readDiscardRisk(tile, view, threat);
    const tendency = threat.opp.riichi ? 1 : publicRonWeight(tile, threat.opp, view);
    worst = Math.max(worst, risk * tendency);
  }
  return clamp(worst, 0, RISK_CAP);
}

function winPaymentForWait(hand, melds, waitTile, view, winType = 'ron') {
  const result = analyzeHand(hand, melds, {
    seatWind: view.seatWind,
    roundWind: view.roundWind,
    winTile: waitTile,
    beforeWinTiles: hand.filter((_, index) => index !== hand.length - 1),
    winType,
  });
  if (!result?.valid) return 0;
  const dora = [...hand, ...(melds || []).flatMap((meld) => meld.tiles || [])]
    .reduce((total, tile) => total + (view.dora?.includes(tile) ? 1 : 0), 0);
  const han = result.han + (result.han >= 13 ? 0 : dora);
  const payment = scoreHand(han, result.fu, {
    dealer: view.seat === view.dealer,
    winType,
    honba: view.honba,
  });
  return Number(payment?.total) || 0;
}

function bestWaitPayment(rest, melds, view, waits) {
  let best = 0;
  for (const wait of (waits || []).slice(0, 10)) {
    const payment = winPaymentForWait([...rest, wait.tile], melds, wait.tile, view);
    if (payment > best) best = payment;
  }
  return best;
}

function expectedTurns(shanten, liveTiles, wallLeft) {
  const draws = Math.max(6, Math.min(70, Number(wallLeft) || 30));
  const efficiency = clamp(liveTiles / 12, 0.12, 1);
  const steps = Math.max(0, shanten) + 1;
  return Math.max(1, steps * (draws / (efficiency * 12 + 2)));
}

function opponentPressure(view, threats, memory) {
  if (!threats.length) return 0;
  let pressure = 0;
  for (const threat of threats) {
    const opp = threat.opp;
    const base = opp.riichi ? 1 : clamp(Number(opp.openMelds || 0) / 3, 0.2, 0.8);
    const observed = Number(memory?.opponentRiichi?.[opp.seat] || 0);
    const sample = Math.max(1, Number(memory?.rounds || 1));
    pressure = Math.max(pressure, clamp(base + observed / (sample * 2), 0, 1.35));
  }
  return pressure;
}

function aggressionFor(view, memory, weights) {
  const sorted = [...view.scores].sort((a, b) => b - a);
  const rank = 1 + sorted.findIndex((score) => score === view.scores[view.seat]);
  const deficit = sorted[0] - view.scores[view.seat];
  let aggression = Number.isFinite(Number(memory?.aggression))
    ? Number(memory.aggression)
    : weights.attackBias;
  aggression += rank === 4 ? 0.13 : rank === 3 ? 0.07 : rank === 1 ? -0.06 : 0;
  aggression += clamp(deficit / 30000, 0, 1) * 0.12;
  aggression -= clamp(Number(memory?.dealIns || 0) * 0.05, 0, 0.18);
  return clamp(aggression, 0.32, 0.86);
}

function catalogue(view) {
  const closed = (view.melds || []).every((meld) => meld.type === 'ankan');
  const plans = recommendDiscards(view.hand, view.melds, {
    seatWind: view.seatWind,
    roundWind: view.roundWind,
    remainingCounts: view.remaining,
    canRiichi: closed,
    limit: 34,
  });
  const byTile = new Map(plans.map((plan) => [plan.tile, plan]));
  return { closed, byTile };
}

export function chooseAiCompanionDiscard(view, memory = {}, rawWeights = {}) {
  const { hand, melds } = view;
  if (!hand?.length) return null;
  const weights = normalizeWeights(rawWeights);
  const { closed, byTile } = catalogue(view);
  const threats = threatList(view);
  const aggression = aggressionFor(view, memory, weights);
  const pressure = opponentPressure(view, threats, memory);
  const wallLeft = Math.max(6, Number(view.wallCount) || 30);
  const unique = [...new Set(hand)];
  let best = null;
  for (const tile of unique) {
    const index = hand.indexOf(tile);
    if (index < 0) continue;
    const rest = hand.toSpliced(index, 1);
    const plan = byTile.get(tile);
    const shanten = plan?.shanten ?? handShanten(rest, melds);
    const waits = plan?.waits || [];
    const live = waits.reduce((sum, wait) => sum + Number(wait.remaining || 0), 0);
    const danger = discardDanger(tile, view, threats);
    const payment = shanten === 0 ? bestWaitPayment(rest, melds, view, waits) : 0;
    // 进攻价值：向听、有效张和预期打点。
    const offense = (4 - clamp(shanten, 0, 4)) * 22
      + clamp(live, 0, 24) * 1.5
      + clamp(payment / 1000, 0, 12) * 1.1;
    // 速度：按剩余牌数和有效张推算自己成和的期望巡数。
    const ourTurns = expectedTurns(shanten, live, wallLeft);
    const oppTurns = threats.length
      ? Math.max(1.4, 8.5 - pressure * 5.2 + (memory?.opponentSpeed || 0) * 0.4)
      : 26;
    const winChance = clamp(oppTurns / (ourTurns + oppTurns), 0.03, 0.9);
    const baseScores = view.scores.slice();
    const winScores = payment > 0
      ? projectPayment(view, view.seat, null, {
        total: payment,
        each: Math.round(payment / 3),
        fromDealer: Math.round(payment / 3),
        fromOthers: Math.round(payment / 2),
      }, false)
      : baseScores;
    const winUtility = placementUtility(winScores, view, weights);
    const nowUtility = placementUtility(baseScores, view, weights);
    const dealInLoss = clamp(danger * (0.55 + pressure * 0.7) * 24, 0, 60);
    const expected = winChance * winUtility + (1 - winChance) * nowUtility - dealInLoss;
    // 防守权重随放铳风险与对手压迫上升，进攻权重随落后和需要反超上升。
    const riskWeight = (1 - aggression) * (1.15 + pressure) * 26;
    const score = expected
      + offense * (0.55 + aggression * 0.75) * weights.offense
      - danger * riskWeight * weights.defense;
    const candidate = {
      index,
      tile,
      shanten,
      live,
      risk: danger,
      score,
      riichi: false,
    };
    const riichiable = closed && shanten === 0 && live > 0 && danger < weights.riichiRisk
      && view.canRiichi !== false && view.score >= 1000;
    candidate.riichi = Boolean(riichiable);
    if (!best || score > best.score) best = candidate;
  }
  if (!best) return null;
  // 大比分落后且离听牌很远时保留立直判断交给引擎，这里只返回明确可立直的候选。
  return best;
}

export function chooseAiCompanionCall(view, options, memory = {}, rawWeights = {}) {
  const weights = normalizeWeights(rawWeights);
  const ron = options.find((option) => option.kind === 'ron');
  if (ron) return ron;
  const before = handShanten(view.hand, view.melds);
  const threats = threatList(view);
  const aggression = aggressionFor(view, memory, weights);
  let best = null;
  for (const option of options) {
    if (!['chi', 'pon'].includes(option.kind)) continue;
    const hand = view.hand.slice();
    for (const tile of option.use || []) {
      const at = hand.indexOf(tile);
      if (at < 0) {
        hand.length = 0;
        break;
      }
      hand.splice(at, 1);
    }
    if (!hand.length) continue;
    const melds = [...view.melds, { type: option.kind, tiles: option.tiles }];
    const after = handShanten(hand, melds);
    // 只接受能推进手牌的鸣牌；大比分领先时更不愿意拆掉门清。
    if (after >= before) continue;
    const known = new Set([31, 32, 33, 27 + view.seatWind,
      view.roundWind === 'E' ? 27 : view.roundWind === 'S' ? 28 : 29]);
    const hasYaku = melds.some((meld) => known.has(meld.tiles[0])
      && (meld.tiles || []).every((tile) => tile === meld.tiles[0]));
    const allSimple = [...hand, ...melds.flatMap((meld) => meld.tiles || [])]
      .every((tile) => tile < 27 && tile % 9 > 0 && tile % 9 < 8);
    if (!hasYaku && !allSimple) continue;
    const shapeGain = (before - after) * 20;
    const opennessCost = (aggression < 0.45 ? 10 : weights.openCost + threats.length * 2);
    const score = shapeGain - opennessCost;
    if (!best || score > best.score) best = { option, score };
  }
  return best?.option ?? null;
}

export function aiCompanionMemoryAfterRound(memory = {}, outcome = {}) {
  const next = {
    rounds: Number(memory.rounds || 0) + 1,
    dealIns: Number(memory.dealIns || 0) + (outcome.dealIn ? 1 : 0),
    aggression: Number.isFinite(Number(memory.aggression)) ? Number(memory.aggression) : 0.56,
    opponentRiichi: { ...(memory.opponentRiichi || {}) },
    opponentSpeed: Number(memory.opponentSpeed || 0),
  };
  if (outcome.dealIn) next.aggression -= 0.03;
  if (outcome.won) next.aggression += 0.02;
  next.aggression = clamp(next.aggression, 0.32, 0.86);
  if (Number.isInteger(outcome.riichiSeat)) {
    const seat = outcome.riichiSeat;
    next.opponentRiichi[seat] = Number(next.opponentRiichi[seat] || 0) + 1;
  }
  return next;
}
