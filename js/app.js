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
const defaults = { mode: '1p', humanColor: 'w', level: 'normal', flipWhenBlack: true, showEnemy: false, coach: true, hints: 'always', sound: true };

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
  resultDismissed: false,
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
};

let board;
let engine;
let money;
let sounds;

// ---------- Persistence ----------

function save() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({ settings: state.settings, history: state.game.history() }));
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

  if (settings.mode === '2p') {
    if (settings.flipWhenBlack) state.flipped = game.turn() === 'b';
  } else {
    state.flipped = humanColor() === 'b';
  }

  render();
  if (gameOver()) return;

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

function keepScroll(fn) {
  const x = window.scrollX;
  const y = window.scrollY;
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  fn();
  window.scrollTo(x, y);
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
  renderCandidates(arrowsVisible);
  renderLine();
  renderOpening();
  renderMotifs(pieces);
  renderPromotion();
  renderCaptured();
  renderActions();
  $('undo-btn').disabled = (game.history().length === 0 && !state.resigned) || state.thinking;
  const over = gameOver();
  if (!over) state.resultDismissed = false;
  $('game-over').hidden = !over || state.resultDismissed;
  $('result-open').hidden = !over || !state.resultDismissed;
  if (over) {
    const result = resultText(game);
    $('result-title').textContent = result.title;
    $('result-sub').textContent = result.sub;
    $('result-icon').textContent = resultSymbol(game);
    const summary = coachSummary(state.coachRecords, game.history().length);
    $('result-summary').textContent = summary;
    $('result-summary').hidden = !summary;
  }
  renderLevelBar();
}

function describeLine(info) {
  return `${info.by} played ${info.san}: ${info.name}${info.note ? ' — ' + info.note : ''}`;
}

function renderLastMove() {
  const el = $('last-move');
  const info = state.lastInfo;
  if (!info) {
    el.textContent = '';
    return;
  }
  const lines = [];
  if (state.previousInfo) lines.push(describeLine(state.previousInfo));
  lines.push(describeLine(info));
  el.innerHTML = '';
  el.append(...lines.map((text, i) => {
    const span = document.createElement('span');
    span.className = 'last-line';
    if (i === 0 && lines.length > 1) span.classList.add('muted');
    span.textContent = text;
    return span;
  }));
}

/** Win or draw text for a finished game. */
// Game-app style result symbol: trophy for a win, flag for a loss, handshake for a draw.
function resultSymbol(game) {
  if (state.resigned) return state.settings.mode === '2p' ? '🏆' : '🏳️';
  if (!game.isCheckmate()) return '🤝';
  const winner = game.turn() === 'w' ? 'b' : 'w';
  if (state.settings.mode === '2p') return '🏆';
  return winner === humanColor() ? '🏆' : '🏳️';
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

const LEVEL_ORDER = ['novice', 'easy', 'normal', 'intermediate', 'advanced', 'master'];

/** Position the knob on the chosen level and label it. */
function renderLevelBar() {
  const index = LEVEL_ORDER.indexOf(state.settings.level);
  $('knob').style.left = `${index * 20}%`;
  $('slider-current').textContent = LEVELS[state.settings.level].label;
  document.querySelectorAll('#level-slider .tick').forEach((t) => {
    t.classList.toggle('on', t.dataset.level === state.settings.level);
  });
}

function setLevel(level) {
  if (!LEVELS[level] || level === state.settings.level) return;
  state.settings.level = level;
  save();
  renderLevelBar();
  renderStatus(analyseThreats(pieceMap(state.game), humanColor()));
}

function bindLevelBar() {
  document.querySelectorAll('#level-slider .tick').forEach((t) => {
    t.addEventListener('click', () => setLevel(t.dataset.level));
  });
}

function findKing(pieces, color) {
  for (const [sq, p] of pieces) if (p.type === 'k' && p.color === color) return sq;
  return null;
}

function renderStatus(coach) {
  const { game, settings } = state;
  const side = game.turn() === 'w' ? 'White' : 'Black';
  let text;
  if (state.resigned) {
    text = `${resultText(game).sub}. ${resultText(game).title}.`;
  } else if (game.isCheckmate()) {
    text = `Checkmate. ${game.turn() === 'w' ? 'Black' : 'White'} wins.`;
  } else if (game.isStalemate()) {
    text = 'Stalemate. Draw.';
  } else if (game.isDraw()) {
    text = 'Draw.';
  } else {
    text = `${side} to move`;
    if (game.isCheck()) text += ' · Check!';
    if (settings.mode === '1p') {
      text += state.thinking ? ' · Computer is thinking…' : (isHumanTurn() ? ' · Your move' : '');
    }
  }
  $('status').textContent = text;
  $('status-sub').textContent = settings.mode === '1p'
    ? `You play ${humanColor() === 'w' ? 'White' : 'Black'} vs the computer (${LEVELS[settings.level].label})`
    : 'Two players on one device';

  const threats = coach.threatened.length;
  const captures = coach.capturable.length;
  let summary = threats
    ? `${threats} of your pieces ${threats === 1 ? 'is' : 'are'} under attack`
    : 'Nothing of yours is under attack';
  if (captures) summary += ` · you can capture ${captures === 1 ? 'a piece' : captures + ' pieces'}`;
  $('threat-summary').textContent = settings.coach ? summary : 'Coach is off';
  $('engine-error').hidden = !(engine && engine.failed);
}

function renderLine() {
  const el = $('line-preview');
  const idx = state.candidateIdx ?? 0;
  const c = state.candidates[idx];
  if (!state.settings.coach || !c || !c.line || c.line.length < 2 || !isHumanTurn()) {
    el.textContent = '';
    return;
  }
  el.textContent = `Calculated ${c.line.length} moves ahead (${c.san} first): ${c.line.join(' → ')}`;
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
    card.innerHTML = '<span class="badge"></span><span class="body"><span class="line1"><span class="san"></span><span class="name"></span></span><span class="note"></span></span><span class="score"></span>';
    card.querySelector('.badge').textContent = String(i + 1);
    card.querySelector('.score').textContent = c.score;
    card.querySelector('.san').textContent = c.san;
    card.querySelector('.name').textContent = c.name;
    if (c.risky) card.classList.add('risky');
    card.querySelector('.note').textContent = state.candidateIdx === i
      ? 'Tap again to play it'
      : (c.risky ? 'Can be taken back here' : c.note);
    container.appendChild(card);
  });
}

function renderOpening() {
  const history = state.game.history();
  const ctx = openingContext(state.openings, history);
  const nameEl = $('opening-name');
  if (ctx.current) {
    nameEl.textContent = `${ctx.current.name} (${ctx.current.eco})`;
  } else {
    nameEl.textContent = history.length ? 'Out of book' : 'Starting position';
  }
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
  const colourClass = state.game.turn() === 'w' ? 'white' : 'black';
  for (const btn of modal.querySelectorAll('[data-promote]')) {
    const svg = btn.querySelector('svg');
    svg.setAttribute('class', `piece ${colourClass}`);
    svg.querySelector('use').setAttribute('href', `#${state.game.turn()}-${btn.dataset.promote}`);
  }
}

/** Captured pieces and the material lead, in the strips above and below the board. */
function renderCaptured() {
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
  resign.textContent = state.resignArmed ? 'Tap to confirm' : 'Resign';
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
  // In a game against the computer you resign; with a friend, the side to move resigns.
  state.resigned = state.settings.mode === '1p' ? humanColor() : state.game.turn();
  if (engine) engine.cancelAll();
  state.token++;
  state.thinking = false;
  state.resultDismissed = false;
  clearSelection();
  sounds.play('end');
  render();
}

function playMoveSound(move) {
  if (!sounds) return;
  if (state.game.isCheckmate() || state.game.isDraw()) sounds.play('end');
  else if (state.game.isCheck()) sounds.play('check');
  else if (move.captured) sounds.play('capture');
  else sounds.play('move');
}

// ---------- Settings / menu ----------

function syncSetupControls() {
  const s = state.settings;
  document.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === s.mode));
  $('level-select').value = s.level;
  $('side-select').value = s.humanColor;
  $('flip-when-black').checked = s.flipWhenBlack;
  $('show-enemy').checked = s.showEnemy;
  $('coach-on').checked = s.coach;
  $('hints-select').value = s.hints;
  $('sound-on').checked = s.sound;
  $('hints-row').hidden = !s.coach;
  $('side-row').hidden = s.mode !== '1p';
  $('flip-row').hidden = s.mode !== '2p';
}

function bindSetup() {
  document.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => {
    state.settings.mode = b.dataset.mode;
    syncSetupControls();
  }));
  $('side-select').addEventListener('change', (e) => { state.settings.humanColor = e.target.value; });
  $('level-select').addEventListener('change', (e) => { state.settings.level = e.target.value; });
  $('flip-when-black').addEventListener('change', (e) => { state.settings.flipWhenBlack = e.target.checked; });
  $('show-enemy').addEventListener('change', (e) => { state.settings.showEnemy = e.target.checked; });
  $('coach-on').addEventListener('change', (e) => { state.settings.coach = e.target.checked; syncSetupControls(); });
  $('hints-select').addEventListener('change', (e) => { state.settings.hints = e.target.value; });
  $('sound-on').addEventListener('change', (e) => {
    state.settings.sound = e.target.checked;
    sounds.setEnabled(e.target.checked);
    save();
  });
  $('start-btn').addEventListener('click', () => {
    closeModal('setup');
    startNewGame();
  });
  document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => closeModal(b.dataset.close)));
}

function openModal(id) { $(id).hidden = false; }
function closeModal(id) { $(id).hidden = true; }

// ---------- Openings view ----------

function renderOpeningList() {
  const list = $('opening-list');
  list.replaceChildren();
  const results = searchOpenings(state.openings, state.openingsQuery, 1000);
  const shown = results.slice(0, state.openingsShown);
  $('opening-count').textContent = `${results.length} line${results.length === 1 ? '' : 's'}`;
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
  $('play-view').hidden = name !== 'play';
  $('openings-view').hidden = name !== 'openings';
  document.querySelectorAll('[data-view]').forEach((b) => b.classList.toggle('on', b.dataset.view === name));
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
  document.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => showView(b.dataset.view)));
}

// ---------- Wiring ----------

function bindPlay() {
  $('new-btn').addEventListener('click', () => { syncSetupControls(); openModal('setup'); });
  $('again-btn').addEventListener('click', () => startNewGame());
  $('result-close').addEventListener('click', () => { state.resultDismissed = true; render(); });
  $('result-open').addEventListener('click', () => { state.resultDismissed = false; render(); });
  $('menu-btn').addEventListener('click', () => { syncSetupControls(); openModal('setup'); });
  $('undo-btn').addEventListener('click', undo);
  $('hint-btn').addEventListener('click', showHint);
  $('resign-btn').addEventListener('click', resign);
  $('flip-now').addEventListener('click', () => {
    state.flipped = !state.flipped;
    closeModal('setup');
    render();
  });
  $('candidates').addEventListener('click', (e) => {
    const card = e.target.closest('[data-candidate]');
    if (card) {
      keepScroll(() => handleCandidateTap(Number(card.dataset.candidate)));
      // Browsers can scroll after the click handler returns; restore again on the next frame.
      const { scrollX, scrollY } = window;
      requestAnimationFrame(() => window.scrollTo(scrollX, scrollY));
    }
  });
  $('book-next').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-book-san]');
    if (!chip || !allowedToMove()) return;
    const wanted = normaliseHistory([chip.dataset.bookSan])[0];
    const move = state.game.moves({ verbose: true }).find((m) => normaliseHistory([m.san])[0] === wanted);
    if (move) playMove(move.from, move.to, move.promotion);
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

async function init() {
  bindPlay();
  bindSetup();
  bindLevelBar();
  bindOpenings();
  money = createMonetization(MONETIZATION, renderMoney);
  bindMoney();
  renderMoney();

  const saved = loadSaved();
  if (saved && saved.settings) {
    state.settings = { ...defaults, ...saved.settings };
    state.game = gameFromHistory(saved.history || []);
    state.lastMove = state.game.history({ verbose: true }).slice(-1).map((m) => ({ from: m.from, to: m.to }))[0] || null;
  }

  try {
    const res = await fetch('data/openings.json');
    state.openings = (await res.json()).openings;
  } catch (err) {
    console.error('[Openings] could not load data', err);
  }

  sounds = createSounds();
  sounds.setEnabled(state.settings.sound);
  startEngine();
  whenDeviceReady().then(() => money.start()).catch((err) => console.warn('[Money]', err));
  refresh();
  showView('play');
  syncSetupControls();

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch((err) => console.warn('[SW]', err));
  }
}

init();

export { state, buildCandidates, playMove, refresh };
