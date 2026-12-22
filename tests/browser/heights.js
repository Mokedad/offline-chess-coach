// The bottom edge: one phone per screen, stretched through every height a phone (or the app's viewer) can have.
// Everything under the board has to be in full view above the tab bar, with nothing cut and the pieces clear of the board.
const GAME = 'e4 e5 Nf3 Nc6 Bc4 Nd4 Nxe5 Qg5 Nxf7 Qxg2 Rf1 Qxe4+ Be2 Nf3#';
const LIVE = 'e4 e5 Nf3 Nc6 Bb5 a6 Bxc6 dxc6';
const LONG = 'It gives up a knight and a rook for a bishop after Qxg2. Bxf7+ was stronger.';
const upright = [];
for (const w of [320, 360, 375, 390, 428]) for (let h = 500; h <= 940; h += h < 860 ? 20 : 40) upright.push([w, h]);
const sideways = [];
for (const w of [568, 667, 740, 844, 926]) for (let h = 290; h <= Math.min(440, w * 0.58); h += 15) sideways.push([w, h]);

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
    if (r.bottom > floor + 0.5) out.push(`${name} under the tab bar`);
    if (r.bottom > p.bottom + 1 || r.top < p.top - 5) out.push(`${name} outside the panel`);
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
  if (b.width < 160) out.push('board under 160');
  return out;
}

async function stretch(o, t, setUp, { sizes = upright, safe = [0, 0, 34, 0] } = {}) {
  await setUp(o, t);
  const bad = new Map();
  let his = '';
  const tall = sizes === upright;
  for (const edges of [safe, [0, 0, 0, 0]]) {
    ['--sat', '--sar', '--sab', '--sal'].forEach((n, i) => o.D.documentElement.style.setProperty(n, `${edges[i]}px`));
    for (const [w, h] of sizes) {
      // Only phones without a home button have these edges, and they are all long.
      if (edges === safe && (tall ? h < 640 : w < 800)) continue;
      o.f.width = w; o.f.height = h;
      await frame(o);
      for (const m of check(o, w, h)) { if (!bad.has(m)) bad.set(m, []); bad.get(m).push(`${w}x${h}`); }
      if (w === 428 && h === 800 && edges[2]) his = `board ${Math.round(o.$('#board').getBoundingClientRect().width)} at 428x800`;
    }
  }
  if (his) t.log(his);
  o.f.width = sizes === upright ? 428 : 844; o.f.height = sizes === upright ? 805 : 390;
  t.ok(!bad.size, [...bad].slice(0, 7).map(([m, at]) => `${m} (${at.length}: ${at.slice(0, 3).join(' ')})`).join('; '));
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

/** The screens that aren't the game: all of each one in a single look, with nothing left behind the tab bar. */
const ROOMS = [];
for (const [w, h, bottom] of [[320, 568, 0], [360, 640, 0], [375, 577, 0], [375, 667, 0], [390, 664, 0], [390, 723, 34], [393, 731, 34], [402, 753, 34], [412, 785, 0], [428, 805, 34], [440, 835, 34],
  [390, 844, 34], [428, 926, 34], [740, 300, 21], [667, 375, 0], [844, 330, 21], [844, 390, 21], [926, 428, 21]]) ROOMS.push([w, h, bottom]);
async function oneLook(o, t, setUp) {
  await setUp(o, t);
  const out = [];
  for (const [w, h, bottom] of ROOMS) {
    o.f.width = w; o.f.height = h;
    o.D.documentElement.style.setProperty('--sab', `${bottom}px`);
    await frame(o);
    const m = o.$('main');
    const more = m.scrollHeight - m.clientHeight;
    if (more > 1) out.push(`${w}x${h} by ${more}`);
    if (m.scrollWidth > m.clientWidth + 1) out.push(`${w}x${h} sideways`);
    for (const n of o.$$('.btn, .set-name, .lv-name, .tile-title, .seg-btn, h2')) if (n.getClientRects().length && n.scrollWidth > n.clientWidth + 2) out.push(`${w}x${h} "${n.textContent.trim().slice(0, 16)}" cut`);
  }
  o.f.width = 390; o.f.height = 723; o.D.documentElement.style.setProperty('--sab', '34px');
  t.ok(!out.length, `more than fits: ${out.join(', ')}`);
}
const lesson = (o) => { o.app.learn.open(o.app.state.openings.findIndex((x) => x.n === 'Ruy Lopez')); };
const LOOKS = [
  ['home after a game', GAME, 'home', () => {}],
  ['home in a game', LIVE, 'home', () => {}],
  ['settings', LIVE, 'settings', () => {}],
  ['a lesson', LIVE, 'openings', lesson],
  ['the end of a lesson', LIVE, 'openings', (o) => { lesson(o); for (let i = 0; i < 9; i++) o.tap('#step-next'); }],
  ['a lesson from memory', LIVE, 'openings', (o) => { lesson(o); o.tap('#detail-drill'); }],
];

export const heightFlows = (S) => [
  ...LOOKS.map(([name, h, view, up]) => [`One look: ${name}`, [390, 723], S(h), { view }, (o, t) => oneLook(o, t, up)]),
  ...SCREENS.map(([name, h, set, up]) => [`Every height: ${name}`, [428, 805], S(h, set), P, (o, t) => stretch(o, t, up)]),
  ...SCREENS.map(([name, h, set, up]) => [`Every sideways height: ${name}`, [844, 390], S(h, set), P, (o, t) => stretch(o, t, up, { sizes: sideways, safe: [0, 59, 21, 59] })]),
];
