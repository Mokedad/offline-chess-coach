// Plays whole games and lessons in phone-size frames and checks what happens. Opened from phones.html.
import { sizeFlows } from './sizes.js';
import { heightFlows } from './heights.js';
import { swipeFlows } from './swipes.js';
const GAME = {
  italian: 'e4 e5 Nf3 Nc6 Bc4 Bc5',
  scholar: 'e4 e5 Bc4 Nc6 Qh5 Nf6',
  lost: 'e4 e5 Nf3 Nc6 Bc4 Nd4 Nxe5 Qg5 Nxf7 Qxg2 Rf1 Qxe4+ Be2 Nf3#',
  promo: 'e4 d5 exd5 c6 dxc6 Nf6 cxb7 Nbd7',
  even: 'd4 d5 Nf3 Nf6 c4 e6 Nc3 Be7 Bg5 O-O e3 h6 Bh4 b6 cxd5 Nxd5 Bxe7 Qxe7 Nxd5 exd5 Rc1 Be6 Qa4 c5 Qa3 Rc8 Bb5 a6 dxc5 bxc5 O-O Ra7',
  stale: 'e3 a5 Qh5 Ra6 Qxa5 h5 h4 Rah6 Qxc7 f6 Qxd7+ Kf7 Qxb7 Qd3 Qxb8 Qh7 Qxc8 Kg6 Qe6',
  passant: 'e4 a6 e5 d5',
  letOff: 'f3 e5 g4 Nc6 g5 Nb8 e3 Nc6 f4 Nb8 Qh5 Nc6 Bc4 Nb8 Qxf7#',
};
const P = { view: 'play' };
const U = [390, 844];
const X = [844, 390];

export const FLOWS = (S) => [
  ['Tap a move, the computer answers, undo', U, S(), P, async (o, t) => {
    await t.move('e2', 'e4');
    t.is(o.sans()[0], 'e4');
    await t.until(() => o.sans().length === 2, 9000, 'the computer answers');
    await t.until(() => o.app.state.records.length === 1, 5000, 'the move is graded');
    await t.until(() => /move|Playable|Slip/i.test(o.text('#coach-last')), 1000, 'the coach says how it was');
    await t.until(() => o.$$('#candidates button').length === 3, 6000, 'three suggestions');
    o.tap('#undo-btn');
    t.is(o.sans().length, 0, 'undo takes back both moves');
    t.is(o.app.state.records.length, 0);
  }],
  ['Playing Black', U, S('', { humanColor: 'b' }), P, async (o, t) => {
    await t.until(() => o.sans().length === 1, 9000, 'the computer starts');
    t.is(o.$('#board .sq').dataset.sq, 'h1', 'the board is turned to you');
    t.ok(o.$('#undo-btn').disabled, 'nothing to undo yet');
    await t.until(() => o.$$('#candidates button').length === 3, 6000, 'three suggestions');
    o.tap('#candidates button'); o.tap('#candidates button');
    t.is(o.sans().length, 2, 'a card tapped twice plays');
  }],
  ['Castling brings the rook along', X, S(GAME.italian), P, async (o, t) => {
    await t.move('e1', 'g1');
    t.is(o.sans().pop(), 'O-O');
    t.ok(o.$('#board [data-sq=f1] img').style.transform, 'the rook slides');
    await t.wait(2300);
    t.ok(!o.$('#board [data-sq=f1] img').style.transform && !o.$('#board [data-sq=h1] img'), 'and lands on f1');
  }],
  ['En passant', U, S(GAME.passant), P, async (o, t) => {
    await t.move('e5', 'd6');
    t.is(o.sans().pop(), 'exd6');
    t.ok(o.$('#board [data-sq=d5] .taken'), 'the taken pawn waits for the knock');
    await t.wait(2200);
    t.ok(!o.$('#board [data-sq=d5] img'), 'then it is gone');
  }],
  ['Drag and drop', U, S(), P, async (o, t) => {
    const at = (sq) => { const r = o.$(`#board [data-sq=${sq}]`).getBoundingClientRect(); return { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }; };
    const send = (type, sq, over) => o.$(`#board [data-sq=${over || sq}]`).dispatchEvent(new o.W.PointerEvent(type, { bubbles: true, isPrimary: true, pointerId: 7, button: type === 'pointermove' ? -1 : 0, ...at(sq) }));
    send('pointerdown', 'd2'); send('pointermove', 'd3', 'd2'); send('pointermove', 'd4', 'd2');
    t.ok(o.$('#board .drop-here'), 'the square under the piece lights up');
    send('pointerup', 'd4', 'd2');
    t.is(o.sans()[0], 'd4');
  }],
  ['Promotion, and changing your mind', U, S(GAME.promo), P, async (o, t) => {
    await t.move('b7', 'a8');
    t.ok(!o.$('#promotion').hidden, 'the choice comes up');
    o.tap('#promotion-cancel');
    t.is(o.sans().length, 8, 'the move is taken back');
    await t.move('b7', 'a8');
    o.tap('[data-promote=n]');
    t.is(o.sans()[8], 'bxa8=N');
  }],
  ['Checkmate won, then one level up', U, S(GAME.scholar), P, async (o, t) => {
    await t.move('h5', 'f7');
    await t.until(() => !o.$('#end-panel').hidden, 4000, 'the result comes up');
    t.is(o.text('#end-title'), 'You won!');
    t.ok(o.$('#board .fallen'), 'the king lies down');
    t.ok(o.$$('.modal:not([hidden])').length === 0 && !o.$('.mj-card'), 'nothing covers the board');
    t.is(o.app.state.stats.beaten.novice, 1);
    await t.until(() => /%/.test(o.text('#acc-num')), 6000, 'accuracy is worked out');
    o.tap('#end-climb [data-level=easy]');
    await t.wait(100);
    t.is(o.app.state.settings.level, 'easy');
    t.ok(!o.sans().length && !o.$('#live-panel').hidden, 'a new game is ready');
  }],
  ['Checkmate lost, look back, try again, come back', X, S(GAME.lost), P, async (o, t) => {
    t.is(o.text('#end-title'), 'Good fight');
    await t.until(() => o.app.state.records.length === 7, 9000, 'every move is graded');
    o.tap('#end-turn');
    t.ok(!o.$('#review-panel').hidden, 'the look back opens');
    t.ok(o.$('#rv-badge').textContent.match(/slip/i), 'on the turning point');
    t.is(o.$$('#board .arrow').length, 1, 'with the better move drawn');
    o.tap('#rv-next'); o.tap('#rv-prev'); o.tap('#rv-slip');
    const n = o.sans().length;
    const ply = o.app.state.review.ply;
    o.tap('#rv-try');
    t.ok(o.app.state.practice && o.sans().length < n, 'practice starts before the slip');
    t.is(o.text('#new-label'), 'Back');
    o.tap('#new-btn');
    t.ok(o.sans().length === n && o.app.state.review.ply === ply && !o.app.state.practice, 'and Back returns to the same place');
    o.tap('#rv-done');
    t.ok(!o.$('#end-panel').hidden, 'Done shows the result again');
  }],
  ['Resigning', U, S(GAME.italian), P, async (o, t) => {
    o.tap('#more-btn'); o.tap('#resign-btn');
    t.is(o.text('#resign-label'), 'Tap again to resign');
    o.tap('#resign-btn');
    await t.until(() => !o.$('#end-panel').hidden, 1500, 'the result comes up');
    t.ok(o.$('#more').hidden && /resigned/.test(o.text('#end-sub')));
    t.is(o.app.state.stats.losses, 1);
  }],
  ['Asking the computer for a draw', U, S(GAME.even), P, async (o, t) => {
    await t.until(() => o.app.state.analysis, 6000, 'the coach has looked');
    o.tap('#more-btn'); o.tap('#draw-btn');
    await t.until(() => o.app.state.agreed || !o.$('#more-note').hidden, 2000, 'it answers');
    t.log(o.app.state.agreed ? 'agreed' : o.text('#more-note'));
  }],
  ['Too early for a draw', U, S(GAME.italian), P, async (o, t) => {
    o.tap('#more-btn'); o.tap('#draw-btn');
    t.ok(/Too early/.test(o.text('#more-note')));
  }],
  ['Two players: hints when asked, a draw both agree to', U, S(GAME.italian, { mode: '2p' }), P, async (o, t) => {
    t.ok(o.$('#candidates').hidden && !o.$('#moves-row').hidden, 'no hints until asked');
    t.ok(o.$('#play-view').classList.contains('face-to-face'));
    await t.move('d2', 'd3');
    t.ok(!o.app.state.flipped, 'the board stays put');
    o.tap('#hint-btn');
    await t.until(() => o.$$('#candidates button').length === 3, 6000, 'a hint on request');
    o.tap('#more-btn'); o.tap('#draw-btn'); o.tap('#draw-btn');
    await t.until(() => !o.$('#end-panel').hidden, 2500, 'the result comes up');
    t.is(o.text('#end-title'), 'A draw');
    t.ok(!o.$('#end-two').hidden && o.$('#end-climb').hidden);
    t.is(o.app.state.stats.played, 0, 'friend games stay out of your numbers');
  }],
  ['A checkmate the computer missed', [428, 805], S(GAME.letOff), P, async (o, t) => {
    await t.until(() => /%/.test(o.text('#acc-num')), 20000, 'every move checked');
    t.log(o.text('#end-say'));
    t.ok(/^2\. g4: Black had a forced checkmate here and missed it\./.test(o.text('#end-say')), 'the result says it was missed');
    o.tap('#end-turn');
    t.ok(/checkmate at once with Qh4#.*Black missed it\.$/.test(o.text('#rv-say')), 'the look back names the move');
  }],
  ['Stalemate', U, S(GAME.stale), P, async (o, t) => {
    t.is(o.text('#end-title'), 'A draw');
    t.ok(/^Stalemate/.test(o.text('#end-sub')));
    t.ok(!o.$('#board .fallen'), 'no king falls in a draw');
  }],
  ['Learn: search, filter, watch, try, play on', U, S(GAME.italian), { view: 'openings' }, async (o, t) => {
    const find = (text) => { const n = o.$('#opening-search'); n.value = text; n.dispatchEvent(new o.W.Event('input', { bubbles: true })); return o.$$('#opening-list .op').length; };
    t.ok(find('najdorf') > 5 && find('Sicilian Defence') > 5 && find('e4 c5') > 5, 'names, our spelling and moves all find lines');
    t.is(find('zzzz'), 0);
    o.tap('#search-clear');
    o.$$('#filters .chip').find((c) => c.textContent === 'Learned').click();
    t.ok(/None yet/.test(o.text('#opening-count')));
    o.$$('#filters .chip')[0].click();
    o.tap('#opening-list .op');
    o.tap('#step-next'); o.tap('#step-next');
    t.ok(/^1\.\.\. /.test(o.text('#step-label')), 'stepping names the move');
    o.tap('#step-run');
    await t.wait(700);
    t.ok(/^2\. /.test(o.text('#step-label')), 'play carries on by itself');
    o.tap('#detail-drill');
    const line = o.$$('#fam canvas')[0].dataset.line.split(' '); // the Italian Game is also the first tile
    const g = new o.app.state.game.constructor();
    for (let i = 0; i < line.length; i++) {
      const m = g.move(line[i]);
      if (i % 2 === 0) { o.tap(`#detail-board [data-sq=${m.from}]`); o.tap(`#detail-board [data-sq=${m.to}]`); } else await t.wait(760);
    }
    t.ok(!o.$('#detail-tick').hidden, 'the line is learned');
    o.tap('#detail-load');
    t.is(o.text('#detail-load'), 'End your game for this?');
    o.tap('#detail-load');
    t.ok(o.app.state.view === 'play' && o.sans().length === line.length, 'and it carries on as a game');
  }],
  ['Settings change the game', U, S(GAME.italian), { view: 'settings' }, async (o, t) => {
    o.tap('[data-theme-pick=dark]');
    t.ok(o.D.documentElement.classList.contains('theme-dark'));
    o.tap('#settings-view [data-toggle=marks]');
    t.is(o.app.state.settings.marks, false);
    o.tap('[data-hints-pick=off]');
    t.ok(o.$('#settings-view [data-toggle=marks]').disabled, 'marks belong to the coach');
    o.tap('.tab[data-view=play]');
    t.ok(o.$('#candidates').hidden && o.$('#hint-btn').hidden, 'the coach stays quiet');
    o.tap('.tab[data-view=settings]'); o.tap('[data-hints-pick=tap]'); o.tap('.tab[data-view=play]');
    t.ok(!o.$('#hint-btn').hidden, 'when I ask brings the Hint button');
    t.is(JSON.parse(o.W.localStorage.getItem('offline-chess-coach:v1')).settings.hints, 'tap');
  }],
  ['Starting over from the home screen', U, S(GAME.italian), {}, async (o, t) => {
    o.tap('#home-climb [data-level=easy]');
    t.ok(!o.$('#levels').hidden && !o.$('#lv-note').hidden, 'a running game asks first');
    o.tap('#levels [data-side=b]');
    o.tap('#lv-grid [data-level=easy]');
    await t.wait(100);
    t.ok(o.app.state.settings.level === 'easy' && o.app.state.settings.humanColor === 'b' && o.app.state.view === 'play');
  }],
];

export async function run({ many, S, wait, log, only }) {
  const all = [...FLOWS(S), ...sizeFlows(S), ...heightFlows(S), ...swipeFlows(S)].filter(([name]) => !only || name.toLowerCase().includes(only.toLowerCase()));
  let bad = 0;
  // Six phones at a time, so the engines don't starve each other.
  for (let i = 0; i < all.length; i += 6) {
    // Phones share one storage: the last batch has to be gone before the next one loads its saved game.
    document.getElementById('row').replaceChildren();
    const batch = all.slice(i, i + 6);
    const phones = await many(batch.map(([, [w, h], saved, opt]) => [w, h, saved, opt]));
    await Promise.all(batch.map(async ([name, , , , play], k) => {
      const o = phones[k];
      o.sans = () => o.app.state.game.history();
      o.text = (sel) => o.$(sel).textContent;
      const notes = [];
      const t = {
        wait,
        log: (m) => notes.push(m),
        ok(v, what = 'check') { if (!v) throw new Error(what); },
        is(a, b, what = '') { if (a !== b) throw new Error(`${what} got ${JSON.stringify(a)}, wanted ${JSON.stringify(b)}`); },
        async until(fn, ms, what) { const end = Date.now() + ms; while (!fn()) { if (Date.now() > end) throw new Error(`never happened: ${what}`); await wait(60); } },
        async move(a, b) { o.tap(`#board [data-sq=${a}]`); await wait(40); o.tap(`#board [data-sq=${b}]`); await wait(40); },
      };
      try {
        await play(o, t);
        const m = o.$('main');
        if (o.app.state.view === 'play') t.ok(m.scrollHeight <= m.clientHeight + 1, `the screen overflows by ${m.scrollHeight - m.clientHeight}`);
        log(`ok   ${name}${notes.length ? ` (${notes.join(', ')})` : ''}`);
      } catch (e) { bad += 1; log(`FAIL ${name}: ${e.message}`); }
    }));
  }
  log(bad ? `${bad} of ${all.length} failed` : `all ${all.length} passed`);
}
