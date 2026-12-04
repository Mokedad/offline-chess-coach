// Opening-book lookups over data/openings.json (Lichess chess-openings, CC0).
// Works purely on SAN move lists, so it runs fully offline.

const strip = (san) => san.replace(/[+#!?]+$/g, '');

export function normaliseHistory(sanList) {
  return sanList.map(strip);
}

export function isPrefix(prefix, list) {
  if (prefix.length > list.length) return false;
  for (let i = 0; i < prefix.length; i++) {
    if (prefix[i] !== list[i]) return false;
  }
  return true;
}

/**
 * Name the current position from the move history and list what the book plays next.
 * @returns {{ current: {eco, name} | null, next: Array<{san, eco, name}> }}
 */
export function openingContext(openings, sanHistory, maxNext = 4) {
  const history = normaliseHistory(sanHistory);
  let current = null;
  const nextBySan = new Map();

  for (const opening of openings) {
    const moves = opening.m;
    if (moves.length <= history.length && isPrefix(moves, history)) {
      if (!current || moves.length > current.plies) {
        current = { eco: opening.e, name: opening.n, plies: moves.length };
      }
    } else if (moves.length > history.length && isPrefix(history, moves)) {
      const san = moves[history.length];
      if (!nextBySan.has(san)) {
        nextBySan.set(san, { san, eco: opening.e, name: opening.n });
      }
    }
  }

  const next = [...nextBySan.values()].slice(0, maxNext);
  return { current: current && { eco: current.eco, name: current.name }, next };
}

/** Case-insensitive search over opening names and ECO codes. */
export function searchOpenings(openings, query, limit = 200) {
  const q = query.trim().toLowerCase();
  const out = [];
  for (const opening of openings) {
    if (!q || opening.n.toLowerCase().includes(q) || opening.e.toLowerCase() === q) {
      out.push(opening);
      if (out.length >= limit) break;
    }
  }
  return out;
}

/** Turn a SAN list into numbered move text, e.g. "1. e4 c5 2. Nf3 d6". */
export function numberedMoves(sanList) {
  const parts = [];
  for (let i = 0; i < sanList.length; i += 2) {
    const white = sanList[i];
    const black = sanList[i + 1];
    parts.push(`${i / 2 + 1}. ${white}${black ? ' ' + black : ''}`);
  }
  return parts.join(' ');
}
