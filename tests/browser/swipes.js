// Leaving Learn and Settings with a finger: swipe back or slide down, and you are on the main menu with the game kept.
const GAME = 'e4 e5 Nf3 Nc6 Bc4 Nf6';
const HIS = [428, 805];
const SAFE = [0, 0, 34, 0];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** A finger put down at `from`, moved by [dx, dy] in steps and (unless held) lifted. Returns lift() when held. */
async function finger(o, from, [dx, dy], { ms = 260, steps = 9, hold = false, el = null, slack = 0 } = {}) {
  const { W, D } = o;
  const target = el || D.elementFromPoint(...from);
  let stopped = 0;
  const send = (type, x, y) => {
    const touch = new W.Touch({ identifier: 7, target, clientX: x, clientY: y });
    const live = type === 'touchend' ? [] : [touch];
    const e = new W.TouchEvent(type, { bubbles: true, cancelable: true, touches: live, targetTouches: live, changedTouches: [touch] });
    target.dispatchEvent(e);
    if (type === 'touchmove' && e.defaultPrevented) stopped += 1;
  };
  send('touchstart', ...from);
  for (let i = 1; i <= steps; i++) { await wait(ms / steps); send('touchmove', from[0] + (dx * i) / steps, from[1] + (dy * i) / steps); }
  const lift = async () => { await wait(slack); send('touchend', from[0] + dx, from[1] + dy); await wait(320); return stopped; };
  return hold ? { lift, stopped: () => stopped } : lift();
}
const DOWN = [0, 260];
const BACK = [230, 6];
const bar = (o) => { const r = o.$('.topbar').getBoundingClientRect(); return [r.left + r.width / 2, r.top + 8]; };
const mid = (o) => { const r = o.$('#main').getBoundingClientRect(); return [r.left + 60, r.top + r.height * 0.45]; };
// A spot on the page that isn't on one of its sideways rows, which keep the finger for themselves.
const free = (o) => { const n = [...o.$$('.section-head')].find((h) => h.getClientRects().length); if (!n) return mid(o); const r = n.getBoundingClientRect(); return [r.left + 50, r.top + r.height / 2]; };
const box = (n) => { const r = n.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map((v) => Math.round(v * 2) / 2).join(' '); };
const at = (o) => ['home', 'play', 'openings', 'settings'].filter((v) => !o.$(`#${v}-view`).hidden).join('+');
const clean = (o) => !o.$('.page-out, .page-under, main.sliding') && !o.$$('#main section, #opening-list-wrap').some((n) => n.style.transform || n.style.top);
const go = async (o, v) => { o.tap(`.tab[data-view=${v}]`); await wait(360); };

async function bothWays(o, t, view) {
  for (const [name, from, by] of [['slide down from the bar', bar, DOWN], ['slide down on the page', mid, DOWN], ['swipe back', mid, BACK]]) {
    await go(o, view);
    const stopped = await finger(o, from(o), by);
    t.is(at(o), 'home', `${view}, ${name}:`);
    t.ok(stopped >= 8, `${view}, ${name}: the page took the finger (${stopped})`);
    t.ok(clean(o) && o.$('#mkLegal').hidden, `${view}, ${name}: nothing left behind`);
    t.ok(o.$('.tab.on').dataset.view === 'home' && o.text('#view-title') !== 'Learn', 'the bar and the tabs say so');
  }
}

/** Half way through, only the page has moved, and what shows underneath is the main menu exactly where it will be. */
async function onlyThePage(o, t, sizes) {
  const out = [];
  for (const [w, h, safe] of sizes) {
    o.f.width = w; o.f.height = h;
    ['--sat', '--sar', '--sab', '--sal'].forEach((n, i) => o.D.documentElement.style.setProperty(n, `${safe[i]}px`));
    for (const view of ['openings', 'settings']) for (const [name, from, by] of [['down', bar, [0, h * 0.5]], ['back', free, [w * 0.5, 0]]]) {
      await go(o, view);
      const still = ['.topbar', '.tabbar', '#main'].map((s) => box(o.$(s)));
      const f = await finger(o, from(o), by, { hold: true });
      const where = `${w}x${h} ${view} ${name}`;
      const kids = [...o.$('#home-view').children];
      const under = kids.map(box);
      const page = o.$(`#${view}-view`).getBoundingClientRect();
      if (at(o) !== `home+${view}`) out.push(`${where}: ${at(o)}`);
      if (['.topbar', '.tabbar', '#main'].some((s, i) => box(o.$(s)) !== still[i])) out.push(`${where}: the app moved`);
      if (Math.abs((name === 'down' ? page.top - o.$('#main').getBoundingClientRect().top : page.left - o.$('#main').getBoundingClientRect().left) - (name === 'down' ? by[1] : by[0])) > 20) out.push(`${where}: not under the finger`);
      if (o.D.scrollingElement.scrollWidth > w || o.D.scrollingElement.scrollTop) out.push(`${where}: the document slid`);
      await f.lift();
      if (at(o) !== 'home') out.push(`${where}: ended on ${at(o)}`);
      kids.forEach((k, i) => { if (box(k) !== under[i]) out.push(`${where}: ${k.id || k.className} jumps ${under[i]} > ${box(k)}`); });
    }
  }
  [o.f.width, o.f.height] = HIS;
  t.ok(!out.length, `${out.length}: ${out.slice(0, 4).join('; ')}`);
}

const UP = [[320, 568, [0, 0, 0, 0]], [375, 577, [0, 0, 0, 0]], [375, 667, [0, 0, 0, 0]], [390, 723, SAFE], [402, 753, SAFE], [412, 785, [0, 0, 0, 0]], [428, 805, SAFE], [428, 840, SAFE], [430, 932, [59, 0, 34, 0]]];
const ACROSS = [[667, 375, [0, 0, 0, 0]], [740, 300, [0, 59, 21, 59]], [844, 390, [0, 59, 21, 59]], [926, 428, [0, 59, 21, 59]], [820, 1180, [24, 0, 20, 0]]];

export const swipeFlows = (S) => [
  ['Swipe: Learn and Settings close onto the main menu', HIS, S(GAME), { view: 'openings', safe: SAFE }, async (o, t) => {
    await bothWays(o, t, 'openings');
    await bothWays(o, t, 'settings');
  }],
  ['Swipe: a move played while you are away is waiting for you', HIS, S(GAME, { level: 'novice' }), { view: 'play', safe: SAFE }, async (o, t) => {
    await t.until(() => o.$$('#candidates button').length === 3, 12000, 'three suggestions');
    await t.move('d2', 'd3');
    const graded = () => o.app.state.records.length;
    await t.until(() => graded() === 1, 9000, 'your move graded');
    const { text } = o.app.state.records[0];
    t.is(o.sans().length, 7, 'the computer has not moved yet:');
    o.tap('.tab[data-view=openings]'); // by accident, while the computer thinks
    await finger(o, bar(o), DOWN);
    t.is(at(o), 'home');
    await t.until(() => o.sans().length === 8, 12000, 'the computer moves while you are on the main menu');
    await t.until(() => o.text('#home-title') === 'Your move', 4000, 'the main menu says it is your move');
    t.is(o.text('#continue-btn'), 'Continue');
    o.tap('#continue-btn');
    t.is(at(o), 'play');
    await t.until(() => o.$$('#candidates button').length === 3, 12000, 'the coach has three moves again');
    t.ok(graded() === 1 && o.app.state.records[0].text === text, 'the coach kept its notes');
    await t.move('b1', 'c3');
    t.is(o.sans().length, 9, 'and the game goes on:');
    t.is(JSON.parse(o.W.localStorage.getItem('offline-chess-coach:v1')).history.length, 9, 'saved:');
  }],
  ['Swipe: scrolling and the sideways rows keep working', HIS, S(GAME), { view: 'openings', safe: SAFE }, async (o, t) => {
    const m = o.$('#main');
    const rowAt = (s) => { const r = o.$(s).getBoundingClientRect(); return [r.left + 150, r.top + r.height / 2]; };
    for (const row of ['.ideas', '#filters']) {
      t.is(await finger(o, rowAt(row), BACK), 0, `${row} swiped right:`);
      t.is(await finger(o, rowAt(row), [-200, 4]), 0, `${row} swiped left:`);
    }
    t.is(await finger(o, mid(o), [4, -200]), 0, 'scrolling down the page:');
    t.is(at(o), 'openings');
    m.scrollTop = 700; await t.wait(400);
    t.is(await finger(o, mid(o), DOWN), 0, 'scrolling back up from the middle:');
    m.scrollTop = 0; await t.wait(60);
    t.is(await finger(o, mid(o), DOWN), 0, 'the same scroll reaching the top:');
    t.ok(at(o) === 'openings' && clean(o));
    m.scrollTop = 700; await t.wait(400);
    await finger(o, mid(o), [60, 5], { ms: 500 });
    t.ok(at(o) === 'openings' && clean(o) && m.scrollTop === 700, 'a small swipe springs back to the same place');
    await finger(o, bar(o), DOWN);
    t.is(at(o), 'home', 'the bar works from anywhere on the page:');
    await go(o, 'openings');
    m.scrollTop = 0; await t.wait(400);
    const r = o.$('.ideas').getBoundingClientRect();
    await finger(o, [8, r.top + 40], BACK, { el: o.$('.ideas .idea') });
    t.is(at(o), 'home', 'from the very edge, over a row at its start:');
    await go(o, 'openings');
    const q = o.$('#opening-search'); q.focus();
    if (o.D.activeElement === q) t.is(await finger(o, [120, 90], BACK, { el: q }), 0, 'while typing in the search box:');
    q.blur();
    await go(o, 'settings');
    const tile = o.$('#settings-view [data-toggle=haptics]');
    const was = o.app.state.settings.haptics;
    const f = await finger(o, [100, 300], [0, 60], { el: tile, hold: true, ms: 500 });
    await f.lift(); tile.click();
    t.ok(at(o) === 'settings' && o.app.state.settings.haptics === was, 'a swipe over a tile is not a tap on it');
  }],
  ['Swipe: lessons go back one step', HIS, S(GAME), { view: 'openings', safe: SAFE }, async (o, t) => {
    const lesson = () => !o.$('#detail').hidden;
    for (const by of [DOWN, BACK]) {
      o.tap('#opening-list .op');
      await t.wait(360);
      t.ok(lesson());
      await finger(o, by === DOWN ? bar(o) : mid(o), by);
      t.ok(at(o) === 'openings' && !lesson() && !o.$('#opening-list-wrap').hidden && clean(o), 'a lesson picked from the list goes back to the list');
    }
    o.tap('#opening-list .op');
    await go(o, 'play');
    await go(o, 'openings');
    t.ok(lesson(), 'the lesson was left open');
    await finger(o, mid(o), BACK);
    t.is(at(o), 'home', 'touching Learn by accident with a lesson left open:');
    o.tap('#day-opening');
    await t.wait(360);
    t.ok(lesson());
    await finger(o, bar(o), DOWN);
    t.is(at(o), 'home', 'the opening of the day goes back to the main menu:');
    await go(o, 'openings'); o.tap('#detail-back'); o.tap('#opening-list .op'); o.tap('#detail-drill');
    await t.wait(360);
    const b = o.$('#detail-board').getBoundingClientRect();
    t.is(await finger(o, [b.left + 120, b.top + 200], DOWN), 0, 'dragging a piece from memory:');
    t.ok(lesson());
  }],
  ['Swipe: terms, two fingers, and a tab touched on the way', HIS, S(GAME), { view: 'openings', safe: SAFE }, async (o, t) => {
    await finger(o, bar(o), DOWN);
    t.ok(o.$('#mkLegal').hidden, 'Learn\'s bar closes the page, not opens the terms');
    await finger(o, bar(o), DOWN);
    t.ok(!o.$('#mkLegal').hidden && at(o) === 'home', 'on the main menu it still opens the terms');
    o.W.mkLegalClose();
    await go(o, 'settings');
    o.tap('#terms-btn');
    t.ok(!o.$('#mkLegal').hidden, 'and so does the tile in Settings');
    o.W.mkLegalClose();
    const f = await finger(o, bar(o), [0, 200], { hold: true });
    o.tap('.tab[data-view=play]');
    t.ok(at(o) === 'play' && clean(o), 'a tab touched half way wins');
    await f.lift();
    t.ok(at(o) === 'play' && clean(o));
    t.is(await finger(o, bar(o), [230, 0]), 0, 'the game itself has no swipe back:');
    t.is(at(o), 'play');
  }],
  ['Swipe: only the page moves, upright', HIS, S(GAME), {}, (o, t) => onlyThePage(o, t, UP)],
  ['Swipe: only the page moves, sideways', HIS, S(GAME), {}, (o, t) => onlyThePage(o, t, ACROSS)],
  ['Swipe: only the page moves, after a game', HIS, S('e4 e5 Bc4 Nc6 Qh5 Nf6 Qxf7#'), {}, (o, t) => onlyThePage(o, t, [[375, 577, [0, 0, 0, 0]], [428, 805, SAFE], [844, 390, [0, 59, 21, 59]]])],
];
