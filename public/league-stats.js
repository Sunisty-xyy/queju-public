const $ = (id) => document.getElementById(id);
const form = $('filters');
const input = form.elements;
const count = new Intl.NumberFormat('zh-CN');
const pct = (n, total) => total ? `${(n / total * 100).toFixed(1)}%` : '—';
const esc = (text) => String(text).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const columns = [
  ['name', '机器人', r => esc(r.name)], ['matches', '半庄', r => r.matches], ['rounds', '小局', r => r.rounds],
  ['wins', '胡牌', r => `${r.wins} <small>${pct(r.wins, r.rounds)}</small>`, r => r.wins / r.rounds],
  ['tsumo', '自摸', r => r.tsumo], ['ron', '荣和', r => r.ron],
  ['dealIn', '点炮', r => `${r.dealIn} <small>${pct(r.dealIn, r.rounds)}</small>`, r => r.dealIn / r.rounds],
  ['big', '胡大牌', r => `${r.big} <small>${pct(r.big, r.wins)}</small>`], ['bigDealIn', '点大炮', r => r.bigDealIn],
  ['comebacks', '末局逆转', r => `${r.comebacks} <small>(${r.behind})</small>`],
  ['firsts', '一位', r => r.firsts], ['fourths', '四位', r => r.fourths],
  ['winPoints', '平均胡牌点', r => average(r.winPoints, r.wins), r => r.winPoints / (r.wins || 1)],
  ['lostPoints', '平均点炮损失', r => average(r.lostPoints, r.dealIn), r => r.lostPoints / (r.dealIn || 1)],
];
const average = (points, n) => n ? count.format(Math.round(points / n)) : '—';
const endpoint = './api/v1/rooms/bot-exhibition/statistics';
const replay = (match, round) => `./game.html?spectate=bot-exhibition&match=${encodeURIComponent(match)}&round=${encodeURIComponent(round)}&source=league-stats`;
let data;
let sort = 'wins';
let direction = -1;
let pending;

function render() {
  if (!data) return;
  const selected = data.bots.filter(r => (!$('family').value || r.family === $('family').value)
    && (!$('variant').value || r.variant === $('variant').value));
  const allowed = new Set(selected.map(r => r.name));
  const [, , , selector = r => r[sort]] = columns.find(c => c[0] === sort);
  selected.sort((a, b) => {
    const left = selector(a), right = selector(b);
    return direction * (sort === 'name' ? left.localeCompare(right, 'zh-CN') : left - right) || a.name.localeCompare(b.name, 'zh-CN');
  });
  $('head').innerHTML = `<tr>${columns.map(([key, label]) => `<th scope="col"${sort === key ? ` aria-sort="${direction < 0 ? 'descending' : 'ascending'}"` : ''}><button type="button" data-sort="${key}">${label}${sort === key ? (direction < 0 ? ' ↓' : ' ↑') : ''}</button></th>`).join('')}</tr>`;
  $('rows').innerHTML = selected.length ? selected.map(row => `<tr>${columns.map(([key, , format]) =>
    key === 'name' ? `<th scope="row" class="${row.variant === 'B' ? 'variant' : ''}">${format(row)}</th>` : `<td>${format(row)}</td>`).join('')}</tr>`).join('')
    : `<tr><td colspan="${columns.length}">所选范围内没有该机器人的记录。</td></tr>`;
  for (const kind of ['big', 'comeback']) {
    const entries = data.examples[kind].filter(r => allowed.has(r.name)).slice(0, 5);
    $(kind).innerHTML = entries.length ? entries.map(r => `<li><span><b>${esc(r.name)}</b> · ${kind === 'big'
      ? `${r.han}番${r.fu ? ` ${r.fu}符` : ''} · ${count.format(r.points)} 点<small>${esc(r.yaku.join('、'))}</small>`
      : `落后 ${count.format(r.deficit)} 点<small>${esc(r.label)}</small>`}</span><a href="${esc(replay(r.match, r.round))}">第 ${r.match} 场 · 第 ${r.round} 小局</a></li>`).join('')
      : '<li class="empty">当前筛选下没有记录。</li>';
  }
  $('result').hidden = false;
  $('examples').hidden = false;
}

async function refresh() {
  if (!form.reportValidity()) return;
  const params = new URLSearchParams(new FormData(form));
  if (!params.get('to')) params.delete('to');
  if (params.has('to') && Number(params.get('to')) < Number(params.get('from'))) {
    input.to.setCustomValidity('结束场次不能小于起始场次。');
    form.reportValidity();
    return;
  }
  pending?.abort();
  const request = pending = new AbortController();
  const submit = form.querySelector('button[type=submit]');
  submit.disabled = true;
  data = null;
  $('status').textContent = '正在读取联赛数据…';
  $('error').hidden = true;
  $('result').hidden = $('examples').hidden = true;
  try {
    const response = await fetch(`${endpoint}?${params}`, { signal: request.signal, cache: 'no-store' });
    if (!response.ok) {
      const detail = await response.json().catch(() => ({}));
      throw new Error(detail.error?.message || `请求失败（${response.status}）`);
    }
    const next = await response.json();
    if (request !== pending) return;
    data = next;
    input.from.max = input.to.max = data.total;
    input.to.placeholder = String(data.total);
    const family = $('family');
    const known = new Set([...family.options].map(o => o.value));
    for (const name of [...new Set(data.bots.map(r => r.family))].sort((a,b) => a.localeCompare(b,'zh-CN'))) {
      if (!known.has(name)) family.add(new Option(name, name));
    }
    for (const button of document.querySelectorAll('[data-preset]')) {
      const target = button.dataset.preset === 'all' ? data.total : Number(button.dataset.preset);
      button.disabled = target > data.total;
      button.setAttribute('aria-pressed', String(data.from === 1 && data.to === target));
    }
    $('status').textContent = `第 ${data.from}–${data.to} 场 / 共 ${data.total} 场 · ${count.format(data.rounds)} 小局 · ${count.format(data.draws)} 流局`;
    render();
  } catch (error) {
    if (request !== pending || error.name === 'AbortError') return;
    $('status').textContent = '联赛数据未载入';
    $('error').textContent = `${error.message}。请应用筛选重试。`;
    $('error').hidden = false;
    data = null;
  } finally {
    if (request === pending) submit.disabled = false;
  }
}

form.addEventListener('input', () => input.to.setCustomValidity(''));
form.addEventListener('submit', (event) => { event.preventDefault(); refresh(); });
for (const button of document.querySelectorAll('[data-preset]')) button.addEventListener('click', () => {
  input.from.value = '1';
  input.to.value = button.dataset.preset === 'all' ? '' : button.dataset.preset;
  input.to.setCustomValidity('');
  refresh();
});
for (const id of ['family', 'variant']) $(id).addEventListener('change', render);
$('head').addEventListener('click', event => {
  const key = event.target.closest('[data-sort]')?.dataset.sort;
  if (!key) return;
  direction = key === sort ? -direction : key === 'dealIn' || key === 'name' ? 1 : -1;
  sort = key;
  render();
  $('head').querySelector(`[data-sort="${key}"]`)?.focus();
});
refresh();
