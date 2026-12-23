// The Learn screen: good habits, the famous openings, every opening as a picture, and a lesson for each one
// that plays the moves, says what they do, and lets you try them from memory.
import { Chess } from '../lib/chess.js';
import { BoardView } from './board.js';
import { pieceMap } from './analysis.js';
import { numberedMoves } from './openings.js';
import { notesFor, OPENING_NOTES } from './opening-notes.js';
import { explainMove, NAME } from './coach.js';
import { drawMini, lazily } from './mini-board.js';
import { $, make, auName, splitName, fillMoves, STILL } from './ui.js';

const LEARNED_KEY = 'offline-chess-coach:learned';
const PAGE = 24;

const HABITS = [
  ['wP', 'Fight for the centre', 'Put pawns on e4 and d4, or e5 and d5 for Black. Pieces in the middle reach everywhere.'],
  ['wN', 'Knights, then bishops', 'Get them off the back row before the queen comes out.'],
  ['wK', 'Castle early', 'It hides the king and brings a rook into the game.'],
  ['wB', 'One move each', 'Don\'t move the same piece twice in the opening, unless it wins something.'],
  ['wQ', 'Checks, captures, threats', 'Look for all three before every move, yours and theirs.'],
];

const FAMOUS = [
  ['Italian Game', 'e4 e5 Nf3 Nc6 Bc4'], ['Ruy Lopez', 'e4 e5 Nf3 Nc6 Bb5'], ['Sicilian Defense', 'e4 c5'], ['French Defense', 'e4 e6 d4 d5'],
  ['Caro-Kann Defense', 'e4 c6 d4 d5'], ['Queen\'s Gambit', 'd4 d5 c4'], ['London System', 'd4 d5 Bf4'], ['King\'s Indian Defense', 'd4 Nf6 c4 g6 Nc3 Bg7'],
];

const FILTERS = [['All', null], ['1. e4', 'e4'], ['1. d4', 'd4'], ['1. c4', 'c4'], ['1. Nf3', 'Nf3'], ['Surprises', 'other'], ['Learned', 'learned']];
const FIRST = ['e4', 'd4', 'c4', 'Nf3'];

const play = (sans) => { const g = new Chess(); for (const san of sans) g.move(san); return g; };
const lastOf = (g) => { const m = g.history({ verbose: true }).pop(); return m ? { from: m.from, to: m.to } : null; };
const plain = (s) => s.toLowerCase().replace(/defence/g, 'defense').replace(/[’']/g, '\'').replace(/centre/g, 'center').trim();

/** One opening a day, the same all day, picked from the ones the coach has notes for. */
export function openingOfTheDay(list) {
  const good = [];
  for (let i = 0; i < list.length; i++) if (list[i].m.length >= 5 && list[i].m.length <= 12 && notesFor(list[i].n)) good.push(i);
  if (!good.length) return -1;
  const d = new Date();
  const day = Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5);
  return good[(day * 7919) % good.length];
}

/** The main line of each well-known family first, then their branches, then everything else. */
export function arrange(list) {
  const order = new Map(Object.keys(OPENING_NOTES).map((n, i) => [n, i]));
  const mains = new Map();
  for (const o of list) if (order.has(o.n) && (!mains.has(o.n) || o.m.length < mains.get(o.n).m.length)) mains.set(o.n, o);
  const rank = (o) => (mains.get(o.n) === o ? 0 : 100) + (order.get(o.n.split(':')[0]) ?? 99);
  return [...list].sort((a, b) => rank(a) - rank(b) || a.m.length - b.m.length);
}

/** Openings by name, by ECO code, or by their first moves ("e4 c5"). Either spelling of defence works. */
export function findOpenings(list, query) {
  const q = plain(query);
  if (!q) return list;
  const moves = q.replace(/\d+\.+\s*/g, '');
  const hits = list.filter((o) => plain(o.n).includes(q) || o.e.toLowerCase() === q || o.m.join(' ').toLowerCase().startsWith(moves));
  const first = (o) => (plain(o.n).startsWith(q) ? 0 : 1);
  return hits.sort((a, b) => first(a) - first(b) || a.m.length - b.m.length);
}

/** ctx: { state, loadLine, midGame, sounds, haptics } */
export function createLearn(ctx) {
  const { state } = ctx;
  let sorted = [];
  let filter = null;
  let query = '';
  let shown = PAGE;
  let watch = null; // draws each tile's board when it comes near the screen
  let learned = new Set();
  try { learned = new Set(JSON.parse(localStorage.getItem(LEARNED_KEY)) || []); } catch { /* starts empty */ }

  let board = null;
  const lesson = { opening: null, from: 'list', step: 0, timer: null, running: false, drill: null, armed: false };
  const J = () => window.MokeJuice;

  // ---------- The front ----------

  function renderFront() {
    if ($('ideas').childElementCount) return;
    $('ideas').replaceChildren(...HABITS.map(([pc, title, text]) => {
      const n = make('div', 'idea');
      const img = make('img');
      img.src = `pieces/${pc}.png`;
      img.alt = '';
      const words = make('div');
      words.append(make('b', '', title), make('p', '', text));
      n.append(img, words);
      return n;
    }));
    $('fam').replaceChildren(...FAMOUS.map(([name, line]) => {
      const b = make('button', 'fam-t');
      const cv = make('canvas', 'mini-cv');
      cv.dataset.line = line;
      b.append(cv, make('span', '', auName(name).replace(/ Defence$/, '')));
      b.addEventListener('click', () => search(name));
      return b;
    }));
    $('filters').replaceChildren(...FILTERS.map(([label, key]) => {
      const b = make('button', 'chip');
      b.textContent = label;
      b.dataset.filter = key ?? '';
      b.addEventListener('click', () => { filter = key; shown = PAGE; renderList(); });
      return b;
    }));
  }

  function search(text) {
    query = auName(text);
    $('opening-search').value = query;
    shown = PAGE;
    renderList();
    $('main').scrollTop = 0;
  }

  const keyOf = (o) => o.m.join(' ');

  function results() {
    if (query.trim()) return findOpenings(sorted, query);
    if (!filter) return sorted;
    if (filter === 'learned') return sorted.filter((o) => learned.has(keyOf(o)));
    if (filter === 'other') return sorted.filter((o) => !FIRST.includes(o.m[0]));
    return sorted.filter((o) => o.m[0] === filter);
  }

  function renderList() {
    if (!sorted.length && state.openings.length) sorted = arrange(state.openings);
    renderFront();
    const found = results();
    const searching = Boolean(query.trim());
    $('learn-front').hidden = searching;
    $('search-clear').hidden = !searching;
    document.querySelectorAll('#filters .chip').forEach((b) => b.classList.toggle('on', b.dataset.filter === (filter ?? '')));
    const n = found.length;
    $('opening-count').textContent = n ? `${n.toLocaleString('en-AU')} opening line${n === 1 ? '' : 's'}`
      : searching ? 'Nothing by that name. Try a move like e4 c5.' : 'None yet. Open a line, tap Try it yourself, and it lands here.';
    if (!watch) watch = lazily($('main'), paint);
    $('opening-list').replaceChildren(...found.slice(0, shown).map(tile));
    $('opening-more').hidden = n <= shown;
    document.querySelectorAll('#fam canvas').forEach((cv) => { if (!cv.dataset.done) watch(cv); });
  }

  function tile(o) {
    const [family, line] = splitName(o.n);
    const b = make('button', 'op');
    b.dataset.index = String(state.openings.indexOf(o));
    const cv = make('canvas', 'mini-cv');
    cv.dataset.line = o.m.join(' ');
    const words = make('span', 'op-words');
    words.append(make('b', '', line || family), make('small', '', line ? family : numberedMoves(o.m.slice(0, 4))));
    b.append(cv, words);
    if (learned.has(keyOf(o))) {
      const t = make('i', 'beaten-tick');
      t.innerHTML = '<svg aria-hidden="true"><use href="#i-tick"/></svg>';
      b.append(t);
    }
    watch(cv);
    return b;
  }

  function paint(cv) {
    const g = play(cv.dataset.line.split(' '));
    cv.dataset.done = '1';
    drawMini(cv, pieceMap(g), { last: lastOf(g) });
  }

  // ---------- A lesson ----------

  const side = () => (lesson.opening.m.length % 2 ? 'w' : 'b'); // the side whose move gives the line its name

  /** @param from where it was picked: Learn's own 'list', or the 'home' screen */
  function open(index, from = 'list') {
    const o = state.openings[index];
    if (!o) return;
    stop();
    Object.assign(lesson, { opening: o, from, step: 0, drill: null });
    const [family, line] = splitName(o.n);
    $('detail-name').textContent = line || family;
    $('detail-sub').textContent = line ? family : `${o.m.length} move${o.m.length === 1 ? '' : 's'}`;
    $('opening-list-wrap').hidden = true;
    $('detail').hidden = false;
    $('main').scrollTop = 0;
    if (!board) board = new BoardView($('detail-board'), { onSquare: tapSquare, onPick: pick, onDrop: (a, b) => answer(a, b, true) });
    board.settle();
    render();
  }

  function front() {
    stop();
    lesson.drill = null;
    lesson.opening = null;
    $('detail').hidden = true;
    $('opening-list-wrap').hidden = false;
  }

  function back() { front(); renderList(); }

  function stop() {
    clearTimeout(lesson.timer);
    lesson.running = false;
    disarm();
  }

  function disarm() {
    lesson.armed = false;
    $('detail-load').textContent = 'Play on from here';
    $('detail-load').classList.remove('armed');
  }

  /** The position after `step` moves, the last move, and what it did in plain words. */
  function at(step) {
    const g = new Chess();
    let said = '';
    let prev = null;
    let m = null;
    for (let i = 0; i < step; i++) {
      const fen = g.fen();
      m = g.move(lesson.opening.m[i]);
      if (i === step - 1) said = explainMove(fen, m.from + m.to + (m.promotion || ''), prev).long;
      prev = { to: m.to, captured: m.captured };
    }
    return { g, m, said };
  }

  function render(slide = false) {
    const o = lesson.opening;
    if (!o || !board) return;
    const { drill, step } = lesson;
    const { g, m, said } = at(step);
    const total = o.m.length;
    const pieces = pieceMap(g);
    const king = g.isCheck() ? [...pieces].find(([, p]) => p.type === 'k' && p.color === g.turn())[0] : null;
    let animate = null;
    if (slide && m) {
      const home = m.color === 'w' ? '1' : '8';
      const rook = m.flags.includes('k') ? { from: `h${home}`, to: `f${home}` } : m.flags.includes('q') ? { from: `a${home}`, to: `d${home}` } : null;
      animate = { from: m.from, to: m.to, ms: 420, rook, onLand: () => ctx.sounds().play(m.captured ? 'capture' : 'move') };
    }
    const show = drill && drill.misses >= 2 && g.turn() === drill.side ? nextMove(g) : null;
    board.render({
      ...STILL, pieces, flipped: Boolean(drill) && drill.side === 'b', last: m ? { from: m.from, to: m.to } : null, check: king, animate,
      selected: drill ? drill.selected : null, targets: drill ? drill.targets : new Set(),
      arrows: show ? [{ from: show.from, to: show.to, rank: 0, color: '#22c55e' }] : [],
    });
    const note = notesFor(o.n);
    if (drill) {
      $('step-label').textContent = drill.done ? 'You know this one' : `You play ${drill.side === 'w' ? 'White' : 'Black'}`;
      $('detail-say').textContent = drill.say;
    } else if (step === 0) {
      $('step-label').textContent = `${total} move${total === 1 ? '' : 's'} to learn`;
      $('detail-say').textContent = note ? auName(note.plan) : 'Press play to watch the moves, or step through them.';
    } else {
      // The last move of a line with notes says what to look out for when you play it.
      const name = splitName(o.n)[1] || splitName(o.n)[0];
      const done = step === total;
      $('step-label').textContent = `${Math.ceil(step / 2)}${step % 2 ? '.' : '...'} ${m.san}${done && note ? `: the ${name}` : ''}`;
      $('detail-say').textContent = !done ? said : note ? auName(note.watch) : `${said} That is the ${name}.`;
    }
    // While you try it from memory, only the moves already played are shown.
    fillMoves($('detail-moves'), drill ? o.m.slice(0, step) : o.m, { active: step - 1, onTap: drill ? null : (i) => jump(i + 1) });
    document.querySelector('#detail .stepper').classList.toggle('off', Boolean(drill));
    $('step-prev').disabled = step === 0;
    $('step-next').disabled = step >= total;
    $('step-run').querySelector('use').setAttribute('href', lesson.running ? '#i-pause' : '#i-run');
    $('step-run').setAttribute('aria-label', lesson.running ? 'Pause' : 'Play the moves');
    $('detail-drill').textContent = drill ? (drill.done ? 'Once more' : 'Show me') : 'Try it yourself';
    $('detail-tick').hidden = !learned.has(keyOf(o));
  }

  function jump(step) {
    const next = Math.max(0, Math.min(lesson.opening.m.length, step));
    const forward = next === lesson.step + 1;
    lesson.step = next;
    disarm();
    board.settle();
    render(forward);
  }

  /** Plays the line move by move, slowly enough to read what each one does. */
  function run() {
    if (lesson.running) { stop(); render(); return; }
    if (lesson.step >= lesson.opening.m.length) { lesson.step = 0; board.settle(); }
    lesson.running = true;
    render();
    const tick = () => {
      if (!lesson.running) return;
      jump(lesson.step + 1);
      if (lesson.step >= lesson.opening.m.length) { lesson.running = false; render(); return; }
      lesson.timer = setTimeout(tick, 1900);
    };
    lesson.timer = setTimeout(tick, 350);
  }

  // ---------- Trying it from memory ----------

  const nextMove = (g) => g.moves({ verbose: true }).find((x) => x.san === lesson.opening.m[lesson.step]) || null;

  function startDrill() {
    if (lesson.drill && !lesson.drill.done) { lesson.drill = null; lesson.step = 0; stop(); board.settle(); render(); return; }
    stop();
    board.settle();
    lesson.step = 0;
    const s = side();
    lesson.drill = { side: s, misses: 0, selected: null, targets: new Set(), done: false, run: J() ? J().riser(Math.max(2, Math.ceil(lesson.opening.m.length / 2))) : null,
      say: s === 'w' ? 'You start. What is the first move?' : 'White moves first. Then it is your turn.' };
    render();
    if (s === 'b') reply();
  }

  /** The other side's move in the line. */
  function reply() {
    const { drill } = lesson;
    lesson.timer = setTimeout(() => {
      if (lesson.drill !== drill) return;
      const { san } = nextMove(at(lesson.step).g);
      lesson.step += 1;
      if (lesson.step >= lesson.opening.m.length) finish();
      else { drill.say = `${drill.side === 'w' ? 'Black' : 'White'} plays ${san}. Your move?`; render(true); }
    }, 650);
  }

  function pick(sq) {
    const { drill } = lesson;
    if (!drill || drill.done) return null;
    const { g } = at(lesson.step);
    const p = g.get(sq);
    if (g.turn() !== drill.side || !p || p.color !== drill.side) return null;
    drill.selected = sq;
    drill.targets = new Set(g.moves({ square: sq, verbose: true }).map((m) => m.to));
    render();
    return drill.targets;
  }

  function tapSquare(sq) {
    const { drill } = lesson;
    if (!drill || drill.done) return;
    if (drill.selected && drill.targets.has(sq)) { answer(drill.selected, sq, false); return; }
    if (drill.selected === sq || !pick(sq)) { drill.selected = null; drill.targets = new Set(); render(); }
  }

  function answer(from, to, dropped) {
    const { drill } = lesson;
    const want = nextMove(at(lesson.step).g);
    drill.selected = null;
    drill.targets = new Set();
    if (!want) return;
    const cell = document.querySelector(`#detail-board [data-sq="${to}"]`);
    if (want.from !== from || want.to !== to) {
      drill.misses += 1;
      drill.say = drill.misses === 1 ? `Not this line. Think about your ${NAME[want.piece]}${want.piece === 'p' ? 's' : ''}.` : `It is ${want.san}. Follow the green arrow.`;
      if (drill.run) drill.run.reset();
      if (J()) { J().shake($('detail-board'), 4, 220); J().sfx('ooh'); }
      ctx.haptics().tap('light');
      render();
      return;
    }
    drill.misses = 0;
    lesson.step += 1;
    ctx.haptics().tap('light');
    if (drill.run && cell) { const [x, y] = J().center(cell); drill.run.hit(x, y); }
    if (lesson.step >= lesson.opening.m.length) { finish(!dropped); return; }
    drill.say = 'That\'s it.';
    render(!dropped);
    reply();
  }

  function finish(slide = true) {
    const { drill, opening } = lesson;
    drill.done = true;
    drill.say = `That is the whole line. You played the ${splitName(opening.n)[1] || splitName(opening.n)[0]} from memory.`;
    learned.add(keyOf(opening));
    try { localStorage.setItem(LEARNED_KEY, JSON.stringify([...learned])); } catch { /* not saved this time */ }
    render(slide);
    if (J()) { J().sfx('level'); const [x, y] = J().center($('detail-tick').hidden ? $('detail-board') : $('detail-tick')); J().burst(x, y, { n: 26, kind: 'star' }); }
    ctx.haptics().tap('heavy');
  }

  /** Carry the line on as a real game against the computer (or a friend). Asks first when a game is running. */
  function playOn() {
    const { opening, step } = lesson;
    if (ctx.midGame() && !lesson.armed) {
      lesson.armed = true;
      $('detail-load').textContent = 'End your game for this?';
      $('detail-load').classList.add('armed');
      clearTimeout(lesson.timer);
      lesson.running = false;
      lesson.timer = setTimeout(disarm, 4000);
      return;
    }
    const s = side();
    stop();
    lesson.drill = null;
    ctx.loadLine(opening.m.slice(0, step || opening.m.length), s);
  }

  function bind() {
    $('opening-search').addEventListener('input', (e) => { query = e.target.value; shown = PAGE; renderList(); });
    $('opening-search').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });
    $('search-clear').addEventListener('click', () => search(''));
    $('opening-list').addEventListener('click', (e) => {
      const hit = e.target.closest('[data-index]');
      if (hit) open(Number(hit.dataset.index));
    });
    $('opening-more').addEventListener('click', () => { shown += PAGE; renderList(); });
    $('detail-back').addEventListener('click', back);
    $('step-prev').addEventListener('click', () => { stop(); jump(lesson.step - 1); });
    $('step-next').addEventListener('click', () => { stop(); jump(lesson.step + 1); });
    $('step-run').addEventListener('click', run);
    $('detail-drill').addEventListener('click', startDrill);
    $('detail-load').addEventListener('click', playOn);
  }

  return {
    bind,
    open,
    front,
    back,
    /** Coming to Learn from another screen: whatever lesson was left open wasn't picked just now. */
    arrive() { if (lesson.opening) lesson.from = 'tab'; },
    fromList: () => Boolean(lesson.opening) && lesson.from === 'list',
    trying: () => Boolean(lesson.drill) && !lesson.drill.done,
    show() { if (lesson.opening) render(); else { front(); renderList(); } },
    hide() { stop(); },
    /** The little boards carry the theme's colours: draw them again after a change. */
    repaint() { document.querySelectorAll('#fam canvas').forEach((cv) => { delete cv.dataset.done; }); },
    learnedCount: () => learned.size,
  };
}
