// Every screen and sheet at one size: nothing cut off, nothing sliding sideways, and the game always fits.
const LOST = 'e4 e5 Nf3 Nc6 Bc4 Nd4 Nxe5 Qg5 Nxf7 Qxg2 Rf1 Qxe4+ Be2 Nf3#';
const SIZES = [[320, 568], [360, 640], [375, 667], [390, 664], [412, 915], [430, 932], [568, 320], [667, 375], [740, 360], [932, 430], [820, 1180], [1180, 820]];
const IGNORE = '.moves-row, .ideas, .filters, #playtitle, .mj-pill, #mkLegal';
const LABELS = 'button, h2, .set-name, .lv-name, .tile-title, .lv-sub, .g-badge, .card .san, .strip-name';

function look(o, w, out, where) {
  const m = o.$('main');
  const seen = (el) => el.getClientRects().length > 0;
  const name = (n) => n.textContent.trim().slice(0, 24);
  if (m.scrollWidth > m.clientWidth + 1) out.push(`${where}: slides sideways by ${m.scrollWidth - m.clientWidth}`);
  if (o.app.state.view === 'play') {
    if (m.scrollHeight > m.clientHeight + 1) out.push(`${where}: ${m.scrollHeight - m.clientHeight} too tall`);
    for (const u of o.$$('.under')) if (seen(u) && u.scrollHeight > u.clientHeight + 1) out.push(`${where}: panel ${u.scrollHeight - u.clientHeight} too tall`);
  }
  for (const n of o.$$(LABELS)) {
    if (!seen(n) || n.closest(IGNORE)) continue;
    if (n.scrollWidth > n.clientWidth + 2 && getComputedStyle(n).display !== 'inline') out.push(`${where}: "${name(n)}" cut by ${n.scrollWidth - n.clientWidth}`);
    const r = n.getBoundingClientRect();
    if (r.right > w + 1 || r.left < -1) out.push(`${where}: "${name(n)}" off the side`);
  }
}

async function tour(o, t, w) {
  const out = [];
  const at = (where) => look(o, w, out, where);
  const sheet = (id) => { at(id); o.$(`#${id}`).hidden = true; };
  at('home');
  o.app.showView('play');
  at('result');
  o.app.review.open(9);
  await t.wait(80);
  at('look back');
  o.app.review.close();
  for (const v of ['settings', 'openings']) { o.app.showView(v); at(v); }
  o.app.learn.open(o.app.state.openings.findIndex((x) => x.n === 'Ruy Lopez'));
  at('lesson');
  o.tap('#detail-drill');
  at('try it');
  o.tap('#lv-friend');
  await t.wait(80);
  t.is(o.app.state.settings.mode, '2p');
  at('two players');
  o.app.state.settings.mode = '1p';
  o.app.refresh();
  await t.until(() => o.$$('#candidates button').length === 3, 12000, 'three suggestions');
  at('game');
  o.tap('#candidates button');
  at('a card picked');
  o.tap('#new-btn');
  sheet('levels');
  o.tap('#more-btn');
  sheet('more');
  o.tap('#notes-btn');
  sheet('notes');
  o.$('#guide').hidden = false;
  sheet('guide');
  t.log(`board ${Math.round(o.$('#board').getBoundingClientRect().width)}`);
  t.ok(!out.length, [...new Set(out)].join('; '));
}

export const sizeFlows = (S) => SIZES.map(([w, h]) => [`Size ${w} x ${h}`, [w, h], S(LOST, { level: 'master' }), {}, (o, t) => tour(o, t, w)]);
