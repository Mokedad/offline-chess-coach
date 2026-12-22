// Coach engine: a small chess engine written for this app (same licence as the app).
// It replaces Stockfish (GPL-3.0), whose licence does not fit App Store distribution.
//
// Board: 0x88 layout, square = rank * 16 + file (rank 0 = rank 1, file 0 = a-file).
// Pieces: 0 empty, 1-6 white P N B R Q K, 9-14 black P N B R Q K (colour bit = 8).
// Search: iterative deepening, principal-variation alpha-beta, transposition table,
// null-move pruning, late-move reductions, killer and history move ordering, quiescence.
// Pure module with no DOM: it runs in a Web Worker in the app and in Node for the tests.

export const PAWN = 1, KNIGHT = 2, BISHOP = 3, ROOK = 4, QUEEN = 5, KING = 6;
const BLACK = 8;
const WHITE_SIDE = 0, BLACK_SIDE = 1;

const MATE = 30000;
const MATE_BOUND = MATE - 1000;
const INF = 32000;
const MAX_PLY = 96;

// Move flags
const F_CAPTURE = 1, F_EP = 2, F_CASTLE = 4, F_DOUBLE = 8, F_PROMO = 16;

const KNIGHT_STEPS = [33, 31, 18, 14, -33, -31, -18, -14];
const KING_STEPS = [1, -1, 16, -16, 15, 17, -15, -17];
const BISHOP_DIRS = [15, 17, -15, -17];
const ROOK_DIRS = [1, -1, 16, -16];

const PIECE_CHARS = ' PNBRQK  pnbrqk';
const PROMO_CHARS = { [KNIGHT]: 'n', [BISHOP]: 'b', [ROOK]: 'r', [QUEEN]: 'q' };

const onBoard = (sq) => (sq & 0x88) === 0;
export const sqName = (sq) => 'abcdefgh'[sq & 7] + ((sq >> 4) + 1);
export const sqFromName = (name) => (Number(name[1]) - 1) * 16 + (name.charCodeAt(0) - 97);

// ---------------------------------------------------------------- Zobrist keys

function makeRng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s | 0;
  };
}

const zrng = makeRng(0x9e3779b9);
const Z_PIECE_LO = new Int32Array(16 * 128).map(() => zrng());
const Z_PIECE_HI = new Int32Array(16 * 128).map(() => zrng());
const Z_CASTLE_LO = new Int32Array(16).map(() => zrng());
const Z_CASTLE_HI = new Int32Array(16).map(() => zrng());
const Z_EP_LO = new Int32Array(8).map(() => zrng());
const Z_EP_HI = new Int32Array(8).map(() => zrng());
const Z_SIDE_LO = zrng(), Z_SIDE_HI = zrng();

// Castling rights: 1 = white king side, 2 = white queen side, 4 = black king side, 8 = black queen side.
const CASTLE_MASK = new Int8Array(128).fill(15);
CASTLE_MASK[0] = 15 & ~2; CASTLE_MASK[4] = 15 & ~3; CASTLE_MASK[7] = 15 & ~1;
CASTLE_MASK[112] = 15 & ~8; CASTLE_MASK[116] = 15 & ~12; CASTLE_MASK[119] = 15 & ~4;

// ---------------------------------------------------------------- Evaluation tables
// Built from simple formulas (centrality, advancement) rather than copied tables.

const MG_VALUE = [0, 100, 320, 335, 480, 960, 0];
const EG_VALUE = [0, 125, 300, 315, 520, 950, 0];
const PHASE_WEIGHT = [0, 0, 1, 1, 2, 4, 0];
const PASSED_BONUS = [0, 5, 10, 20, 35, 60, 100, 0];

// Tables indexed [type][file + 8 * rankFromOwnSide] for each phase.
const MG_PST = [];
const EG_PST = [];

(function buildTables() {
  for (let type = 0; type <= KING; type++) {
    MG_PST[type] = new Int16Array(64);
    EG_PST[type] = new Int16Array(64);
  }
  const kingShelter = [15, 25, 8, -5, -5, 8, 25, 15];
  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const i = f + 8 * r;
      const centre = Math.abs(f - 3.5) + Math.abs(r - 3.5); // 1 (centre) .. 7 (corner)
      const centralFile = f === 3 || f === 4;
      // Pawns: push central pawns early, every pawn gains value as it advances.
      MG_PST[PAWN][i] = r === 0 || r === 7 ? 0 : r * 4 + (centralFile && (r === 3 || r === 4) ? 18 : 0) + (centralFile && r === 1 ? -12 : 0);
      EG_PST[PAWN][i] = r === 0 || r === 7 ? 0 : [0, 0, 6, 14, 26, 44, 70][r];
      MG_PST[KNIGHT][i] = 28 - 10 * centre + (r === 0 ? -8 : 0);
      EG_PST[KNIGHT][i] = 20 - 8 * centre;
      MG_PST[BISHOP][i] = 12 - 4 * centre + (r === 0 ? -6 : 0);
      EG_PST[BISHOP][i] = 10 - 3 * centre;
      MG_PST[ROOK][i] = (r === 6 ? 20 : 0) + (f >= 2 && f <= 5 ? 4 : 0) + (f === 0 || f === 7 ? -3 : 0);
      EG_PST[ROOK][i] = r === 6 ? 10 : 0;
      MG_PST[QUEEN][i] = 6 - 2 * centre + (r === 0 ? 2 : 0);
      EG_PST[QUEEN][i] = 14 - 4 * centre;
      MG_PST[KING][i] = r === 0 ? kingShelter[f] : -14 * r - 6;
      EG_PST[KING][i] = 28 - 9 * centre;
    }
  }
})();

// ---------------------------------------------------------------- Position

export class Position {
  constructor(fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1') {
    this.board = new Int8Array(128);
    this.kings = new Int16Array(2);
    // Undo stack
    this.uCaptured = new Int8Array(1024);
    this.uCastle = new Int8Array(1024);
    this.uEp = new Int16Array(1024);
    this.uHalf = new Int16Array(1024);
    this.uMove = new Int32Array(1024);
    this.hLo = new Int32Array(1024);
    this.hHi = new Int32Array(1024);
    this.ply = 0;
    this.setFen(fen);
  }

  setFen(fen) {
    const parts = fen.trim().split(/\s+/);
    this.board.fill(0);
    let rank = 7, file = 0;
    for (const ch of parts[0]) {
      if (ch === '/') { rank--; file = 0; continue; }
      if (ch >= '1' && ch <= '8') { file += Number(ch); continue; }
      const code = PIECE_CHARS.indexOf(ch);
      if (code <= 0) throw new Error('Bad FEN piece: ' + ch);
      const sq = rank * 16 + file;
      this.board[sq] = code;
      if ((code & 7) === KING) this.kings[code >> 3] = sq;
      file++;
    }
    this.side = parts[1] === 'b' ? BLACK_SIDE : WHITE_SIDE;
    this.castle = 0;
    const c = parts[2] || '-';
    if (c.includes('K')) this.castle |= 1;
    if (c.includes('Q')) this.castle |= 2;
    if (c.includes('k')) this.castle |= 4;
    if (c.includes('q')) this.castle |= 8;
    this.ep = parts[3] && parts[3] !== '-' ? sqFromName(parts[3]) : -1;
    this.half = Number(parts[4] || 0);
    this.fullmove = Number(parts[5] || 1);
    this.ply = 0;
    this.computeHash();
  }

  computeHash() {
    let lo = 0, hi = 0;
    for (let sq = 0; sq < 128; sq++) {
      if (!onBoard(sq) || !this.board[sq]) continue;
      lo ^= Z_PIECE_LO[this.board[sq] * 128 + sq];
      hi ^= Z_PIECE_HI[this.board[sq] * 128 + sq];
    }
    lo ^= Z_CASTLE_LO[this.castle]; hi ^= Z_CASTLE_HI[this.castle];
    if (this.ep >= 0) { lo ^= Z_EP_LO[this.ep & 7]; hi ^= Z_EP_HI[this.ep & 7]; }
    if (this.side) { lo ^= Z_SIDE_LO; hi ^= Z_SIDE_HI; }
    this.hashLo = lo; this.hashHi = hi;
  }

  /** True if `sq` is attacked by side `by` (0 white, 1 black). */
  attacked(sq, by) {
    const b = this.board;
    const col = by ? BLACK : 0;
    // Pawns
    if (by === WHITE_SIDE) {
      if (onBoard(sq - 15) && b[sq - 15] === PAWN) return true;
      if (onBoard(sq - 17) && b[sq - 17] === PAWN) return true;
    } else {
      if (onBoard(sq + 15) && b[sq + 15] === (PAWN | BLACK)) return true;
      if (onBoard(sq + 17) && b[sq + 17] === (PAWN | BLACK)) return true;
    }
    for (let i = 0; i < 8; i++) {
      const t = sq + KNIGHT_STEPS[i];
      if (onBoard(t) && b[t] === (KNIGHT | col)) return true;
      const k = sq + KING_STEPS[i];
      if (onBoard(k) && b[k] === (KING | col)) return true;
    }
    for (let i = 0; i < 4; i++) {
      const d = BISHOP_DIRS[i];
      for (let t = sq + d; onBoard(t); t += d) {
        const p = b[t];
        if (p) { if (p === (BISHOP | col) || p === (QUEEN | col)) return true; break; }
      }
      const r = ROOK_DIRS[i];
      for (let t = sq + r; onBoard(t); t += r) {
        const p = b[t];
        if (p) { if (p === (ROOK | col) || p === (QUEEN | col)) return true; break; }
      }
    }
    return false;
  }

  inCheck(side = this.side) {
    return this.attacked(this.kings[side], side ^ 1);
  }

  /** Pseudo-legal moves into `out` starting at `n`; returns the new count. capturesOnly also keeps promotions. */
  generate(out, n, capturesOnly = false) {
    const b = this.board;
    const us = this.side;
    const col = us ? BLACK : 0;
    const enemy = (p) => p && (p & BLACK) !== col;
    const push = (from, to, flags, promo = 0) => { out[n++] = from | (to << 7) | (promo << 14) | (flags << 17); };

    for (let from = 0; from < 128; from++) {
      if (!onBoard(from)) { from += 7; continue; }
      const p = b[from];
      if (!p || (p & BLACK) !== col) continue;
      const type = p & 7;
      if (type === PAWN) {
        const fwd = us ? -16 : 16;
        const startRank = us ? 6 : 1;
        const lastRank = us ? 0 : 7;
        const one = from + fwd;
        if (onBoard(one) && !b[one]) {
          if ((one >> 4) === lastRank) {
            for (const pr of [QUEEN, ROOK, BISHOP, KNIGHT]) push(from, one, F_PROMO, pr);
          } else if (!capturesOnly) {
            push(from, one, 0);
            const two = one + fwd;
            if ((from >> 4) === startRank && !b[two]) push(from, two, F_DOUBLE);
          }
        }
        for (const d of us ? [-15, -17] : [15, 17]) {
          const to = from + d;
          if (!onBoard(to)) continue;
          if (enemy(b[to])) {
            if ((to >> 4) === lastRank) {
              for (const pr of [QUEEN, ROOK, BISHOP, KNIGHT]) push(from, to, F_CAPTURE | F_PROMO, pr);
            } else push(from, to, F_CAPTURE);
          } else if (to === this.ep) {
            push(from, to, F_CAPTURE | F_EP);
          }
        }
        continue;
      }
      if (type === KNIGHT || type === KING) {
        const steps = type === KNIGHT ? KNIGHT_STEPS : KING_STEPS;
        for (let i = 0; i < 8; i++) {
          const to = from + steps[i];
          if (!onBoard(to)) continue;
          const q = b[to];
          if (!q) { if (!capturesOnly) push(from, to, 0); } else if (enemy(q)) push(from, to, F_CAPTURE);
        }
        if (type === KING && !capturesOnly) this.genCastles(push, from);
        continue;
      }
      const dirs = type === BISHOP ? BISHOP_DIRS : type === ROOK ? ROOK_DIRS : KING_STEPS;
      for (const d of dirs) {
        for (let to = from + d; onBoard(to); to += d) {
          const q = b[to];
          if (!q) { if (!capturesOnly) push(from, to, 0); continue; }
          if (enemy(q)) push(from, to, F_CAPTURE);
          break;
        }
      }
    }
    return n;
  }

  genCastles(push, from) {
    const b = this.board;
    if (this.side === WHITE_SIDE) {
      if (from !== 4) return;
      if ((this.castle & 1) && !b[5] && !b[6] && b[7] === ROOK && !this.attacked(4, 1) && !this.attacked(5, 1) && !this.attacked(6, 1)) push(4, 6, F_CASTLE);
      if ((this.castle & 2) && !b[3] && !b[2] && !b[1] && b[0] === ROOK && !this.attacked(4, 1) && !this.attacked(3, 1) && !this.attacked(2, 1)) push(4, 2, F_CASTLE);
    } else {
      if (from !== 116) return;
      if ((this.castle & 4) && !b[117] && !b[118] && b[119] === (ROOK | BLACK) && !this.attacked(116, 0) && !this.attacked(117, 0) && !this.attacked(118, 0)) push(116, 118, F_CASTLE);
      if ((this.castle & 8) && !b[115] && !b[114] && !b[113] && b[112] === (ROOK | BLACK) && !this.attacked(116, 0) && !this.attacked(115, 0) && !this.attacked(114, 0)) push(116, 114, F_CASTLE);
    }
  }

  movePiece(from, to) {
    const p = this.board[from];
    this.board[from] = 0;
    this.board[to] = p;
    this.hashLo ^= Z_PIECE_LO[p * 128 + from] ^ Z_PIECE_LO[p * 128 + to];
    this.hashHi ^= Z_PIECE_HI[p * 128 + from] ^ Z_PIECE_HI[p * 128 + to];
  }

  setPiece(sq, p) {
    const old = this.board[sq];
    if (old) { this.hashLo ^= Z_PIECE_LO[old * 128 + sq]; this.hashHi ^= Z_PIECE_HI[old * 128 + sq]; }
    this.board[sq] = p;
    if (p) { this.hashLo ^= Z_PIECE_LO[p * 128 + sq]; this.hashHi ^= Z_PIECE_HI[p * 128 + sq]; }
  }

  /** Make a pseudo-legal move. Returns false (and undoes it) if it leaves the mover's king in check. */
  make(move) {
    const from = move & 127, to = (move >> 7) & 127, promo = (move >> 14) & 7, flags = move >> 17;
    const i = this.ply;
    this.hLo[i] = this.hashLo; this.hHi[i] = this.hashHi;
    this.uCastle[i] = this.castle; this.uEp[i] = this.ep; this.uHalf[i] = this.half; this.uMove[i] = move;
    const us = this.side;
    const p = this.board[from];

    let captured = 0;
    if (flags & F_EP) {
      const capSq = to + (us ? 16 : -16);
      captured = this.board[capSq];
      this.setPiece(capSq, 0);
    } else if (flags & F_CAPTURE) {
      captured = this.board[to];
      this.setPiece(to, 0);
    }
    this.uCaptured[i] = captured;
    this.movePiece(from, to);
    if (flags & F_PROMO) this.setPiece(to, promo | (us ? BLACK : 0));
    if (flags & F_CASTLE) {
      if (to === 6) this.movePiece(7, 5);
      else if (to === 2) this.movePiece(0, 3);
      else if (to === 118) this.movePiece(119, 117);
      else if (to === 114) this.movePiece(112, 115);
    }
    if ((p & 7) === KING) this.kings[us] = to;

    this.hashLo ^= Z_CASTLE_LO[this.castle]; this.hashHi ^= Z_CASTLE_HI[this.castle];
    this.castle &= CASTLE_MASK[from] & CASTLE_MASK[to];
    this.hashLo ^= Z_CASTLE_LO[this.castle]; this.hashHi ^= Z_CASTLE_HI[this.castle];
    if (this.ep >= 0) { this.hashLo ^= Z_EP_LO[this.ep & 7]; this.hashHi ^= Z_EP_HI[this.ep & 7]; }
    this.ep = flags & F_DOUBLE ? from + (us ? -16 : 16) : -1;
    if (this.ep >= 0) { this.hashLo ^= Z_EP_LO[this.ep & 7]; this.hashHi ^= Z_EP_HI[this.ep & 7]; }
    this.half = (p & 7) === PAWN || captured ? 0 : this.half + 1;
    this.side ^= 1;
    this.hashLo ^= Z_SIDE_LO; this.hashHi ^= Z_SIDE_HI;
    this.ply++;

    if (this.attacked(this.kings[us], us ^ 1)) {
      this.unmake();
      return false;
    }
    return true;
  }

  unmake() {
    this.ply--;
    const i = this.ply;
    const move = this.uMove[i];
    const from = move & 127, to = (move >> 7) & 127, flags = move >> 17;
    this.side ^= 1;
    const us = this.side;
    const col = us ? BLACK : 0;
    let p = this.board[to];
    if (flags & F_PROMO) p = PAWN | col;
    this.board[to] = 0;
    this.board[from] = p;
    if ((p & 7) === KING) this.kings[us] = from;
    const captured = this.uCaptured[i];
    if (flags & F_EP) this.board[to + (us ? 16 : -16)] = captured;
    else if (captured) this.board[to] = captured;
    if (flags & F_CASTLE) {
      if (to === 6) { this.board[5] = 0; this.board[7] = ROOK; }
      else if (to === 2) { this.board[3] = 0; this.board[0] = ROOK; }
      else if (to === 118) { this.board[117] = 0; this.board[119] = ROOK | BLACK; }
      else if (to === 114) { this.board[115] = 0; this.board[112] = ROOK | BLACK; }
    }
    this.castle = this.uCastle[i]; this.ep = this.uEp[i]; this.half = this.uHalf[i];
    this.hashLo = this.hLo[i]; this.hashHi = this.hHi[i];
  }

  makeNull() {
    const i = this.ply;
    this.hLo[i] = this.hashLo; this.hHi[i] = this.hashHi;
    this.uEp[i] = this.ep; this.uHalf[i] = this.half; this.uMove[i] = 0;
    if (this.ep >= 0) { this.hashLo ^= Z_EP_LO[this.ep & 7]; this.hashHi ^= Z_EP_HI[this.ep & 7]; }
    this.ep = -1;
    this.half++;
    this.side ^= 1;
    this.hashLo ^= Z_SIDE_LO; this.hashHi ^= Z_SIDE_HI;
    this.ply++;
  }

  unmakeNull() {
    this.ply--;
    const i = this.ply;
    this.side ^= 1;
    this.ep = this.uEp[i]; this.half = this.uHalf[i];
    this.hashLo = this.hLo[i]; this.hashHi = this.hHi[i];
  }

  /** Same position seen earlier in the current line (search repetition). */
  isRepetition() {
    for (let i = this.ply - 2; i >= 0 && i >= this.ply - this.half; i -= 2) {
      if (this.hLo[i] === this.hashLo && this.hHi[i] === this.hashHi) return true;
    }
    return false;
  }

  legalMoves() {
    const buf = new Int32Array(256);
    const n = this.generate(buf, 0);
    const out = [];
    for (let i = 0; i < n; i++) {
      if (this.make(buf[i])) { this.unmake(); out.push(buf[i]); }
    }
    return out;
  }

  /** Static evaluation in centipawns from the side to move's point of view. */
  evaluate() {
    const b = this.board;
    let mg = 0, eg = 0, phase = 0;
    let bishopsW = 0, bishopsB = 0;
    const pawnFilesW = new Int8Array(8), pawnFilesB = new Int8Array(8);
    // Most advanced pawn rank per file (for passed-pawn checks): white highest, black lowest.
    for (let sq = 0; sq < 128; sq++) {
      if (!onBoard(sq)) { sq += 7; continue; }
      const p = b[sq];
      if (!p) continue;
      const type = p & 7;
      const f = sq & 7, r = sq >> 4;
      if (p & BLACK) {
        const i = f + 8 * (7 - r);
        mg -= MG_VALUE[type] + MG_PST[type][i];
        eg -= EG_VALUE[type] + EG_PST[type][i];
        if (type === PAWN) pawnFilesB[f]++;
        if (type === BISHOP) bishopsB++;
      } else {
        const i = f + 8 * r;
        mg += MG_VALUE[type] + MG_PST[type][i];
        eg += EG_VALUE[type] + EG_PST[type][i];
        if (type === PAWN) pawnFilesW[f]++;
        if (type === BISHOP) bishopsW++;
      }
      phase += PHASE_WEIGHT[type];
    }
    if (bishopsW >= 2) { mg += 25; eg += 40; }
    if (bishopsB >= 2) { mg -= 25; eg -= 40; }

    // Pawn structure: doubled, isolated and passed pawns.
    for (let f = 0; f < 8; f++) {
      const left = f > 0 ? f - 1 : -1, right = f < 7 ? f + 1 : -1;
      if (pawnFilesW[f] > 1) { mg -= 10 * (pawnFilesW[f] - 1); eg -= 18 * (pawnFilesW[f] - 1); }
      if (pawnFilesB[f] > 1) { mg += 10 * (pawnFilesB[f] - 1); eg += 18 * (pawnFilesB[f] - 1); }
      if (pawnFilesW[f] && !(left >= 0 && pawnFilesW[left]) && !(right >= 0 && pawnFilesW[right])) { mg -= 10; eg -= 14; }
      if (pawnFilesB[f] && !(left >= 0 && pawnFilesB[left]) && !(right >= 0 && pawnFilesB[right])) { mg += 10; eg += 14; }
    }
    for (let sq = 0; sq < 128; sq++) {
      if (!onBoard(sq)) { sq += 7; continue; }
      const p = b[sq];
      if ((p & 7) !== PAWN) continue;
      const f = sq & 7, r = sq >> 4;
      if (p & BLACK) {
        if (this.passed(sq, f, r, PAWN, -16)) { const adv = 7 - r; mg -= PASSED_BONUS[adv] >> 1; eg -= PASSED_BONUS[adv]; }
      } else if (this.passed(sq, f, r, PAWN | BLACK, 16)) {
        mg += PASSED_BONUS[r] >> 1; eg += PASSED_BONUS[r];
      }
    }

    if (phase > 24) phase = 24;
    let score = ((mg * phase) + (eg * (24 - phase))) / 24;
    score = score | 0;
    score += this.side ? -10 : 10; // tempo
    return this.side ? -score : score;
  }

  /** No enemy pawn ahead on this or the neighbouring files. */
  passed(sq, f, r, enemyPawn, step) {
    const b = this.board;
    for (let t = sq + step; onBoard(t); t += step) {
      if (b[t] === enemyPawn) return false;
      if (f > 0 && b[t - 1] === enemyPawn) return false;
      if (f < 7 && b[t + 1] === enemyPawn) return false;
    }
    return true;
  }

  hasNonPawnMaterial(side) {
    const col = side ? BLACK : 0;
    for (let sq = 0; sq < 128; sq++) {
      if (!onBoard(sq)) { sq += 7; continue; }
      const p = this.board[sq];
      if (p && (p & BLACK) === col) {
        const t = p & 7;
        if (t !== PAWN && t !== KING) return true;
      }
    }
    return false;
  }
}

export function moveToUci(move) {
  const from = move & 127, to = (move >> 7) & 127, promo = (move >> 14) & 7;
  return sqName(from) + sqName(to) + (promo ? PROMO_CHARS[promo] : '');
}

/** Count leaf nodes to `depth` (move-generator self-test). */
export function perft(pos, depth) {
  if (depth === 0) return 1;
  const buf = new Int32Array(256);
  const n = pos.generate(buf, 0);
  let total = 0;
  for (let i = 0; i < n; i++) {
    if (!pos.make(buf[i])) continue;
    total += perft(pos, depth - 1);
    pos.unmake();
  }
  return total;
}

// ---------------------------------------------------------------- Search

const TT_BITS = 19;
const TT_SIZE = 1 << TT_BITS;
const TT_MASK = TT_SIZE - 1;
const TT_EXACT = 1, TT_LOWER = 2, TT_UPPER = 3;
const MVV = [0, 100, 300, 310, 500, 900, 2000];

export class Searcher {
  constructor() {
    this.ttKey = new Int32Array(TT_SIZE);
    this.ttMove = new Int32Array(TT_SIZE);
    this.ttScore = new Int16Array(TT_SIZE);
    this.ttDepth = new Int8Array(TT_SIZE);
    this.ttFlag = new Uint8Array(TT_SIZE);
    this.killers = new Int32Array(MAX_PLY * 2);
    this.history = new Int32Array(16 * 128);
    this.pvTable = new Int32Array(MAX_PLY * MAX_PLY);
    this.pvLen = new Int32Array(MAX_PLY);
    this.moveBufs = Array.from({ length: MAX_PLY + 1 }, () => new Int32Array(256));
    this.scoreBufs = Array.from({ length: MAX_PLY + 1 }, () => new Int32Array(256));
  }

  /**
   * Search a FEN. Options: depth (max), movetime (ms, 0 = none), multipv, only (UCI moves to compare, all others skipped).
   * Returns { bestmove, lines: [{ multipv, depth, cp|mate, uci, pv }] } in the UCI shapes the app uses.
   * onInfo(lines) is called after each completed depth.
   */
  search(fen, { depth = 6, movetime = 0, multipv = 1, only = null, now = () => Date.now(), onInfo = null } = {}) {
    const pos = new Position(fen);
    this.pos = pos;
    this.nodes = 0;
    this.stopped = false;
    const deadline = movetime > 0 ? now() + movetime : Infinity;
    this.deadline = Infinity; // depth 1 always completes, so there is always a legal answer
    this.now = now;
    this.killers.fill(0);
    this.history.fill(0);

    let rootMoves = pos.legalMoves();
    if (only && only.length) {
      const wanted = rootMoves.filter((m) => only.includes(moveToUci(m)));
      if (wanted.length) rootMoves = wanted;
    }
    if (rootMoves.length === 0) return { bestmove: '(none)', lines: [] };
    const k = Math.max(1, Math.min(multipv, rootMoves.length));

    let order = rootMoves.map((m) => ({ move: m, score: -INF, pv: [m] }));
    let best = null;
    const maxDepth = Math.min(depth, MAX_PLY - 4);

    for (let d = 1; d <= maxDepth; d++) {
      if (d === 2) this.deadline = deadline;
      const results = this.searchRoot(order, d, k);
      if (!results) break; // ran out of time mid-iteration: keep the last complete depth
      order = results;
      best = { depth: d, lines: results.slice(0, k) };
      if (onInfo) onInfo(this.formatLines(best));
      if (Math.abs(results[0].score) >= MATE_BOUND && d >= 2) {
        const matePlies = MATE - Math.abs(results[0].score);
        if (matePlies <= d) break; // shortest mate found
      }
      if (this.timeUp()) break;
    }
    if (!best) best = { depth: 1, lines: order.slice(0, k) };
    const lines = this.formatLines(best);
    return { bestmove: lines[0].uci, lines, nodes: this.nodes };
  }

  formatLines({ depth, lines }) {
    return lines.map((l, i) => {
      const s = l.score;
      const score = Math.abs(s) >= MATE_BOUND
        ? { mate: s > 0 ? Math.ceil((MATE - s) / 2) : -Math.ceil((MATE + s) / 2) }
        : { cp: s };
      const pv = l.pv.map(moveToUci);
      return { multipv: i + 1, depth, ...score, uci: pv[0], pv };
    });
  }

  timeUp() {
    return this.now() >= this.deadline;
  }

  /** One iteration at the root. Exact scores for the best k moves; others only need to fall below them. */
  searchRoot(order, depth, k) {
    const pos = this.pos;
    const scored = [];
    for (let i = 0; i < order.length; i++) {
      const move = order[i].move;
      pos.make(move);
      const kth = scored.length >= k ? this.kthBest(scored, k) : -INF;
      let score;
      if (kth === -INF) {
        score = -this.negamax(depth - 1, -INF, INF, 1, true);
      } else {
        score = -this.negamax(depth - 1, -kth - 1, -kth, 1, true);
        if (score > kth && !this.stopped) score = -this.negamax(depth - 1, -INF, -kth, 1, true);
      }
      pos.unmake();
      if (this.stopped) return null;
      const pv = [move];
      if (score > kth) for (let j = 1; j < this.pvLen[1]; j++) pv.push(this.pvTable[1 * MAX_PLY + j]);
      scored.push({ move, score: score > kth ? score : Math.min(score, kth) - 1, pv: score > kth ? pv : [move] });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored;
  }

  kthBest(scored, k) {
    const sorted = scored.map((s) => s.score).sort((a, b) => b - a);
    return sorted[k - 1];
  }

  checkTime() {
    if ((++this.nodes & 2047) === 0 && this.timeUp()) this.stopped = true;
  }

  negamax(depth, alpha, beta, ply, allowNull) {
    const pos = this.pos;
    this.pvLen[ply] = ply;
    this.checkTime();
    if (this.stopped) return 0;
    if (pos.half >= 100 || pos.isRepetition()) return 0;
    if (ply >= MAX_PLY - 2) return pos.evaluate();

    // Mate-distance pruning
    alpha = Math.max(alpha, -MATE + ply);
    beta = Math.min(beta, MATE - ply - 1);
    if (alpha >= beta) return alpha;

    const inCheck = pos.inCheck();
    if (inCheck) depth++;
    if (depth <= 0) return this.quiesce(alpha, beta, ply);

    // Transposition table
    const idx = pos.hashLo & TT_MASK;
    let ttMove = 0;
    if (this.ttKey[idx] === pos.hashHi) {
      ttMove = this.ttMove[idx];
      if (this.ttDepth[idx] >= depth) {
        let s = this.ttScore[idx];
        if (s >= MATE_BOUND) s -= ply; else if (s <= -MATE_BOUND) s += ply;
        const flag = this.ttFlag[idx];
        if (flag === TT_EXACT && beta - alpha === 1) return s;
        if (flag === TT_LOWER && s >= beta) return s;
        if (flag === TT_UPPER && s <= alpha) return s;
      }
    }

    const pvNode = beta - alpha > 1;
    // Null-move pruning
    if (allowNull && !inCheck && !pvNode && depth >= 3 && pos.hasNonPawnMaterial(pos.side) && pos.evaluate() >= beta) {
      pos.makeNull();
      const s = -this.negamax(depth - 3, -beta, -beta + 1, ply + 1, false);
      pos.unmakeNull();
      if (this.stopped) return 0;
      if (s >= beta && s < MATE_BOUND) return beta;
    }

    const moves = this.moveBufs[ply];
    const scores = this.scoreBufs[ply];
    const n = pos.generate(moves, 0);
    this.scoreMoves(moves, scores, n, ttMove, ply);

    let legal = 0;
    let bestMove = 0;
    let bestScore = -INF;
    const alphaStart = alpha;
    for (let i = 0; i < n; i++) {
      this.pickNext(moves, scores, i, n);
      const move = moves[i];
      if (!pos.make(move)) continue;
      legal++;
      const flags = move >> 17;
      const quiet = !(flags & (F_CAPTURE | F_PROMO));
      let score;
      if (legal === 1) {
        score = -this.negamax(depth - 1, -beta, -alpha, ply + 1, true);
      } else {
        // Late-move reduction for quiet moves searched late in the list.
        let reduction = 0;
        if (depth >= 3 && legal > 3 && quiet && !inCheck && !pos.inCheck()) reduction = legal > 8 ? 2 : 1;
        score = -this.negamax(depth - 1 - reduction, -alpha - 1, -alpha, ply + 1, true);
        if (score > alpha && reduction) score = -this.negamax(depth - 1, -alpha - 1, -alpha, ply + 1, true);
        if (score > alpha && score < beta) score = -this.negamax(depth - 1, -beta, -alpha, ply + 1, true);
      }
      pos.unmake();
      if (this.stopped) return 0;

      if (score > bestScore) {
        bestScore = score;
        bestMove = move;
      }
      if (score > alpha) {
        alpha = score;
        this.pvTable[ply * MAX_PLY + ply] = move;
        for (let j = ply + 1; j < this.pvLen[ply + 1]; j++) this.pvTable[ply * MAX_PLY + j] = this.pvTable[(ply + 1) * MAX_PLY + j];
        this.pvLen[ply] = Math.max(this.pvLen[ply + 1], ply + 1);
        if (score >= beta) {
          if (quiet) {
            if (this.killers[ply * 2] !== move) {
              this.killers[ply * 2 + 1] = this.killers[ply * 2];
              this.killers[ply * 2] = move;
            }
            const p = pos.board[move & 127];
            this.history[p * 128 + ((move >> 7) & 127)] += depth * depth;
          }
          this.store(idx, pos.hashHi, move, beta, depth, TT_LOWER, ply);
          return beta;
        }
      }
    }
    if (legal === 0) return inCheck ? -MATE + ply : 0;
    this.store(idx, pos.hashHi, bestMove, alpha, depth, alpha > alphaStart ? TT_EXACT : TT_UPPER, ply);
    return alpha;
  }

  quiesce(alpha, beta, ply) {
    const pos = this.pos;
    this.pvLen[ply] = ply;
    this.checkTime();
    if (this.stopped) return 0;
    const standPat = pos.evaluate();
    if (ply >= MAX_PLY - 2) return standPat;
    if (standPat >= beta) return beta;
    if (standPat > alpha) alpha = standPat;

    const moves = this.moveBufs[ply];
    const scores = this.scoreBufs[ply];
    const n = pos.generate(moves, 0, true);
    this.scoreMoves(moves, scores, n, 0, ply);
    for (let i = 0; i < n; i++) {
      this.pickNext(moves, scores, i, n);
      const move = moves[i];
      // Delta pruning: skip captures that cannot lift the score near alpha.
      const victim = (move >> 17) & F_EP ? PAWN : pos.board[(move >> 7) & 127] & 7;
      if (!((move >> 17) & F_PROMO) && standPat + MVV[victim] + 200 < alpha) continue;
      if (!pos.make(move)) continue;
      const score = -this.quiesce(-beta, -alpha, ply + 1);
      pos.unmake();
      if (this.stopped) return 0;
      if (score > alpha) {
        if (score >= beta) return beta;
        alpha = score;
      }
    }
    return alpha;
  }

  scoreMoves(moves, scores, n, ttMove, ply) {
    const b = this.pos.board;
    const k1 = this.killers[ply * 2], k2 = this.killers[ply * 2 + 1];
    for (let i = 0; i < n; i++) {
      const m = moves[i];
      const flags = m >> 17;
      if (m === ttMove) { scores[i] = 2000000; continue; }
      if (flags & (F_CAPTURE | F_PROMO)) {
        const victim = flags & F_EP ? PAWN : b[(m >> 7) & 127] & 7;
        const attacker = b[m & 127] & 7;
        scores[i] = 1000000 + MVV[victim] * 10 - MVV[attacker] / 10 + (flags & F_PROMO ? MVV[(m >> 14) & 7] * 10 : 0);
      } else if (m === k1) scores[i] = 900000;
      else if (m === k2) scores[i] = 800000;
      else scores[i] = Math.min(700000, this.history[b[m & 127] * 128 + ((m >> 7) & 127)]);
    }
  }

  pickNext(moves, scores, i, n) {
    let best = i;
    for (let j = i + 1; j < n; j++) if (scores[j] > scores[best]) best = j;
    if (best !== i) {
      const m = moves[i]; moves[i] = moves[best]; moves[best] = m;
      const s = scores[i]; scores[i] = scores[best]; scores[best] = s;
    }
  }

  store(idx, key, move, score, depth, flag, ply) {
    if (this.ttKey[idx] === key && this.ttDepth[idx] > depth && flag !== TT_EXACT) return;
    if (score >= MATE_BOUND) score += ply; else if (score <= -MATE_BOUND) score -= ply;
    this.ttKey[idx] = key;
    this.ttMove[idx] = move;
    this.ttScore[idx] = score;
    this.ttDepth[idx] = depth;
    this.ttFlag[idx] = flag;
  }
}

/**
 * Pick the move to play at a given skill (0-20). 20 always plays the best line.
 * Lower skills add noise to the scores, so weaker levels choose plausible but worse moves,
 * and never pass up a mate in one or a free queen by accident more than the noise allows.
 */
export function pickWithSkill(lines, skill, random = Math.random) {
  if (!lines.length) return null;
  if (skill >= 20 || lines.length === 1) return lines[0].uci;
  const weakness = 20 - Math.max(0, skill);
  const value = (l) => (l.mate !== undefined ? (l.mate > 0 ? 10000 - l.mate : -10000 - l.mate) : l.cp);
  const top = value(lines[0]);
  let pick = lines[0];
  let pickScore = -Infinity;
  for (const line of lines) {
    const v = value(line);
    const gap = Math.min(top - v, 1000);
    // Noise grows with weakness; bigger gaps are rarely overcome.
    const noisy = v + random() * weakness * 12 - gap * (skill / 40);
    if (noisy > pickScore) { pickScore = noisy; pick = line; }
  }
  return pick.uci;
}
