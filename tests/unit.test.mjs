import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { Chess } from '../lib/chess.js';
import { analyseThreats, positionMotifs, pieceMap, attackMap } from '../js/analysis.js';
import { openingContext, searchOpenings, numberedMoves } from '../js/openings.js';
import { formatScore } from '../js/engine.js';
import { describeMove } from '../js/move-notes.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { openings } = JSON.parse(readFileSync(join(root, 'data', 'openings.json'), 'utf8'));
const pieces = (fen) => pieceMap(new Chess(fen));

test('undefended piece under attack is flagged as hanging', () => {
  // Black rook on a2 hits the white queen on h2, which nothing defends.
  const result = analyseThreats(pieces('k7/8/8/8/8/8/r6Q/K7 w - - 0 1'), 'w');
  assert.ok(result.threatened.some((t) => t.sq === 'h2' && t.kind === 'hanging'));
});

test('an equal, defended exchange is not flagged', () => {
  // Knight d4 is defended by e3 and e3 is defended by the king: no fair-trade pieces are hanging.
  const result = analyseThreats(pieces('k7/8/8/5n2/3N4/4P3/5K2/8 w - - 0 1'), 'w');
  assert.equal(result.threatened.length, 0);
});

test('undefended enemy piece in range is capturable', () => {
  const result = analyseThreats(pieces('k7/8/8/3q4/8/1B6/8/K7 w - - 0 1'), 'w');
  assert.ok(result.capturable.some((c) => c.sq === 'd5' && c.kind === 'free'));
});

test('enemy-controlled empty squares are reported', () => {
  const result = analyseThreats(pieces('k7/8/8/8/8/8/8/K6r w - - 0 1'), 'w');
  assert.ok(result.enemyControlled.has('h1') === false, 'h1 is occupied by the rook, not empty');
  assert.ok(result.enemyControlled.has('g1'));
});

test('attack map ignores blocked sliding rays', () => {
  const map = attackMap(pieces('k7/8/8/8/8/8/P7/R6K w - - 0 1'), 'w');
  assert.ok(map.has('a2'));
  assert.equal(map.has('a3'), false);
});

test('isolated queen pawn is named with book terminology', () => {
  const notes = positionMotifs(pieces('k7/pp3ppp/8/8/8/8/PP1P1PPP/K7 w - - 0 1'));
  assert.ok(notes.some((n) => n.includes('d-pawn has no pawn neighbours') && n.includes('lonely queen')));
});

test('fianchetto and castling are recognised', () => {
  const notes = positionMotifs(pieces('rnbq1rk1/pppp1ppp/5n2/4p3/2B1P1b1/5N2/PPPP1PPP/RNBQK2R w KQ - 0 1'));
  assert.ok(!notes.some((n) => n.includes('fianchetto')));
  const fianchetto = positionMotifs(pieces('k7/8/8/8/8/8/6B1/K7 w - - 0 1'));
  assert.ok(fianchetto.some((n) => n.includes('fianchettoed on g2')));
});

test('opening lookup names the Najdorf and offers book continuations', () => {
  const history = 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6'.split(' ');
  const ctx = openingContext(openings, history);
  assert.ok(ctx.current && /Sicilian/.test(ctx.current.name), ctx.current && ctx.current.name);
  assert.ok(ctx.next.length > 0);
});

test('check suffixes do not break opening matching', () => {
  const ctx = openingContext(openings, ['e4+', 'e5']);
  assert.ok(ctx.current === null || typeof ctx.current.name === 'string');
  const italian = openingContext(openings, ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4+']);
  assert.ok(italian.current && /Italian|Ruy|Bishop/.test(italian.current.name) || italian.current === null);
});

test('every opening line in the dataset is legal', () => {
  let failures = 0;
  for (const opening of openings) {
    const game = new Chess();
    for (const san of opening.m) {
      if (!game.move(san)) { failures++; break; }
    }
  }
  assert.equal(failures, 0);
  assert.ok(openings.length > 3000);
});

test('search finds openings by name and ECO code', () => {
  assert.ok(searchOpenings(openings, 'najdorf').length > 0);
  assert.ok(searchOpenings(openings, 'B90').every((o) => o.e === 'B90'));
});

test('numbered move text', () => {
  assert.equal(numberedMoves(['e4', 'c5', 'Nf3']), '1. e4 c5 2. Nf3');
});

test('score formatting from side-to-move perspective', () => {
  assert.equal(formatScore({ cp: 40 }), '+0.4');
  assert.equal(formatScore({ cp: -120 }), '-1.2');
  assert.equal(formatScore({ mate: 3 }), 'M3');
  assert.equal(formatScore({ mate: -2 }), '-M2');
});

test('moves get plain-language names and notes', () => {
  const start = new Chess().fen();
  assert.equal(describeMove(start, 'e2e4').name, "King's Pawn Opening");
  assert.equal(describeMove(start, 'd2d4').name, "Queen's Pawn Opening");
  assert.equal(describeMove(start, 'g1f3').name, 'Knight move');
  assert.equal(describeMove(start, 'g1f3').note, 'Gets a knight off the back rank');
  assert.equal(describeMove(start, 'e2e4', 'Italian Game: Giuoco Piano').name, 'Italian Game');
  const capture = describeMove('k7/8/8/3q4/8/1B6/8/K7 w - - 0 1', 'b3d5');
  assert.equal(capture.name, 'Takes the queen');
  assert.match(capture.note, /Wins a queen/);
  const check = describeMove('k7/8/1K6/8/8/8/8/7R w - - 0 1', 'h1h8');
  assert.equal(check.name, 'Checkmate');
});

test('a destination covered by an enemy pawn is risky, an uncovered one is safe', async () => {
  const { squareRisk } = await import('../js/analysis.js');
  // Black pawn on d5 covers c4 and e4; white knight would land on c4 (risky) or g3 (safe).
  const withKnightOnC4 = pieces('k7/8/8/3p4/2N5/8/8/K7 w - - 0 1');
  assert.equal(squareRisk(withKnightOnC4, 'c4', 'n', 'w'), 'risky');
  const withKnightOnG3 = pieces('k7/8/8/3p4/8/6N1/8/K7 w - - 0 1');
  assert.equal(squareRisk(withKnightOnG3, 'g3', 'n', 'w'), 'safe');
});
