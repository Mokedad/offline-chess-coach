// The bottom edge: one phone per screen, stretched through every height a phone (or the app's viewer) can have.
// Everything under the board has to be in full view above the tab bar, with nothing cut and the pieces clear of the board.
const GAME = 'e4 e5 Nf3 Nc6 Bc4 Nd4 Nxe5 Qg5 Nxf7 Qxg2 Rf1 Qxe4+ Be2 Nf3#';
const LIVE = 'e4 e5 Nf3 Nc6 Bb5 a6 Bxc6 dxc6';
const LONG = 'It gives up a knight and a rook for a bishop after Qxg2. Bxf7+ was stronger.';
const upright = [];
for (const w of [320, 360, 375, 390, 402, 414, 428, 440]) for (let h = 500; h <= 940; h += 20) upright.push([w, h]);
const sideways = [];
for (const w of [568, 667, 736, 812, 844, 926, 956]) for (let h = 290; h <= 440; h += 15) sideways.push([w, h]);

const frame = (o) => new Promise((r) => o.W.requestAnimationFrame(() => o.W.requestAnimationFrame(r)));

function check(o, w, h) {
  const out = [];
  const box = (n) => n.getBoundingClientRect();
  const seen = (n) => n.getClientRects().length > 0;
  const tab = box(o.$('.tabbar'));
  const floor = w > h ? h - 4 : tab.top;
  const panel = o.$$('.under').find(seen);
  if (!panel) return ['no panel'];
  const p = box(panel);
  for (const n of panel.querySelectorAll('*')) {
    if (!seen(n) || n.closest('svg, .moves-row, .rv-graph')) continue;
    const r = box(n);
    const name = (n.id || n.className || n.tagName).toString();
    if (r.bottom > floor + 0.5) out.push(`${name} ${Math.round(r.bottom - floor)} under the tab bar`);
    if (r.bottom > p.bottom + 1 || r.top < p.top - 5) out.push(`${name} outside the panel by ${Math.round(Math.max(r.bottom - p.bottom, p.top - r.top))}`);
    if (r.right > w + 0.5) out.push(`${name} off the side`);
  }
  const line = panel.querySelector('.coach-line');
  if (line && box(line.querySelector('.coach-text')).height > line.clientHeight + 1) out.push('the coach has more to say than its line holds');
  for (const n of panel.querySelectorAll('button, .lv-name, .san, h2, .end-next-label')) if (seen(n) && !n.closest('.moves-row') && n.scrollWidth > n.clientWidth + 2) out.push(`"${n.textContent.trim().slice(0, 18)}" cut`);
  const b = box(o.$('#board'));
  for (const n of o.$$('.cap')) {
    if (!seen(n)) continue;
    const r = box(n);
    if (w < h && r.bottom > b.top - 7 && r.top < b.bottom + 7) out.push('taken pieces touch the board');
  }
  if (b.width < (w > h ? 180 : 200)) out.push(`board only ${Math.round(b.width)}`);
  return out;
}

async function stretch(o, t, setUp, { sizes = upright, safe = [0, 0, 34, 0] } = {}) {
  await setUp(o, t);
  const bad = new Map();
  let his = '';
  for (const edges of [safe, [0, 0, 0, 0]]) {
    ['--sat', '--sar', '--sab', '--sal'].forEach((n, i) => o.D.documentElement.style.setProperty(n, `${edges[i]}px`));
    for (const [w, h] of sizes) {
      o.f.width = w; o.f.height = h;
      await frame(o);
      for (const m of check(o, w, h)) { if (!bad.has(m)) bad.set(m, []); bad.get(m).push(`${w}x${h}`); }
      if (w === 428 && h === 800 && edges[2]) his = `board ${Math.round(o.$('#board').getBoundingClientRect().width)} at 428x800`;
    }
  }
  if (his) t.log(his);
  o.f.width = sizes === upright ? 428 : 844; o.f.height = sizes === upright ? 805 : 390;
  t.ok(!bad.size, [...bad].map(([m, at]) => `${m} (${at.length}: ${at.slice(0, 3).join(' ')})`).join('; '));
}

const P = { view: 'play' };
const rough = (o) => {
  // The longest thing the coach says: a slip with its reason on top and a tip underneath.
  o.app.state.records = [{ ply: 6, uci: 'b5c6', san: 'Bxc6', grade: 'blunder', drop: 60, before: 60, after: 5, bestUci: 'b5a4', bestSan: 'Ba4', text: LONG }];
  o.app.refresh();
};
const SCREENS = [
  ['result', GAME, { level: 'master' }, () => {}],
  ['result of a win', 'e4 e5 Bc4 Nc6 Qh5 Nf6 Qxf7#', { level: 'novice' }, () => {}],
  ['look back', GAME, {}, (o) => o.app.review.open(9)],
  ['game', LIVE, {}, async (o, t) => { await t.until(() => o.$$('#candidates button').length === 3, 12000, 'three suggestions'); rough(o); }],
  ['game, coach asked', LIVE, { hints: 'tap' }, rough],
  ['two players', LIVE, { mode: '2p' }, () => {}],
  ['two players, result', GAME, { mode: '2p' }, () => {}],
];

export const heightFlows = (S) => [
  ...SCREENS.map(([name, h, set, up]) => [`Every height: ${name}`, [428, 805], S(h, set), P, (o, t) => stretch(o, t, up)]),
  ...SCREENS.map(([name, h, set, up]) => [`Every sideways height: ${name}`, [844, 390], S(h, set), P, (o, t) => stretch(o, t, up, { sizes: sideways, safe: [0, 59, 21, 59] })]),
];
