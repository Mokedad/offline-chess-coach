import { Chess } from '../lib/chess.js';
import { CoachEngine, formatScore } from './engine.js';
import { BoardView } from './board.js';
import { analyseThreats, positionMotifs, pieceMap, squareRisk } from './analysis.js';
import { openingContext, searchOpenings, numberedMoves, normaliseHistory } from './openings.js';
import { notesFor } from './opening-notes.js';
import { describeMove } from './move-notes.js';
import { MONETIZATION } from './monetization-config.js';
import { createMonetization, whenDeviceReady } from './monetization.js';
import { capturedPieces, recordCoachMove, coachSummary } from './game-extras.js';
import { createSounds } from './sound.js';
import { createHaptics } from './haptics.js';
import { createMusic } from './music.js';
import { STATS_KEY, parseStats, outcomeFor, addGame, coachLine } from './stats.js';

// Six difficulty tiers. Depth is in plies for the coach engine; skill (0-20) makes the
// lower levels choose plausible second-best moves; Novice also plays some random moves.
const LEVELS = {
  novice: { label: 'Novice', skill: 0, depth: 1, blunder: 0.2 },
  easy: { label: 'Easy', skill: 4, depth: 2, blunder: 0.05 },
  normal: { label: 'Normal', skill: 9, depth: 3, blunder: 0 },
  intermediate: { label: 'Intermediate', skill: 14, depth: 5, movetime: 1500, blunder: 0 },
  advanced: { label: 'Advanced', skill: 18, depth: 8, movetime: 2000, blunder: 0 },
  master: { label: 'Chess Master', skill: 20, depth: 64, movetime: 3000, blunder: 0 },
};
const ANALYSIS = { lines: 3, depth: 64, movetime: 2000 };
const LINE_PLIES = 6;
const STORE_KEY = 'offline-chess-coach:v1';
const FILES = 'abcdefgh';

const $ = (id) => document.getElementById(id);
// hints: 'always' shows the top 3 moves every turn; 'tap' keeps them hidden until you tap Hint.
const defaults = {
  mode: '1p', humanColor: 'w', level: 'normal', showEnemy: false, coach: true,
  hints: 'always', sound: true, haptics: true, theme: 'system', music: true,
};
const VIEW_TITLES = { home: 'Chess Coach', play: 'Chess Coach', openings: 'Openings', settings: 'Settings' };

const state = {
  settings: { ...defaults },
  game: new Chess(),
  flipped: false,
  selected: null,
  targets: new Set(),
  riskyTargets: new Set(),
  lastMove: null,
  lastInfo: null,
  previousInfo: null,
  candidates: [],
  candidateIdx: null,
  thinking: false,
  nextOffered: false, // the next-game sheet has already come up for this finished game
  token: 0,
  pendingPromotion: null,
  openings: [],
  openingsShown: 80,
  openingsQuery: '',
  activeOpening: null,
  resigned: null, // colour that resigned, or null
  resignArmed: false, // first tap on Resign asks for a second tap
  hintShown: false,
  coachRecords: [], // { ply, rank } for each of your moves, for the end-of-game summary
  recorded: false, // this game's result is already in the stats
  stats: parseStats(null),
  view: 'home',
};

let board;
let engine;
let money;
let music;
let introGone = false;
let sounds;
let haptics;
let homeBoard;

// ---------- Persistence ----------

function save() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({
      settings: state.settings,
      history: state.game.history(),
      resigned: state.resigned,
      recorded: state.recorded,
    }));
  } catch (err) {
    console.warn('[Save] could not write localStorage', err);
  }
}

function loadSaved() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function gameFromHistory(sanList) {
  const game = new Chess();
  for (const san of sanList) {
    if (!game.move(san)) break;
  }
  return game;
}

function loadStats() {
  try {
    state.stats = parseStats(localStorage.getItem(STATS_KEY));
  } catch {
    state.stats = parseStats(null);
  }
}

/** Counts a finished game against the computer once: win, loss or draw for the player. */
function recordResult() {
  if (state.recorded || !gameOver() || state.settings.mode !== '1p') return;
  if (state.game.history().length === 0) return;
  const outcome = outcomeFor({
    human: humanColor(),
    resigned: state.resigned,
    mated: state.game.isCheckmate() ? state.game.turn() : null,
  });
  state.stats = addGame(state.stats, outcome, state.coachRecords);
  state.recorded = true;
  juiceResult(outcome);
  try {
    localStorage.setItem(STATS_KEY, JSON.stringify(state.stats));
  } catch (err) {
    console.warn('[Stats] could not write localStorage', err);
  }
  save();
}

// ---------- Game flow ----------

const humanColor = () => state.settings.humanColor;
const isHumanTurn = () => state.settings.mode === '2p' || state.game.turn() === humanColor();

/** Over by the rules, or because a player resigned. */
const gameOver = () => state.game.isGameOver() || Boolean(state.resigned);

function allowedToMove() {
  return !state.thinking && !state.pendingPromotion && !gameOver() && isHumanTurn();
}

function clearSelection() {
  state.selected = null;
  state.targets = new Set();
  state.riskyTargets = new Set();
}

/** New game from the buttons: counts the finished game and may show one ad first (iOS app only, if enabled). */
async function startNewGame() {
  const plies = state.game.history().length;
  if (money && (gameOver() || plies >= 10)) money.noteGameFinished();
  if (money) await money.beforeNewGame();
  newGame();
}

function newGame() {
  state.game = new Chess();
  state.resigned = null;
  state.recorded = false;
  cancelNextGame();
  state.coachRecords = [];
  state.lastMove = null;
  state.lastInfo = null;
  state.previousInfo = null;
  state.candidateIdx = null;
  clearSelection();
  state.activeOpening = null;
  save();
  refresh();
}

/** Central update: stop stale engine work, refresh coach data, start the next engine task. */
function refresh() {
  const { game, settings } = state;
  const token = ++state.token;
  if (engine) engine.cancelAll();
  state.candidates = [];
  state.candidateIdx = null;
  state.analysis = null;
  state.thinking = false;
  state.hintShown = false;
  state.resignArmed = false;

  // The board never turns during a game. Against the computer your side sits at the bottom;
  // two players sit face to face, White at the bottom and Black at the top.
  state.flipped = settings.mode !== '2p' && humanColor() === 'b';

  if (gameOver()) recordResult();
  render();
  if (gameOver()) {
    // Let the last move finish its slide before the next-game sheet comes up.
    offerNextGame(2300);
    return;
  }

  if (settings.mode === '1p' && game.turn() !== humanColor()) {
    playEngineMove(token);
  } else if (settings.coach && engine) {
    analyseForSideToMove(token);
  }
}

async function playEngineMove(token) {
  state.thinking = true;
  render();
  // Pause after the player's move so the opponent doesn't reply instantly.
  await new Promise((resolve) => setTimeout(resolve, 1000));
  if (token !== state.token) return;
  const level = LEVELS[state.settings.level];
  const fen = state.game.fen();
  let uci = null;

  const engineUsable = engine && !engine.failed;
  if (!engineUsable || (level.blunder && Math.random() < level.blunder)) {
    const legal = state.game.moves({ verbose: true });
    const pick = legal[Math.floor(Math.random() * legal.length)];
    uci = pick.from + pick.to + (pick.promotion || '');
  } else {
    const result = await engine.run({ fen, depth: level.depth, movetime: level.movetime || 0, multipv: 1, skill: level.skill });
    if (token !== state.token) return;
    uci = result && result.bestmove;
  }
  if (token !== state.token) return;
  if (!uci || uci === '(none)') {
    state.thinking = false;
    render();
    return;
  }
  const info = describeMove(state.game.fen(), uci);
  const move = state.game.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  state.thinking = false;
  if (move) {
    state.lastMove = { from: move.from, to: move.to };
    state.previousInfo = state.lastInfo;
    state.lastInfo = { ...info, by: 'Computer' };
    save();
    playMoveSound(move);
    state.animate = { from: move.from, to: move.to, ms: 2000, capture: Boolean(move.captured) };
  }
  refresh();
}

async function analyseForSideToMove(token) {
  const fen = state.game.fen();
  const result = await engine.run({
    fen,
    depth: ANALYSIS.depth,
    movetime: ANALYSIS.movetime,
    multipv: ANALYSIS.lines,
    skill: 20,
  });
  if (token !== state.token || !result) return;
  state.analysis = result.lines;
  state.candidates = buildCandidates(fen, result.lines);
  render();
}

/** True if the piece that moves from->to can be taken on the destination square next turn. */
function moveIsRisky(fen, from, to, promotion) {
  const probe = new Chess(fen);
  const moved = probe.get(from);
  const move = probe.move({ from, to, promotion });
  if (!move || !moved) return false;
  return squareRisk(pieceMap(probe), to, promotion ? 'p' : moved.type, moved.color) === 'risky';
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
  const ctx = openingContext(state.openings, state.game.history());
  const bookBySan = new Map(ctx.next.map((item) => [normaliseHistory([item.san])[0], item.name]));
  return lines
    .filter((line) => line.uci)
    .map((line, i) => {
      const uci = line.uci;
      const plain = describeMove(fen, uci);
      const bookName = bookBySan.get(normaliseHistory([plain.san])[0]) || null;
      const probe = bookName ? describeMove(fen, uci, bookName) : plain;
      return {
        rank: i,
        uci,
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promotion: uci[4],
        san: probe.san,
        name: probe.name,
        note: probe.note,
        risky: moveIsRisky(fen, uci.slice(0, 2), uci.slice(2, 4), uci[4]),
        line: lineToSan(fen, line.pv || [uci]),
        score: formatScore(line),
      };
    });
}

function playMove(from, to, promotion) {
  const piece = state.game.get(from);
  const isPromotion = piece && piece.type === 'p' && (to[1] === '8' || to[1] === '1');
  if (isPromotion && !promotion) {
    state.pendingPromotion = { from, to };
    render();
    return;
  }
  const info = describeMove(state.game.fen(), from + to + (promotion || ''));
  const ply = state.game.history().length;
  const move = state.game.move({ from, to, promotion });
  if (!move) return;
  if (state.settings.mode === '1p') {
    state.coachRecords = recordCoachMove(state.coachRecords, ply, state.candidates, move.from + move.to + (move.promotion || ''));
    juiceCoach(move, state.candidates.findIndex((c) => c.uci === move.from + move.to + (move.promotion || '')), state.candidates.length > 0);
  }
  playMoveSound(move);
  state.lastMove = { from: move.from, to: move.to };
  state.previousInfo = null;
  state.lastInfo = { ...info, by: 'You' };
  state.animate = { from: move.from, to: move.to, ms: 2000, capture: Boolean(move.captured) };
  clearSelection();
  state.candidateIdx = null;
  save();
  refresh();
}

function playCandidate(index) {
  const candidate = state.candidates[index];
  if (!candidate || !allowedToMove()) return;
  playMove(candidate.from, candidate.to, candidate.promotion);
}

/** The page scrolls inside <main>, not the window: keep its position while the content is rebuilt. */
function keepScroll(fn) {
  const main = $('main');
  const top = main ? main.scrollTop : 0;
  fn();
  if (main && main.scrollTop !== top) main.scrollTop = top;
}

function handleCandidateTap(index) {
  if (!allowedToMove()) return;
  if (state.candidateIdx === index) {
    playCandidate(index);
    return;
  }
  clearSelection();
  state.candidateIdx = index;
  render();
}

function handleSquareTap(sq) {
  if (!allowedToMove()) return;
  state.candidateIdx = null;
  const turn = state.game.turn();
  if (state.selected && state.targets.has(sq)) {
    playMove(state.selected, sq);
    return;
  }
  const piece = state.game.get(sq);
  if (piece && piece.color === turn && state.selected !== sq) {
    state.selected = sq;
    const moves = state.game.moves({ square: sq, verbose: true });
    state.targets = new Set(moves.map((m) => m.to));
    state.riskyTargets = new Set(moves.filter((m) => moveIsRisky(state.game.fen(), m.from, m.to, m.promotion)).map((m) => m.to));
  } else {
    clearSelection();
  }
  render();
}

function undo() {
  cancelNextGame();
  if (state.thinking) {
    state.token++;
    engine.cancelAll();
    state.thinking = false;
  }
  if (state.resigned) {
    state.resigned = null;
    refresh();
    return;
  }
  if (state.game.history().length === 0) return;
  state.game.undo();
  if (state.settings.mode === '1p' && state.game.turn() !== humanColor()) state.game.undo();
  const last = state.game.history({ verbose: true }).pop();
  state.lastMove = last ? { from: last.from, to: last.to } : null;
  state.lastInfo = null;
  clearSelection();
  save();
  refresh();
}

function loadLine(sanList) {
  state.game = gameFromHistory(sanList);
  state.lastMove = null;
  clearSelection();
  state.candidateIdx = null;
  save();
  showView('play');
  refresh();
}

// ---------- Rendering ----------

function render() {
  const { game, settings } = state;
  const pieces = pieceMap(game);
  const turn = game.turn();
  const coachSide = settings.mode === '2p' ? turn : humanColor();
  const coach = analyseThreats(pieces, coachSide);
  const check = game.isCheck() ? findKing(pieces, turn) : null;
  const hintsOpen = settings.hints !== 'tap' || state.hintShown;
  const arrowsVisible = settings.coach && hintsOpen && state.candidates.length > 0 && isHumanTurn() && !state.thinking && !gameOver();

  const animate = state.animate;
  state.animate = null;
  board.render({
    animate,
    pieces,
    flipped: state.flipped,
    faceToFace: settings.mode === '2p',
    selected: state.selected,
    targets: state.targets,
    riskyTargets: state.riskyTargets,
    last: state.lastMove,
    check,
    threatened: settings.coach ? coach.threatened : [],
    capturable: settings.coach ? coach.capturable : [],
    enemyControlled: coach.enemyControlled,
    showEnemy: settings.coach && settings.showEnemy,
    arrows: arrowsVisible ? state.candidates.map((c) => ({ from: c.from, to: c.to, rank: c.rank })) : [],
    selectedArrow: state.candidateIdx,
  });

  renderStatus(coach);
  renderLastMove();
  keepScroll(() => renderCandidates(arrowsVisible));
  renderLine();
  renderOpening();
  renderMotifs(pieces);
  renderPromotion();
  renderCaptured();
  renderActions();
  $('undo-btn').disabled = (game.history().length === 0 && !state.resigned) || state.thinking;
  if (state.view === 'home') renderHome();
}

function describeLine(info) {
  return `${info.by} played ${info.san}: ${info.name}${info.note ? ' — ' + info.note : ''}`;
}

/** One short line under the status; both last moves with their notes go in the Coach notes sheet. */
function renderLastMove() {
  const el = $('last-move');
  const full = $('last-moves-full');
  const info = state.lastInfo;
  if (!info) {
    el.textContent = state.game.history().length ? '' : 'Tap a piece, or a suggestion below.';
    full.textContent = '';
    return;
  }
  el.replaceChildren();
  const who = document.createElement('strong');
  who.textContent = `${info.by}: ${info.san}`;
  el.append(who, ` · ${info.name}`);
  const lines = [];
  if (state.previousInfo) lines.push(describeLine(state.previousInfo));
  lines.push(describeLine(info));
  full.replaceChildren();
  full.append(...lines.map((text, i) => {
    const span = document.createElement('span');
    span.className = 'last-line';
    if (i === 0 && lines.length > 1) span.classList.add('muted');
    span.textContent = text;
    return span;
  }));
}

/** Win or draw text for a finished game. */
/** The result in one short line, for the status and the next-game sheet. */
function resultLine(game) {
  if (state.resigned) {
    const r = resultText(game);
    return `${r.sub}. ${r.title}.`;
  }
  if (game.isCheckmate()) return `Checkmate. ${game.turn() === 'w' ? 'Black' : 'White'} wins.`;
  if (game.isStalemate()) return 'Stalemate. Draw.';
  return 'Draw.';
}

function resultText(game) {
  if (state.resigned) {
    const winner = state.resigned === 'w' ? 'Black' : 'White';
    return { title: `${winner} wins`, sub: `${state.resigned === 'w' ? 'White' : 'Black'} resigned` };
  }
  if (game.isCheckmate()) {
    const winner = game.turn() === 'w' ? 'Black' : 'White';
    return { title: `${winner} wins`, sub: 'Checkmate' };
  }
  if (game.isStalemate()) return { title: 'Draw', sub: 'Stalemate: the side to move has no legal move' };
  if (game.isInsufficientMaterial()) return { title: 'Draw', sub: 'Neither side can checkmate' };
  if (game.isThreefoldRepetition()) return { title: 'Draw', sub: 'The same position appeared three times' };
  return { title: 'Draw', sub: 'Fifty moves without a capture or pawn move' };
}

function findKing(pieces, color) {
  for (const [sq, p] of pieces) if (p.type === 'k' && p.color === color) return sq;
  return null;
}

function renderStatus(coach) {
  const { game, settings } = state;
  const side = game.turn() === 'w' ? 'White' : 'Black';
  let text;
  if (gameOver()) {
    text = resultLine(game);
  } else {
    text = `${side} to move`;
    if (game.isCheck()) text += ' · Check!';
    if (settings.mode === '1p') {
      text += state.thinking ? ' · Computer is thinking…' : (isHumanTurn() ? ' · Your move' : '');
    }
  }
  $('status').textContent = text;

  const threats = coach.threatened.length;
  const captures = coach.capturable.length;
  let summary = threats
    ? `${threats} of your pieces ${threats === 1 ? 'is' : 'are'} under attack`
    : 'Nothing of yours is under attack';
  if (captures) summary += ` · you can capture ${captures === 1 ? 'a piece' : captures + ' pieces'}`;
  $('threat-summary').textContent = settings.coach ? summary : 'Coach is off';
  $('engine-error').hidden = !(engine && engine.failed);
}

/** Under the suggestions: what the picked move is, or the coach's best line. Fixed to one line. */
function renderLine() {
  const el = $('line-preview');
  const full = $('line-full');
  const idx = state.candidateIdx ?? 0;
  const c = state.candidates[idx];
  const hintsOpen = state.settings.hints !== 'tap' || state.hintShown;
  if (!state.settings.coach || !c || !isHumanTurn() || !hintsOpen) {
    el.textContent = '';
    full.textContent = '';
    return;
  }
  const line = c.line && c.line.length >= 2 ? c.line.join(' → ') : '';
  full.textContent = line ? `Calculated ${c.line.length} moves ahead (${c.san} first): ${line}` : '';
  if (state.candidateIdx !== null) {
    el.textContent = `${c.name}${c.risky ? ' · can be taken' : ''} · tap again to play`;
  } else {
    el.textContent = line ? `Best line: ${line}` : c.note || '';
  }
}

function renderCandidates(visible) {
  const container = $('candidates');
  container.replaceChildren();
  if (!state.settings.coach) return;
  if (!visible || state.candidates.length === 0) {
    const p = document.createElement('p');
    p.className = 'muted';
    const waitingForHint = state.settings.hints === 'tap' && !state.hintShown && isHumanTurn();
    if (state.thinking) p.textContent = 'The computer is choosing its move…';
    else if (gameOver()) p.textContent = '';
    else if (waitingForHint) p.textContent = 'Tap Hint to see the top 3 moves.';
    else p.textContent = 'Thinking about the best moves…';
    container.appendChild(p);
    return;
  }
  state.candidates.forEach((c, i) => {
    const card = document.createElement('button');
    card.className = 'card' + (state.candidateIdx === i ? ' active' : '');
    card.style.setProperty('--c', ['#22c55e', '#14b8c4', '#f5b301'][i]);
    card.dataset.candidate = String(i);
    // Stop the browser focusing the card on press, which can scroll the page under the finger.
    card.addEventListener('pointerdown', (e) => e.preventDefault());
    card.setAttribute('aria-label', `${c.san}: ${c.name}`);
    card.innerHTML = '<span class="badge"></span><span class="san"></span><span class="score"></span>';
    card.querySelector('.badge').textContent = String(i + 1);
    card.querySelector('.score').textContent = c.risky ? `${c.score} · risky` : c.score;
    card.querySelector('.san').textContent = c.san;
    if (c.risky) card.classList.add('risky');
    container.appendChild(card);
  });
}

function renderOpening() {
  const history = state.game.history();
  const ctx = openingContext(state.openings, history);
  const name = ctx.current
    ? `${ctx.current.name} (${ctx.current.eco})`
    : (history.length ? 'Out of book' : 'Starting position');
  $('opening-name').textContent = name;
  $('notes-opening').textContent = name;
  const note = ctx.current && notesFor(ctx.current.name);
  $('opening-plan').textContent = note ? note.plan : '';

  const bookList = $('book-next');
  bookList.replaceChildren();
  if (ctx.next.length) {
    for (const item of ctx.next) {
      const btn = document.createElement('button');
      btn.className = 'chip';
      btn.dataset.bookSan = item.san;
      btn.textContent = `${item.san} — ${item.name}`;
      bookList.appendChild(btn);
    }
  }
  $('book-label').hidden = ctx.next.length === 0;
}

function renderMotifs(pieces) {
  const list = $('motifs');
  list.replaceChildren();
  const notes = positionMotifs(pieces);
  if (notes.length === 0) {
    const li = document.createElement('li');
    li.textContent = 'No named pawn structures yet.';
    list.appendChild(li);
    return;
  }
  for (const note of notes.slice(0, 8)) {
    const li = document.createElement('li');
    li.textContent = note;
    list.appendChild(li);
  }
}

function renderPromotion() {
  const modal = $('promotion');
  modal.hidden = !state.pendingPromotion;
  // In a two-player game Black sits at the top, so Black's choice turns to face them.
  modal.classList.toggle('face-to-face', state.settings.mode === '2p' && state.game.turn() === 'b');
  const colourClass = state.game.turn() === 'w' ? 'white' : 'black';
  for (const btn of modal.querySelectorAll('[data-promote]')) {
    const svg = btn.querySelector('svg');
    svg.setAttribute('class', `piece ${colourClass}`);
    svg.querySelector('use').setAttribute('href', `#${state.game.turn()}-${btn.dataset.promote}`);
  }
}

/** Captured pieces and the material lead, in the strips above and below the board. */
function renderCaptured() {
  // Two players sit face to face: the top player's name and captures turn to face them.
  $('play-view').classList.toggle('face-to-face', state.settings.mode === '2p');
  const cap = capturedPieces(state.game.history({ verbose: true }));
  // The strip below the board belongs to the side at the bottom.
  const bottom = state.flipped ? 'b' : 'w';
  const top = bottom === 'w' ? 'b' : 'w';
  fillStrip($('captured-top'), cap[top], top === 'w' ? 'b' : 'w', cap.lead.color === top ? cap.lead.points : 0);
  fillStrip($('captured-bottom'), cap[bottom], bottom === 'w' ? 'b' : 'w', cap.lead.color === bottom ? cap.lead.points : 0);
  const names = playerNames();
  $('player-top').textContent = names[top];
  $('player-bottom').textContent = names[bottom];
  $('strip-top').classList.toggle('to-move', state.game.turn() === top && !gameOver());
  $('strip-bottom').classList.toggle('to-move', state.game.turn() === bottom && !gameOver());
  $('strip-top').classList.toggle('thinking', state.thinking && state.game.turn() === top);
  $('strip-bottom').classList.toggle('thinking', state.thinking && state.game.turn() === bottom);
}

function playerNames() {
  if (state.settings.mode === '2p') return { w: 'White', b: 'Black' };
  const cpu = `Computer · ${LEVELS[state.settings.level].label}`;
  return humanColor() === 'w' ? { w: 'You', b: cpu } : { w: cpu, b: 'You' };
}

function fillStrip(el, types, color, lead) {
  el.replaceChildren();
  for (const type of types) {
    const img = document.createElement('img');
    img.className = 'cap';
    img.alt = '';
    img.draggable = false;
    img.src = `./pieces/${color}${type.toUpperCase()}.png`;
    el.appendChild(img);
  }
  if (lead > 0) {
    const span = document.createElement('span');
    span.className = 'lead';
    span.textContent = `+${lead}`;
    el.appendChild(span);
  }
}

/** Hint and Resign follow the game: Hint only when hints wait for a tap, Resign only in a live game. */
function renderActions() {
  const { settings } = state;
  const hint = $('hint-btn');
  hint.hidden = !(settings.coach && settings.hints === 'tap');
  hint.disabled = !allowedToMove() || state.hintShown;
  const resign = $('resign-btn');
  resign.disabled = gameOver() || state.game.history().length === 0;
  $('resign-label').textContent = state.resignArmed ? 'Tap again to resign' : 'Resign game';
  resign.classList.toggle('armed', state.resignArmed);
}

function showHint() {
  if (!allowedToMove()) return;
  state.hintShown = true;
  render();
}

/** First tap arms the button; a second tap within a few seconds resigns. */
let resignTimer = null;
function resign() {
  if (gameOver() || state.game.history().length === 0) return;
  if (!state.resignArmed) {
    state.resignArmed = true;
    renderActions();
    clearTimeout(resignTimer);
    resignTimer = setTimeout(() => { state.resignArmed = false; renderActions(); }, 3000);
    return;
  }
  clearTimeout(resignTimer);
  state.resignArmed = false;
  closeModal('more');
  // In a game against the computer you resign; with a friend, the side to move resigns.
  state.resigned = state.settings.mode === '1p' ? humanColor() : state.game.turn();
  if (engine) engine.cancelAll();
  state.token++;
  state.thinking = false;
  clearSelection();
  sounds.play('end');
  if (haptics) haptics.tap('heavy');
  recordResult();
  save();
  render();
  offerNextGame(700);
}

function playMoveSound(move) {
  juiceMove(move);
  const ending = state.game.isCheckmate() || state.game.isDraw();
  if (haptics) haptics.tap(ending ? 'heavy' : (move.captured || state.game.isCheck()) ? 'medium' : 'light');
  if (!sounds) return;
  if (ending) sounds.play('end');
  else if (state.game.isCheck()) sounds.play('check');
  else if (move.captured) sounds.play('capture');
  else sounds.play('move');
}

// ---------- Settings / menu ----------

/** The New game sheet: who you play, which side, and the computer's level. */
function syncSetupControls() {
  const s = state.settings;
  const over = gameOver();
  document.querySelectorAll('[data-result-line]').forEach((el) => {
    el.hidden = !over;
    el.textContent = over ? resultLine(state.game) : '';
  });
  document.querySelectorAll('[data-level-label]').forEach((el) => { el.textContent = LEVELS[s.level].label; });
  document.querySelectorAll('[data-level-start]').forEach((b) => b.classList.toggle('on', b.dataset.levelStart === s.level));
  const chip = $('side-chip');
  if (chip) {
    const white = s.humanColor !== 'b';
    chip.querySelector('img').src = white ? 'pieces/wK.png' : 'pieces/bK.png';
    chip.querySelector('span').textContent = white ? 'White' : 'Black';
    chip.setAttribute('aria-label', white ? 'You play White' : 'You play Black');
  }
}

/** The Settings tab: every switch saves and takes effect straight away. */
function syncSettings() {
  const s = state.settings;
  document.querySelectorAll('[data-theme-pick]').forEach((b) => b.classList.toggle('on', b.dataset.themePick === s.theme));
  document.querySelectorAll('[data-hints-pick]').forEach((b) => b.classList.toggle('on', b.dataset.hintsPick === s.hints));
  $('sound-on').checked = s.sound;
  $('haptics-on').checked = s.haptics;
  $('coach-on').checked = s.coach;
  $('show-enemy').checked = s.showEnemy;
  $('hints-row').hidden = !s.coach;
}

function applyTheme() {
  const root = document.documentElement;
  root.classList.toggle('theme-dark', state.settings.theme === 'dark');
  root.classList.toggle('theme-light', state.settings.theme === 'light');
}

/**
 * When a game ends, the sheet for the next game comes up by itself: the result in one line on top,
 * and the last level and side already picked, so one tap starts the next game.
 * Against the computer it is the level list; after a game with a friend it is the New game sheet.
 */
let nextTimer = null;
function offerNextGame(delay) {
  if (window.MokeJuice && state.settings.mode === '1p') delay = Math.max(delay, 2600);
  if (state.nextOffered || !gameOver()) return;
  state.nextOffered = true;
  clearTimeout(nextTimer);
  nextTimer = setTimeout(() => {
    nextTimer = null;
    if (!gameOver() || state.view !== 'play') return;
    if (state.settings.mode === '1p') openLevels();
    else openSetup();
  }, delay);
}

function cancelNextGame() {
  clearTimeout(nextTimer);
  nextTimer = null;
  state.nextOffered = false;
}

function openSetup(mode) {
  if (mode) state.settings.mode = mode;
  syncSetupControls();
  openModal('setup');
}

/** Start a game straight away: no Start button. */
function startGameNow(mode) {
  state.settings.mode = mode;
  closeModal('setup');
  closeModal('levels');
  showView('play');
  startNewGame();
}

/** The computer's small level menu; tapping a level starts the game. */
function openLevels() {
  syncSetupControls();
  closeModal('setup');
  openModal('levels');
}

function bindSetup() {
  document.querySelectorAll('[data-start]').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.start === '1p') openLevels();
    else startGameNow('2p');
  }));
  document.querySelectorAll('[data-level-start]').forEach((b) => b.addEventListener('click', () => {
    state.settings.level = b.dataset.levelStart;
    startGameNow('1p');
  }));
  $('side-chip').addEventListener('click', () => {
    state.settings.humanColor = state.settings.humanColor === 'b' ? 'w' : 'b';
    save();
    syncSetupControls();
  });
  document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => closeModal(b.dataset.close)));
  // Tapping the dimmed area outside a sheet closes it (not the promotion choice, which needs an answer).
  for (const id of ['setup', 'notes', 'more', 'levels']) {
    $(id).addEventListener('click', (e) => { if (e.target === $(id)) closeModal(id); });
  }
}

/**
 * Sheets follow the finger: drag one down and let go to close it.
 * Touch events (not pointer events), so iPhone Safari lets the sheet take the drag instead of scrolling.
 */
function bindSheetGestures() {
  for (const id of ['setup', 'levels', 'notes', 'more']) {
    const modal = $(id);
    const sheet = modal && modal.querySelector('.sheet');
    if (!sheet) continue;
    let g = null;
    let draggedAt = 0;
    const settle = () => { sheet.style.transition = 'transform 0.2s ease'; sheet.style.transform = ''; };
    const begin = (x, y) => { g = { x0: x, y0: y, dy: 0, axis: null, t0: Date.now(), top: sheet.scrollTop <= 0 }; };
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
      settle();
    };
    sheet.addEventListener('touchstart', (e) => { if (e.touches.length === 1) begin(e.touches[0].clientX, e.touches[0].clientY); else g = null; }, { passive: true });
    sheet.addEventListener('touchmove', (e) => { if (e.touches.length === 1) follow(e.touches[0].clientX, e.touches[0].clientY, e); }, { passive: false });
    sheet.addEventListener('touchend', finish);
    sheet.addEventListener('touchcancel', () => { g = null; settle(); });
    // The same with a mouse, on a computer.
    sheet.addEventListener('mousedown', (e) => begin(e.clientX, e.clientY));
    window.addEventListener('mousemove', (e) => { if (g) follow(e.clientX, e.clientY, e); });
    window.addEventListener('mouseup', () => { if (g) finish(); });
    // A drag that ends on a button is not also a tap on it.
    sheet.addEventListener('click', (e) => { if (Date.now() - draggedAt < 350) { e.preventDefault(); e.stopPropagation(); } }, true);
  }
}

function bindSettings() {
  const changed = (apply) => () => { apply(); save(); syncSettings(); render(); };
  document.querySelectorAll('[data-theme-pick]').forEach((b) => b.addEventListener('click', changed(() => {
    state.settings.theme = b.dataset.themePick;
    applyTheme();
  })));
  document.querySelectorAll('[data-hints-pick]').forEach((b) => b.addEventListener('click', changed(() => {
    state.settings.hints = b.dataset.hintsPick;
  })));
  $('sound-on').addEventListener('change', changed(() => {
    state.settings.sound = $('sound-on').checked;
    sounds.setEnabled(state.settings.sound);
  }));
  $('haptics-on').addEventListener('change', changed(() => {
    state.settings.haptics = $('haptics-on').checked;
    haptics.setEnabled(state.settings.haptics);
    haptics.tap('light');
  }));
  $('show-enemy').addEventListener('change', changed(() => { state.settings.showEnemy = $('show-enemy').checked; }));
  // Turning the coach on asks the engine for this position's top moves.
  $('coach-on').addEventListener('change', () => {
    state.settings.coach = $('coach-on').checked;
    save();
    syncSettings();
    refresh();
  });
}

// ---------- Home ----------

function renderHome() {
  const { game, settings } = state;
  if (!homeBoard) homeBoard = new BoardView($('home-board'), { onSquare: () => showView('play'), onArrow: () => {} });
  const last = game.history({ verbose: true }).slice(-1)[0];
  homeBoard.render({
    pieces: pieceMap(game),
    flipped: state.flipped,
    selected: null,
    targets: new Set(),
    last: last ? { from: last.from, to: last.to } : null,
    check: null,
    threatened: [],
    capturable: [],
    enemyControlled: new Set(),
    showEnemy: false,
    arrows: [],
    selectedArrow: null,
  });
  const plies = game.history().length;
  const vs = settings.mode === '1p' ? `vs Computer · ${LEVELS[settings.level].label}` : 'Two players, one phone';
  if (gameOver()) {
    const result = resultText(game);
    $('home-kicker').textContent = 'Last game';
    $('home-title').textContent = result.title;
    $('home-sub').textContent = `${result.sub}. ${vs}`;
    $('continue-btn').textContent = 'See the final board';
  } else if (plies === 0) {
    $('home-kicker').textContent = 'New game';
    $('home-title').textContent = 'Ready when you are';
    $('home-sub').textContent = vs;
    $('continue-btn').textContent = 'Start playing';
  } else {
    $('home-kicker').textContent = 'Your game';
    $('home-title').textContent = `Move ${Math.ceil((plies + 1) / 2)} · ${game.turn() === 'w' ? 'White' : 'Black'} to move`;
    $('home-sub').textContent = vs;
    $('continue-btn').textContent = 'Continue game';
  }
  const dayPick = openingOfTheDay();
  if (dayPick >= 0) $('day-name').textContent = state.openings[dayPick].n.split(':')[0];
  const st = state.stats;
  $('stat-played').textContent = String(st.played);
  $('stat-wins').textContent = String(st.wins);
  $('stat-draws').textContent = String(st.draws);
  $('stat-losses').textContent = String(st.losses);
  $('stat-coach').textContent = coachLine(st)
    || 'Finish a game against the computer to see how often you find the coach\'s top moves.';
}

/** One opening a day, the same all day, picked from the ones the coach has notes for. */
function openingOfTheDay() {
  const list = state.openings || [];
  const good = [];
  for (let i = 0; i < list.length; i++) if (list[i].m.length >= 5 && list[i].m.length <= 12 && notesFor(list[i].n)) good.push(i);
  if (!good.length) return -1;
  const d = new Date();
  const day = Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5);
  return good[(day * 7919) % good.length];
}

/** The famous openings as picture tiles: tap one to see all of its lines. */
const FAMOUS = [['Italian Game', 'e4 e5 Nf3 Nc6 Bc4'], ['Ruy Lopez', 'e4 e5 Nf3 Nc6 Bb5'], ['Sicilian Defense', 'e4 c5'], ['French Defense', 'e4 e6 d4 d5'],
  ['Caro-Kann Defense', 'e4 c6 d4 d5'], ['Queen\'s Gambit', 'd4 d5 c4'], ['London System', 'd4 d5 Bf4'], ['King\'s Indian Defense', 'd4 Nf6 c4 g6 Nc3 Bg7']];
function renderFamous() {
  const box = $('fam');
  if (box.childElementCount) return;
  for (const [name, line] of FAMOUS) {
    const b = document.createElement('button');
    b.className = 'fam-t';
    const holder = document.createElement('div');
    holder.className = 'board mini';
    const label = document.createElement('span');
    label.textContent = name.replace(' Defense', '');
    b.append(holder, label);
    b.addEventListener('click', () => {
      const input = $('opening-search');
      input.value = name;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    box.append(b);
    const g = new Chess();
    line.split(' ').forEach((m) => g.move(m));
    const last = g.history({ verbose: true }).slice(-1)[0];
    new BoardView(holder, { onSquare: () => {}, onArrow: () => {} }).render({ pieces: pieceMap(g), flipped: false, selected: null, targets: new Set(),
      last: { from: last.from, to: last.to }, check: null, threatened: [], capturable: [], enemyControlled: new Set(), showEnemy: false, arrows: [], selectedArrow: null });
  }
}

function syncMusicChip() {
  $('music-chip').setAttribute('aria-pressed', String(!!state.settings.music));
}

function bindHome() {
  $('continue-btn').addEventListener('click', () => showView('play'));
  $('music-chip').addEventListener('click', () => {
    state.settings.music = !state.settings.music;
    save();
    if (music) music.setEnabled(state.settings.music);
    syncMusicChip();
  });
  $('day-opening').addEventListener('click', () => {
    const i = openingOfTheDay();
    if (i < 0) return;
    showView('openings');
    showOpeningDetail(i);
  });
  // Play the computer opens the level menu; Play a friend starts straight away.
  document.querySelectorAll('[data-quick]').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.quick === '1p') openLevels();
    else startGameNow('2p');
  }));
  document.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => showView(b.dataset.go)));
}

function openModal(id) { $(id).hidden = false; }
function closeModal(id) { $(id).hidden = true; }

// ---------- Openings view ----------

function renderOpeningList() {
  renderFamous();
  $('fam').hidden = $('opening-search').value.trim() !== '';
  const list = $('opening-list');
  list.replaceChildren();
  const results = searchOpenings(state.openings, state.openingsQuery, 1e5);
  const shown = results.slice(0, state.openingsShown);
  $('opening-count').textContent = `${results.length.toLocaleString('en-AU')} line${results.length === 1 ? '' : 's'}`;
  for (const opening of shown) {
    const li = document.createElement('button');
    li.className = 'opening-row';
    li.dataset.index = String(state.openings.indexOf(opening));
    const shortMoves = numberedMoves(opening.m.slice(0, 6));
    li.innerHTML = '<span class="eco"></span><span class="oname"></span><span class="omoves"></span>';
    li.querySelector('.eco').textContent = opening.e;
    li.querySelector('.oname').textContent = opening.n;
    li.querySelector('.omoves').textContent = shortMoves;
    list.appendChild(li);
  }
  $('opening-more').hidden = results.length <= state.openingsShown;
}

let detailBoard = null;
const detail = { step: 0 };

function showOpeningDetail(index) {
  const opening = state.openings[index];
  state.activeOpening = opening;
  detail.step = 0;
  $('detail-name').textContent = `${opening.n}`;
  $('detail-eco').textContent = opening.e;
  const note = notesFor(opening.n);
  $('detail-plan').textContent = note ? note.plan : '';
  $('detail-watch').textContent = note ? note.watch : '';
  $('detail-moves').textContent = numberedMoves(opening.m);
  $('detail').hidden = false;
  $('opening-list-wrap').hidden = true;
  if (!detailBoard) {
    detailBoard = new BoardView($('detail-board'), { onSquare: () => {}, onArrow: () => {} });
  }
  renderDetail();
}

/** Show the position after `detail.step` moves of the active line, naming the last move. */
function renderDetail() {
  const opening = state.activeOpening;
  if (!opening) return;
  const game = new Chess();
  let info = null;
  for (let i = 0; i < detail.step; i++) {
    const before = game.fen();
    const move = game.move(opening.m[i]);
    if (i === detail.step - 1) info = describeMove(before, move.from + move.to + (move.promotion || ''));
  }
  const last = game.history({ verbose: true }).slice(-1)[0];
  detailBoard.render({
    pieces: pieceMap(game),
    flipped: false,
    selected: null,
    targets: new Set(),
    last: last ? { from: last.from, to: last.to } : null,
    check: null,
    threatened: [],
    capturable: [],
    enemyControlled: new Set(),
    showEnemy: false,
    arrows: [],
    selectedArrow: null,
  });
  const total = opening.m.length;
  if (detail.step === 0) {
    $('step-label').textContent = `Start (${total} moves in this line)`;
  } else {
    const moveNo = Math.ceil(detail.step / 2);
    const dots = detail.step % 2 === 1 ? '.' : '...';
    $('step-label').textContent = `${moveNo}${dots} ${info.san}: ${info.name}`;
  }
  $('step-prev').disabled = detail.step === 0;
  $('step-next').disabled = detail.step >= total;
}

function showView(name) {
  const previous = state.view;
  state.view = name;
  for (const view of ['home', 'play', 'openings', 'settings']) $(`${view}-view`).hidden = view !== name;
  document.querySelectorAll('.tab[data-view]').forEach((b) => {
    b.classList.toggle('on', b.dataset.view === name);
    if (b.dataset.view === name) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  $('view-title').textContent = VIEW_TITLES[name];
  $('opening-name').hidden = name !== 'play';
  // The game screen is sized to fit the phone and never scrolls; the others scroll inside <main>.
  $('main').classList.toggle('fit', name === 'play');
  if (previous !== name) $('main').scrollTop = 0;
  if (name === 'home') renderHome();
  if (name === 'settings') syncSettings();
  if (name === 'openings') {
    $('detail').hidden = true;
    $('opening-list-wrap').hidden = false;
    renderOpeningList();
  }
  if (money) {
    if (name === 'openings') money.showBanner(document.querySelector('.tabbar').offsetHeight);
    else money.hideBanner();
  }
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

function bindOpenings() {
  $('opening-search').addEventListener('input', (e) => {
    state.openingsQuery = e.target.value;
    state.openingsShown = 80;
    renderOpeningList();
  });
  $('opening-list').addEventListener('click', (e) => {
    const row = e.target.closest('[data-index]');
    if (row) showOpeningDetail(Number(row.dataset.index));
  });
  $('opening-more').addEventListener('click', () => {
    state.openingsShown += 80;
    renderOpeningList();
  });
  $('step-prev').addEventListener('click', () => { detail.step = Math.max(0, detail.step - 1); renderDetail(); });
  $('step-next').addEventListener('click', () => {
    if (state.activeOpening) detail.step = Math.min(state.activeOpening.m.length, detail.step + 1);
    renderDetail();
  });
  $('detail-back').addEventListener('click', () => {
    $('detail').hidden = true;
    $('opening-list-wrap').hidden = false;
  });
  $('detail-load').addEventListener('click', () => {
    if (state.activeOpening) loadLine(state.activeOpening.m);
  });
  document.querySelectorAll('.tab[data-view]').forEach((b) => b.addEventListener('click', () => showView(b.dataset.view)));
}

// ---------- Wiring ----------

function bindPlay() {
  $('new-btn').addEventListener('click', () => openSetup());
  $('more-btn').addEventListener('click', () => {
    renderActions();
    $('music-on').checked = state.settings.music;
    openModal('more');
  });
  // Music on/off, remembered with the other settings. The change comes from a tap, so iPhone lets it play.
  $('music-on').addEventListener('change', () => {
    state.settings.music = $('music-on').checked;
    save();
    if (music) music.setEnabled(state.settings.music);
    syncMusicChip();
  });
  $('notes-item').addEventListener('click', () => { closeModal('more'); openModal('notes'); });
  $('undo-btn').addEventListener('click', undo);
  $('hint-btn').addEventListener('click', showHint);
  $('resign-btn').addEventListener('click', resign);
  $('candidates').addEventListener('click', (e) => {
    const card = e.target.closest('[data-candidate]');
    if (card) handleCandidateTap(Number(card.dataset.candidate));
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
    const { from, to } = state.pendingPromotion;
    state.pendingPromotion = null;
    playMove(from, to, btn.dataset.promote);
  });
  $('promotion-cancel').addEventListener('click', () => {
    state.pendingPromotion = null;
    render();
  });
  board = new BoardView($('board'), {
    onSquare: handleSquareTap,
    onArrow: (index) => handleCandidateTap(index),
  });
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

// ---------- Game feel (MOKE juice): coach streaks with a rising pitch, capture bursts, a high-note ending ----------
const J = () => window.MokeJuice;
const PIECE_PTS = { p: 1, n: 3, b: 3, r: 5, q: 9 };
let coachRun = null;
function sqCenter(sq) {
  const n = document.querySelector('#board [data-sq="' + sq + '"]');
  return n ? J().center(n) : [innerWidth / 2, innerHeight / 2];
}
function juiceMove(move) {
  if (!J()) return;
  const [x, y] = sqCenter(move.to);
  if (move.captured) {
    J().burst(x, y, { n: 10 + PIECE_PTS[move.captured] * 2, kind: 'dot', colors: ['#f6e6c4', '#c99f6a', '#ffc629', '#ffffff'], power: 0.8 });
    if (state.settings.mode === '1p' && move.color === humanColor()) J().float(x, y - 10, '+' + PIECE_PTS[move.captured], '#ffd34a');
  }
  if (state.game.isCheck()) J().shake(document.querySelector('.board-wrap'), 4, 220);
  if (state.game.isCheckmate()) J().hitstop(120);
}
function juiceCoach(move, rank, analysed) {
  if (!J() || !analysed) return;
  if (!coachRun) coachRun = J().riser(5);
  const [x, y] = sqCenter(move.to);
  if (rank >= 0) {
    // each coach move in a row pops a step higher; five in a row plays the level-change sound
    const levelled = coachRun.hit(x, y);
    J().float(x, y - 28, rank === 0 ? 'Best move!' : 'Top ' + (rank + 1), rank === 0 ? '#ffd34a' : '#ffffff');
    J().done(1, x, y);
    if (levelled) J().toast(J().icon('flame', 22) + '<span>5 coach moves in a row. Sharp!</span>');
    J().surprise(x, y);
  } else {
    coachRun.reset();
  }
}
function juiceResult(outcome) {
  if (!J()) return;
  const sum = coachSummary(state.coachRecords, state.game.history().length);
  if (outcome === 'win') J().high({ title: 'You won!', line: sum || 'Clean finish.', next: 'Next: try one level up', icon: 'crown' });
  else if (outcome === 'draw') J().high({ title: 'A hard-fought draw', line: sum || 'Nobody broke through.', next: 'Next: play it again for the win', icon: 'medal', quiet: true });
  else J().high({ title: 'Good fight', line: sum || 'Every game makes the next one easier.', next: 'Next: the coach can show the turning point', icon: 'bulb', quiet: true });
}
function startJuice() {
  if (!J()) return;
  J().init({
    app: 'chess', greet: false,
    cardZone: 'top', topGap: 64,
    pill: { top: 'calc(env(safe-area-inset-top) + 10px)', right: '12px', hideWhen: () => !!document.getElementById('playtitle') },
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
  bindPlay();
  bindSetup();
  bindSheetGestures();
  bindSettings();
  bindHome();
  bindOpenings();
  money = createMonetization(MONETIZATION, renderMoney);
  bindMoney();
  renderMoney();

  const saved = loadSaved();
  if (saved && saved.settings) {
    state.settings = { ...defaults, ...saved.settings };
    state.game = gameFromHistory(saved.history || []);
    state.resigned = saved.resigned === 'w' || saved.resigned === 'b' ? saved.resigned : null;
    state.recorded = Boolean(saved.recorded);
    // A finished game that comes back after a reload doesn't pop the sheet up again.
    state.nextOffered = state.game.isGameOver() || Boolean(state.resigned);
    state.lastMove = state.game.history({ verbose: true }).slice(-1).map((m) => ({ from: m.from, to: m.to }))[0] || null;
  }

  try {
    const res = await fetch('data/openings.json');
    state.openings = (await res.json()).openings;
  } catch (err) {
    console.error('[Openings] could not load data', err);
  }

  loadStats();
  applyTheme();
  sounds = createSounds();
  sounds.setEnabled(state.settings.sound);
  startJuice();
  haptics = createHaptics();
  haptics.setEnabled(state.settings.haptics);
  music = createMusic();
  music.setEnabled(state.settings.music);
  syncMusicChip();
  if (introGone) music.allow();
  startEngine();
  whenDeviceReady().then(() => money.start()).catch((err) => console.warn('[Money]', err));
  showView('home');
  refresh();
  syncSetupControls();
  syncSettings();
  markLoaded();

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch((err) => console.warn('[SW]', err));
  }
}

init();

export { state, buildCandidates, playMove, refresh };
