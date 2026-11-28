export function summarizeBotLeague(games, { from, to, limit = 'baiman', gap = 0 }) {
  const bots = new Map();
  const examples = { big: [], comeback: [] };
  const selected = games.filter((game) => game.matchNumber >= from && game.matchNumber <= to);
  let rounds = 0;
  let draws = 0;
  for (const game of selected) {
    const { matchNumber, players, ranking } = game;
    const bySeat = new Map();
    const byName = new Map();
    for (const { botId, seat, name, family, variant } of players) {
      if (!bots.has(botId)) bots.set(botId, { name, family, variant, matches: 0, rounds: 0,
        firsts: 0, fourths: 0, wins: 0, ron: 0, tsumo: 0, dealIn: 0, big: 0, bigDealIn: 0,
        behind: 0, comebacks: 0, winPoints: 0, lostPoints: 0 });
      const stats = bots.get(botId);
      stats.matches += 1;
      stats.rounds += game.rounds.length;
      bySeat.set(seat, stats);
      byName.set(name, stats);
    }
    const last = game.rounds.at(-1);
    const lastOpening = game.rounds.at(-2)?.scores ?? [25000, 25000, 25000, 25000];
    const lead = Math.max(...lastOpening);
    for (const { seat, rank } of ranking) {
      const stats = bySeat.get(seat);
      stats.firsts += Number(rank === 1);
      stats.fourths += Number(rank === 4);
      const deficit = lead - lastOpening[seat];
      if (deficit <= 0 || deficit < gap) continue;
      stats.behind += 1;
      if (rank === 1) {
        stats.comebacks += 1;
        examples.comeback.push({ match: matchNumber, round: game.rounds.length, label: last.label, name: stats.name, deficit });
      }
    }
    for (const [index, hand] of game.rounds.entries()) {
      rounds += 1;
      if (hand.type !== 'win') {
        draws += 1;
        continue;
      }
      const winner = byName.get(hand.winner);
      const loser = byName.get(hand.from);
      const { han, fu } = hand;
      const mangan = han >= 5 || (han === 4 && fu >= 40) || (han === 3 && fu >= 70);
      const big = limit === 'mangan' ? mangan : han >= ({ haneman: 6, baiman: 8, sanbaiman: 11, yakuman: 13 })[limit];
      const points = hand.transfers.reduce((sum, item) => sum + item.amount, 0) - hand.honba * 300;
      winner.wins += 1;
      winner.winPoints += points;
      winner[loser ? 'ron' : 'tsumo'] += 1;
      if (big) {
        winner.big += 1;
        examples.big.push({ match: matchNumber, round: index + 1, label: hand.label, name: winner.name,
          from: loser?.name ?? null, han, fu, points, yaku: hand.yaku });
      }
      if (loser) {
        loser.dealIn += 1;
        loser.lostPoints += points;
        loser.bigDealIn += Number(big);
      }
    }
  }
  examples.big.sort((a, b) => b.points - a.points || b.han - a.han || a.match - b.match);
  examples.comeback.sort((a, b) => b.deficit - a.deficit || a.match - b.match);
  return { matches: selected.length, rounds, draws, bots: [...bots.values()], examples };
}
