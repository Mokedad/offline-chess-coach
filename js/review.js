// After a game: the result under the board, and the look back that steps through every move with the coach.
import { Chess } from '../lib/chess.js';
import { $, make, icon, setBadge, STILL } from './ui.js';
import { LEVELS, renderClimb, nextLevel } from './levels.js';
import { GRADES, summarise, explainMove } from './coach.js';
import { pieceMap } from './analysis.js';
import { judge } from './judge.js';

const NS = 'http://www.w3.org/2000/svg';
const RING = 2 * Math.PI * 20;
const TONE = { good: '#22a45a', fair: '#c99a2e', warn: '#e07b1a', bad: '#e11d48' };

/**
 * ctx: { state, engine, sounds, result, render, startLevel, openLevels, playFriend, practiseFrom, backToReview, sideChip, swapSide, graded }
 * The board arrives later through setBoard.
 */
export function createReview(ctx) {
  const { state } = ctx;
  let board = null;
  let filling = false;
  let positions = { key: '', fens: [], moves: [] };

  /** Every position of the game, worked out once. */
  function track() {
    const moves = state.game.history({ verbose: true });
    const key = moves.map((m) => m.san).join(' ');
    if (positions.key !== key || !positions.fens.length) {
      const g = new Chess();
      const fens = [g.fen()];
      for (const m of moves) { g.move(m.san); fens.push(g.fen()); }
      positions = { key, fens, moves };
    }
    return positions;
  }

  const coached = (ply) => state.settings.mode === '2p' || (ply % 2 === 0 ? 'w' : 'b') === state.settings.humanColor;
  const recordAt = (ply) => state.records.find((r) => r.ply === ply) || null;
  const wanted = () => track().moves.map((_, i) => i).filter(coached);
  const missing = () => wanted().filter((ply) => !recordAt(ply));

  /** Grade whatever wasn't graded while the game was on. Stops by itself when a new game starts. */
  async function fill() {
    const engine = ctx.engine();
    if (filling || !engine || engine.failed) return;
    filling = true;
    const token = state.token;
    try {
      for (let next = missing()[0]; next !== undefined; next = missing()[0]) {
        const { fens, moves } = track();
        const m = moves[next];
        const p = moves[next - 1];
        // Nothing left to grade when only one move was legal, but the graph still needs its numbers.
        const rec = await judge(engine, { fen: fens[next], uci: m.from + m.to + (m.promotion || ''), ply: next, ms: engine.inline ? 200 : 300, prev: p ? { to: p.to, captured: p.captured } : null });
        if (token !== state.token || !rec) return;
        state.records = [...state.records.filter((r) => r.ply !== next), rec].sort((a, b) => a.ply - b.ply);
        if (state.review) renderReview();
        else renderEnd();
      }
      if (token === state.token) ctx.graded(accuracy());
    } finally {
      filling = false;
    }
  }

  const mine = () => state.records.filter((r) => coached(r.ply));
  const accuracy = () => (missing().length ? null : summarise(mine()).accuracy);

  // ---------- The result ----------

  function renderEnd() {
    const { settings } = state;
    const solo = settings.mode === '1p';
    const res = ctx.result();
    const sum = summarise(mine());
    const art = $('end-art');
    const name = res.tone === 'win' ? 'trophy' : res.tone === 'draw' ? 'medal' : 'bulb';
    if (art.dataset.art !== name) { art.dataset.art = name; art.innerHTML = icon(name); }
    $('end-title').textContent = res.title;
    $('end-sub').textContent = res.sub;

    const left = missing().length;
    const total = wanted().length;
    const ring = $('end-acc');
    ring.hidden = !solo || total < 3;
    if (!ring.hidden) {
      const shown = left ? (total - left) / total : (sum.accuracy || 0) / 100;
      $('acc-fg').style.strokeDasharray = `${RING}`;
      $('acc-fg').style.strokeDashoffset = `${RING * (1 - shown)}`;
      ring.classList.toggle('busy', left > 0);
      $('acc-num').textContent = left ? '' : `${sum.accuracy}%`;
      ring.setAttribute('aria-label', left ? 'The coach is checking your moves' : `${sum.accuracy} percent accurate`);
    }

    const turn = $('end-turn');
    turn.hidden = total === 0;
    const t = sum.turning;
    $('end-dot').className = `g-dot ${t ? GRADES[t.grade].tone : 'good'}`;
    $('end-say').textContent = t ? `${moveNo(t.ply)} ${t.san}: ${inShort(t)}`
      : left ? `Checking your moves, ${total - left} of ${total}` : solo ? 'No slips in this game. Well played.' : 'No slips from either of you.';

    const again = Boolean(state.practice);
    const beaten = state.stats.beaten || {};
    const up = solo && res.tone === 'win' ? nextLevel(settings.level) : null;
    $('end-next-label').textContent = again ? 'That was practice' : up ? `Next up: ${LEVELS[up].label}` : solo ? 'Play again' : 'Another game?';
    $('end-climb').hidden = !solo || again;
    $('end-side').hidden = !solo || again;
    $('end-two').hidden = solo && !again;
    $('again-btn').textContent = again ? 'Try it again' : 'Play again';
    $('end-pc').textContent = again ? 'Back to your game' : 'Play the computer';
    if (solo && !again) {
      renderClimb($('end-climb'), { current: settings.level, suggest: up || settings.level, beaten, onPick: ctx.startLevel });
      ctx.sideChip($('end-side'));
    }
  }

  // Records saved before a checkmate was counted still say so in words.
  const allowedMate = (rec) => rec.allows || (/force checkmate/.test(rec.text) ? 1 : 0);

  /** True when the other side had something good after this slip and didn't play it, so the chance came back. */
  function letOff(rec) {
    if (rec.grade !== 'slip' && rec.grade !== 'blunder') return false;
    const { moves } = track();
    const next = moves[rec.ply + 1];
    if (!next || next.san === rec.reply) return false;
    const white = rec.ply % 2 === 0;
    const mineAt = (v) => (white ? v : 100 - v);
    const later = recordAt(rec.ply + 2);
    if (later) return mineAt(later.before) >= mineAt(rec.after) + 15;
    return state.game.isCheckmate() && moves.length === rec.ply + 3;
  }

  const foeOf = (rec) => (rec.ply % 2 ? 'White' : 'Black');

  /** The slip in one line for the result: when the other side never took the chance, say that too. */
  function inShort(rec) {
    if (allowedMate(rec) && letOff(rec)) return `${foeOf(rec)} had a forced checkmate here and missed it. ${rec.bestSan} was safer.`;
    return rec.text;
  }

  // Only when the words name what the other side could have done: otherwise "missed it" would point at nothing.
  const inFull = (rec) => ((allowedMate(rec) || (rec.reply && rec.text.includes(rec.reply))) && letOff(rec) ? `${rec.text} ${foeOf(rec)} missed it.` : rec.text);

  const moveNo = (ply) => `${Math.floor(ply / 2) + 1}${ply % 2 ? '...' : '.'}`;

  // ---------- Looking back ----------

  /** Open on the turning point when there is one, else on the last move. */
  function open(ply = null) {
    const { moves } = track();
    if (!moves.length) return;
    const t = summarise(mine()).turning;
    state.review = { ply: Math.max(1, Math.min(moves.length, ply ?? (t ? t.ply + 1 : moves.length))) };
    board.settle();
    ctx.render();
    fill();
  }

  function close() {
    state.review = null;
    board.settle();
    ctx.render();
  }

  function go(ply, slide = true) {
    const { moves } = track();
    const next = Math.max(0, Math.min(moves.length, ply));
    if (!state.review || next === state.review.ply) return;
    const forward = slide && next === state.review.ply + 1;
    state.review.ply = next;
    board.settle();
    if (forward) {
      const m = moves[next - 1];
      state.animate = { from: m.from, to: m.to, ms: 320 };
      ctx.sounds().play(m.captured ? 'capture' : 'move');
    }
    ctx.render();
  }

  const slips = () => state.records.filter((r) => coached(r.ply) && (r.grade === 'slip' || r.grade === 'blunder')).map((r) => r.ply + 1);
  function nextSlip() {
    const list = slips();
    if (list.length) go(list.find((p) => p > state.review.ply) || list[0], false);
  }

  /** The move the player would like another go at: before their slip, or simply this position. */
  function tryFrom() {
    const { ply } = state.review;
    const rec = recordAt(ply - 1);
    return rec && coached(ply - 1) && (rec.grade === 'slip' || rec.grade === 'blunder' || rec.grade === 'okay') ? ply - 1 : ply;
  }

  function boardState() {
    const { fens, moves } = track();
    const { ply } = state.review;
    const m = moves[ply - 1];
    const game = new Chess(fens[ply]);
    const rec = recordAt(ply - 1);
    const arrows = [];
    if (rec && rec.bestUci && rec.bestUci !== rec.uci && rec.grade !== 'best') {
      arrows.push({ from: rec.bestUci.slice(0, 2), to: rec.bestUci.slice(2, 4), rank: 0, color: '#22c55e' });
    }
    const pieces = pieceMap(game);
    const king = game.isCheck() ? [...pieces].find(([, p]) => p.type === 'k' && p.color === game.turn())[0] : null;
    return { ...STILL, pieces, flipped: state.flipped, faceToFace: false, last: m ? { from: m.from, to: m.to } : null, check: king, arrows,
      fallen: ply === moves.length && game.isCheckmate() ? king : null };
  }

  function renderReview() {
    const { fens, moves } = track();
    const { ply } = state.review;
    const m = moves[ply - 1];
    const rec = recordAt(ply - 1);
    const badge = $('rv-badge');
    if (rec) setBadge(badge, rec.grade);
    else setBadge(badge, null, !m ? 'Start' : coached(ply - 1) ? 'Checking' : 'Computer');
    $('rv-move').textContent = m ? `${moveNo(ply - 1)} ${m.san}` : 'The first move';
    const p = moves[ply - 2];
    $('rv-say').textContent = !m ? 'Step through the game, or drag along the graph.'
      : rec ? inFull(rec) : explainMove(fens[ply - 1], m.from + m.to + (m.promotion || ''), p ? { to: p.to, captured: p.captured } : null).long;
    $('rv-prev').disabled = ply === 0;
    $('rv-next').disabled = ply === moves.length;
    const n = slips().length;
    const slip = $('rv-slip');
    slip.disabled = n === 0;
    slip.textContent = n ? (n === 1 ? 'The slip' : 'Next slip') : missing().length ? 'Checking' : 'No slips';
    const again = tryFrom();
    const tryBtn = $('rv-try');
    tryBtn.textContent = again < ply ? 'Try that again' : 'Play from here';
    tryBtn.disabled = new Chess(fens[again]).isGameOver();
    renderGraph();
  }

  // ---------- The graph: who was winning after each move ----------

  /** The chance of winning after each ply, seen from the player's side (White's in a two-player game). */
  function chances() {
    const { moves } = track();
    const seen = new Array(moves.length + 1).fill(null);
    for (const r of state.records) {
      if (r.ply >= moves.length) continue;
      if (seen[r.ply] === null) seen[r.ply] = r.before;
      seen[r.ply + 1] = r.after;
    }
    if (state.game.isCheckmate()) seen[moves.length] = state.game.turn() === 'b' ? 100 : 0;
    seen[0] ??= 52;
    for (let i = 1; i < seen.length; i++) seen[i] ??= seen[i - 1];
    const black = state.settings.mode === '1p' && state.settings.humanColor === 'b';
    return black ? seen.map((v) => 100 - v) : seen;
  }

  function renderGraph() {
    const box = $('rv-graph');
    const values = chances();
    const w = 300;
    const h = 60;
    const x = (i) => (values.length < 2 ? 0 : (i / (values.length - 1)) * w);
    const y = (v) => 3 + (1 - v / 100) * (h - 6);
    const line = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.innerHTML = `<path class="rv-area" d="${line}L${w},${h}L0,${h}Z"/><path class="rv-half" d="M0,${h / 2}H${w}"/><path class="rv-line" d="${line}"/>`;
    const dots = document.createDocumentFragment();
    for (const r of state.records) {
      if (!coached(r.ply) || !(r.grade === 'slip' || r.grade === 'blunder') || r.ply + 1 >= values.length) continue;
      const d = make('i', 'rv-dot');
      d.style.cssText = `left:${(x(r.ply + 1) / w) * 100}%;top:${(y(values[r.ply + 1]) / h) * 100}%;background:${TONE[GRADES[r.grade].tone]}`;
      dots.append(d);
    }
    const now = make('i', 'rv-now');
    const at = state.review.ply;
    now.style.cssText = `left:${(x(at) / w) * 100}%;top:${(y(values[at]) / h) * 100}%`;
    const label = make('span', 'rv-label', state.settings.mode === '1p' ? 'You ahead' : 'White ahead');
    box.replaceChildren(svg, dots, now, label);
    box.setAttribute('aria-valuemin', '0');
    box.setAttribute('aria-valuemax', String(values.length - 1));
    box.setAttribute('aria-valuenow', String(at));
  }

  function bind() {
    $('end-turn').addEventListener('click', () => open());
    $('again-btn').addEventListener('click', () => { if (state.practice) ctx.practiseFrom(state.practice.start, 0); else ctx.playFriend(); });
    $('end-pc').addEventListener('click', () => { if (state.practice) ctx.backToReview(); else ctx.openLevels(); });
    $('end-side').addEventListener('click', () => { ctx.swapSide(); renderEnd(); });
    $('rv-done').addEventListener('click', close);
    $('rv-prev').addEventListener('click', () => go(state.review.ply - 1));
    $('rv-next').addEventListener('click', () => go(state.review.ply + 1));
    $('rv-slip').addEventListener('click', nextSlip);
    $('rv-try').addEventListener('click', () => ctx.practiseFrom(tryFrom(), state.review.ply));
    const box = $('rv-graph');
    let held = false;
    const scrub = (e) => {
      const r = box.getBoundingClientRect();
      go(Math.round(((e.clientX - r.left) / r.width) * track().moves.length), false);
    };
    box.addEventListener('pointerdown', (e) => { held = true; try { box.setPointerCapture(e.pointerId); } catch { /* fine without */ } scrub(e); });
    box.addEventListener('pointermove', (e) => { if (held) scrub(e); });
    for (const t of ['pointerup', 'pointercancel']) box.addEventListener(t, () => { held = false; });
    box.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft') go(state.review.ply - 1);
      else if (e.key === 'ArrowRight') go(state.review.ply + 1);
      else return;
      e.preventDefault();
    });
  }

  return { setBoard: (b) => { board = b; }, bind, fill, open, close, go, renderEnd, renderReview, boardState, missing, accuracy, turning: () => summarise(mine()).turning };
}
