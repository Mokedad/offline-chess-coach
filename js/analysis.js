// Pure board analysis: attacks, hanging pieces, capture targets and
// pawn-structure / piece-placement names. No DOM access, so it is unit-testable.

export const PIECE_VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };

const FILES = 'abcdefgh';
const KNIGHT_STEPS = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
const KING_STEPS = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const ORTHO = [[1, 0], [-1, 0], [0, 1], [0, -1]];

const fileOf = (sq) => FILES.indexOf(sq[0]);
const rankOf = (sq) => Number(sq[1]) - 1;
const squareOf = (f, r) => FILES[f] + (r + 1);
const inBoard = (f, r) => f >= 0 && f < 8 && r >= 0 && r < 8;

/** Map of square name -> { type, color } built from a chess.js game (or any object with board()). */
export function pieceMap(game) {
  const map = new Map();
  for (const row of game.board()) {
    for (const cell of row) {
      if (cell) map.set(cell.square, { type: cell.type, color: cell.color });
    }
  }
  return map;
}

/** Squares a piece attacks (pseudo-legal: ignores pins and whether the king would be left in check). */
function attackSquares(pieces, sq, piece) {
  const f = fileOf(sq);
  const r = rankOf(sq);
  const out = [];
  const step = (df, dr) => {
    const nf = f + df;
    const nr = r + dr;
    if (inBoard(nf, nr)) out.push(squareOf(nf, nr));
  };
  const slide = (dirs) => {
    for (const [df, dr] of dirs) {
      let nf = f + df;
      let nr = r + dr;
      while (inBoard(nf, nr)) {
        const target = squareOf(nf, nr);
        out.push(target);
        if (pieces.has(target)) break;
        nf += df;
        nr += dr;
      }
    }
  };
  switch (piece.type) {
    case 'p': {
      const dr = piece.color === 'w' ? 1 : -1;
      step(1, dr);
      step(-1, dr);
      break;
    }
    case 'n':
      for (const [df, dr] of KNIGHT_STEPS) step(df, dr);
      break;
    case 'k':
      for (const [df, dr] of KING_STEPS) step(df, dr);
      break;
    case 'b': slide(DIAG); break;
    case 'r': slide(ORTHO); break;
    case 'q': slide(DIAG); slide(ORTHO); break;
    default: break;
  }
  return out;
}

/** Map target square -> array of { type, from, value } for every piece of `color`. */
export function attackMap(pieces, color) {
  const map = new Map();
  for (const [sq, piece] of pieces) {
    if (piece.color !== color) continue;
    for (const target of attackSquares(pieces, sq, piece)) {
      if (!map.has(target)) map.set(target, []);
      map.get(target).push({ type: piece.type, from: sq, value: PIECE_VALUE[piece.type] });
    }
  }
  return map;
}

const minValue = (list) => (list && list.length ? Math.min(...list.map((a) => a.value)) : Infinity);

/**
 * Threat and capture analysis from the point of view of `side` ('w' or 'b').
 *  - threatened: own pieces (not king) the opponent can take that are undefended
 *                (kind 'hanging') or attacked by a cheaper piece (kind 'lower-attacker').
 *  - capturable: enemy pieces (not king) that `side` can take profitably
 *                (kind 'free' = undefended, 'winning' = cheaper attacker).
 *  - enemyControlled: empty squares the opponent attacks (for subtle markers).
 *  - inCheck: square of own king if it is attacked, else null.
 */
export function analyseThreats(pieces, side) {
  const enemy = side === 'w' ? 'b' : 'w';
  const mine = attackMap(pieces, side);
  const theirs = attackMap(pieces, enemy);
  const threatened = [];
  const capturable = [];
  const enemyControlled = new Set();
  let inCheck = null;

  for (const [sq, piece] of pieces) {
    if (piece.color === side && piece.type !== 'k') {
      const attackers = theirs.get(sq);
      if (!attackers) continue;
      const defenders = mine.get(sq);
      if (!defenders || defenders.length === 0) {
        threatened.push({ sq, type: piece.type, kind: 'hanging', attacker: attackers[0].type });
      } else if (minValue(attackers) < PIECE_VALUE[piece.type]) {
        threatened.push({ sq, type: piece.type, kind: 'lower-attacker', attacker: attackers.find((a) => a.value < PIECE_VALUE[piece.type]).type });
      }
    } else if (piece.color === side && piece.type === 'k' && theirs.has(sq)) {
      inCheck = sq;
    } else if (piece.color === enemy && piece.type !== 'k') {
      const attackers = mine.get(sq);
      if (!attackers) continue;
      const defenders = theirs.get(sq);
      if (!defenders || defenders.length === 0) {
        capturable.push({ sq, type: piece.type, kind: 'free' });
      } else if (minValue(attackers) < PIECE_VALUE[piece.type]) {
        capturable.push({ sq, type: piece.type, kind: 'winning' });
      }
    }
  }

  for (const sq of theirs.keys()) {
    if (!pieces.has(sq)) enemyControlled.add(sq);
  }
  return { threatened, capturable, enemyControlled, inCheck };
}

const PIECE_NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
export const pieceName = (type) => PIECE_NAMES[type] || type;

/** Plain-language pawn-structure and piece-placement names (after standard chess-book terms). */
export function positionMotifs(pieces) {
  const notes = [];
  for (const color of ['w', 'b']) {
    const label = color === 'w' ? 'White' : 'Black';
    const pawns = [];
    const bishops = [];
    const rooks = [];
    for (const [sq, piece] of pieces) {
      if (piece.color !== color) continue;
      if (piece.type === 'p') pawns.push(sq);
      if (piece.type === 'b') bishops.push(sq);
      if (piece.type === 'r') rooks.push(sq);
    }
    const pawnFiles = new Set(pawns.map(fileOf));
    const enemyPawnFiles = new Map();
    for (const [sq, piece] of pieces) {
      if (piece.color !== (color === 'w' ? 'b' : 'w') || piece.type !== 'p') continue;
      const f = fileOf(sq);
      if (!enemyPawnFiles.has(f)) enemyPawnFiles.set(f, []);
      enemyPawnFiles.get(f).push(rankOf(sq));
    }

    // Doubled and isolated pawns
    for (let f = 0; f < 8; f++) {
      const onFile = pawns.filter((sq) => fileOf(sq) === f);
      if (onFile.length >= 2) notes.push(`${label}: two pawns stacked on the ${FILES[f]}-file (weaker)`);
      if (onFile.length >= 1 && !pawnFiles.has(f - 1) && !pawnFiles.has(f + 1)) {
        const iqp = f === 3 ? ' (the "lonely queen\'s pawn")' : '';
        notes.push(`${label}: ${FILES[f]}-pawn has no pawn neighbours to protect it${iqp}`);
      }
    }

    // Passed pawns: no enemy pawn in front on the same or adjacent files
    for (const sq of pawns) {
      const f = fileOf(sq);
      const r = rankOf(sq);
      const blocked = [f - 1, f, f + 1].some((ef) => {
        const ranks = enemyPawnFiles.get(ef) || [];
        return ranks.some((er) => (color === 'w' ? er > r : er < r));
      });
      if (!blocked) notes.push(`${label}: ${FILES[f]}-pawn has a clear road to promotion`);
    }

    // Hanging pawns: two adjacent pawn files with no neighbouring support files
    for (let f = 0; f < 7; f++) {
      if (pawnFiles.has(f) && pawnFiles.has(f + 1) && !pawnFiles.has(f - 1) && !pawnFiles.has(f + 2)) {
        notes.push(`${label}: ${FILES[f]} and ${FILES[f + 1]} pawns stand side by side with no support`);
      }
    }

    if (bishops.length >= 2) notes.push(`${label}: has both bishops`);

    const homeRank = color === 'w' ? 0 : 7;
    const fianchettoSquares = color === 'w' ? ['g2', 'b2'] : ['g7', 'b7'];
    for (const sq of bishops) {
      if (fianchettoSquares.includes(sq)) {
        notes.push(`${label}: bishop fianchettoed on ${sq} (aimed down the long diagonal)`);
      }
    }

    const king = [...pieces.entries()].find(([, p]) => p.color === color && p.type === 'k');
    if (king && rankOf(king[0]) === homeRank) {
      const kf = fileOf(king[0]);
      if (kf === 6) notes.push(`${label} has castled kingside`);
      if (kf === 2) notes.push(`${label} has castled queenside`);
    }

    for (const sq of rooks) {
      const f = fileOf(sq);
      const hasAnyPawn = pawnFiles.has(f) || enemyPawnFiles.has(f);
      if (!hasAnyPawn) notes.push(`${label}: rook on an open file (no pawns in the way)`);
      else if (!pawnFiles.has(f)) notes.push(`${label}: rook on a half-open file`);
    }
  }
  return notes;
}

/**
 * Would a piece of `color` standing on `sq` be taken next move?
 * `pieces` must already include the moved piece on `sq`.
 * Returns 'safe' or 'risky' (attacked and undefended, or attacked by a cheaper piece).
 */
export function squareRisk(pieces, sq, pieceType, color) {
  const enemy = color === 'w' ? 'b' : 'w';
  const attackers = attackMap(pieces, enemy).get(sq);
  if (!attackers || attackers.length === 0) return 'safe';
  const defenders = attackMap(pieces, color).get(sq);
  if (!defenders || defenders.length === 0) return 'risky';
  return minValue(attackers) < PIECE_VALUE[pieceType] ? 'risky' : 'safe';
}
