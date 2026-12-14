// Small pure helpers for the play screen: captured pieces, the post-game coach summary.
// Kept free of the DOM so they can be tested in Node.

const VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const ORDER = ['q', 'r', 'b', 'n', 'p'];

/**
 * Pieces each side has captured, from chess.js verbose history.
 * Returns { w: ['q','p',...], b: [...], lead: { color: 'w'|'b'|null, points } }
 * where w lists the black pieces White has taken (strongest first).
 */
export function capturedPieces(verboseHistory) {
  const taken = { w: [], b: [] };
  let wPoints = 0;
  let bPoints = 0;
  for (const move of verboseHistory) {
    if (move.captured) taken[move.color].push(move.captured);
    // A promotion turns a pawn into a stronger piece; count the gain so the lead stays honest.
    if (move.promotion) {
      const gain = VALUES[move.promotion] - VALUES.p;
      if (move.color === 'w') wPoints += gain;
      else bPoints += gain;
    }
  }
  for (const side of ['w', 'b']) taken[side].sort((x, y) => ORDER.indexOf(x) - ORDER.indexOf(y));
  wPoints += taken.w.reduce((sum, t) => sum + VALUES[t], 0);
  bPoints += taken.b.reduce((sum, t) => sum + VALUES[t], 0);
  const diff = wPoints - bPoints;
  return { w: taken.w, b: taken.b, lead: diff === 0 ? { color: null, points: 0 } : { color: diff > 0 ? 'w' : 'b', points: Math.abs(diff) } };
}

/**
 * Records one of the player's moves: rank 0-2 if it was one of the coach's top three,
 * -1 if it was not, and nothing when no analysis was ready. Keeps the list in step with undo.
 */
export function recordCoachMove(records, ply, candidates, uci) {
  const kept = records.filter((r) => r.ply < ply);
  if (!candidates || candidates.length === 0) return kept;
  const rank = candidates.findIndex((c) => c.uci === uci);
  kept.push({ ply, rank });
  return kept;
}

/** Summary line for the result box, or '' when there is too little to say. */
export function coachSummary(records, plies) {
  const counted = records.filter((r) => r.ply < plies);
  if (counted.length < 3) return '';
  const best = counted.filter((r) => r.rank === 0).length;
  const top3 = counted.filter((r) => r.rank >= 0).length;
  const total = counted.length;
  const pct = Math.round((top3 / total) * 100);
  return `You played one of the coach's top 3 moves ${top3} of ${total} times (${pct}%), and its first choice ${best} time${best === 1 ? '' : 's'}.`;
}

