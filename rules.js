export const TILE_COUNT = 34;

export const TILE_NAMES = [
  '一万', '二万', '三万', '四万', '五万', '六万', '七万', '八万', '九万',
  '一筒', '二筒', '三筒', '四筒', '五筒', '六筒', '七筒', '八筒', '九筒',
  '一条', '二条', '三条', '四条', '五条', '六条', '七条', '八条', '九条',
  '东', '南', '西', '北', '白', '发', '中',
];

const HONOR_ASSET = ['east', 'south', 'west', 'north', 'white', 'green', 'red'];

export function tileAsset(index) {
  if (index < 9) return `man_${index + 1}.png`;
  if (index < 18) return `pin_${index - 8}.png`;
  if (index < 27) return `sou_${index - 17}.png`;
  return `${HONOR_ASSET[index - 27]}.png`;
}

export function tileName(index) {
  return TILE_NAMES[index] || '未知牌';
}

export function tileSuit(index) {
  if (index < 9) return 'm';
  if (index < 18) return 'p';
  if (index < 27) return 's';
  return 'z';
}

export function isHonor(index) {
  return index >= 27;
}

export function isWind(index) {
  return index >= 27 && index <= 30;
}

export function isDragon(index) {
  return index >= 31;
}

export function isTerminal(index) {
  return index < 27 && (index % 9 === 0 || index % 9 === 8);
}

export function isSimple(index) {
  return index < 27 && index % 9 > 0 && index % 9 < 8;
}

export function sortTiles(list) {
  const orderKey = (tile) => {
    if (tile < 9) return tile;
    if (tile >= 18 && tile < 27) return 9 + tile - 18;
    if (tile >= 9 && tile < 18) return 18 + tile - 9;
    return tile;
  };
  return [...list].sort((a, b) => orderKey(a) - orderKey(b) || a - b);
}

export function countsOf(list) {
  const counts = Array(TILE_COUNT).fill(0);
  for (const tile of list) {
    if (tile >= 0 && tile < TILE_COUNT) counts[tile] += 1;
  }
  return counts;
}

export function createWall() {
  const wall = [];
  for (let tile = 0; tile < TILE_COUNT; tile += 1) {
    for (let copy = 0; copy < 4; copy += 1) wall.push(tile);
  }
  for (let index = wall.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(Math.random() * (index + 1));
    [wall[index], wall[swap]] = [wall[swap], wall[index]];
  }
  return wall;
}

export function parseTiles(text) {
  const result = [];
  const parts = String(text).trim().split(/\s+/).filter(Boolean);
  for (const part of parts) {
    const suit = part[0];
    const digits = [...part.slice(1)];
    for (const digit of digits) {
      const rank = Number(digit);
      if (!rank || rank > 9) continue;
      if (suit === 'm') result.push(rank - 1);
      if (suit === 'p') result.push(8 + rank);
      if (suit === 's') result.push(17 + rank);
      if (suit === 'z') result.push(26 + rank);
    }
  }
  return result;
}

export const YAKU = [
  { name: '立直', han: '1番', group: '1番役', description: '门前清听牌后宣告立直，支付1000点供托。' },
  { name: '一发', han: '1番', group: '1番役', description: '立直后一巡内和牌，且期间无人鸣牌。' },
  { name: '门前清自摸和', han: '1番', group: '1番役', description: '门前清状态下自摸和牌。' },
  { name: '平和', han: '1番', group: '1番役', description: '四组顺子、非役牌雀头、两面听。' },
  { name: '断幺九', han: '1番', group: '1番役', description: '全部牌均由二至八的数牌组成。' },
  { name: '一杯口', han: '1番', group: '1番役', description: '门前清时包含两组完全相同的顺子。' },
  { name: '役牌', han: '1番起', group: '1番役', description: '白、发、中的刻子，或场风、自风的刻子。' },
  { name: '海底摸月', han: '1番', group: '1番役', description: '摸取牌山最后一张牌自摸和牌。' },
  { name: '河底捞鱼', han: '1番', group: '1番役', description: '荣和本局最后一张打出的牌。' },
  { name: '岭上开花', han: '1番', group: '1番役', description: '杠后摸取岭上牌并自摸和牌。' },
  { name: '抢杠', han: '1番', group: '1番役', description: '荣和其他玩家加杠的那张牌。' },
  { name: '双立直', han: '2番', group: '1番役', description: '第一巡自己的首次摸牌后、舍牌前，且此前无人鸣牌时宣告立直。' },
  { name: '三色同顺', han: '2番/1番', group: '2番役', description: '万筒索三种花色各有一组相同顺子。门前2番，副露1番。' },
  { name: '一气通贯', han: '2番/1番', group: '2番役', description: '同一花色组成一二三、四五六、七八九。门前2番，副露1番。' },
  { name: '混全带幺九', han: '2番/1番', group: '2番役', description: '每组面子和雀头都含幺九牌或字牌。' },
  { name: '七对子', han: '2番', group: '2番役', description: '门前由七组不同对子组成，固定25符。' },
  { name: '对对和', han: '2番', group: '2番役', description: '四组刻子或杠子加一组雀头。' },
  { name: '三暗刻', han: '2番', group: '2番役', description: '手牌中包含三组暗刻或暗杠。' },
  { name: '三色同刻', han: '2番', group: '2番役', description: '万筒索三种花色各有一组相同数字的刻子或杠子。' },
  { name: '三杠子', han: '2番', group: '2番役', description: '一手牌中完成三组杠子。' },
  { name: '小三元', han: '2番', group: '2番役', description: '白、发、中其中两组刻子，另一组作雀头。' },
  { name: '混老头', han: '2番', group: '2番役', description: '全部牌均由幺九牌和字牌组成。' },
  { name: '混一色', han: '3番/2番', group: '3番役', description: '只使用一种数牌花色，并包含字牌。' },
  { name: '纯全带幺九', han: '3番/2番', group: '3番役', description: '每组面子和雀头都含幺九牌，且不使用字牌。' },
  { name: '两杯口', han: '3番', group: '3番役', description: '门前清时包含两组一杯口；不再另计七对子。' },
  { name: '清一色', han: '6番/5番', group: '6番役', description: '全部牌只使用一种数牌花色。' },
  { name: '国士无双', han: '役满', group: '役满', description: '十三种幺九字牌各一张，任意一种再成对。' },
  { name: '国士十三面', han: '双倍役满', group: '役满', description: '国士无双十三面听牌后和牌。' },
  { name: '四暗刻', han: '役满', group: '役满', description: '四组暗刻或暗杠。' },
  { name: '四暗刻单骑', han: '双倍役满', group: '役满', description: '四暗刻以单骑听牌和牌。' },
  { name: '大三元', han: '役满', group: '役满', description: '白、发、中三组刻子或杠子。' },
  { name: '小四喜', han: '役满', group: '役满', description: '三组风牌刻子，另一组风牌作雀头。' },
  { name: '大四喜', han: '双倍役满', group: '役满', description: '东、南、西、北四组刻子或杠子。' },
  { name: '字一色', han: '役满', group: '役满', description: '全部牌均为字牌。' },
  { name: '绿一色', han: '役满', group: '役满', description: '只使用二条、三条、四条、六条、八条和发。' },
  { name: '清老头', han: '役满', group: '役满', description: '全部牌均由数牌的一和九组成。' },
  { name: '九莲宝灯', han: '役满', group: '役满', description: '门前同花色1112345678999加任意一张同花色牌。' },
  { name: '纯正九莲宝灯', han: '双倍役满', group: '役满', description: '九莲宝灯九面听牌后和牌。' },
  { name: '四杠子', han: '役满', group: '役满', description: '一手牌中完成四组杠子。' },
  { name: '天和', han: '役满', group: '役满', description: '庄家配牌完成即在第一巡自摸和牌。' },
  { name: '地和', han: '役满', group: '役满', description: '闲家第一巡摸牌前，在无人鸣牌情况下自摸和牌。' },
];

export const RULE_SECTIONS = [
  {
    title: '牌局与座次',
    items: [
      '四人立直麻将，每人起手25000点；自风按庄家起算，依次为东、南、西、北。',
      '房间从东一局开始，连续进行东风战和南风战；南四局结束后最高点达到30000点则结算，否则进入西场。',
      '和了止默认开启：南四或西四庄家和牌后取得一位且达到30000点时立即结算。庄家流局听牌仍允许连庄。',
      '西四局在庄家保留庄位时可继续本场；西四发生轮庄时整场结束。本实现不设北入。',
      '每次开局由服务端在四个座位中等概率随机抽取东家；开局后按庄家连庄和闲家和牌轮庄规则推进。',
      '庄家和牌或听牌流局时自动连庄，本场数递增；闲家和牌或庄家未听牌流局时轮庄。',
      '庄家荣和每本场加300点，闲家荣和每本场加100点；自摸时每名支付者每本场加100点。本场是额外点数，不进入基本点公式。',
      '点数变为负数仍继续打完整场；宣告立直仍须至少有1000点。最终同分并列第一，并列玩家都计为房间胜者。',
    ],
  },
  {
    title: '摸打与鸣牌',
    items: [
      '轮到玩家自动摸牌，手牌按万、条、筒、东、南、西、北、白、发、中的顺序自动排序。',
      '出牌、鸣牌、荣和与抢杠决策各有20秒；超时出牌自动摸切，超时鸣牌或和牌机会自动过牌。',
      '同一玩家连续两次决策超时后进入临时托管，由机器人接手出牌、鸣牌与和牌；玩家返回后可立即取消托管。',
      '单击手牌查看听牌、可和牌张、按手牌与牌河计算的剩余张数及当前番符；双击直接打出，不设置固定“出牌”按钮。',
      '吃只能鸣上家打出的数牌顺子；碰与明杠可以鸣任意一家的弃牌。',
      '暗杠、明杠和加杠后补摸岭上牌，并依次翻开新的杠宝牌指示牌。',
      '吃或碰后必须先打出一张牌；同一鸣牌回合不能接着暗杠、明杠或加杠。',
      '一局最多完成四次杠；达到上限后不再显示或接受暗杠、明杠和加杠，若补牌来源不可用则安全结束本局。',
      '加杠可被荣和，成立抢杠1番；抢杠成立时加杠无效，不补摸岭上牌，也不翻开本次杠宝牌。暗杠默认不可抢。',
      '同一舍牌有多家荣和时采用头跳，仅离放铳者最近的一家荣和。',
      '不同玩家累计四杠时立即四杠流局；同一玩家四杠不按多家四杠流局处理。',
      '双立直要求第一巡自己的首次摸牌后、舍牌前宣告，且此前无人鸣牌。暗杠不破坏门前清，暗杠后仍可立直；立直后只能摸切，等待完全不变时允许暗杠，不可加杠。',
      '振听状态下不能荣和；宣告舍牌后若有任一和牌等待已在自己的牌河中，判为振听。振听时仍可宣告立直，和牌只能依靠自摸。',
      '立直后放过荣和会成为永久振听；非立直放过荣和，或放弃荣和改用吃、碰、杠同一张牌，只持续到自己的下一次摸牌。',
    ],
  },
  {
    title: '和牌与流局',
    items: [
      '标准形为四面子一雀头；七对子固定25符且不能有杠，不计一杯口或两杯口；国士无双为十三种幺九字牌各一张并有一对。',
      '无役不能和牌；宝牌只增加番数，本身不构成和牌役种。',
      '和牌后按番数从高到低展示役种集合，并单独展示宝牌番数。',
      '牌山耗尽后的最后一张弃牌只允许河底荣和；不能吃、碰或杠。',
      '荒牌流局时总支付3000点给听牌者；庄家听牌则连庄，否则轮庄。',
      '【自定义规则】多人四杠流局不进行听牌3000点分配，庄家保留庄位且本场数加一。',
      '三杠子为2番，四杠子为役满；三杠、抢杠、岭上开花和杠宝牌分别处理。',
      '累计役满按13番一档计算；字面役满不与普通役种或宝牌叠加。',
      '番缚模式可设置2至13番门槛；最终番数包含宝牌，低于门槛时不能和牌。',
    ],
  },
  {
    title: '房间与胜负',
    items: [
      '房主创建房间后获得房间号，可手动补满三个人机；其他玩家可用该房间号从不同设备加入。',
      '房间内四家全部准备后，由任一玩家点击“开始对局”发牌；房间最终结算后可保留座位与人数继续下一场，人机会自动重新准备。',
      '玩家进入临时托管后房间继续运行；三名人机与一名托管玩家全部由机器人逻辑控制时，最终结算后自动销毁房间，已完成记录仍保留。',
      '完整打完东风战、南风战及必要时西场后，最终排名第一的玩家获得本房间胜利。',
      '同分并列第一时，并列玩家都计为胜利；顺位采用跳跃名次，例如前两名同分时记为1位、1位、3位。中途退出不进入胜率分母。',
      '玩家胜率 = 已完成房间的最终第一名次数 ÷ 参与并完成的房间数。',
      '房间记录保存每局场风、局数、本场、庄家、和牌役种、点数变化和最终排名。',
      '房间结束时仍有立直供托，则每枚1000点归当前一位；若并列一位，按庄家起的东南西北座次由先者领取。',
    ],
  },
  {
    title: '本房间约定',
    items: [
      '食断开启，副露后仍可成立断幺九。',
      '多家荣和采用头跳：同一张舍牌只有离放铳者最近的一家可以荣和，不成立一炮双响或一炮多响。',
      '采用累计役满：普通役种与宝牌累计达到13番以上按役满，26番以上按双倍役满。',
      '不采用北入、包牌责任支付和切上满贯；点数按100点向上取整。',
      '立直、一发、门前清自摸和、海底摸月、河底捞鱼、岭上开花和抢杠按标准役种处理。',
      '聊天、房间记录、排位档案与复盘均保存在服务端；换设备登录同一账号后可恢复进行中的房间与对局。',
      '不使用赤五；整副牌使用标准136张。',
    ],
  },
];

function keyForCounts(counts) {
  return counts.join('');
}

function removeCopies(counts, tiles) {
  const next = [...counts];
  for (const tile of tiles) next[tile] -= 1;
  return next;
}

function restoreCopies(counts, tiles) {
  const next = [...counts];
  for (const tile of tiles) next[tile] += 1;
  return next;
}

function extractGroups(counts, groupsNeeded, current = [], found = new Map()) {
  if (groupsNeeded === 0) {
    if (counts.every((count) => count === 0)) {
      found.set(current.map((group) => group.join(',')).join('|'), current.map((group) => [...group]));
    }
    return found;
  }
  const first = counts.findIndex((count) => count > 0);
  if (first < 0) return found;

  if (counts[first] >= 3) {
    const triplet = [first, first, first];
    extractGroups(removeCopies(counts, triplet), groupsNeeded - 1, [...current, triplet], found);
  }
  if (first < 27 && first % 9 <= 6 && counts[first + 1] > 0 && counts[first + 2] > 0) {
    const sequence = [first, first + 1, first + 2];
    extractGroups(removeCopies(counts, sequence), groupsNeeded - 1, [...current, sequence], found);
  }
  return found;
}

export function findStandardDecompositions(concealed, meldCount = 0) {
  const counts = countsOf(concealed);
  const groupsNeeded = 4 - meldCount;
  if (groupsNeeded < 0) return [];
  const result = [];
  for (let pair = 0; pair < TILE_COUNT; pair += 1) {
    if (counts[pair] < 2) continue;
    const afterPair = [...counts];
    afterPair[pair] -= 2;
    const found = extractGroups(afterPair, groupsNeeded);
    for (const groups of found.values()) {
      result.push({
        pair,
        groups: groups.map((group) => ({
          type: group[0] === group[1] ? 'triplet' : 'sequence',
          tiles: group,
          i: group[0],
          concealed: true,
          kan: false,
        })),
      });
    }
  }
  return result;
}

export function isKokushi(concealed, melds = []) {
  if (melds.length) return false;
  const counts = countsOf(concealed);
  const required = [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33];
  return concealed.length === 14
    && required.every((tile) => counts[tile] >= 1)
    && required.some((tile) => counts[tile] >= 2);
}

export function isChiitoitsu(concealed, melds = []) {
  if (melds.length || concealed.length !== 14) return false;
  const counts = countsOf(concealed);
  return counts.filter((count) => count === 2).length === 7
    && counts.every((count) => count === 0 || count === 2);
}

function meldGroup(meld) {
  const tiles = [...meld.tiles].sort((a, b) => a - b);
  const isSequence = meld.type === 'chi';
  return {
    type: isSequence ? 'sequence' : 'triplet',
    tiles,
    i: tiles[0],
    concealed: meld.type === 'ankan',
    kan: meld.type === 'kan' || meld.type === 'ankan' || meld.type === 'kakan',
    meld,
  };
}

function isClosedHand(melds) {
  return melds.every((meld) => meld.type === 'ankan');
}

function seatWindIndex(ctx) {
  return 27 + Number(ctx.seatWind ?? 0);
}

function roundWindIndex(ctx) {
  return 27 + (ctx.roundWind === 'S' ? 1 : ctx.roundWind === 'W' ? 2 : 0);
}

function isValuePair(tile, ctx) {
  return isDragon(tile) || tile === seatWindIndex(ctx) || tile === roundWindIndex(ctx);
}

function addYaku(list, name, han, hanText) {
  if (list.some((item) => item.name === name)) return;
  list.push({ name, han, hanText: hanText || (han >= 13 ? (han >= 26 ? '双倍役满' : '役满') : `${han}番`) });
}

function containsSequence(groups, suit, startRank) {
  const tile = (suit === 'm' ? 0 : suit === 'p' ? 9 : 18) + startRank;
  return groups.some((group) => group.type === 'sequence' && group.i === tile);
}

function countSequence(groups, tile) {
  return groups.filter((group) => group.type === 'sequence' && group.i === tile).length;
}

function allTilesFor(concealed, melds) {
  return [...concealed, ...melds.flatMap((meld) => meld.tiles)];
}

function yakumanFor(decomp, concealed, melds, ctx, closed) {
  const yaku = [];
  const groups = [...decomp.groups, ...melds.map(meldGroup)];
  const triplets = groups.filter((group) => group.type === 'triplet');
  const concealedTriplets = triplets.filter((group) => group.concealed);
  const dragonTriplets = [31, 32, 33].filter((tile) => triplets.some((group) => group.i === tile));
  const windTriplets = [27, 28, 29, 30].filter((tile) => triplets.some((group) => group.i === tile));
  const allTiles = allTilesFor(concealed, melds);
  const kanCount = groups.filter((group) => group.kan).length;
  const suits = new Set(allTiles.filter((tile) => tile < 27).map(tileSuit));
  const hasHonors = allTiles.some(isHonor);

  if (isKokushi(concealed, melds)) {
    let thirteenWait = Boolean(ctx.thirteenWait);
    if (Number.isInteger(ctx.winTile)) {
      const beforeWin = [...concealed];
      const winIndex = beforeWin.indexOf(ctx.winTile);
      if (winIndex >= 0) beforeWin.splice(winIndex, 1);
      const beforeCounts = countsOf(beforeWin);
      thirteenWait = thirteenWait || ([0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33]
        .every((tile) => beforeCounts[tile] === 1));
    }
    addYaku(yaku, '国士无双', 13);
    if (thirteenWait) {
      yaku[0] = { name: '国士十三面', han: 26, hanText: '双倍役满' };
    }
    return yaku;
  }

  if (closed && suits.size === 1 && !hasHonors && allTiles.length === 14) {
    const suit = [...suits][0];
    const base = suit === 'm' ? 0 : suit === 'p' ? 9 : 18;
    const counts = countsOf(allTiles);
    const pattern = [3, 1, 1, 1, 1, 1, 1, 1, 3];
    if (pattern.every((need, rank) => counts[base + rank] >= need)
      && allTiles.every((tile) => tile >= base && tile < base + 9)) {
      let pure = Boolean(ctx.pureNineGates);
      if (!pure && Number.isInteger(ctx.winTile)) {
        const beforeWin = [...concealed];
        const winIndex = beforeWin.indexOf(ctx.winTile);
        if (winIndex >= 0) beforeWin.splice(winIndex, 1);
        const beforeCounts = countsOf(beforeWin);
        pure = pattern.every((need, rank) => beforeCounts[base + rank] === need);
      }
      addYaku(yaku, pure ? '纯正九莲宝灯' : '九莲宝灯', pure ? 26 : 13);
    }
  }

  if (kanCount === 4) addYaku(yaku, '四杠子', 13);
  if (concealedTriplets.length === 4) {
    const singleWait = Boolean(ctx.singleWait)
      || (Number.isInteger(ctx.winTile) && decomp.pair === ctx.winTile);
    addYaku(yaku, singleWait ? '四暗刻单骑' : '四暗刻', singleWait ? 26 : 13);
  }
  if (dragonTriplets.length === 3) addYaku(yaku, '大三元', 13);
  if (windTriplets.length === 4) addYaku(yaku, '大四喜', 26);
  else if (windTriplets.length === 3 && isWind(decomp.pair)) addYaku(yaku, '小四喜', 13);
  if (allTiles.every(isHonor)) addYaku(yaku, '字一色', 13);
  if (allTiles.every(isTerminal)) addYaku(yaku, '清老头', 13);
  if (allTiles.every((tile) => [19, 20, 21, 23, 25, 32].includes(tile))) addYaku(yaku, '绿一色', 13);
  if (ctx.tenhou) addYaku(yaku, '天和', 13);
  if (ctx.chiihou) addYaku(yaku, '地和', 13);
  return yaku;
}

function calculateFu(decomp, melds, closed, ctx, yaku = []) {
  if (isChiitoitsuFromDecomp(decomp)) return 25;
  // Pinfu tsumo is the one standard exception to the +2 tsumo fu: the hand
  // stays at 20 fu instead of being rounded up to 30.
  if (ctx.winType === 'tsumo' && yaku.some((item) => item.name === '平和')) return 20;
  let fu = 20;
  if (closed && ctx.winType === 'ron') fu += 10;
  if (ctx.winType === 'tsumo') fu += 2;
  if (isDragon(decomp.pair)) fu += 2;
  if (decomp.pair === seatWindIndex(ctx)) fu += 2;
  if (decomp.pair === roundWindIndex(ctx)) fu += 2;
  if (ctx.wait === 'closed' || ctx.wait === 'edge' || ctx.wait === 'single' || ctx.wait === 'pair') fu += 2;

  const groups = [...decomp.groups, ...melds.map(meldGroup)];
  for (const group of groups) {
    if (group.type !== 'triplet') continue;
    const base = isHonor(group.i) || isTerminal(group.i) ? 4 : 2;
    if (group.kan) fu += base * (group.concealed ? 8 : 4);
    else fu += base * (group.concealed ? 2 : 1);
  }

  if (!closed && ctx.winType === 'ron' && fu === 20) fu = 30;
  return Math.ceil(fu / 10) * 10 || 30;
}

function isChiitoitsuFromDecomp(decomp) {
  return Boolean(decomp && decomp.chiitoitsu);
}

function sequenceWaitType(group, winTile) {
  const position = group.tiles.indexOf(winTile);
  if (position === 1) return 'closed';
  if (position === 0 && group.tiles[0] % 9 === 6) return 'edge';
  if (position === 2 && group.tiles[0] % 9 === 0) return 'edge';
  return 'ryanmen';
}

function waitTypesForDecomposition(decomp, winTile) {
  if (!Number.isInteger(winTile)) return [];
  const waitTypes = new Set();
  if (decomp.pair === winTile) waitTypes.add('single');
  for (const group of decomp.groups || []) {
    if (!group.tiles.includes(winTile)) continue;
    waitTypes.add(group.type === 'triplet' ? 'shanpon' : sequenceWaitType(group, winTile));
  }
  return [...waitTypes];
}

function consumeTiles(counts, tiles) {
  for (const tile of tiles) {
    counts[tile] -= 1;
    if (counts[tile] < 0) return false;
  }
  return true;
}

function winningGroupCanComeFromBefore(decomp, groupIndex, beforeTiles, winTile) {
  if (!Array.isArray(beforeTiles)) return true;
  const remaining = countsOf(beforeTiles);
  decomp.groups.forEach((group, index) => {
    if (index !== groupIndex) consumeTiles(remaining, group.tiles);
  });
  if (groupIndex !== -1) consumeTiles(remaining, [decomp.pair, decomp.pair]);

  const winningGroup = groupIndex === -1
    ? [winTile, winTile]
    : [...decomp.groups[groupIndex].tiles];
  const winningIndex = winningGroup.indexOf(winTile);
  if (winningIndex < 0) return false;
  winningGroup.splice(winningIndex, 1);
  consumeTiles(remaining, winningGroup);
  return remaining.every((count) => count === 0);
}

function decompositionVariantsForWin(decomp, ctx) {
  if (ctx.winType !== 'ron' || !Number.isInteger(ctx.winTile)) return [decomp];
  const candidates = [];
  decomp.groups.forEach((group, index) => {
    if (group.tiles.includes(ctx.winTile)) candidates.push(index);
  });
  if (decomp.pair === ctx.winTile) candidates.push(-1);

  const compatible = candidates.filter((index) => winningGroupCanComeFromBefore(
    decomp,
    index,
    ctx.beforeWinTiles,
    ctx.winTile,
  ));
  if (!compatible.length) {
    // Legacy callers may omit the pre-win hand. Evaluating every possible
    // completion still yields the highest legal interpretation instead of
    // always opening the first matching triplet.
    compatible.push(...(candidates.length ? candidates : [-2]));
  }

  const variants = [];
  const seen = new Set();
  for (const candidate of compatible) {
    const group = candidate >= 0 ? decomp.groups[candidate] : null;
    const openIndex = group?.type === 'triplet' ? candidate : -1;
    const key = String(openIndex);
    if (seen.has(key)) continue;
    seen.add(key);
    const groups = decomp.groups.map((entry, index) => (
      index === openIndex ? { ...entry, concealed: false } : { ...entry }
    ));
    variants.push({ ...decomp, groups });
  }
  return variants;
}

function standardYaku(decomp, concealed, melds, ctx, closed) {
  const yaku = [];
  const groups = [...decomp.groups, ...melds.map(meldGroup)];
  const sequences = groups.filter((group) => group.type === 'sequence');
  const triplets = groups.filter((group) => group.type === 'triplet');
  const concealedTriplets = triplets.filter((group) => group.concealed);
  const allTiles = allTilesFor(concealed, melds);
  const suits = new Set(allTiles.filter((tile) => tile < 27).map(tileSuit));
  const hasHonors = allTiles.some(isHonor);
  const allSimple = allTiles.every(isSimple);
  const allTerminalHonor = allTiles.every((tile) => isTerminal(tile) || isHonor(tile));
  const allTerminal = allTiles.every(isTerminal);
  const kanCount = groups.filter((group) => group.kan).length;
  const dragonTriplets = [31, 32, 33].filter((tile) => triplets.some((group) => group.i === tile));
  const dragonPair = isDragon(decomp.pair);
  const windTriplets = [27, 28, 29, 30].filter((tile) => triplets.some((group) => group.i === tile));

  if (ctx.doubleRiichi) addYaku(yaku, '双立直', 2);
  else if (ctx.riichi) addYaku(yaku, '立直', 1);
  if (ctx.ippatsu && (ctx.riichi || ctx.doubleRiichi)) addYaku(yaku, '一发', 1);
  if (ctx.winType === 'tsumo' && closed) addYaku(yaku, '门前清自摸和', 1);
  if (ctx.haitei && ctx.winType === 'tsumo') addYaku(yaku, '海底摸月', 1);
  if (ctx.houtei && ctx.winType === 'ron') addYaku(yaku, '河底捞鱼', 1);
  if (ctx.rinshan) addYaku(yaku, '岭上开花', 1);
  if (ctx.chankan) addYaku(yaku, '抢杠', 1);

  if (closed && sequences.length === 4 && !isValuePair(decomp.pair, ctx)
    && !['closed', 'edge', 'single', 'pair'].includes(ctx.wait || 'ryanmen')) {
    addYaku(yaku, '平和', 1);
  }
  if (allSimple) addYaku(yaku, '断幺九', 1);

  if (closed) {
    let iipeikouCount = 0;
    for (let rank = 0; rank < 7; rank += 1) {
      for (const suit of ['m', 'p', 's']) {
        const tile = (suit === 'm' ? 0 : suit === 'p' ? 9 : 18) + rank;
        if (countSequence(sequences, tile) >= 2) iipeikouCount += 1;
      }
    }
    if (iipeikouCount >= 2) addYaku(yaku, '两杯口', 3);
    else if (iipeikouCount === 1) addYaku(yaku, '一杯口', 1);
  }

  const yakuhaiParts = dragonTriplets.map((tile) => TILE_NAMES[tile]);
  let yakuhaiHan = dragonTriplets.length;
  if (triplets.some((group) => group.i === seatWindIndex(ctx))) {
    yakuhaiHan += 1;
    yakuhaiParts.push('自风');
  }
  if (triplets.some((group) => group.i === roundWindIndex(ctx))) {
    yakuhaiHan += 1;
    yakuhaiParts.push('场风');
  }
  if (yakuhaiHan) {
    addYaku(yaku, '役牌', yakuhaiHan, `${yakuhaiHan}番 · ${yakuhaiParts.join('+')}`);
  }

  for (let rank = 0; rank < 7; rank += 1) {
    if (['m', 'p', 's'].every((suit) => containsSequence(sequences, suit, rank))) {
      addYaku(yaku, '三色同顺', closed ? 2 : 1);
      break;
    }
  }
  for (const suit of ['m', 'p', 's']) {
    if (containsSequence(sequences, suit, 0)
      && containsSequence(sequences, suit, 3)
      && containsSequence(sequences, suit, 6)) {
      addYaku(yaku, '一气通贯', closed ? 2 : 1);
      break;
    }
  }

  const pairTouchesTerminalOrHonor = isTerminal(decomp.pair) || isHonor(decomp.pair);
  const chanta = pairTouchesTerminalOrHonor
    && groups.every((group) => group.tiles.some((tile) => isTerminal(tile) || isHonor(tile)));
  if (chanta && sequences.length && hasHonors) addYaku(yaku, '混全带幺九', closed ? 2 : 1);
  if (chanta && sequences.length && !hasHonors) addYaku(yaku, '纯全带幺九', closed ? 3 : 2);
  if (allTerminalHonor) addYaku(yaku, '混老头', 2);
  if (triplets.length === 4) addYaku(yaku, '对对和', 2);
  if (concealedTriplets.length >= 3) addYaku(yaku, '三暗刻', 2);
  if (kanCount >= 3) addYaku(yaku, '三杠子', 2);

  for (let rank = 0; rank < 9; rank += 1) {
    if (['m', 'p', 's'].every((suit) => {
      const tile = (suit === 'm' ? 0 : suit === 'p' ? 9 : 18) + rank;
      return triplets.some((group) => group.i === tile);
    })) {
      addYaku(yaku, '三色同刻', 2);
      break;
    }
  }
  if (dragonTriplets.length === 2 && dragonPair) addYaku(yaku, '小三元', 2);
  if (suits.size === 1 && hasHonors) addYaku(yaku, '混一色', closed ? 3 : 2);
  if (suits.size === 1 && !hasHonors) addYaku(yaku, '清一色', closed ? 6 : 5);
  if (windTriplets.length >= 3) { /* 小四喜已在役满中处理 */ }
  if (allTerminal) addYaku(yaku, '清老头', 13);

  if (!yaku.length) addYaku(yaku, '无役', 0, '不能和牌');
  return yaku;
}

function buildResultForWait(decomp, concealed, melds, ctx, shape, wait) {
  ctx = { ...ctx, wait };
  const closed = isClosedHand(melds);
  const yakuman = yakumanFor(decomp, concealed, melds, ctx, closed);
  const yaku = yakuman.length ? yakuman : standardYaku(decomp, concealed, melds, ctx, closed);
  const han = yaku.reduce((sum, item) => sum + Number(item.han || 0), 0);
  const fu = yakuman.length ? 0 : calculateFu(decomp, melds, closed, ctx, yaku);
  return {
    valid: han > 0,
    shape,
    han,
    fu,
    yaku,
    yakuNames: yaku.map((item) => item.name),
    closed,
    points: han > 0 ? scoreHand(han, fu, ctx) : null,
  };
}

function buildResult(decomp, concealed, melds, ctx, shape) {
  // Every standard decomposition is evaluated. A winning tile can be a pair
  // wait in one valid split, so checking a different possible wait must not
  // relabel this win as ryanmen and invent pinfu.
  const waitTypes = waitTypesForDecomposition(decomp, ctx.winTile);
  if (!waitTypes.length) waitTypes.push(ctx.wait);
  return waitTypes
    .map((wait) => buildResultForWait(decomp, concealed, melds, ctx, shape, wait))
    .sort((a, b) => pointValue(b.points) - pointValue(a.points)
      || Number(b.han || 0) - Number(a.han || 0)
      || Number(b.fu || 0) - Number(a.fu || 0))[0];
}

export function analyzeHand(concealedTiles, melds = [], context = {}) {
  const ctx = {
    seatWind: 0,
    roundWind: 'E',
    winType: 'ron',
    wait: 'ryanmen',
    ...context,
  };
  const concealed = sortTiles(concealedTiles);
  if (isKokushi(concealed, melds)) {
    const yaku = yakumanFor({ pair: -1, groups: [] }, concealed, melds, ctx, true);
    const han = yaku.reduce((sum, item) => sum + item.han, 0);
    return {
      valid: true,
      shape: '国士无双',
      han,
      fu: 0,
      yaku,
      yakuNames: yaku.map((item) => item.name),
      closed: true,
      points: scoreHand(han, 0, ctx),
    };
  }

  const candidates = [];
  if (isChiitoitsu(concealed, melds)) {
    const counts = countsOf(concealed);
    const pairs = counts.map((count, tile) => ({ count, tile })).filter((entry) => entry.count === 2);
    const fake = {
      pair: pairs[0].tile,
      groups: [],
      chiitoitsu: true,
    };
    // Seven pairs can also be a named yakuman, such as 字一色. Evaluate the
    // yakuman patterns first so ordinary yaku and dora are not stacked onto a
    // completed named yakuman.
    const yakumanYaku = yakumanFor(fake, concealed, melds, ctx, true);
    if (yakumanYaku.length) {
      const han = yakumanYaku.reduce((sum, item) => sum + item.han, 0);
      candidates.push({
        valid: true,
        shape: yakumanYaku.map((item) => item.name).join(' · '),
        han,
        fu: 0,
        yaku: yakumanYaku,
        yakuNames: yakumanYaku.map((item) => item.name),
        closed: true,
        points: scoreHand(han, 0, ctx),
      });
    } else {
      const baseYaku = [];
      if (ctx.doubleRiichi) addYaku(baseYaku, '双立直', 2);
      else if (ctx.riichi) addYaku(baseYaku, '立直', 1);
      if (ctx.ippatsu) addYaku(baseYaku, '一发', 1);
      if (ctx.winType === 'tsumo') addYaku(baseYaku, '门前清自摸和', 1);
      if (ctx.haitei && ctx.winType === 'tsumo') addYaku(baseYaku, '海底摸月', 1);
      if (ctx.houtei && ctx.winType === 'ron') addYaku(baseYaku, '河底捞鱼', 1);
      if (ctx.rinshan) addYaku(baseYaku, '岭上开花', 1);
      if (ctx.chankan) addYaku(baseYaku, '抢杠', 1);
      addYaku(baseYaku, '七对子', 2);
      if (concealed.every(isSimple)) addYaku(baseYaku, '断幺九', 1);
      const hasHonors = concealed.some(isHonor);
      const suits = new Set(concealed.filter((tile) => tile < 27).map(tileSuit));
      if (suits.size === 1 && hasHonors) addYaku(baseYaku, '混一色', 3);
      if (suits.size === 1 && !hasHonors) addYaku(baseYaku, '清一色', 6);
      if (concealed.every((tile) => isTerminal(tile) || isHonor(tile))) addYaku(baseYaku, '混老头', 2);
      const han = baseYaku.reduce((sum, item) => sum + item.han, 0);
      candidates.push({
        valid: true,
        shape: '七对子',
        han,
        fu: 25,
        yaku: baseYaku,
        yakuNames: baseYaku.map((item) => item.name),
        closed: true,
        points: scoreHand(han, 25, ctx),
      });
    }
  }

  const decompositions = findStandardDecompositions(concealed, melds.length);
  for (const decomp of decompositions) {
    for (const variant of decompositionVariantsForWin(decomp, ctx)) {
      candidates.push(buildResult(variant, concealed, melds, ctx, '四面子一雀头'));
    }
  }

  if (!candidates.length) {
    return {
      valid: false,
      shape: '未和牌',
      han: 0,
      fu: 0,
      yaku: [],
      yakuNames: [],
      closed: isClosedHand(melds),
      points: null,
    };
  }

  // A hand can be both chiitoitsu and a standard hand. Return the highest
  // scoring interpretation so legal yaku such as iipeiko/junchan are not lost.
  candidates.sort((a, b) => pointValue(b.points) - pointValue(a.points)
    || Number(b.han || 0) - Number(a.han || 0)
    || Number(b.fu || 0) - Number(a.fu || 0));
  return candidates[0];
}

export function isTenpai(concealedTiles, melds = []) {
  if (concealedTiles.length % 3 !== 1) return false;
  for (let tile = 0; tile < TILE_COUNT; tile += 1) {
    const counts = countsOf(concealedTiles);
    if (counts[tile] >= 4) continue;
    const result = analyzeHand([...concealedTiles, tile], melds, {
      ...(melds.length ? { winType: 'ron' } : {}),
    });
    if (result.valid || findStandardDecompositions([...concealedTiles, tile], melds.length).length
      || isChiitoitsu([...concealedTiles, tile], melds) || isKokushi([...concealedTiles, tile], melds)) {
      return true;
    }
  }
  return false;
}

const ORPHAN_TILES = [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33];

// Standard-hand shanten via the usual complete-set / partial-set / pair
// search. The formula yields -1 for a complete 14-tile hand, 0 for tenpai.
function standardShantenFromCounts(counts, meldCount = 0) {
  const work = counts.slice();
  let best = 8;
  const visit = (index, mentsu, taatsu, pair, skipped) => {
    let cursor = index;
    while (cursor < TILE_COUNT && work[cursor] === 0) cursor += 1;
    if (cursor >= TILE_COUNT) {
      const totalSets = mentsu + meldCount;
      const usableTaatsu = Math.min(taatsu, Math.max(0, 4 - totalSets));
      const value = 8 - 2 * totalSets - usableTaatsu - (pair ? 1 : 0);
      if (value < best) best = value;
      return;
    }
    // Complete set: triplet.
    if (work[cursor] >= 3) {
      work[cursor] -= 3;
      visit(cursor, mentsu + 1, taatsu, pair, skipped);
      work[cursor] += 3;
    }
    // Complete set: sequence.
    if (cursor < 27 && cursor % 9 <= 6 && work[cursor + 1] > 0 && work[cursor + 2] > 0) {
      work[cursor] -= 1;
      work[cursor + 1] -= 1;
      work[cursor + 2] -= 1;
      visit(cursor, mentsu + 1, taatsu, pair, skipped);
      work[cursor] += 1;
      work[cursor + 1] += 1;
      work[cursor + 2] += 1;
    }
    if (work[cursor] >= 2) {
      work[cursor] -= 2;
      // Pair kept as the head, and pair used as a partial set.
      if (!pair) visit(cursor, mentsu, taatsu, true, skipped);
      if (taatsu < 4) visit(cursor, mentsu, taatsu + 1, pair, skipped);
      work[cursor] += 2;
    }
    // Adjacent and gap partial runs.
    if (cursor < 27 && cursor % 9 <= 7 && work[cursor + 1] > 0) {
      work[cursor] -= 1;
      work[cursor + 1] -= 1;
      if (taatsu < 4) visit(cursor, mentsu, taatsu + 1, pair, skipped);
      work[cursor] += 1;
      work[cursor + 1] += 1;
    }
    if (cursor < 27 && cursor % 9 <= 6 && work[cursor + 2] > 0) {
      work[cursor] -= 1;
      work[cursor + 2] -= 1;
      if (taatsu < 4) visit(cursor, mentsu, taatsu + 1, pair, skipped);
      work[cursor] += 1;
      work[cursor + 2] += 1;
    }
    // Leave this copy out of every group.
    work[cursor] -= 1;
    visit(cursor, mentsu, taatsu, pair, skipped);
    work[cursor] += 1;
  };
  visit(0, 0, 0, false, false);
  return best;
}

export function handShanten(concealedTiles, melds = []) {
  const counts = countsOf(concealedTiles);
  let best = standardShantenFromCounts(counts, melds.length);
  if (!melds.length) {
    const pairs = counts.filter((count) => count >= 2).length;
    const distinct = counts.filter((count) => count > 0).length;
    best = Math.min(best, 6 - pairs + Math.max(0, 7 - distinct));
    const orphanTypes = ORPHAN_TILES.filter((tile) => counts[tile] > 0).length;
    const orphanPair = ORPHAN_TILES.some((tile) => counts[tile] >= 2) ? 1 : 0;
    best = Math.min(best, 13 - orphanTypes - orphanPair);
  }
  return best;
}

const SPECIAL_ORPHANS = [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33];
const NINE_GATES = [3, 1, 1, 1, 1, 1, 1, 1, 3];

export function specialHandRoutes(hand, melds = [], remainingCounts = null, limit = 1) {
  const concealed = countsOf(hand);
  const allTiles = [
    ...hand,
    ...melds.flatMap((meld) => meld.tiles || []),
  ];
  const allCounts = countsOf(allTiles);
  const remainingOf = (tile) => (Array.isArray(remainingCounts)
    ? Math.max(0, Number(remainingCounts[tile]) || 0)
    : Math.max(0, 4 - allTiles.filter((entry) => entry === tile).length));
  const routes = [];

  // Daisangen can be open, so it is checked independently from the closed
  // Kokushi and Nine Gates routes.
  const dragonCounts = [31, 32, 33].map((tile) => allCounts[tile] || 0);
  const dragonDeficits = dragonCounts.map((count) => Math.max(0, 3 - count));
  if (dragonDeficits.some((value) => value > 0)
    && dragonDeficits.every((deficit, index) => deficit <= remainingOf(31 + index))) {
    const needed = dragonDeficits.reduce((sum, value) => sum + value, 0);
    const shanten = Math.max(0, needed - 1);
    if (shanten <= limit) routes.push({ name: '大三元', shanten });
  }

  if (!melds.length) {
    const missing = SPECIAL_ORPHANS.filter((tile) => !concealed[tile]);
    const pair = SPECIAL_ORPHANS.some((tile) => concealed[tile] >= 2);
    if (missing.every((tile) => remainingOf(tile) > 0)
      && (!pair || missing.length)) {
      const shanten = Math.max(0, missing.length - Number(pair));
      if (shanten <= limit) routes.push({ name: '国士无双', shanten });
    }

    for (let base = 0; base < 27; base += 9) {
      const distances = NINE_GATES.map((_, extra) => {
        const deficits = NINE_GATES.map((needed, rank) => (
          Math.max(0, needed + Number(rank === extra) - concealed[base + rank])
        ));
        return deficits.every((deficit, rank) => deficit <= remainingOf(base + rank))
          ? deficits.reduce((sum, value) => sum + value, 0) - 1
          : Infinity;
      });
      const shanten = Math.min(...distances);
      if (shanten <= limit) routes.push({ name: '九莲宝灯', shanten });
    }
  }

  return routes.sort((left, right) => left.shanten - right.shanten);
}

function isCompleteShape(concealed, melds) {
  return findStandardDecompositions(concealed, melds.length).length > 0
    || isChiitoitsu(concealed, melds)
    || isKokushi(concealed, melds);
}

function yakuPatternLabel(result) {
  const yaku = (result?.yaku || [])
    .filter((item) => Number(item.han || 0) > 0)
    .slice()
    .sort((left, right) => Number(right.han || 0) - Number(left.han || 0));
  if (!yaku.length) return '无役';
  const named = yaku.filter((item) => item.name !== '宝牌' && item.name !== '里宝牌');
  const source = named.length ? named : yaku;
  return source.slice(0, 3).map((item) => {
    if (item.name !== '役牌') return item.name;
    const detail = String(item.hanText || '').split('·').slice(1).join('·').trim();
    return detail ? `役牌·${detail}` : item.name;
  }).join('·');
}

function shapePotentialPattern(concealed, melds, context) {
  const all = [...concealed, ...melds.flatMap((meld) => meld.tiles || [])];
  const closed = isClosedHand(melds);
  const suits = all.filter((tile) => tile < 27);
  const countsBySuit = ['m', 'p', 's'].map((suit) => ({
    suit,
    count: suits.filter((tile) => tileSuit(tile) === suit).length,
  }));
  const dominant = countsBySuit.reduce((best, entry) => (entry.count > best.count ? entry : best));
  const honors = all.filter((tile) => tile >= 27);
  const allSimples = all.every((tile) => isSimple(tile));
  const honorCounts = countsOf(all);
  const valueHonors = [...new Set([
    31,
    32,
    33,
    seatWindIndex(context),
    roundWindIndex(context),
  ])].filter((tile) => honorCounts[tile] >= 3);
  const valueHonorName = valueHonors.map((tile) => TILE_NAMES[tile]).join('+');
  if (all.length && suits.length && dominant.count / all.length >= 0.85) {
    return {
      name: honors.length ? '混一色路线' : '清一色路线',
      han: 0,
      fu: 0,
      yaku: [],
    };
  }
  // An unfinished hand cannot claim a completed yaku. These are route labels
  // only; actual han is supplied by analyzeHand once a wait is complete.
  if (allSimples) return { name: '断幺九路线', han: 0, fu: 0, yaku: [] };
  if (valueHonors.length) {
    return {
      name: `役牌路线·${valueHonorName}`,
      han: 0,
      fu: 0,
      yaku: [],
    };
  }
  return {
    name: closed ? '门清路线' : '牌效推进',
    han: 0,
    fu: 0,
    yaku: [],
  };
}

/**
 * Rank discards by how close they leave the hand to a real, payable yaku
 * hand. Every entry carries the pattern it is steering toward so the client
 * can show the recommendation and cycle through alternatives.
 */
export function recommendDiscards(concealedTiles, melds = [], options = {}) {
  const concealed = sortTiles(concealedTiles);
  const remainingCounts = Array.isArray(options.remainingCounts)
    ? options.remainingCounts
    : null;
  const remainingOf = (tile) => (remainingCounts
    ? Math.max(0, Number(remainingCounts[tile]) || 0)
    : Math.max(0, 4 - concealed.filter((entry) => entry === tile).length));
  const closed = isClosedHand(melds);
  const canRiichi = options.canRiichi !== false && closed;
  const baseContext = {
    seatWind: Number(options.seatWind) || 0,
    roundWind: options.roundWind || 'E',
    winType: 'ron',
    riichi: canRiichi,
  };
  const entries = [];
  concealed.forEach((tile, index) => {
    const testHand = concealed.slice();
    testHand.splice(index, 1);
    const specialRoute = specialHandRoutes(
      testHand,
      melds,
      remainingCounts,
      3,
    )[0] || null;
    const structuralShanten = handShanten(testHand, melds);
    const useSpecialRoute = Boolean(
      specialRoute && specialRoute.shanten <= structuralShanten,
    );
    const shanten = useSpecialRoute
      ? Math.min(structuralShanten, specialRoute.shanten)
      : structuralShanten;
    const waits = [];
    if (shanten <= 0) {
      for (let waitTile = 0; waitTile < TILE_COUNT; waitTile += 1) {
        const remaining = remainingOf(waitTile);
        if (remaining <= 0) continue;
        if (!isCompleteShape([...testHand, waitTile], melds)) continue;
        const result = analyzeHand([...testHand, waitTile], melds, {
          ...baseContext,
          winTile: waitTile,
          wait: 'ryanmen',
        });
        waits.push({
          tile: waitTile,
          remaining,
          han: Number(result?.han || 0),
          fu: Number(result?.fu || 0),
          valid: Boolean(result?.valid && Number(result?.han || 0) > 0),
          pattern: yakuPatternLabel(result),
          yaku: (result?.yaku || []).map((item) => item.name),
        });
      }
    }
    let ukeire = 0;
    for (let draw = 0; draw < TILE_COUNT; draw += 1) {
      const remaining = remainingOf(draw);
      if (remaining <= 0) continue;
      const nextHand = [...testHand, draw];
      const nextStructural = handShanten(nextHand, melds);
      const nextSpecial = useSpecialRoute
        ? specialHandRoutes(nextHand, melds, remainingCounts, 3)[0]?.shanten
          ?? Infinity
        : Infinity;
      if (Math.min(nextStructural, nextSpecial) < shanten) ukeire += remaining;
    }
    const validWaits = waits.filter((entry) => entry.valid);
    const bestWait = (validWaits.length ? validWaits : waits)
      .slice()
      .sort((left, right) => (right.han - left.han) || (right.remaining - left.remaining))[0];
    const structuralTenpai = shanten <= 0;
    const pattern = bestWait
      ? {
        name: bestWait.pattern,
        han: bestWait.han,
        fu: bestWait.fu,
        yaku: bestWait.yaku,
        wait: bestWait.tile,
        remaining: bestWait.remaining,
      }
      : useSpecialRoute
        ? {
          name: `${specialRoute.name}路线`,
          han: 0,
          fu: 0,
          yaku: [],
          routeShanten: specialRoute.shanten,
        }
      : shapePotentialPattern(testHand, melds, baseContext);
    const effectiveHan = pattern.han || 0;
    // Discarding one of your own winning tiles makes the ron waits furiten.
    // Riichi still allows tsumo, so discount rather than forbid the discard.
    const furiten = validWaits.some((entry) => entry.tile === tile);
    const expectedValue = (furiten ? 0.35 : 1) * validWaits.reduce(
      (sum, entry) => sum + entry.remaining * Math.max(1, entry.han),
      0,
    );
    entries.push({
      index,
      tile,
      shanten,
      tenpai: structuralTenpai,
      ukeire,
      effectiveHan,
      expectedValue,
      furiten,
      waits,
      pattern,
    });
  });
  // Recommendations follow the nearest actual hand shape first, then prefer
  // the most valuable payable pattern. Expected value and ukeire break ties
  // after shanten and han so a high-value route is never buried by raw tile
  // count alone.
  const viable = entries.filter((entry) => entry.shanten <= 3);
  let ranked = viable;
  if (!viable.length) {
    // Four or more shanten is too distant to present as a concrete hand plan.
    // Keep the hint useful by switching to a conservative default discard that
    // removes isolated honors, then isolated terminals, then isolated simples.
    const counts = countsOf(concealed);
    const defaultPriority = (tile) => {
      const count = counts[tile] || 0;
      if (isHonor(tile)) return count === 1 ? 0 : 10 + count;
      if (count !== 1) return 10 + count;
      const base = Math.floor(tile / 9) * 9;
      const rank = tile % 9;
      const connected = [rank - 2, rank - 1, rank + 1, rank + 2]
        .some((offset) => {
          const next = rank + offset;
          return next >= 0 && next < 9 && counts[base + next] > 0;
        });
      if (connected) return 9;
      return rank === 0 || rank === 8 ? 1 : 2;
    };
    ranked = entries.map((entry) => ({
      ...entry,
      fallback: true,
      pattern: {
        name: '牌效默认',
        han: 0,
        fu: 0,
        yaku: [],
      },
    })).sort((left, right) => (
      defaultPriority(left.tile) - defaultPriority(right.tile)
      || left.shanten - right.shanten
      || left.index - right.index
    ));
  } else {
    ranked = viable.sort((left, right) => (
      left.shanten - right.shanten
      || right.effectiveHan - left.effectiveHan
      || right.expectedValue - left.expectedValue
      || right.ukeire - left.ukeire
      || left.index - right.index
    ));
  }
  // Duplicate copies of one tile lead to the same plan; cycling should show a
  // different tile and pattern each time, so keep the first index per tile.
  const seenTiles = new Set();
  const unique = ranked.filter((entry) => {
    if (seenTiles.has(entry.tile)) return false;
    seenTiles.add(entry.tile);
    return true;
  });
  const limit = Math.max(1, Math.min(34, Number(options.limit) || 4));
  return unique.slice(0, limit);
}

function limitBase(han, fu) {
  if (han >= 13) return 8000;
  if (han >= 11) return 6000;
  if (han >= 8) return 4000;
  if (han >= 6) return 3000;
  if (han >= 5) return 2000;
  if (han === 4 && fu >= 40) return 2000;
  if (han === 3 && fu >= 70) return 2000;
  return Math.min(2000, fu * (2 ** (han + 2)));
}

export function scoreHand(han, fu, context = {}) {
  const dealer = Boolean(context.dealer);
  const winType = context.winType || 'ron';
  const honba = Number(context.honba || 0);
  const base = han >= 13 ? 8000 * Math.floor(han / 13) : limitBase(han, fu);
  const round100 = (value) => Math.ceil(value / 100) * 100;
  if (winType === 'tsumo') {
    const honbaEach = honba * 100;
    if (dealer) {
      const each = round100(base * 2) + honbaEach;
      return { type: 'tsumo', dealer, each, total: each * 3, text: `${each}点All` };
    }
    const fromDealer = round100(base * 2) + honbaEach;
    const fromOthers = round100(base) + honbaEach;
    return { type: 'tsumo', dealer, fromDealer, fromOthers, total: fromDealer + fromOthers * 2, text: `${fromOthers}/${fromDealer}` };
  }
  // A ron adds 300 points per honba to the discarder's payment, regardless
  // of whether the winner is the dealer. Tsumo uses the 100-per-player path
  // above instead.
  const honbaExtra = honba * 300;
  const total = round100(base * (dealer ? 6 : 4)) + honbaExtra;
  return { type: 'ron', dealer, total, text: `${total.toLocaleString()}点` };
}

export function awardFinalSticks(scores, sticks, dealer = 0) {
  const next = (scores || []).map((score) => Number(score) || 0);
  const count = Math.max(0, Math.floor(Number(sticks) || 0));
  if (!next.length || !count) return next;
  const topScore = Math.max(...next);
  const seatCount = next.length;
  const dealerSeat = Number.isInteger(Number(dealer)) ? Number(dealer) : 0;
  const seatOrder = next
    .map((_, seat) => seat)
    .sort((a, b) => ((a - dealerSeat + seatCount) % seatCount)
      - ((b - dealerSeat + seatCount) % seatCount));
  const receiver = seatOrder.find((seat) => next[seat] === topScore);
  if (receiver !== undefined) next[receiver] += count * 1000;
  return next;
}

export function dealerKeepsAfterDraw(reason, dealerTenpai) {
  // A four-kan abortive draw always keeps the current dealer. Only a normal
  // exhaustive draw depends on whether the dealer is tenpai.
  return reason === 'four-kan' || Boolean(dealerTenpai);
}

export function isFinalMatchRound(roundWind, roundNumber) {
  return roundWind === 'W' && Number(roundNumber) >= 4;
}

function pointValue(points) {
  if (!points) return 0;
  return points.total || 0;
}

export function resultSummary(result) {
  if (!result || !result.valid) return '当前牌型尚未和牌';
  const yakuText = result.yaku.map((item) => `${item.name} ${item.hanText}`).join('、');
  return `${result.shape} · ${yakuText} · ${result.han}番${result.fu ? `${result.fu}符` : ''} · ${result.points?.text || ''}`;
}

function shuffle(list) {
  const next = [...list];
  for (let index = next.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(Math.random() * (index + 1));
    [next[index], next[swap]] = [next[swap], next[index]];
  }
  return next;
}

function choose(list) {
  return list[Math.floor(Math.random() * list.length)];
}

function sequencePool(suit) {
  const base = suit === 'm' ? 0 : suit === 'p' ? 9 : 18;
  return Array.from({ length: 7 }, (_, rank) => [base + rank, base + rank + 1, base + rank + 2]);
}

function randomSequence(includedSuits = ['m', 'p', 's'], simpleOnly = false) {
  const suits = includedSuits.length ? includedSuits : ['m', 'p', 's'];
  const all = suits.flatMap((suit) => sequencePool(suit));
  return choose(simpleOnly ? all.filter((group) => group[0] % 9 > 0 && group[0] % 9 < 6) : all);
}

function randomTriplet(includedSuits = ['m', 'p', 's'], simpleOnly = false, honor = false) {
  const tiles = [];
  if (includedSuits.includes('m')) tiles.push(...Array.from({ length: 9 }, (_, i) => i));
  if (includedSuits.includes('p')) tiles.push(...Array.from({ length: 9 }, (_, i) => 9 + i));
  if (includedSuits.includes('s')) tiles.push(...Array.from({ length: 9 }, (_, i) => 18 + i));
  if (honor) tiles.push(27, 28, 29, 30, 31, 32, 33);
  const filtered = simpleOnly ? tiles.filter(isSimple) : tiles;
  const tile = choose(filtered);
  return [tile, tile, tile];
}

function randomPair(includedSuits = ['m', 'p', 's'], simpleOnly = false, honor = false) {
  return randomTriplet(includedSuits, simpleOnly, honor).slice(0, 2);
}

function tileTypes(includedSuits = ['m', 'p', 's'], simpleOnly = false, honor = false) {
  const tiles = [];
  if (includedSuits.includes('m')) tiles.push(...Array.from({ length: 9 }, (_, i) => i));
  if (includedSuits.includes('p')) tiles.push(...Array.from({ length: 9 }, (_, i) => 9 + i));
  if (includedSuits.includes('s')) tiles.push(...Array.from({ length: 9 }, (_, i) => 18 + i));
  if (honor) tiles.push(27, 28, 29, 30, 31, 32, 33);
  return simpleOnly ? tiles.filter(isSimple) : tiles;
}

function distinctTriplets(includedSuits = ['m', 'p', 's'], count = 4, options = {}) {
  const pool = shuffle(tileTypes(includedSuits, Boolean(options.simple), Boolean(options.honor)));
  return pool.slice(0, count).flatMap((tile) => [tile, tile, tile]);
}

function distinctPair(pool, excluded = []) {
  const available = pool.filter((tile) => !excluded.includes(tile));
  const tile = choose(available.length ? available : pool);
  return [tile, tile];
}

function concealedForMelds(meldCount, groupOptions = {}, pairOptions = {}) {
  const groups = [];
  for (let i = 0; i < 4 - meldCount; i += 1) {
    groups.push(groupOptions.triplets ? randomTriplet(
      groupOptions.suits || ['m', 'p', 's'],
      Boolean(groupOptions.simple),
      Boolean(groupOptions.honor),
    ) : randomSequence(groupOptions.suits || ['m', 'p', 's'], Boolean(groupOptions.simple)));
  }
  const pair = randomPair(
    pairOptions.suits || groupOptions.suits || ['m', 'p', 's'],
    Boolean(pairOptions.simple),
    Boolean(pairOptions.honor),
  );
  return [...groups.flat(), ...pair];
}

function chantaHand(mixed) {
  const suits = ['m', 'p', 's'];
  const terminalSequences = suits.flatMap((suit) => {
    const base = suit === 'm' ? 0 : suit === 'p' ? 9 : 18;
    return [[base, base + 1, base + 2], [base + 6, base + 7, base + 8]];
  });
  const terminalTriplets = [0, 8, 9, 17, 18, 26].flatMap((tile) => [tile, tile, tile]);
  const honorTriplets = [27, 28, 29, 30, 31, 32, 33].flatMap((tile) => [tile, tile, tile]);
  const groups = [];
  groups.push(choose(terminalSequences));
  groups.push(choose(terminalSequences));
  if (mixed) {
    groups.push(choose([choose(terminalSequences), choose(shuffle([
      27, 28, 29, 30, 31, 32, 33,
    ]).map((tile) => [tile, tile, tile]))]));
  } else {
    groups.push(Math.random() < 0.5 ? choose(terminalSequences) : choose(shuffle([
      0, 8, 9, 17, 18, 26,
    ]).map((tile) => [tile, tile, tile])));
  }
  groups.push(Math.random() < 0.5 ? choose(terminalSequences) : choose(
    mixed
      ? shuffle([0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33]).map((tile) => [tile, tile, tile])
      : shuffle([0, 8, 9, 17, 18, 26]).map((tile) => [tile, tile, tile]),
  ));
  const pairPool = mixed ? [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33] : [0, 8, 9, 17, 18, 26];
  return [...groups.flat(), ...distinctPair(pairPool)];
}

function suitChantaHand(suit, mixed) {
  const base = suit === 'm' ? 0 : suit === 'p' ? 9 : 18;
  if (mixed) {
    const honor = choose([27, 28, 29, 30, 31, 32, 33]);
    return [
      base, base + 1, base + 2,
      base + 6, base + 7, base + 8,
      base, base + 1, base + 2,
      honor, honor, honor,
      base, base,
    ];
  }
  return [
    base, base + 1, base + 2,
    base, base + 1, base + 2,
    base + 6, base + 7, base + 8,
    base + 6, base + 7, base + 8,
    base, base,
  ];
}

function sevenPairsHand(suit, mixed = false, terminalOnly = false) {
  if (terminalOnly) {
    const pool = shuffle([0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33]);
    return pool.slice(0, 7).flatMap((tile) => [tile, tile]);
  }
  if (suit) {
    const base = suit === 'm' ? 0 : suit === 'p' ? 9 : 18;
    const honors = shuffle([27, 28, 29, 30, 31, 32, 33]).slice(0, mixed ? 2 : 0);
    if (honors.length) {
      const suitTiles = shuffle(Array.from({ length: 7 }, (_, index) => base + index + 1))
        .slice(0, 7 - honors.length);
      return [...suitTiles, ...honors].flatMap((tile) => [tile, tile]);
    }
    // Pure flush seven pairs can also form a standard hand. Pick a pair set
    // without a standard decomposition so the simulation really exercises
    // chiitoitsu rather than the higher iipeiko interpretation.
    for (let attempt = 0; attempt < 80; attempt += 1) {
      const ranks = shuffle(Array.from({ length: 9 }, (_, index) => base + index)).slice(0, 7);
      const tiles = ranks.flatMap((tile) => [tile, tile]);
      if (!findStandardDecompositions(tiles, 0).length) return tiles;
    }
    return [0, 1, 2, 3, 4, 6, 8].flatMap((rank) => [base + rank, base + rank]);
  }
  return shuffle(Array.from({ length: 34 }, (_, index) => index)).slice(0, 7)
    .flatMap((tile) => [tile, tile]);
}

function combinedCandidates(selected) {
  const has = (name) => selected.includes(name);
  const result = [];
  const suit = choose(['m', 'p', 's']);
  const base = suit === 'm' ? 0 : suit === 'p' ? 9 : 18;
  const candidate = (concealed, melds = [], context = {}) => ({ concealed, melds, context });

  if (has('清一色') && has('纯全带幺九')) {
    result.push(candidate(suitChantaHand(suit, false)));
  }
  if (has('混一色') && has('混全带幺九')) {
    result.push(candidate(suitChantaHand(suit, true)));
  }
  if (has('七对子')) {
    if (has('断幺九')) {
      const simplePool = shuffle([
        1, 2, 3, 4, 5, 6, 7,
        10, 11, 12, 13, 14, 15, 16,
        19, 20, 21, 22, 23, 24, 25,
      ]).slice(0, 7);
      result.push(candidate(simplePool.flatMap((tile) => [tile, tile])));
    }
    else if (has('清一色')) result.push(candidate(sevenPairsHand(suit, false, false)));
    else if (has('混一色')) result.push(candidate(sevenPairsHand(suit, true, false)));
    else if (has('混老头')) result.push(candidate(sevenPairsHand(null, false, true)));
  }
  if (has('三杠子') && has('对对和')) {
    result.push(candidate([1, 1, 1, 2, 2], [
      { type: 'kan', tiles: [0, 0, 0, 0], concealed: false },
      { type: 'kan', tiles: [9, 9, 9, 9], concealed: false },
      { type: 'kan', tiles: [18, 18, 18, 18], concealed: false },
    ]));
  }
  if (has('小三元') && has('混老头')) {
    result.push(candidate([
      31, 31, 31, 32, 32, 32,
      9, 9, 9, 33, 33,
    ], [
      { type: 'pon', tiles: [0, 0, 0], concealed: false },
    ]));
  }
  if (has('大三元') && has('字一色')) {
    const honors = shuffle([27, 28, 29]);
    result.push(candidate([
      31, 31, 31, 32, 32, 32, 33, 33, 33,
      honors[0], honors[0], honors[0],
      honors[1], honors[1],
    ]));
  }
  if (has('混一色') && has('一气通贯')) {
    const honor = choose([27, 28, 29, 30, 31, 32, 33]);
    result.push(candidate([
      base, base + 1, base + 2,
      base + 3, base + 4, base + 5,
      base + 6, base + 7, base + 8,
      honor, honor, honor,
      ...distinctPair([base + 4]),
    ]));
  }
  if (has('清一色') && has('一气通贯')) {
    result.push(candidate([
      base, base + 1, base + 2,
      base + 3, base + 4, base + 5,
      base + 6, base + 7, base + 8,
      ...randomSequence([suit], false),
      base + 4, base + 4,
    ]));
  }
  return result;
}

function randomStandardHand(options = {}) {
  const suits = options.suits || ['m', 'p', 's'];
  const groups = [];
  for (let i = 0; i < 4; i += 1) {
    if (options.triplets || (options.allowTriplets && Math.random() < 0.4)) {
      groups.push(randomTriplet(suits, options.simple, options.honor));
    } else {
      groups.push(randomSequence(suits, options.simple));
    }
  }
  return [...groups.flat(), ...randomPair(suits, options.simple, options.honor)];
}

function duplicateSequenceHand(simple = true) {
  const sequence = randomSequence(['m', 'p', 's'], simple);
  return [
    ...sequence,
    ...sequence,
    ...randomSequence(['m', 'p', 's'], simple),
    ...randomSequence(['m', 'p', 's'], simple),
    ...randomPair(['m', 'p', 's'], simple),
  ];
}

function allSimpleHand() {
  return [
    ...randomSequence(['m', 'p', 's'], true),
    ...randomSequence(['m', 'p', 's'], true),
    ...randomTriplet(['m', 'p', 's'], true),
    ...randomSequence(['m', 'p', 's'], true),
    ...randomPair(['m', 'p', 's'], true),
  ];
}

function suitFlushHand(suit, honors = false) {
  const base = suit === 'm' ? 0 : suit === 'p' ? 9 : 18;
  const honorTriplet = choose([27, 28, 29, 30, 31, 32, 33]);
  const groups = [
    [base, base + 1, base + 2],
    [base + 2, base + 3, base + 4],
    [base + 4, base + 5, base + 6],
    honors ? [honorTriplet, honorTriplet, honorTriplet] : [base + 6, base + 7, base + 8],
  ];
  const pair = honors ? [base + 4, base + 4] : [base + 4, base + 4];
  return [...groups.flat(), ...pair];
}

function scoreSimulationTargets(names, candidate) {
  const ctx = {
    riichi: names.includes('立直'),
    doubleRiichi: names.includes('双立直'),
    ippatsu: names.includes('一发'),
    winType: names.includes('门前清自摸和') || names.includes('海底摸月') || names.includes('岭上开花')
      || names.includes('天和') || names.includes('地和') || names.includes('四暗刻') ? 'tsumo' : 'ron',
    haitei: names.includes('海底摸月'),
    houtei: names.includes('河底捞鱼'),
    rinshan: names.includes('岭上开花'),
    chankan: names.includes('抢杠'),
    tenhou: names.includes('天和'),
    chiihou: names.includes('地和'),
    pureNineGates: names.includes('纯正九莲宝灯'),
    thirteenWait: names.includes('国士十三面'),
    singleWait: names.includes('四暗刻单骑'),
    dealer: names.includes('天和') || false,
    seatWind: 0,
    roundWind: 'E',
    ...candidate.context,
  };
  return analyzeHand(candidate.concealed, candidate.melds || [], ctx);
}

function makeCandidate(name) {
  const context = {};
  const candidate = (concealed, melds = [], extra = {}) => ({ concealed, melds, context: { ...context, ...extra } });

  if (name === '国士无双' || name === '国士十三面') {
    const pairTile = choose([0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33]);
    const tiles = [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33, pairTile];
    return candidate(tiles, [], { thirteenWait: name === '国士十三面' });
  }
  if (name === '九莲宝灯' || name === '纯正九莲宝灯') {
    const suit = choose(['m', 'p', 's']);
    const base = suit === 'm' ? 0 : suit === 'p' ? 9 : 18;
    return candidate([base, base, base, base + 1, base + 2, base + 3, base + 4, base + 5, base + 6, base + 7, base + 8, base + 8, base + 8, choose([base, base + 1, base + 2, base + 3, base + 4, base + 5, base + 6, base + 7, base + 8])], [], { pureNineGates: name === '纯正九莲宝灯' });
  }
  if (name === '四暗刻' || name === '四暗刻单骑') {
    const triplets = distinctTriplets(['m', 'p', 's'], 4, { simple: true, honor: true });
    const used = [...new Set(triplets)];
    return candidate([
      ...triplets,
      ...distinctPair(tileTypes(['m', 'p', 's'], true, true), used),
    ], [], { singleWait: name === '四暗刻单骑' });
  }
  if (name === '大三元') {
    return candidate([
      31, 31, 31, 32, 32, 32, 33, 33, 33,
      ...randomSequence(['m', 'p', 's'], false),
      ...distinctPair(tileTypes(['m', 'p', 's'], false, false)),
    ]);
  }
  if (name === '小三元') {
    return candidate([
      31, 31, 31, 32, 32, 32,
      ...randomSequence(['m', 'p', 's'], false),
      ...randomSequence(['m', 'p', 's'], false),
      33, 33,
    ]);
  }
  if (name === '大四喜') {
    return candidate([
      27, 27, 27, 28, 28, 28, 29, 29, 29, 30, 30, 30,
      ...distinctPair(tileTypes(['m', 'p', 's'], false, false)),
    ]);
  }
  if (name === '小四喜') {
    return candidate([
      27, 27, 27, 28, 28, 28, 29, 29, 29,
      30, 30,
      ...randomSequence(['m', 'p', 's'], false),
    ]);
  }
  if (name === '字一色') {
    const honors = shuffle([27, 28, 29, 30, 31, 32, 33]);
    return candidate([
      ...honors.slice(0, 4).flatMap((tile) => [tile, tile, tile]),
      ...honors.slice(4, 5).flatMap((tile) => [tile, tile]),
    ]);
  }
  if (name === '清老头') {
    const terminals = shuffle([0, 8, 9, 17, 18, 26]);
    return candidate([
      ...terminals.slice(0, 4).flatMap((tile) => [tile, tile, tile]),
      ...terminals.slice(4, 5).flatMap((tile) => [tile, tile]),
    ]);
  }
  if (name === '绿一色') {
    return candidate([19, 19, 19, 20, 20, 20, 21, 21, 21, 19, 20, 21, 32, 32]);
  }
  if (name === '四杠子') {
    const melds = [
      { type: 'kan', tiles: [0, 0, 0, 0], concealed: false },
      { type: 'kan', tiles: [9, 9, 9, 9], concealed: false },
      { type: 'kan', tiles: [18, 18, 18, 18], concealed: false },
      { type: 'kan', tiles: [27, 27, 27, 27], concealed: false },
    ];
    return candidate([4, 4], melds);
  }
  if (name === '三杠子') {
    return candidate(concealedForMelds(3), [
      { type: 'kan', tiles: [0, 0, 0, 0], concealed: false },
      { type: 'kan', tiles: [9, 9, 9, 9], concealed: false },
      { type: 'kan', tiles: [18, 18, 18, 18], concealed: false },
    ]);
  }
  if (name === '七对子') {
    const types = shuffle(Array.from({ length: 34 }, (_, i) => i)).slice(0, 7);
    return candidate(types.flatMap((tile) => [tile, tile]));
  }
  if (name === '清一色') {
    return candidate(suitFlushHand(choose(['m', 'p', 's']), false));
  }
  if (name === '混一色') {
    return candidate(suitFlushHand(choose(['m', 'p', 's']), true));
  }
  if (name === '平和') {
    return candidate(randomStandardHand({ allowTriplets: false }));
  }
  if (name === '断幺九') {
    return candidate(allSimpleHand());
  }
  if (name === '一杯口') {
    return candidate(duplicateSequenceHand(true));
  }
  if (name === '两杯口') {
    const first = randomSequence(['m', 'p', 's'], true);
    const second = randomSequence(['m', 'p', 's'], true);
    return candidate([...first, ...first, ...second, ...second, ...randomPair(['m', 'p', 's'], true)]);
  }
  if (name === '三暗刻') {
    return candidate([
      ...randomTriplet(['m', 'p', 's'], false, true),
      ...randomTriplet(['m', 'p', 's'], false, true),
      ...randomTriplet(['m', 'p', 's'], false, true),
      ...randomSequence(['m', 'p', 's'], false),
      ...randomPair(['m', 'p', 's'], false),
    ]);
  }
  if (name === '对对和' || name === '混老头') {
    const openTile = name === '混老头'
      ? choose([0, 8, 9, 17, 18, 26])
      : choose([...tileTypes(['m', 'p', 's'], false, true)]);
    if (name === '混老头') {
      const terminals = shuffle([0, 8, 9, 17, 18, 26]);
      const honors = shuffle([27, 28, 29, 30, 31, 32, 33]);
      return candidate([
        terminals[0], terminals[0], terminals[0],
        terminals[1], terminals[1], terminals[1],
        honors[0], honors[0], honors[0],
        terminals[2], terminals[2],
      ], [
        { type: 'pon', tiles: [openTile, openTile, openTile], concealed: false },
      ]);
    }
    return candidate([
      ...distinctTriplets(['m', 'p', 's'], 3, { honor: true }),
      ...distinctPair(tileTypes(['m', 'p', 's'], false, true)),
    ], [
      { type: 'pon', tiles: [openTile, openTile, openTile], concealed: false },
    ]);
  }
  if (name === '混全带幺九' || name === '纯全带幺九') {
    return candidate(chantaHand(name === '混全带幺九'));
  }
  if (name === '三色同顺') {
    const rank = Math.floor(Math.random() * 7);
    return candidate([
      rank, rank + 1, rank + 2,
      9 + rank, 10 + rank, 11 + rank,
      18 + rank, 19 + rank, 20 + rank,
      ...randomSequence(['m', 'p', 's'], false),
      ...randomPair(['m', 'p', 's'], false),
    ]);
  }
  if (name === '一气通贯') {
    const suit = choose(['m', 'p', 's']);
    const base = suit === 'm' ? 0 : suit === 'p' ? 9 : 18;
    return candidate([
      base, base + 1, base + 2,
      base + 3, base + 4, base + 5,
      base + 6, base + 7, base + 8,
      ...randomSequence(['m', 'p', 's'], false),
      ...randomPair(['m', 'p', 's'], false),
    ]);
  }
  if (name === '三色同刻') {
    const rank = Math.floor(Math.random() * 9);
    return candidate([
      rank, rank, rank,
      9 + rank, 9 + rank, 9 + rank,
      18 + rank, 18 + rank, 18 + rank,
      ...randomSequence(),
      ...randomPair(),
    ]);
  }
  if (name === '役牌') {
    const honor = choose([27, 28, 29, 30, 31, 32, 33]);
    return candidate([honor, honor, honor, ...randomSequence(), ...randomSequence(), ...randomSequence(), ...randomPair()]);
  }
  if (name === '天和' || name === '地和') {
    return candidate(randomStandardHand({ allowTriplets: false }), [], { tenhou: name === '天和', chiihou: name === '地和' });
  }
  if (name === '岭上开花') {
    return candidate(concealedForMelds(1), [{ type: 'ankan', tiles: [3, 3, 3, 3] }], { rinshan: true });
  }
  if (name === '抢杠') {
    return candidate(randomStandardHand(), [], { chankan: true });
  }
  if (name === '海底摸月') {
    return candidate(randomStandardHand(), [], { haitei: true });
  }
  if (name === '河底捞鱼') {
    return candidate(randomStandardHand(), [], { houtei: true });
  }
  if (name === '双立直') {
    return candidate(randomStandardHand({ allowTriplets: false }), [], { doubleRiichi: true, riichi: true });
  }
  if (name === '一发') {
    return candidate(randomStandardHand({ allowTriplets: false }), [], { riichi: true, ippatsu: true });
  }
  if (name === '门前清自摸和') {
    return candidate(randomStandardHand(), [], { winType: 'tsumo' });
  }
  return candidate(randomStandardHand(), [], {});
}

export function simulateYaku(names) {
  const selected = [...new Set((names || []).filter(Boolean))];
  if (!selected.length) {
    return {
      valid: false,
      empty: true,
      selected,
      message: '点击右侧役种卡片的“加入模拟”生成完整和牌。',
    };
  }
  const candidates = [];
  candidates.push(...combinedCandidates(selected));
  for (const name of selected) {
    for (let i = 0; i < 90; i += 1) candidates.push(makeCandidate(name));
  }
  const physicallyValid = (candidate) => {
    const counts = countsOf([
      ...candidate.concealed,
      ...(candidate.melds || []).flatMap((meld) => meld.tiles),
    ]);
    return counts.every((count) => count <= 4);
  };
  let best = null;
  let closest = null;
  for (const candidate of candidates) {
    if (!physicallyValid(candidate)) continue;
    const result = scoreSimulationTargets(selected, candidate);
    const matched = selected.filter((name) => result.yakuNames?.includes(name));
    if (matched.length > (closest?.matched.length || 0)) closest = { result, candidate, matched };
    if (result.valid && selected.every((name) => result.yakuNames.includes(name))) {
      return {
        valid: true,
        selected,
        concealed: sortTiles(candidate.concealed),
        melds: candidate.melds || [],
        result,
        message: '当前组合成立，牌型由实际和牌判定生成。',
      };
    }
  }
  const missing = selected.filter((name) => !closest?.result?.yakuNames?.includes(name));
  return {
    valid: false,
    selected,
    concealed: closest?.candidate?.concealed || [],
    melds: closest?.candidate?.melds || [],
    result: closest?.result || null,
    missing,
    conflict: true,
    message: `牌型冲突：无法同时成立 ${missing.join('、') || selected.join('、')}。`,
  };
}

