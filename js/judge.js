// Grades one move with the engine: the best move against the one played, searched side by side.
import { gradeMove, verdict, winChance, explainMove, replyTo } from './coach.js';

const worth = (line) => (line.mate !== undefined ? (line.mate > 0 ? 1e5 - line.mate : -1e5 - line.mate) : line.cp);

/**
 * @param engine CoachEngine
 * @param o { fen, uci, ply, lines: engine lines already found for this position, ms per search, prev: the move before }
 * @returns a record { ply, uci, san, grade, drop, missedMate, before, after, bestUci, bestSan, allows, reply, text }, or null if stopped.
 *   before and after are White's winning chance (0 to 100) before and after the move.
 */
export async function judge(engine, { fen, uci, ply = 0, lines = null, ms = 450, prev = null }) {
  const known = (lines || []).filter((l) => l.uci);
  let best = known[0] || null;
  let played = known.find((l) => l.uci === uci) || null;
  const search = async (extra) => {
    const r = await engine.run({ fen, depth: 64, movetime: ms, skill: 20, ...extra });
    return r && r.lines.length ? r.lines : null;
  };
  if (!best) {
    const found = await search({ multipv: 1 });
    if (!found) return null;
    best = found[0];
    if (best.uci === uci) played = best;
  }
  if (!played) {
    const pair = await search({ multipv: 2, only: [best.uci, uci] });
    if (!pair) return null;
    played = pair.find((l) => l.uci === uci);
    if (!played) return null;
    best = pair.find((l) => l.uci === best.uci) || best;
  }
  if (worth(played) >= worth(best)) best = played; // the closer look liked it at least as much
  const graded = gradeMove(best, played);
  const white = fen.split(' ')[1] === 'w';
  const forWhite = (line) => Math.round((white ? winChance(line) : 100 - winChance(line)) * 10) / 10;
  return {
    ply,
    uci,
    san: explainMove(fen, uci, prev).san,
    grade: graded.grade,
    drop: Math.round(graded.drop * 10) / 10,
    missedMate: graded.missedMate,
    before: forWhite(best),
    after: forWhite(played),
    bestUci: best.uci,
    bestSan: explainMove(fen, best.uci, prev).san,
    allows: played.mate < 0 ? -played.mate : 0, // the checkmate this move let the other side have, in moves
    reply: replyTo(fen, played),
    text: verdict(fen, graded, best, played, prev),
  };
}
