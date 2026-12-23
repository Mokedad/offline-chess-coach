import { Chess } from '../lib/chess.js';
import { CoachEngine, formatScore } from './engine.js';
import { BoardView } from './board.js';
import { analyseThreats, positionMotifs, pieceMap } from './analysis.js';
import { openingContext, normaliseHistory } from './openings.js';
import { notesFor } from './opening-notes.js';
import { MONETIZATION } from './monetization-config.js';
import { createMonetization, whenDeviceReady } from './monetization.js';
import { capturedPieces, recordCoachMove } from './game-extras.js';
import { createSounds } from './sound.js';
import { createHaptics } from './haptics.js';
import { createMusic } from './music.js';
import { STATS_KEY, parseStats, outcomeFor, addGame, addAccuracy, statLine } from './stats.js';
import { NAME, GRADES, dangers, prizes, explainMove, isRisky, lookAt } from './coach.js';
import { judge } from './judge.js';
import { drawMini } from './mini-board.js';
import { LEVELS, renderClimb } from './levels.js';
import { $, make, openModal, closeModal, icon, auName, splitName, fillMoves, STILL } from './ui.js';
import { createReview } from './review.js';
import { createLearn, openingOfTheDay } from './learn.js';
import { createFit } from './fit.js';
import { createPageSwipe } from './page-swipe.js';

const ANALYSIS = { lines: 3, depth: 64, movetime: 2000 };
const LINE_PLIES = 6;
const STORE_KEY = 'offline-chess-coach:v1';

// hints: 'always' shows the top 3 moves every turn; 'tap' keeps them hidden until you tap Hint.
const defaults = {
  mode: '1p', humanColor: 'w', level: 'normal', showEnemy: false, coach: true, marks: true,
  hints: 'always', sound: true, haptics: true, theme: 'system', music: true,
};
const VIEW_TITLES = { home: 'Chess Coach', play: 'Chess Coach', openings: 'Learn', settings: 'Settings' };

const state = {
  settings: { ...defaults },
  game: new Chess(),
  flipped: false,
  selected: null,
  targets: new Set(),
  riskyTargets: new Set(),
  lastMove: null,
  candidates: [],
  candidateIdx: null,
  thinking: false,
  token: 0,
  pendingPromotion: null,
  openings: [],
  resigned: null, // colour that resigned, or null
  agreed: false, // a draw both sides agreed to
  resignArmed: false, // first tap on Resign asks for a second tap
  drawArmed: false,
  hintShown: false,
  records: [], // the coach's grade for each of your moves (js/judge.js)
  coachRecords: [], // { ply, rank } for each of your moves, for the stats
  recorded: false, // this game's result is already in the stats
  scored: false, // and its accuracy too
  practice: null, // { back } while trying a position from a finished game again
  review: null, // { ply } while looking back over a game
  ended: false, // the result is showing under the board
  stats: parseStats(null),
  view: 'home',
};

let board;
let homeBoard;
let engine;
let money;
let music;
let sounds;
let haptics;
let review;
let learn;
let pageSwipe;
let introGone = false;

// ---------- Persistence ----------

function save() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({
      settings: state.settings,
      history: state.game.history(),
      resigned: state.resigned,
      agreed: state.agreed,
      recorded: state.recorded,
      scored: state.scored,
      records: state.records,
      practice: state.practice,
    }));
  } catch (err) {
    console.warn('[Save] could not write localStorage', err);
  }
}

function loadSaved() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function gameFromHistory(sanList) {
  const game = new Chess();
  for (const san of sanList) if (!game.move(san)) break;
  return game;
}

function saveStats() {
  try {
    localStorage.setItem(STATS_KEY, JSON.stringify(state.stats));
  } catch (err) {
    console.warn('[Stats] could not write localStorage', err);
  }
}

// ---------- The rules of this app ----------

const humanColor = () => state.settings.humanColor;
const solo = () => state.settings.mode === '1p';
const isHumanTurn = () => !solo() || state.game.turn() === humanColor();
const plies = () => state.game.history().length;
const uciOf = (m) => m.from + m.to + (m.promotion || '');

/** Over by the rules, because a player resigned, or because both agreed to a draw. */
const gameOver = () => state.game.isGameOver() || Boolean(state.resigned) || state.agreed;
/** A real game that would be lost by starting another one. */
const midGame = () => !gameOver() && !state.practice && plies() > (solo() && humanColor() === 'b' ? 1 : 0);
/** Undo never goes back past the start of a practice position, or past the computer's first move. */
const canUndo = () => {
  const n = plies() - (state.practice ? state.practice.start : 0);
  return Boolean(state.resigned || state.agreed) || n > (solo() && firstToMove() !== humanColor() ? 1 : 0);
};
const firstToMove = () => (state.practice && state.practice.start % 2 ? 'b' : 'w');

function allowedToMove() {
  return !state.thinking && !state.pendingPromotion && !state.review && !gameOver() && isHumanTurn();
}

function clearSelection() {
  state.selected = null;
  state.targets = new Set();
  state.riskyTargets = new Set();
}

function prevOf(ply = plies()) {
  const m = state.game.history({ verbose: true })[ply - 1];
  return m ? { to: m.to, captured: m.captured } : null;
}

/** The result in words. tone: win, draw or loss for the player (a win for either side between friends). */
function result() {
  const { game } = state;
  const n = Math.ceil(plies() / 2);
  const inMoves = `in ${n} move${n === 1 ? '' : 's'}`;
  const loser = state.resigned || (game.isCheckmate() ? game.turn() : null);
  if (loser) {
    const how = state.resigned ? `${loser === 'w' ? 'White' : 'Black'} resigned` : `Checkmate ${inMoves}`;
    if (!solo()) return { tone: 'win', title: `${loser === 'w' ? 'Black' : 'White'} wins`, sub: how };
    const against = LEVELS[state.settings.level].label;
    if (loser !== humanColor()) return { tone: 'win', title: 'You won!', sub: `${how} against ${against}` };
    return { tone: 'loss', title: 'Good fight', sub: state.resigned ? `You resigned against ${against}` : `${against} got you ${inMoves}` };
  }
  let why = 'Fifty moves without a capture or a pawn move';
  if (state.agreed) why = solo() ? 'The computer agreed to a draw' : 'You both agreed';
  else if (game.isStalemate()) why = `Stalemate: ${game.turn() === 'w' ? 'White' : 'Black'} has no legal move`;
  else if (game.isInsufficientMaterial()) why = 'Not enough pieces left to checkmate';
  else if (game.isThreefoldRepetition()) why = 'The same position came up three times';
  return { tone: 'draw', title: 'A draw', sub: why };
}

/** Counts a finished game against the computer once: win, loss or draw for the player. */
function recordResult() {
  if (state.recorded || state.practice || !gameOver() || !solo() || plies() === 0) return;
  const outcome = outcomeFor({ human: humanColor(), resigned: state.resigned, mated: state.game.isCheckmate() ? state.game.turn() : null });
  state.stats = addGame(state.stats, outcome, state.coachRecords, state.settings.level);
  state.recorded = true;
  saveStats();
  save();
}

// ---------- Game flow ----------

/** New game from the buttons: counts the finished game and may show one ad first (iOS app only, if enabled). */
async function startNewGame() {
  if (money && !state.practice && (gameOver() || plies() >= 10)) money.noteGameFinished();
  if (money) await money.beforeNewGame();
  newGame();
}

function setPosition(game, extra = {}) {
  clearTimeout(endTimer);
  board.settle();
  Object.assign(state, {
    game, resigned: null, agreed: false, recorded: false, scored: false, records: [], coachRecords: [], practice: null, review: null, ended: false,
    pendingPromotion: null, candidateIdx: null, animate: null, ...extra,
  });
  if (coachRun) coachRun.reset();
  markLast();
  clearSelection();
  save();
  refresh();
}

const newGame = () => setPosition(new Chess());

function markLast() {
  const last = state.game.history({ verbose: true }).pop();
  state.lastMove = last ? { from: last.from, to: last.to } : null;
}

/** Central update: stop stale engine work, refresh the coach, start the next engine task. */
function refresh() {
  const { game, settings } = state;
  const token = ++state.token;
  if (engine) engine.cancelAll();
  Object.assign(state, { candidates: [], candidateIdx: null, analysis: null, thinking: false, hintShown: false, resignArmed: false, drawArmed: false });

  // The board never turns during a game. Against the computer your side sits at the bottom;
  // two players sit face to face, White at the bottom and Black at the top.
  state.flipped = settings.mode !== '2p' && humanColor() === 'b';

  if (gameOver()) {
    recordResult();
    render();
    // Let the last move finish its slide before the result comes up.
    const wait = state.lastMove ? board.landsIn(state.lastMove.to) : 0;
    clearTimeout(endTimer);
    if (state.ended) showEnd(false);
    else endTimer = setTimeout(() => { if (token === state.token) showEnd(true); }, wait ? wait + 350 : 0);
    return;
  }
  state.ended = false;
  render();
  if (solo() && game.turn() !== humanColor()) playEngineMove(token);
  else if (settings.coach && engine && (solo() || state.hintShown)) analyse(token);
}
let endTimer = null;

/** The game is over: the king falls, and the result takes the coach's place under the board. */
function showEnd(fresh) {
  state.ended = true;
  render();
  if (state.scored || !solo()) { if (!solo() || review.missing().length) review.fill(); }
  else if (review.missing().length) review.fill();
  else graded(review.accuracy());
  if (!fresh) return;
  const { tone } = result();
  if (haptics) haptics.tap('heavy');
  if (tone === 'win') {
    if (J() && state.view === 'play') { J().confetti(); J().sfx('win'); } else sounds.play('end');
  } else sounds.play(tone === 'draw' ? 'end' : 'lose');
}

/** Every one of your moves is graded: keep the game's accuracy with the stats, once. */
function graded(accuracy) {
  if (solo() && !state.practice && !state.scored && accuracy !== null && state.records.length >= 5) {
    state.stats = addAccuracy(state.stats, accuracy);
    state.scored = true;
    saveStats();
  }
  save();
}

async function playEngineMove(token) {
  state.thinking = true;
  render();
  // Pause after the player's move so the opponent doesn't reply instantly.
  await new Promise((resolve) => setTimeout(resolve, 1000));
  if (token !== state.token) return;
  const level = LEVELS[state.settings.level];
  let uci = null;
  if (!engine || engine.failed || (level.blunder && Math.random() < level.blunder)) {
    const legal = state.game.moves({ verbose: true });
    uci = uciOf(legal[Math.floor(Math.random() * legal.length)]);
  } else {
    const found = await engine.run({ fen: state.game.fen(), depth: level.depth, movetime: level.movetime || 0, multipv: 1, skill: level.skill });
    if (token !== state.token) return;
    uci = found && found.bestmove;
  }
  if (!uci || uci === '(none)') {
    state.thinking = false;
    render();
    return;
  }
  // Never take a piece that is still on its way: let it land first.
  const wait = board.landsIn(uci.slice(2, 4));
  if (wait) await new Promise((resolve) => setTimeout(resolve, wait + 60));
  if (token !== state.token) return;
  state.thinking = false;
  const move = state.game.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  if (move) {
    state.lastMove = { from: move.from, to: move.to };
    save();
    state.animate = slideFor(move, 2000, () => landed(move));
  }
  refresh();
}

/** What the board needs to slide a move: the piece it takes and, when castling, the rook. */
function slideFor(move, ms, onLand) {
  const home = move.color === 'w' ? '1' : '8';
  const foe = move.color === 'w' ? 'b' : 'w';
  let victim = null;
  if (move.captured) victim = { sq: move.flags.includes('e') ? move.to[0] + move.from[1] : move.to, piece: { type: move.captured, color: foe } };
  let rook = null;
  if (move.flags.includes('k')) rook = { from: `h${home}`, to: `f${home}` };
  else if (move.flags.includes('q')) rook = { from: `a${home}`, to: `d${home}` };
  return { from: move.from, to: move.to, ms, victim, rook, onLand };
}

async function analyse(token) {
  const fen = state.game.fen();
  const found = await engine.run({ fen, depth: ANALYSIS.depth, movetime: ANALYSIS.movetime, multipv: ANALYSIS.lines, skill: 20 });
  if (token !== state.token || !found) return;
  state.analysis = found.lines;
  state.candidates = buildCandidates(fen, found.lines);
  render();
}

/** First few plies of the engine's best line, as SAN, e.g. ["e4","e5","Nf3"]. */
function lineToSan(fen, pv) {
  const probe = new Chess(fen);
  const out = [];
  for (const uci of pv.slice(0, LINE_PLIES)) {
    const move = probe.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    if (!move) break;
    out.push(move.san);
  }
  return out;
}

function buildCandidates(fen, lines) {
  const books = new Map(book().next.map((item) => [normaliseHistory([item.san])[0], item.name]));
  const probe = new Chess(fen);
  return lines.filter((line) => line.uci).map((line, i) => {
    const { uci } = line;
    const told = explainMove(fen, uci, prevOf());
    const name = books.get(normaliseHistory([told.san])[0]);
    return {
      rank: i,
      uci,
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci[4],
      type: probe.get(uci.slice(0, 2)).type,
      san: told.san,
      short: told.short,
      long: told.long,
      book: name ? splitName(name)[0] : '',
      mate: line.mate,
      line: lineToSan(fen, line.pv || [uci]),
      score: formatScore(line),
    };
  });
}

function playMove(from, to, promotion, { dropped = false } = {}) {
  const piece = state.game.get(from);
  if (piece && piece.type === 'p' && (to[1] === '8' || to[1] === '1') && !promotion) {
    state.pendingPromotion = { from, to, dropped };
    render();
    return;
  }
  const fen = state.game.fen();
  const ply = plies();
  const prev = prevOf();
  const lines = state.analysis;
  const rankKnown = state.candidates.length > 0;
  const move = state.game.move({ from, to, promotion });
  if (!move) return;
  const uci = uciOf(move);
  const rank = state.candidates.findIndex((c) => c.uci === uci);
  if (solo()) state.coachRecords = recordCoachMove(state.coachRecords, ply, state.candidates, uci);
  state.records = state.records.filter((r) => r.ply < ply);
  state.lastMove = { from: move.from, to: move.to };
  clearSelection();
  if (haptics) haptics.tap('light');
  let land;
  const down = new Promise((resolve) => { land = resolve; });
  state.animate = slideFor(move, dropped ? 0 : 2000, () => { landed(move); land(); });
  save();
  refresh();
  if (solo() && state.settings.coach) coachMove({ fen, uci, ply, lines, prev, move, rank: rankKnown ? rank : null, down });
}

/** Grade the move you just played while the computer pauses, then say so once the piece has landed. */
async function coachMove({ fen, uci, ply, lines, prev, move, rank, down }) {
  if (!engine || engine.failed) return;
  const inLines = lines && lines.some((l) => l.uci === uci);
  if (engine.inline && !inLines) return; // a slow phone: this one is graded after the game
  const { game } = state;
  const rec = await judge(engine, { fen, uci, ply, lines, prev, ms: 420 });
  if (!rec || state.game !== game || plies() <= ply || uciOf(state.game.history({ verbose: true })[ply]) !== uci) return;
  state.records = [...state.records.filter((r) => r.ply !== ply), rec].sort((a, b) => a.ply - b.ply);
  save();
  if (state.view === 'play' && !state.review) render();
  await down;
  if (state.game === game && plies() > ply) praise(move, rec, rank);
}

function handleCandidateTap(index) {
  if (!allowedToMove()) return;
  const c = state.candidates[index];
  if (state.candidateIdx === index && c) {
    playMove(c.from, c.to, c.promotion);
    return;
  }
  clearSelection();
  state.candidateIdx = index;
  render();
}

/** The squares a piece may go to, or null when it isn't yours to move. */
function pick(sq) {
  if (!allowedToMove()) return null;
  const piece = state.game.get(sq);
  if (!piece || piece.color !== state.game.turn()) return null;
  const moves = state.game.moves({ square: sq, verbose: true });
  const fen = state.game.fen();
  state.candidateIdx = null;
  state.selected = sq;
  state.targets = new Set(moves.map((m) => m.to));
  state.riskyTargets = new Set(state.settings.coach && state.settings.marks ? moves.filter((m) => isRisky(fen, uciOf(m))).map((m) => m.to) : []);
  render();
  return state.targets;
}

function handleSquareTap(sq) {
  if (state.review) return;
  if (!allowedToMove()) return;
  if (state.selected && state.targets.has(sq)) {
    playMove(state.selected, sq);
    return;
  }
  const again = state.selected === sq;
  if (again || !pick(sq)) {
    state.candidateIdx = null;
    clearSelection();
    render();
  }
}

function undo() {
  if (!canUndo()) return;
  if (state.thinking) {
    state.token++;
    engine.cancelAll();
    state.thinking = false;
  }
  board.settle();
  state.ended = false;
  if (state.resigned || state.agreed) {
    state.resigned = null;
    state.agreed = false;
  } else {
    state.game.undo();
    if (solo() && state.game.turn() !== humanColor()) state.game.undo();
  }
  state.records = state.records.filter((r) => r.ply < plies());
  state.coachRecords = state.coachRecords.filter((r) => r.ply < plies());
  markLast();
  clearSelection();
  save();
  refresh();
}

/** An opening from Learn, carried on as a game. side: the colour the player takes against the computer. */
function loadLine(sanList, side) {
  if (solo() && side) state.settings.humanColor = side;
  showView('play');
  setPosition(gameFromHistory(sanList));
}

/** Another go from a position in a finished game. The finished game waits underneath and nothing counts. */
function practiseFrom(ply, backTo) {
  const history = state.game.history();
  const back = state.practice ? state.practice.back : {
    history, records: state.records, resigned: state.resigned, agreed: state.agreed, recorded: state.recorded, scored: state.scored, ply: backTo,
  };
  setPosition(gameFromHistory(history.slice(0, ply)), { practice: { start: ply, back }, recorded: true, scored: true });
}

/** From practice back to the finished game, where you left off looking. */
function backToReview() {
  const { back } = state.practice;
  setPosition(gameFromHistory(back.history), {
    records: back.records, resigned: back.resigned, agreed: back.agreed, recorded: back.recorded, scored: back.scored, ended: true,
  });
  review.open(back.ply);
}

// ---------- Rendering ----------

const cache = { look: { fen: '' }, book: { key: null } };

/** What each side could win right now, worked out once per position. */
function looks(side) {
  const fen = state.game.fen();
  if (cache.look.fen !== fen || cache.look.side !== side) cache.look = { fen, side, danger: dangers(fen, side), prize: prizes(fen, side) };
  return cache.look;
}

function book() {
  const history = state.game.history();
  const key = `${state.openings.length}:${history.join(' ')}`;
  if (cache.book.key !== key) cache.book = { key, ...openingContext(state.openings, history) };
  return cache.book;
}

const fit = createFit($('play-view'));

const findKing = (pieces, color) => { for (const [sq, p] of pieces) if (p.type === 'k' && p.color === color) return sq; return null; };

/** Are the coach's three moves on show? In a two-player game only when somebody asks. */
const movesOpen = () => state.settings.coach && (state.hintShown || (solo() && state.settings.hints !== 'tap'));

function render() {
  const { game, settings } = state;
  const animate = state.animate;
  state.animate = null;
  if (state.review) {
    const pose = review.boardState();
    board.render({ ...pose, animate });
  } else {
    const pieces = pieceMap(game);
    const turn = game.turn();
    const side = solo() ? humanColor() : turn;
    const live = !gameOver();
    const marks = live && settings.coach && settings.marks ? looks(side) : { danger: [], prize: [] };
    const arrows = live && movesOpen() && isHumanTurn() && !state.thinking ? state.candidates : [];
    board.render({
      animate,
      pieces,
      flipped: state.flipped,
      faceToFace: !solo(),
      selected: state.selected,
      targets: state.targets,
      riskyTargets: state.riskyTargets,
      last: state.lastMove,
      check: game.isCheck() ? findKing(pieces, turn) : null,
      fallen: state.ended ? (state.resigned || (game.isCheckmate() ? turn : null)) && findKing(pieces, state.resigned || turn) : null,
      threatened: marks.danger,
      capturable: marks.prize,
      enemyControlled: live && settings.showEnemy ? analyseThreats(pieces, side).enemyControlled : new Set(),
      showEnemy: live && settings.coach && settings.showEnemy,
      arrows: arrows.map((c) => ({ from: c.from, to: c.to, rank: c.rank })),
      selectedArrow: state.candidateIdx,
    });
  }
  $('live-panel').hidden = state.ended;
  $('end-panel').hidden = !state.ended || Boolean(state.review);
  $('review-panel').hidden = !state.review;
  $('play-view').classList.toggle('over', state.ended);
  renderHeader();
  renderStrips();
  renderPromotion();
  $('engine-error').hidden = !(engine && engine.failed);
  if (state.review) review.renderReview();
  else if (state.ended) review.renderEnd();
  else {
    renderCoach();
    renderCandidates();
    renderActions();
  }
  fit();
  if (!$('notes').hidden) renderNotes();
  if (state.view === 'home') renderHome();
}

/** The opening being played sits in the bar: its family on top, the line under it. */
function renderHeader() {
  const playing = state.view === 'play';
  const current = playing ? book().current : null;
  const [family, line] = current ? splitName(current.name) : [VIEW_TITLES[state.view], ''];
  $('view-title').textContent = family;
  let sub = '';
  if (playing) {
    if (state.review) sub = 'Looking back';
    else if (state.practice) sub = 'Practice: this one doesn\'t count';
    else sub = line || (plies() ? '' : solo() ? `You play ${humanColor() === 'w' ? 'White' : 'Black'}` : 'Two players');
  }
  $('opening-name').hidden = !sub;
  $('opening-name').textContent = sub;
}

function statusText() {
  if (gameOver()) { const r = result(); return `${r.title}. ${r.sub}.`; }
  const side = state.game.turn() === 'w' ? 'White' : 'Black';
  let text = `${side} to move${state.game.isCheck() ? ', in check' : ''}`;
  if (solo()) text += state.thinking ? '. The computer is thinking.' : isHumanTurn() ? '. Your move.' : '.';
  return text;
}

/** Who is on each side of the board, whose turn it is, and what they have taken. */
function renderStrips() {
  $('play-view').classList.toggle('face-to-face', !solo() && !state.review && !state.ended);
  const history = state.game.history({ verbose: true });
  const cap = capturedPieces(state.review ? history.slice(0, state.review.ply) : history);
  const bottom = state.flipped ? 'b' : 'w';
  const over = gameOver() || Boolean(state.review);
  const turn = state.game.turn();
  const status = statusText();
  if ($('status').textContent !== status) $('status').textContent = status;
  for (const [end, side] of [['top', bottom === 'w' ? 'b' : 'w'], ['bottom', bottom]]) {
    const strip = $(`strip-${end}`);
    const mine = !solo() || side === humanColor();
    $(`player-${end}`).textContent = !solo() ? (side === 'w' ? 'White' : 'Black') : mine ? 'You' : LEVELS[state.settings.level].label;
    const on = !over && turn === side;
    strip.classList.toggle('to-move', on);
    strip.classList.toggle('thinking', on && state.thinking);
    strip.classList.toggle('in-check', on && state.game.isCheck());
    $(`note-${end}`).textContent = !on ? '' : state.game.isCheck() ? 'Check' : state.thinking ? 'Thinking' : mine ? 'Your move' : '';
    fillCaptured($(`captured-${end}`), cap[side], side === 'w' ? 'b' : 'w', cap.lead.color === side ? cap.lead.points : 0);
  }
}

function fillCaptured(el, types, color, lead) {
  const key = `${color}${types.join('')}${lead}`;
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  el.replaceChildren(...types.map((type, i) => {
    const box = make('span', `cap${types[i - 1] === type ? ' same' : ''}`);
    const img = make('img');
    img.alt = '';
    img.draggable = false;
    img.src = `./pieces/${color}${type.toUpperCase()}.png`;
    box.append(img);
    return box;
  }));
  if (lead > 0) el.append(make('span', 'lead', `+${lead}`));
}

/** One tip for the position on the board, worked out from the engine's moves when they are ready. */
function tip() {
  const { danger, prize } = looks(state.game.turn());
  const { current } = book();
  const note = current && notesFor(current.name);
  return lookAt(state.game, {
    candidates: state.candidates, showMoves: movesOpen(), danger, prize,
    openingPlan: note ? auName(note.plan) : '', openingName: current ? splitName(current.name)[0] : '',
  });
}

/** The coach's line: how your last move went on top, and the one thing to look at now under it. */
function renderCoach() {
  const last = $('coach-last');
  const now = $('coach-now');
  const say = (a, tone, b) => {
    last.textContent = a;
    last.className = `coach-last ${tone}`;
    now.textContent = b;
  };
  const { game } = state;
  const history = game.history({ verbose: true });
  const picked = state.candidateIdx === null ? null : state.candidates[state.candidateIdx];
  const rec = solo() && state.settings.coach ? state.records.filter((r) => r.ply >= history.length - 2).pop() : null;
  const graded = rec ? `${GRADES[rec.grade].label}: ${rec.san}` : '';
  const moved = history[history.length - 1];
  const line = $('coach-line');
  line.classList.toggle('quiet', !state.settings.coach);
  if (picked) {
    say(`${['First', 'Second', 'Third'][picked.rank]} choice: ${picked.san}`, '', `${picked.long}${picked.book ? ` It is the ${auName(picked.book)}.` : ''} Tap again to play it.`);
  } else if (gameOver()) {
    const r = result();
    say(r.title, '', `${r.sub}.`);
  } else if (!solo()) {
    const who = game.turn() === 'w' ? 'White' : 'Black';
    say(moved ? `${moved.color === 'w' ? 'White' : 'Black'} played ${moved.san}` : 'Two players, one phone', '',
      state.hintShown && state.settings.coach ? tip() : `${who} to move.${game.isCheck() ? ' The king is in check.' : state.settings.coach ? ' Tap Hint if you want the coach.' : ''}`);
  } else if (!state.settings.coach) {
    say(moved && moved.color !== humanColor() ? `The computer played ${moved.san}` : '', '', state.thinking ? 'The computer is thinking.' : game.isCheck() ? 'You are in check.' : 'Your move.');
  } else if (!isHumanTurn()) {
    if (rec) say(graded, GRADES[rec.grade].tone, rec.text);
    else say('', '', moved ? 'Let me look at that move.' : 'The computer starts this one.');
  } else {
    const rough = rec && (rec.grade === 'slip' || rec.grade === 'blunder');
    say(rec ? (rough ? `${GRADES[rec.grade].label}: ${rec.text}` : graded) : '', rec ? GRADES[rec.grade].tone : '', tip());
  }
  last.hidden = !last.textContent;
}

const CARD_COLORS = ['#22a45a', '#14b8c4', '#f5b301'];

/** The coach's three moves; the moves so far take their place when they are hidden. */
function renderCandidates() {
  const box = $('candidates');
  const row = $('moves-row');
  const open = movesOpen();
  box.hidden = !open;
  row.hidden = open;
  if (!open) {
    const sans = state.game.history();
    fillMoves(row, sans, { grades: gradesByPly() });
    if (!sans.length) row.append(make('p', 'muted small', solo() ? 'Your moves will show here.' : 'White starts. Your moves will show here.'));
    box.replaceChildren();
    return;
  }
  const ready = isHumanTurn() && !state.thinking && state.candidates.length > 0;
  const key = ready ? state.candidates.map((c) => c.uci + c.score).join() + state.game.fen() : 'wait';
  if (box.dataset.key !== key) {
    box.dataset.key = key;
    box.replaceChildren(...(ready ? state.candidates.map(card) : [0, 1, 2].map((i) => {
      const ghost = make('div', 'card ghost');
      ghost.style.setProperty('--c', CARD_COLORS[i]);
      ghost.append(make('span', 'badge', String(i + 1)), make('span', 'ghost-a'), make('span', 'ghost-b'));
      return ghost;
    })));
  }
  [...box.children].forEach((n, i) => {
    n.classList.toggle('active', ready && state.candidateIdx === i);
    n.classList.toggle('dim', ready && state.candidateIdx !== null && state.candidateIdx !== i);
  });
}

function card(c, i) {
  const b = make('button', 'card');
  b.style.setProperty('--c', CARD_COLORS[i]);
  b.dataset.candidate = String(i);
  // Stop the browser focusing the card on press, which can scroll the page under the finger.
  b.addEventListener('pointerdown', (e) => e.preventDefault());
  b.setAttribute('aria-label', `${['First', 'Second', 'Third'][i]} choice, ${c.san}. ${c.long}`);
  const img = make('img', 'card-pc');
  img.alt = '';
  img.src = `pieces/${state.game.turn()}${c.type.toUpperCase()}.png`;
  b.append(make('span', 'badge', String(i + 1)), img, make('span', 'san', c.san), make('span', 'score', c.score), make('span', 'why', c.short));
  return b;
}

const gradesByPly = () => new Map(state.records.map((r) => [r.ply, r.grade]));

function renderPromotion() {
  const modal = $('promotion');
  modal.hidden = !state.pendingPromotion;
  if (modal.hidden) return;
  // In a two-player game Black sits at the top, so Black's choice turns to face them.
  const turn = state.game.turn();
  modal.classList.toggle('face-to-face', !solo() && turn === 'b');
  for (const btn of modal.querySelectorAll('[data-promote]')) btn.querySelector('img').src = `pieces/${turn}${btn.dataset.promote.toUpperCase()}.png`;
}

/** The buttons follow the game: Hint when there is something to show, Look back while practising. */
function renderActions() {
  const { settings } = state;
  $('undo-btn').disabled = !canUndo();
  const hint = $('hint-btn');
  hint.hidden = !settings.coach || (solo() && settings.hints !== 'tap');
  hint.disabled = !allowedToMove() || state.hintShown;
  $('new-label').textContent = state.practice ? 'Back' : 'New';
  $('new-icon').setAttribute('href', state.practice ? '#i-back' : '#i-plus');
  $('new-btn').setAttribute('aria-label', state.practice ? 'Back to your finished game' : 'New game');
  const resignBtn = $('resign-btn');
  resignBtn.disabled = gameOver() || plies() === 0;
  resignBtn.classList.toggle('armed', state.resignArmed);
  $('resign-label').textContent = state.resignArmed ? 'Tap again to resign' : 'Resign';
  const drawBtn = $('draw-btn');
  drawBtn.disabled = gameOver() || plies() < 2 || !isHumanTurn();
  drawBtn.classList.toggle('armed', state.drawArmed);
  $('draw-label').textContent = state.drawArmed ? (solo() ? 'Tap again for a draw' : 'Tap if you both agree') : 'Offer a draw';
}

function showHint() {
  if (!allowedToMove()) return;
  state.hintShown = true;
  render();
  // Between friends the coach only thinks when asked.
  if (!solo() && engine && !state.analysis) analyse(state.token);
}

// ---------- Resign and draw ----------

let armTimer = null;
function arm(which) {
  state.resignArmed = which === 'resign';
  state.drawArmed = which === 'draw';
  renderActions();
  clearTimeout(armTimer);
  if (which) armTimer = setTimeout(() => arm(null), 4000);
}

function moreNote(text) {
  $('more-note').textContent = text;
  $('more-note').hidden = !text;
}

/** Ends the game by a player's choice: the result comes up at once. */
function endByChoice(change) {
  clearTimeout(armTimer);
  closeModal('more');
  Object.assign(state, { resignArmed: false, drawArmed: false }, change);
  clearSelection();
  save();
  refresh();
}

/** First tap arms the button; a second tap within a few seconds resigns. */
function resign() {
  if (gameOver() || plies() === 0) return;
  if (!state.resignArmed) { arm('resign'); return; }
  // Against the computer you resign; with a friend, the side to move resigns.
  endByChoice({ resigned: solo() ? humanColor() : state.game.turn() });
}

/** Friends agree with a second tap. The computer says yes when the game is level or going your way. */
async function offerDraw() {
  if (gameOver() || !isHumanTurn()) return;
  if (state.drawArmed) { endByChoice({ agreed: true }); return; }
  if (!solo()) { arm('draw'); return; }
  if (plies() < 30) { moreNote('Too early for a draw. Ask again after move 15.'); return; }
  let line = state.analysis && state.analysis[0];
  if (!line && engine) {
    moreNote('The computer is thinking about it.');
    const token = state.token;
    const found = await engine.run({ fen: state.game.fen(), depth: 64, movetime: 500, multipv: 1, skill: 20 });
    if (token !== state.token || !found) return;
    [line] = found.lines;
  }
  const mine = !line ? 0 : line.mate !== undefined ? (line.mate > 0 ? 9999 : -9999) : line.cp;
  if (mine < -60) { moreNote('The computer likes its position and plays on.'); return; }
  if (mine > 200) { moreNote('You are well ahead here. The computer would say yes.'); arm('draw'); return; }
  endByChoice({ agreed: true });
}

// ---------- Coach notes ----------

function renderNotes() {
  const { game } = state;
  const now = $('now-list');
  const side = solo() ? humanColor() : game.turn();
  const rows = [];
  const add = (src, text, tone) => {
    const n = make('div', `now ${tone}`);
    const img = make('img');
    img.src = src;
    img.alt = '';
    n.append(img, make('p', '', text));
    rows.push(n);
  };
  if (!gameOver()) {
    const { danger, prize } = looks(side);
    const foe = side === 'w' ? 'b' : 'w';
    const your = solo() ? 'Your' : side === 'w' ? 'White\'s' : 'Black\'s';
    danger.slice(0, 3).forEach((d) => add(`pieces/${side}${d.type.toUpperCase()}.png`, `${your} ${NAME[d.type]} on ${d.sq} can be taken${d.kind === 'hanging' ? ' for free' : ' at a loss'}.`, 'bad'));
    prize.slice(0, 3).forEach((d) => add(`pieces/${foe}${d.type.toUpperCase()}.png`, `The ${NAME[d.type]} on ${d.sq} can be won.`, 'good'));
    if (!danger.length) add(`pieces/${side}K.png`, `Nothing of ${solo() ? 'yours' : side === 'w' ? 'White\'s' : 'Black\'s'} can be won right now.`, 'plain');
  } else add('pieces/wK.png', statusText(), 'plain');
  now.replaceChildren(...rows);

  const c = state.candidates[state.candidateIdx ?? 0];
  const showLine = Boolean(c && c.line.length > 1 && movesOpen() && isHumanTurn());
  $('line-note').hidden = !showLine;
  if (showLine) {
    const start = plies();
    $('line-full').textContent = c.line.map((san, i) => `${(start + i) % 2 === 0 ? `${(start + i) / 2 + 1}. ` : i === 0 ? `${Math.floor(start / 2) + 1}... ` : ''}${san}`).join(' ');
    const after = new Chess(game.fen());
    c.line.forEach((san) => after.move(san));
    const last = after.history({ verbose: true }).pop();
    drawMini($('line-board'), pieceMap(after), { flipped: state.flipped, last: { from: last.from, to: last.to }, size: 110 });
  }

  const sans = game.history();
  $('mine-note').hidden = sans.length === 0;
  fillMoves($('mine-list'), sans, {
    grades: gradesByPly(),
    onTap: (ply) => {
      const r = state.records.find((x) => x.ply === ply);
      const verbose = game.history({ verbose: true });
      const m = verbose[ply];
      const p = verbose[ply - 1];
      $('mine-say').textContent = `${m.san}: ${r ? `${GRADES[r.grade].label.toLowerCase()}. ${r.text}` : explainMove(m.before, uciOf(m), p ? { to: p.to, captured: p.captured } : null).long}`;
    },
  });
  $('mine-say').textContent = 'Tap a move to see what it did.';

  const { current, next } = book();
  const note = current && notesFor(current.name);
  $('notes-opening').textContent = current ? auName(current.name) : sans.length ? 'Not a named opening' : 'The starting position';
  $('opening-plan').textContent = note ? auName(note.plan) : '';
  $('book-label').hidden = !next.length || !allowedToMove();
  $('book-next').replaceChildren(...(allowedToMove() ? next : []).map((item) => {
    const btn = make('button', 'chip');
    btn.dataset.bookSan = item.san;
    btn.append(make('b', '', item.san), ` ${splitName(item.name)[0]}`);
    return btn;
  }));
  const motifs = positionMotifs(pieceMap(game)).slice(0, 8);
  $('motifs').replaceChildren(...(motifs.length ? motifs : ['Nothing special in the pawns yet.']).map((t) => make('p', 'motif', t)));
}

// ---------- Sheets ----------

/** The New game sheet: which side, and the computer's six levels, or a friend. */
function renderLevels() {
  const s = state.settings;
  document.querySelectorAll('#levels [data-side]').forEach((b) => b.classList.toggle('on', b.dataset.side === s.humanColor));
  const running = midGame();
  $('lv-note').hidden = !running;
  $('lv-note').textContent = running ? `You are on move ${Math.floor(plies() / 2) + 1}. Picking a level starts a new game.` : '';
  renderClimb($('lv-grid'), { current: s.level, beaten: state.stats.beaten, big: true, onPick: startLevel });
}

function openLevels() {
  renderLevels();
  openModal('levels');
}

function startLevel(level) {
  state.settings.level = level;
  startGameNow('1p');
}

/** Start a game straight away: no Start button. */
function startGameNow(mode) {
  state.settings.mode = mode;
  closeModal('levels');
  showView('play');
  startNewGame();
}

function setSide(color) {
  state.settings.humanColor = color;
  // Nobody has moved yet: turn the board around now rather than at the next game.
  if (solo() && !state.practice && !state.ended && !gameOver() && plies() <= 1 && !midGame()) newGame();
  else save();
}

function sideChip(chip) {
  const white = humanColor() !== 'b';
  chip.querySelector('img').src = `pieces/${white ? 'w' : 'b'}K.png`;
  chip.querySelector('span').textContent = white ? 'White' : 'Black';
  chip.setAttribute('aria-label', `You play ${white ? 'White' : 'Black'} next. Tap to change`);
}

/**
 * Sheets follow the finger: drag one down and let go to close it.
 * Touch events (not pointer events), so iPhone Safari lets the sheet take the drag instead of scrolling.
 */
function bindSheets() {
  for (const id of ['levels', 'notes', 'more', 'guide']) {
    const modal = $(id);
    const sheet = modal.querySelector('.sheet');
    modal.addEventListener('click', (e) => { if (e.target === modal) closeModal(id); });
    let g = null;
    let draggedAt = 0;
    const settle = () => { sheet.style.transition = 'transform 0.2s ease'; sheet.style.transform = ''; };
    const begin = (x, y, target) => { g = target.closest('.moves-row') ? null : { x0: x, y0: y, dy: 0, axis: null, t0: Date.now(), top: sheet.scrollTop <= 0 }; };
    const follow = (x, y, e) => {
      if (!g) return;
      const dx = x - g.x0;
      g.dy = y - g.y0;
      if (!g.axis && Math.hypot(dx, g.dy) > 10) g.axis = Math.abs(dx) > Math.abs(g.dy) ? 'x' : 'y';
      if (g.axis === 'y' && g.dy > 0 && g.top) {
        if (e.cancelable) e.preventDefault();
        sheet.style.transition = 'none';
        sheet.style.transform = `translateY(${g.dy}px)`;
      }
    };
    const finish = () => {
      if (!g) return;
      const { dy, axis, t0, top } = g;
      g = null;
      if (axis) draggedAt = Date.now();
      if (axis === 'y' && top && (dy > 90 || (Date.now() - t0 < 300 && dy > 40))) {
        sheet.style.transition = 'transform 0.18s ease-in';
        sheet.style.transform = 'translateY(100%)';
        setTimeout(() => { closeModal(id); sheet.style.transition = ''; sheet.style.transform = ''; }, 180);
        return;
      }
      if (axis) settle();
    };
    sheet.addEventListener('touchstart', (e) => { if (e.touches.length === 1) begin(e.touches[0].clientX, e.touches[0].clientY, e.target); else g = null; }, { passive: true });
    sheet.addEventListener('touchmove', (e) => { if (e.touches.length === 1) follow(e.touches[0].clientX, e.touches[0].clientY, e); }, { passive: false });
    sheet.addEventListener('touchend', finish);
    sheet.addEventListener('touchcancel', () => { g = null; settle(); });
    // The same with a mouse, on a computer.
    sheet.addEventListener('mousedown', (e) => begin(e.clientX, e.clientY, e.target));
    window.addEventListener('mousemove', (e) => { if (g) follow(e.clientX, e.clientY, e); });
    window.addEventListener('mouseup', () => { if (g) finish(); });
    // A drag that ends on a button is not also a tap on it.
    sheet.addEventListener('click', (e) => { if (Date.now() - draggedAt < 350) { e.preventDefault(); e.stopPropagation(); } }, true);
  }
  $('lv-friend').addEventListener('click', () => startGameNow('2p'));
  document.querySelectorAll('#levels [data-side]').forEach((b) => b.addEventListener('click', () => { setSide(b.dataset.side); renderLevels(); }));
}

// ---------- Settings ----------

function applyTheme() {
  const root = document.documentElement;
  root.classList.toggle('theme-dark', state.settings.theme === 'dark');
  root.classList.toggle('theme-light', state.settings.theme === 'light');
}

/** Every tile shows what it is set to; the same tiles sit in Settings and in the game's More sheet. */
function syncSettings() {
  const s = state.settings;
  document.querySelectorAll('[data-theme-pick]').forEach((b) => b.classList.toggle('on', b.dataset.themePick === s.theme));
  document.querySelectorAll('[data-hints-pick]').forEach((b) => b.classList.toggle('on', b.dataset.hintsPick === (s.coach ? s.hints : 'off')));
  document.querySelectorAll('[data-toggle]').forEach((b) => {
    const key = b.dataset.toggle;
    const needsCoach = (key === 'marks' || key === 'showEnemy') && !s.coach;
    const on = Boolean(s[key]) && !needsCoach;
    b.disabled = needsCoach;
    b.setAttribute('aria-pressed', String(on));
    b.querySelector('.set-state').textContent = needsCoach ? 'Coach is off' : on ? 'On' : 'Off';
  });
  $('music-chip').setAttribute('aria-pressed', String(Boolean(s.music)));
  $('music-chip').setAttribute('aria-label', s.music ? 'Music is on' : 'Music is off');
}

function toggle(key) {
  const s = state.settings;
  s[key] = !s[key];
  if (key === 'music' && music) music.setEnabled(s.music);
  if (key === 'sound') { sounds.setEnabled(s.sound); sounds.play('move'); }
  if (key === 'haptics') { haptics.setEnabled(s.haptics); haptics.tap('medium'); }
  save();
  syncSettings();
  if (key === 'marks' || key === 'showEnemy') { clearSelection(); render(); }
}

function bindSettings() {
  document.querySelectorAll('[data-theme-pick]').forEach((b) => b.addEventListener('click', () => {
    state.settings.theme = b.dataset.themePick;
    applyTheme();
    save();
    syncSettings();
    learn.repaint();
  }));
  document.querySelectorAll('[data-hints-pick]').forEach((b) => b.addEventListener('click', () => {
    const choice = b.dataset.hintsPick;
    const wasOn = state.settings.coach;
    state.settings.coach = choice !== 'off';
    if (choice !== 'off') state.settings.hints = choice;
    save();
    syncSettings();
    // Turning the coach on asks the engine about this position, without stopping the computer's own move.
    if (!wasOn && state.settings.coach && allowedToMove()) refresh();
    else render();
  }));
  document.querySelectorAll('[data-toggle]').forEach((b) => b.addEventListener('click', () => toggle(b.dataset.toggle)));
  document.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => { closeModal('more'); openModal(b.dataset.open); }));
  $('terms-btn').addEventListener('click', () => { if (window.mkLegalOpen) window.mkLegalOpen(); });
}

// ---------- Home ----------

function renderHome() {
  const { game, settings } = state;
  if (!homeBoard) homeBoard = new BoardView($('home-board'), { onSquare: () => showView('play') });
  const pieces = pieceMap(game);
  const over = gameOver();
  homeBoard.render({ ...STILL, pieces, flipped: state.flipped, last: state.lastMove, fallen: over && game.isCheckmate() ? findKing(pieces, game.turn()) : null });
  const n = plies();
  const vs = solo() ? `Against ${LEVELS[settings.level].label}` : 'Two players, one phone';
  const turn = !solo() ? `${game.turn() === 'w' ? 'White' : 'Black'} to move` : isHumanTurn() ? 'Your move' : 'Computer to move';
  let head = ['New game', 'Ready when you are', vs, 'Play'];
  if (over) { const r = result(); head = ['Last game', r.title, r.sub, 'Play again']; }
  else if (n) head = [state.practice ? 'Practice' : `Move ${Math.floor(n / 2) + 1}`, turn, vs, 'Continue'];
  [['home-kicker', head[0]], ['home-title', head[1]], ['home-sub', head[2]], ['continue-btn', head[3]]].forEach(([id, text]) => { $(id).textContent = text; });
  $('home-look').hidden = !over;
  document.querySelector('[data-level-label]').textContent = `Six levels, now on ${LEVELS[settings.level].label}`;

  $('home-tip').textContent = homeTip();
  const day = openingOfTheDay(state.openings);
  if (day >= 0) {
    const o = state.openings[day];
    $('day-name').textContent = splitName(o.n)[0];
    const cv = $('day-board');
    const key = `${o.n}${document.documentElement.className}`;
    if (cv.dataset.key !== key) {
      cv.dataset.key = key;
      const g = gameFromHistory(o.m);
      const last = g.history({ verbose: true }).pop();
      drawMini(cv, pieceMap(g), { last: { from: last.from, to: last.to }, size: 90 });
    }
  }
  if (state.openings.length) {
    const learned = learn.learnedCount();
    $('open-sub').textContent = learned ? `${learned} learned so far` : `${state.openings.length.toLocaleString('en-AU')} lines to explore`;
  }
  $('stat-line').textContent = statLine(state.stats);
  const best = Object.keys(state.stats.beaten || {});
  const next = Object.keys(LEVELS).find((k) => !best.includes(k)) || null;
  renderClimb($('home-climb'), { current: solo() ? settings.level : '', suggest: next, beaten: state.stats.beaten, onPick: (key) => {
    if (midGame()) openLevels();
    else startLevel(key);
  } });
}

const HABITS = [
  'Before every move, look for checks, then captures, then threats.',
  'Knights and bishops first. Bring the queen out once they are working.',
  'Castle early. A safe king makes everything easier.',
  'One good pawn in the centre is worth two on the side.',
  'Ask what the other side wants before you play your own plan.',
];

/** The coach's word on the home screen: about your own game when there is one, else a habit for the day. */
function homeTip() {
  if (gameOver() && !state.practice && plies()) {
    const t = solo() ? review.turning() : null;
    if (t) return `Your last game turned on ${t.san}. ${t.text}`;
  } else if (plies() > 1 && solo() && state.settings.coach && isHumanTurn()) return tip();
  if (!state.stats.played && !plies()) return 'Tap a piece, then a square. I\'ll show you three good moves every turn.';
  return HABITS[Math.floor(Date.now() / 864e5) % HABITS.length];
}

function bindHome() {
  $('continue-btn').addEventListener('click', () => {
    if (gameOver()) { if (solo()) openLevels(); else startGameNow('2p'); } else showView('play');
  });
  $('home-look').addEventListener('click', () => { showView('play'); review.open(); });
  $('home-coach').addEventListener('click', () => {
    showView('play');
    if (gameOver() && plies()) review.open();
  });
  $('music-chip').addEventListener('click', () => toggle('music'));
  $('day-opening').addEventListener('click', () => {
    const i = openingOfTheDay(state.openings);
    if (i < 0) return;
    showView('openings');
    learn.open(i, 'home');
  });
  // Play the computer opens the level sheet; Play a friend starts straight away.
  document.querySelectorAll('[data-quick]').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.quick === '1p' || midGame()) openLevels();
    else startGameNow('2p');
  }));
  document.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => showView(b.dataset.go)));
}

// ---------- Views ----------

function showView(name) {
  const previous = state.view;
  if (pageSwipe) pageSwipe.clear();
  state.view = name;
  for (const view of ['home', 'play', 'openings', 'settings']) $(`${view}-view`).hidden = view !== name;
  document.querySelectorAll('.tab[data-view]').forEach((b) => {
    b.classList.toggle('on', b.dataset.view === name);
    if (b.dataset.view === name) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  // The game screen is sized to fit the phone and never scrolls; the others scroll inside <main>.
  $('main').classList.toggle('fit', name === 'play');
  document.body.dataset.view = name;
  if (previous !== name) $('main').scrollTop = 0;
  if (name === 'settings') syncSettings();
  if (name === 'openings') {
    if (previous !== name) learn.arrive();
    learn.show();
  }
  else learn.hide();
  render();
  if (money) {
    if (name === 'openings') money.showBanner(document.querySelector('.tabbar').offsetHeight);
    else money.hideBanner();
  }
}

/**
 * Learn and Settings close with a swipe back or a slide down, and land on the main menu, never in the game.
 * A lesson picked from Learn's own list goes back to that list first.
 */
function bindPageSwipe() {
  pageSwipe = createPageSwipe({
    main: $('main'),
    bar: document.querySelector('.topbar'),
    where: () => {
      if (state.view === 'openings' && learn.fromList()) return { page: $('detail'), under: $('opening-list-wrap'), arrive: () => { haptics.tap('light'); learn.back(); } };
      if (state.view !== 'openings' && state.view !== 'settings') return null;
      return { page: $(`${state.view}-view`), under: $('home-view'), before: renderHome, arrive: () => { haptics.tap('light'); showView('home'); } };
    },
    // Typing in the search box, or trying a line on the lesson's board, needs the finger.
    busy: (target) => target === document.activeElement && target.matches('input') || Boolean(target.closest('#detail-board')) && learn.trying(),
  });
}

// ---------- Ads and Remove ads (iOS app only; off unless enabled in monetization-config.js) ----------

function renderMoney() {
  if (!money) return;
  const v = money.view();
  $('money-section').hidden = !(v.showRemoveAds || v.showRestore || v.showPrivacy || v.owned);
  $('remove-ads-btn').hidden = !v.showRemoveAds;
  $('remove-ads-btn').textContent = v.price ? `Remove ads (${v.price})` : 'Remove ads';
  $('restore-btn').hidden = !v.showRestore;
  $('ad-privacy-btn').hidden = !v.showPrivacy;
  $('ads-removed').hidden = !v.owned;
}

function bindMoney() {
  const note = (text) => { $('money-note').textContent = text; };
  $('remove-ads-btn').addEventListener('click', async () => {
    note('Opening the App Store…');
    const r = await money.buyRemoveAds();
    note(r.ok ? '' : 'The purchase did not go through. You have not been charged.');
    renderMoney();
  });
  $('restore-btn').addEventListener('click', async () => {
    note('Checking your purchases…');
    const r = await money.restore();
    note(!r.ok ? 'Could not reach the App Store. Try again later.' : (r.owned ? 'Ads removed. Thank you!' : 'No earlier purchase found on this Apple ID.'));
    renderMoney();
  });
  $('ad-privacy-btn').addEventListener('click', () => money.showPrivacyOptions());
}

// ---------- Wiring ----------

function bindPlay() {
  board = new BoardView($('board'), {
    onSquare: handleSquareTap,
    onPick: pick,
    onDrop: (from, to) => playMove(from, to, undefined, { dropped: true }),
  });
  $('new-btn').addEventListener('click', () => { if (state.practice) backToReview(); else openLevels(); });
  $('undo-btn').addEventListener('click', undo);
  $('hint-btn').addEventListener('click', showHint);
  const notes = () => { renderNotes(); openModal('notes'); $('notes').querySelector('.sheet').scrollTop = 0; };
  $('notes-btn').addEventListener('click', notes);
  $('coach-line').addEventListener('click', notes);
  $('more-btn').addEventListener('click', () => {
    moreNote('');
    arm(null);
    syncSettings();
    openModal('more');
  });
  $('resign-btn').addEventListener('click', resign);
  $('draw-btn').addEventListener('click', offerDraw);
  $('candidates').addEventListener('click', (e) => {
    const hit = e.target.closest('[data-candidate]');
    if (hit) handleCandidateTap(Number(hit.dataset.candidate));
  });
  $('book-next').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-book-san]');
    if (!chip || !allowedToMove()) return;
    const wanted = normaliseHistory([chip.dataset.bookSan])[0];
    const move = state.game.moves({ verbose: true }).find((m) => normaliseHistory([m.san])[0] === wanted);
    if (move) {
      closeModal('notes');
      playMove(move.from, move.to, move.promotion);
    }
  });
  $('promotion').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-promote]');
    if (!btn || !state.pendingPromotion) return;
    const { from, to, dropped } = state.pendingPromotion;
    state.pendingPromotion = null;
    playMove(from, to, btn.dataset.promote, { dropped });
  });
  $('promotion-cancel').addEventListener('click', () => {
    state.pendingPromotion = null;
    clearSelection();
    render();
  });
  document.querySelectorAll('.tab[data-view]').forEach((b) => b.addEventListener('click', () => {
    // Tapping Learn while a lesson is open goes back to the front of Learn.
    if (b.dataset.view === 'openings' && state.view === 'openings') learn.front();
    showView(b.dataset.view);
  }));
}

function startEngine() {
  try {
    engine = new CoachEngine('js/engine-worker.js');
    engine.ready().then(() => render()).catch(() => render());
  } catch (err) {
    console.error('[Engine] could not start', err);
    engine = null;
  }
}

/** The MOKE Apps intro (js/moke-kit.js): pause, star, star lights up, fades into the app.
 *  It plays in full with no skip, waits for loading (max 6 s), then the app settles in underneath. */
function runIntro(loaded) {
  const done = () => { introGone = true; if (music) music.allow(); showPlayTitle(); }; // the music starts straight away
  if (!window.MokeKit) { done(); return; }
  window.MokeKit.intro({ ready: loaded }).then(done);
}

/** The title screen under the intro: one tap (or Enter) starts the app. Taps during the intro's fade do nothing. */
function showPlayTitle() {
  const title = $('playtitle');
  if (!title) return;
  title.classList.add('on');
  if (window.ChessScene) window.ChessScene.play();
  const ready = Date.now() + 450;
  let started = false;
  const play = (e) => {
    if (started || Date.now() < ready) return;
    started = true;
    if (e) e.preventDefault();
    title.classList.add('out'); // stops catching touches at once
    setTimeout(() => { if (window.ChessScene) window.ChessScene.stop(); title.remove(); }, 500);
  };
  title.addEventListener('click', play);
  document.addEventListener('keydown', function onKey(e) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    play(e);
    if (started) document.removeEventListener('keydown', onKey);
  });
}

// ---------- Game feel (MOKE juice): rising pops for good moves, capture bursts, a high-note ending ----------

const J = () => window.MokeJuice;
const PIECE_PTS = { p: 1, n: 3, b: 3, r: 5, q: 9 };
let coachRun = null;

function sqCenter(sq) {
  const n = document.querySelector(`#board [data-sq="${sq}"]`);
  return n ? J().center(n) : [innerWidth / 2, innerHeight / 2];
}

/** A piece has just landed: the knock, the buzz and the sparks all belong to this moment. */
function landed(move) {
  if (state.view !== 'play') return;
  const { game } = state;
  const check = move.san.includes('+');
  const over = move.san.includes('#') || game.isGameOver();
  if (haptics) haptics.tap(move.captured || check ? 'medium' : 'light');
  if (sounds) sounds.play(check || over ? 'check' : move.captured ? 'capture' : 'move');
  if (!J()) return;
  const [x, y] = sqCenter(move.to);
  if (move.captured) {
    J().burst(x, y, { n: 10 + PIECE_PTS[move.captured] * 2, kind: 'dot', colors: ['#f6e6c4', '#c99f6a', '#ffc629', '#ffffff'], power: 0.8 });
    if (solo() && move.color === humanColor()) J().float(x, y - 10, `+${PIECE_PTS[move.captured]}`, '#ffd34a');
  }
  if (check) J().shake(document.querySelector('#play-view .board-wrap'), 4, 220);
}

/** Good moves in a row pop a step higher each time; five in a row plays the level-change sound. */
function praise(move, rec, rank) {
  if (!J() || state.view !== 'play' || state.review) return;
  if (!coachRun) coachRun = J().riser(5);
  if (rec.grade !== 'best' && rec.grade !== 'good') {
    if (rec.grade !== 'okay') coachRun.reset();
    return;
  }
  const [x, y] = sqCenter(move.to);
  const levelled = coachRun.hit(x, y);
  J().float(x, y - (move.captured ? 34 : 24), rec.grade === 'best' ? 'Best move!' : 'Good move', rec.grade === 'best' ? '#ffd34a' : '#ffffff');
  if (rank === null || rank >= 0) J().done(1, x, y);
  if (levelled) J().toast(`${J().icon('flame', 22)}<span>5 good moves in a row. Sharp!</span>`);
  J().surprise(x, y);
}

function startJuice() {
  if (!J()) return;
  J().init({
    app: 'chess', greet: false,
    cardZone: 'top', topGap: 56,
    pill: { into: $('pill-slot') },
    goal: 6, goalWord: 'coach moves',
    teaser: 'Every coach move you find fills today\'s ring.',
    items: [['crown', 'Gold crown'], ['medal', 'Champion medal'], ['diamond', 'Blue diamond'], ['bulb', 'Bright idea'], ['owl', 'Wise owl'], ['swords', 'Crossed swords'], ['trophy', 'Golden trophy'], ['dragon', 'Rare dragon']],
    sound: () => !sounds || sounds.enabled,
    tapSkip: '#board, .board',
    // surprises show under the board, never over it, so they don't get in the way of the game
    giftAt: () => {
      const b = document.querySelector('#play-view:not([hidden]) .board-wrap'); if (!b) return null;
      const r = b.getBoundingClientRect();
      // sideways: the board fills the height, so the find sits in the right-hand column above the controls
      if (innerWidth > innerHeight) { const a = document.querySelector('#play-view .actions'), ar = a ? a.getBoundingClientRect() : null; return [(r.right + innerWidth) / 2, ar ? ar.top - 60 : innerHeight - 140]; }
      return [r.left + r.width / 2, Math.min(innerHeight - 70, r.bottom + 10)];
    },
    // sideways: cards and notes line up over the right-hand column, never over the board
    edgeX: () => { if (innerWidth <= innerHeight) return null; const b = document.querySelector('#play-view:not([hidden]) .board-wrap'); if (!b) return null; const r = b.getBoundingClientRect(); return (r.right + innerWidth) / 2; },
  });
}

async function init() {
  // iPhone Safari only shows :active press states once the page listens for touches.
  document.addEventListener('touchstart', () => {}, { passive: true });
  let markLoaded;
  runIntro(new Promise((resolve) => { markLoaded = resolve; }));
  new ResizeObserver(() => fit()).observe($('main'));
  review = createReview({
    state, engine: () => engine, sounds: () => sounds, result, render, startLevel, openLevels, practiseFrom, backToReview, sideChip, graded,
    swapSide: () => setSide(humanColor() === 'w' ? 'b' : 'w'),
    playFriend: () => startGameNow('2p'),
  });
  learn = createLearn({ state, loadLine, midGame, sounds: () => sounds, haptics: () => haptics });
  bindPlay();
  review.setBoard(board);
  review.bind();
  learn.bind();
  bindSheets();
  bindPageSwipe();
  bindSettings();
  bindHome();
  money = createMonetization(MONETIZATION, renderMoney);
  bindMoney();
  renderMoney();

  const saved = loadSaved();
  if (saved && saved.settings) {
    state.settings = { ...defaults, ...saved.settings };
    if (!LEVELS[state.settings.level]) state.settings.level = defaults.level;
    state.game = gameFromHistory(saved.history || []);
    state.resigned = saved.resigned === 'w' || saved.resigned === 'b' ? saved.resigned : null;
    state.agreed = Boolean(saved.agreed);
    state.recorded = Boolean(saved.recorded);
    state.scored = Boolean(saved.scored);
    state.records = Array.isArray(saved.records) ? saved.records.filter((r) => r && GRADES[r.grade] && r.ply < plies()) : [];
    state.practice = saved.practice && saved.practice.back && Array.isArray(saved.practice.back.history) ? saved.practice : null;
    // A finished game that comes back after a reload shows its result straight away, without the fuss.
    state.ended = gameOver();
    markLast();
  }

  try {
    const res = await fetch('data/openings.json');
    state.openings = (await res.json()).openings;
  } catch (err) {
    console.error('[Openings] could not load data', err);
  }

  try { state.stats = parseStats(localStorage.getItem(STATS_KEY)); } catch { /* private mode: start fresh */ }
  applyTheme();
  sounds = createSounds();
  sounds.setEnabled(state.settings.sound);
  startJuice();
  haptics = createHaptics();
  haptics.setEnabled(state.settings.haptics);
  music = createMusic();
  music.setEnabled(state.settings.music);
  if (introGone) music.allow();
  startEngine();
  whenDeviceReady().then(() => money.start()).catch((err) => console.warn('[Money]', err));
  showView('home');
  syncSettings();
  refresh();
  markLoaded();

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch((err) => console.warn('[SW]', err));
  }
}

init();

export { state, buildCandidates, playMove, refresh, showView, review, learn };
