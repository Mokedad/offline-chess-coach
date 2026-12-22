// The coach's judgement: what a move does in plain words, how good it was, and where a game turned.
// Pure functions with no DOM. Every claim is worked out on the board (legal moves and exchanges counted
// to the end) or read from the engine's own lines, so the advice never disagrees with the engine.
import { Chess } from '../lib/chess.js';
import { Position, sqFromName, sqName } from './engine-core.js';
import { attackMap, pieceMap } from './analysis.js';

const VAL = [0, 1, 3, 3, 5, 9, 50]; // by engine piece type: pawn, knight, bishop, rook, queen, king
const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 50 };
const LETTER = ' pnbrqk';
export const NAME = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const CENTRE = ['d4', 'e4', 'd5', 'e5'];
const SIDE = { w: 'White', b: 'Black' };
const other = (c) => (c === 'w' ? 'b' : 'w');

// ---------------------------------------------------------------- Exchanges

/** What the side to move wins by capturing on `sq` with best play on both sides (0 if nothing). In pawns. */
function swap(pos, sq) {
  if (!pos.attacked(sq, pos.side)) return 0;
  let pick = 0;
  let cheapest = 99;
  for (const m of pos.legalMoves()) {
    if (((m >> 7) & 127) !== sq) continue;
    const v = VAL[pos.board[m & 127] & 7];
    if (v < cheapest) { cheapest = v; pick = m; }
  }
  if (!pick) return 0;
  const won = VAL[pos.board[sq] & 7];
  pos.make(pick);
  const back = swap(pos, sq);
  pos.unmake();
  return Math.max(0, won - back);
}

/** The same position with `side` to move, or null when the other king would be standing in check. */
function asIf(fen, side) {
  const p = fen.split(' ');
  if (p[1] !== side) { p[1] = side; p[3] = '-'; }
  const pos = new Position(p.join(' '));
  return pos.inCheck(side === 'w' ? 1 : 0) ? null : pos;
}

function pieces(pos, color) {
  const out = [];
  for (let sq = 0; sq < 128; sq++) {
    if (sq & 0x88) { sq += 7; continue; }
    const p = pos.board[sq];
    if (p && (p >> 3) === (color === 'w' ? 0 : 1)) out.push([sq, p & 7]);
  }
  return out;
}

/** Pieces of `side` the other side could win right now: [{ sq, type, loss, kind }], dearest first. */
export function dangers(fen, side) {
  const pos = asIf(fen, other(side));
  if (!pos) return [];
  const out = [];
  for (const [sq, type] of pieces(pos, side)) {
    if (type === 6) continue;
    const loss = swap(pos, sq);
    if (loss > 0) out.push({ sq: sqName(sq), type: LETTER[type], loss, kind: loss === VAL[type] ? 'hanging' : 'lower-attacker' });
  }
  return out.sort((a, b) => b.loss - a.loss);
}

/** Enemy pieces `side` could win right now: [{ sq, type, gain, kind }], dearest first. */
export function prizes(fen, side) {
  const pos = asIf(fen, side);
  if (!pos) return [];
  const out = [];
  for (const [sq, type] of pieces(pos, other(side))) {
    if (type === 6) continue;
    const gain = swap(pos, sq);
    if (gain > 0) out.push({ sq: sqName(sq), type: LETTER[type], gain, kind: gain === VAL[type] ? 'free' : 'winning' });
  }
  return out.sort((a, b) => b.gain - a.gain);
}

// ---------------------------------------------------------------- What a move does

const cap = (s) => s[0].toUpperCase() + s.slice(1);

/** Net material for the side making `uci` once the captures on its target square are played out. */
function captureNet(fen, uci) {
  const pos = new Position(fen);
  const to = sqFromName(uci.slice(2, 4));
  const move = pos.legalMoves().find((m) => sqName(m & 127) === uci.slice(0, 2) && ((m >> 7) & 127) === to);
  if (!move) return 0;
  const taken = VAL[pos.board[to] & 7] || 1; // an empty target square means en passant
  pos.make(move);
  const back = swap(pos, to);
  pos.unmake();
  return taken - back;
}

/** True when the piece lands where it can be taken at a loss, once every capture there is played out. */
export function isRisky(fen, uci) {
  const pos = new Position(fen);
  const to = sqFromName(uci.slice(2, 4));
  const move = pos.legalMoves().find((m) => sqName(m & 127) === uci.slice(0, 2) && ((m >> 7) & 127) === to);
  if (!move) return false;
  const taken = VAL[pos.board[to] & 7];
  pos.make(move);
  const back = swap(pos, to);
  pos.unmake();
  return back > taken;
}

/**
 * A move in plain words. `short` fits on a card ("Wins a pawn"); `long` is a full sentence.
 * @param prev the move just before it ({ to, captured }), so taking back is called taking back
 */
export function explainMove(fen, uci, prev = null) {
  const game = new Chess(fen);
  const before = pieceMap(game);
  const move = game.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  if (!move) return { san: uci, short: '', long: '' };
  const me = move.color;
  const foe = other(me);
  const after = pieceMap(game);
  const piece = NAME[move.piece];
  const facts = []; // [short, long], most important first
  const fenAfter = game.fen();
  const castled = move.flags.includes('k') || move.flags.includes('q');

  if (game.isCheckmate()) return { san: move.san, short: 'Checkmate', long: 'Checkmate. The game is won.' };
  if (move.promotion) facts.push([`New ${NAME[move.promotion]}`, `turns the pawn into a ${NAME[move.promotion]}`]);
  if (castled) facts.push(['Castles', 'tucks the king away and wakes up the rook']);

  if (move.captured) {
    const net = captureNet(fen, uci);
    const what = NAME[move.captured];
    if (prev && prev.captured && prev.to === move.to) facts.push([`Takes back`, `takes the ${what} back`]);
    else if (net >= VALUE[move.captured]) facts.push([`Wins a ${what}`, `wins a ${what}`]);
    else if (net > 0) facts.push(['Wins material', `takes the ${what} and comes out ahead`]);
    else if (net === 0) facts.push([VALUE[move.captured] === VALUE[move.piece] && move.captured === move.piece ? `Trades ${what}s` : 'Even trade', move.captured === move.piece ? `trades ${what}s` : `trades the ${piece} for the ${what}`]);
    else facts.push(['Sacrifice', `gives up the ${piece} for the ${what}`]);
  }

  // What the moved piece now hits. Only targets that would really be won count.
  const landed = move.promotion || move.piece;
  const safe = !dangers(fenAfter, me).some((d) => d.sq === move.to);
  const check = game.isCheck();
  const hits = [];
  if (safe && !castled) {
    const now = attackMap(after, me);
    const old = attackMap(before, me);
    const worth = check ? null : new Map(prizes(fenAfter, me).map((p) => [p.sq, p]));
    for (const [sq, p] of after) {
      if (p.color !== foe || p.type === 'k') continue;
      if (!(now.get(sq) || []).some((a) => a.from === move.to)) continue;
      if ((old.get(sq) || []).some((a) => a.from === move.from)) continue; // it was attacking that already
      if (worth ? worth.has(sq) : VALUE[p.type] > VALUE[landed]) hits.push({ sq, type: p.type });
    }
    hits.sort((a, b) => VALUE[b.type] - VALUE[a.type]);
  }
  if (check && hits.length) facts.push(['Check and attack', `gives check and hits the ${NAME[hits[0].type]} on ${hits[0].sq}`]);
  else if (check) facts.push(['Check', 'gives check']);
  else if (hits.length >= 2) facts.push(['Fork', `attacks the ${NAME[hits[0].type]} on ${hits[0].sq} and the ${NAME[hits[1].type]} on ${hits[1].sq} at once`]);

  const fromCheck = new Chess(fen).isCheck();
  if (fromCheck) facts.push(['Gets out of check', 'gets the king out of check']);
  const was = fromCheck ? [] : dangers(fen, me);
  const still = new Set(dangers(fenAfter, me).map((d) => d.sq));
  const moved = was.find((d) => d.sq === move.from);
  if (moved && safe && !move.captured) facts.push([`Saves the ${piece}`, `moves the ${piece} out of danger`]);
  const kept = was.find((d) => d.sq !== move.from && !still.has(d.sq) && after.get(d.sq) && after.get(d.sq).color === me);
  if (kept) facts.push([`Protects ${kept.sq}`, `keeps the ${NAME[kept.type]} on ${kept.sq} safe`]);
  if (!check && hits.length === 1) facts.push([`Attacks the ${NAME[hits[0].type]}`, `attacks the ${NAME[hits[0].type]} on ${hits[0].sq}`]);

  const home = me === 'w' ? '1' : '8';
  const rank = me === 'w' ? Number(move.to[1]) : 9 - Number(move.to[1]);
  if ((move.piece === 'n' || move.piece === 'b') && move.from[1] === home && move.to[1] !== home) facts.push([`${cap(piece)} comes out`, `brings the ${piece} into the game`]);
  if (move.piece === 'p' && !move.captured) {
    if (CENTRE.includes(move.to)) facts.push(['Takes the centre', 'puts a pawn in the centre']);
    else if (clearRoad(after, move.to, me) && rank >= 5) facts.push(['Runs for a queen', 'pushes a pawn that nothing blocks from becoming a queen']);
    else if (opensBishop(before, after, me)) facts.push(['Frees a bishop', 'opens the way for a bishop']);
    else if (rank === 3 && 'cdef'.includes(move.to[0]) && move.to !== (me === 'w' ? 'f3' : 'f6')) facts.push(['Backs the centre', 'backs up the centre with a pawn']);
    else if (rank >= 4) facts.push(['Gains space', 'gains space with a pawn']);
    else facts.push(['Small pawn move', 'makes a small pawn move']);
  }
  if (move.piece === 'r' && !castled && fileIsOpen(after, move.to[0]) && !fileIsOpen(before, move.from[0])) facts.push(['Open file', `puts the rook on the open ${move.to[0]}-file`]);
  if (move.piece === 'k' && !castled) facts.push(few(after) ? ['Walks the king in', 'brings the king into the fight'] : ['Moves the king', 'moves the king']);
  if (!facts.length) {
    // A quiet move: say what the piece now looks after, or that it can simply reach more from there.
    const mineNow = attackMap(after, me);
    const mineOld = attackMap(before, me);
    const foes = attackMap(after, foe);
    const guards = [...after].filter(([sq, p]) => p.color === me && p.type !== 'k' && sq !== move.to
      && (mineNow.get(sq) || []).some((a) => a.from === move.to) && !(mineOld.get(sq) || []).some((a) => a.from === move.from)
      && ((foes.get(sq) || []).length || !(mineOld.get(sq) || []).length))
      .sort((a, b) => VALUE[b[1].type] - VALUE[a[1].type])[0];
    const reach = (map, from) => [...map.values()].filter((list) => list.some((a) => a.from === from)).length;
    if (guards) facts.push([`Guards the ${NAME[guards[1].type]}`, `guards the ${NAME[guards[1].type]} on ${guards[0]}`]);
    else if (reach(mineNow, move.to) >= reach(mineOld, move.from) + 2) facts.push(['More room', `gives the ${piece} more room`]);
    else facts.push(['Quiet move', `steps the ${piece} to ${move.to}`]);
  }

  const [a, b] = facts[0][0] === 'Fork' ? [facts[0]] : facts;
  return { san: move.san, short: a[0], long: `${cap(a[1])}${b ? ` and ${b[1]}` : ''}.` };
}

function clearRoad(map, sq, color) {
  const f = sq.charCodeAt(0);
  const r = Number(sq[1]);
  for (const [s, p] of map) {
    if (p.type !== 'p' || p.color === color || Math.abs(s.charCodeAt(0) - f) > 1) continue;
    if (color === 'w' ? Number(s[1]) > r : Number(s[1]) < r) return false;
  }
  return true;
}
const fileIsOpen = (map, file) => ![...map].some(([s, p]) => p.type === 'p' && s[0] === file);
const few = (map) => [...map.values()].filter((p) => p.type !== 'p' && p.type !== 'k').length <= 4;
function opensBishop(before, after, color) {
  const reach = (map) => {
    let n = 0;
    for (const [sq, list] of attackMap(map, color)) if (!map.has(sq) || map.get(sq).color !== color) n += list.filter((a) => a.type === 'b').length;
    return n;
  };
  return reach(after) > reach(before) + 1;
}

// ---------------------------------------------------------------- How good a move was

/** The mover's chance of winning, 0 to 100, from an engine line { cp } or { mate }. */
export function winChance(line) {
  if (!line) return 50;
  if (line.mate !== undefined) return line.mate > 0 ? 100 : 0;
  return 100 / (1 + Math.exp(-0.0037 * Math.max(-1500, Math.min(1500, line.cp))));
}

export const GRADES = {
  best: { label: 'Best move', tone: 'good' },
  good: { label: 'Good move', tone: 'good' },
  okay: { label: 'Playable', tone: 'fair' },
  slip: { label: 'Slip', tone: 'warn' },
  blunder: { label: 'Big slip', tone: 'bad' },
};

/**
 * Grade a move from two engine lines searched together: the best move and the one played.
 * @returns {{ grade, drop, missedMate }} drop = winning chance given away, in points out of 100
 */
export function gradeMove(best, played) {
  const drop = Math.max(0, winChance(best) - winChance(played));
  const missedMate = best && best.mate > 0 && best.mate <= 3 && !(played && played.mate > 0) ? best.mate : 0;
  let grade = 'blunder';
  if (best && played && best.uci === played.uci) grade = 'best';
  else if (drop <= 1.5) grade = 'best';
  else if (drop <= 5) grade = 'good';
  else if (drop <= 10) grade = 'okay';
  else if (drop <= 20) grade = 'slip';
  if (missedMate && (grade === 'best' || grade === 'good' || grade === 'okay')) grade = 'slip';
  return { grade, drop, missedMate };
}

/** What each side wins along an engine line, stopping where the captures stop. Equal pieces cancel out. */
export function lineMaterial(fen, pv) {
  const game = new Chess(fen);
  const me = game.turn();
  let lost = [];
  let won = [];
  let end = { lost, won };
  let reply = null;
  pv.slice(0, 9).every((uci, i) => {
    const m = game.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    if (!m) return false;
    if (i === 1) reply = m.san;
    if (m.captured) {
      if (m.color === me) won = [...won, m.captured];
      else lost = [...lost, m.captured];
    }
    // Read the balance after a quiet move, so a line cut off in the middle of a trade doesn't count half of it.
    if (!m.captured && !m.promotion) end = { lost, won };
    return true;
  });
  const l = [...end.lost].sort((a, b) => VALUE[b] - VALUE[a]);
  const w = [...end.won].sort((a, b) => VALUE[b] - VALUE[a]);
  for (let i = l.length - 1; i >= 0; i--) {
    const k = w.findIndex((t) => VALUE[t] === VALUE[l[i]]);
    if (k >= 0) { w.splice(k, 1); l.splice(i, 1); }
  }
  const sum = (list) => list.reduce((n, t) => n + VALUE[t], 0);
  return { net: sum(w) - sum(l), lost: l, won: w, reply };
}

const a_ = (t) => `a ${NAME[t]}`;
const list = (types) => (types.length === 1 ? a_(types[0]) : `${a_(types[0])} and ${types.length === 2 ? a_(types[1]) : 'more'}`);

/** The other side's answer to a move, from the engine line that starts with it. */
export function replyTo(fen, { pv = [] }) {
  if (pv.length < 2) return '';
  const game = new Chess(fen);
  const go = (uci) => game.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  try { return go(pv[0]) && (go(pv[1]) || {}).san || ''; } catch { return ''; }
}

/** What a move allowed: how soon the checkmate comes and the move that starts it. */
function letsMate(foe, n, reply) {
  if (n === 1) return `It lets ${foe} checkmate at once${reply ? ` with ${reply}` : ''}.`;
  if (n > 6) return `It gives ${foe} a winning attack${reply ? `, starting with ${reply}` : ''}.`;
  return `It lets ${foe} force checkmate in ${n}${reply ? `, starting with ${reply}` : ''}.`;
}

/** One or two short sentences on a graded move. best and played are engine lines from the position before it. */
export function verdict(fen, { grade, missedMate }, best, played, prev = null) {
  const did = explainMove(fen, played.uci, prev);
  if (grade === 'best' || grade === 'good') return did.long;
  const better = explainMove(fen, best.uci, prev);
  const foe = SIDE[other(fen.split(' ')[1])];
  if (missedMate) return missedMate === 1 ? `You had checkmate with ${better.san}.` : `${better.san} would have forced checkmate in ${missedMate}.`;
  if (played.mate < 0) return `${letsMate(foe, -played.mate, replyTo(fen, played))} ${better.san} was safer.`;
  const a = lineMaterial(fen, played.pv || [played.uci]);
  const b = lineMaterial(fen, best.pv || [best.uci]);
  const takesBack = prev && prev.captured && best.uci.slice(2, 4) === prev.to && played.uci.slice(2, 4) !== prev.to;
  if (takesBack) return `${better.san} was needed, to take back the ${NAME[new Chess(fen).get(prev.to).type]}.`;
  if (a.net <= -1 && a.net < b.net && a.reply) {
    const cost = a.won.length ? `gives up ${list(a.lost)} for ${list(a.won)}` : `loses ${list(a.lost)}`;
    return `It ${cost} after ${a.reply}. ${better.san} was stronger.`;
  }
  if (b.net >= 1 && b.net > a.net) return b.lost.length ? `${better.san} would have come out ahead.` : `${better.san} would have won ${list(b.won)}.`;
  if (better.short === 'Quiet move') return `${better.san} was stronger.`;
  return `${better.san} was stronger: it ${better.long[0].toLowerCase()}${better.long.slice(1)}`;
}

/** Accuracy of one move, 0 to 100: no drop scores 100 and it falls away quickly as chances are given up. */
export const moveAccuracy = (drop) => Math.max(0, Math.min(100, 100 * Math.exp(-0.043 * drop)));

/** The whole game at a glance, from the graded moves of one player. */
export function summarise(records) {
  const graded = records.filter((r) => r && r.grade);
  if (!graded.length) return { accuracy: null, best: 0, good: 0, slips: 0, total: 0, turning: null };
  const mean = graded.reduce((s, r) => s + moveAccuracy(r.drop), 0) / graded.length;
  const slips = graded.filter((r) => r.grade === 'slip' || r.grade === 'blunder');
  const turning = slips.reduce((top, r) => (!top || r.drop > top.drop + 0.5 ? r : top), null);
  return {
    accuracy: Math.round(mean),
    best: graded.filter((r) => r.grade === 'best').length,
    good: graded.filter((r) => r.grade === 'good' || r.grade === 'okay').length,
    slips: slips.length,
    total: graded.length,
    turning,
  };
}

// ---------------------------------------------------------------- What to look at now

/** A card's few words turned into something to try: "Attacks the bishop" becomes "attack the bishop". */
function ideaFrom(short = '') {
  const known = {
    Check: 'give check', Fork: 'attack two pieces at once', 'Even trade': 'make an even trade', 'Open file': 'put a rook on an open file',
    'Small pawn move': 'make a small pawn move', 'Quiet move': '', 'More room': 'give a piece more room', Sacrifice: 'give something up to open the game', 'Check and attack': 'give check and attack at once',
  };
  if (short in known) return known[short];
  const out = short.match(/^(\w+) comes out$/);
  if (out) return `bring a ${out[1].toLowerCase()} out`;
  const verb = short.match(/^(\w+)s\b(.*)$/);
  return verb ? verb[1].toLowerCase() + verb[2] : '';
}

/** The one thing worth looking at before this move. `side` is the player being coached and is to move. */
export function lookAt(game, { candidates = [], showMoves = true, openingPlan = '', openingName = '', danger = null, prize = null } = {}) {
  const side = game.turn();
  const fen = game.fen();
  const top = candidates[0];
  if (top && top.mate > 0 && top.mate <= 3) {
    if (!showMoves) return 'There is a checkmate here. Look at every check.';
    return top.mate === 1 ? `Checkmate is on the board: ${top.san}.` : `You can force checkmate in ${top.mate}. Start with ${top.san}.`;
  }
  if (game.isCheck()) return 'You are in check: move the king, block, or take the attacker.';
  const lost = (danger || dangers(fen, side))[0];
  const win = (prize || prizes(fen, side))[0];
  // Only call something winnable when the engine agrees that taking it is one of the best moves.
  const take = win && candidates.find((c) => c.to === win.sq);
  if (take && (!lost || win.gain >= lost.loss)) return `The ${NAME[win.type]} on ${win.sq} can be won.`;
  if (lost) return `Watch out: your ${NAME[lost.type]} on ${lost.sq} can be taken.`;
  const plies = game.history().length;
  if (openingPlan && plies >= 3 && plies <= 7) return `${openingName}: ${openingPlan.split(/(?<=\.)\s/)[0]}`;
  if (plies <= 1) return side === 'w' ? 'Start in the middle: e4 or d4 opens lines for your pieces.' : 'Answer in the middle, then bring your knights out.';
  const moves = game.moves({ verbose: true });
  if (plies >= 8 && moves.some((m) => m.flags.includes('k') || m.flags.includes('q'))) return 'You can castle now. A safe king makes everything easier.';
  const home = side === 'w' ? '1' : '8';
  const map = pieceMap(game);
  const asleep = plies >= 8 && plies < 40 && ['b', 'g', 'c', 'f'].map((f) => f + home).find((sq) => {
    const p = map.get(sq);
    return p && p.color === side && p.type === (sq[0] === 'b' || sq[0] === 'g' ? 'n' : 'b') && moves.some((m) => m.from === sq);
  });
  if (asleep) return `Your ${NAME[map.get(asleep).type]} on ${asleep} is still at home. Find it a job.`;
  if (few(map)) return 'Few pieces left: bring your king in and push your free pawns.';
  const ideas = [...new Set(candidates.map((c) => ideaFrom(c.short)).filter(Boolean))].slice(0, 2);
  if (ideas.length) return `Ideas here: ${ideas.join(', or ')}.`;
  return 'Look for checks first, then captures, then threats.';
}
