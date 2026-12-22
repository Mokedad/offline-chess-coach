import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from '../lib/chess.js';
import { dangers, prizes, explainMove, isRisky, gradeMove, winChance, moveAccuracy, summarise, lineMaterial, lookAt, verdict, replyTo } from '../js/coach.js';
import { CoachEngine } from '../js/engine.js';
import { judge } from '../js/judge.js';

const after = (sans) => { const g = new Chess(); sans.split(' ').forEach((m) => assert.ok(g.move(m), m)); return g; };
const START = new Chess().fen();

test('a piece only counts as in danger when it would really be lost', () => {
  // The pawn on e5 is attacked by the knight and defended by the other knight: nobody wins it.
  assert.deepEqual(prizes(after('e4 e5 Nf3 Nc6').fen(), 'w'), []);
  // Without the defender it is free.
  assert.equal(prizes(after('e4 e5 Nf3 a6').fen(), 'w')[0].sq, 'e5');
  assert.equal(dangers(after('e4 e5 Nf3').fen(), 'b')[0].sq, 'e5');
  // A queen attacked by a pawn is lost even though it is defended.
  const q = dangers('4k3/8/8/3p4/4Q3/3P4/8/4K3 w - - 0 1', 'w')[0];
  assert.deepEqual([q.sq, q.kind], ['e4', 'lower-attacker']);
});

test('a pinned attacker is not a danger', () => {
  // The knight on f6 can't take e4: the rook on f2 pins it to the king on f8.
  assert.deepEqual(dangers('5k2/8/5n2/8/4P3/8/5R2/6K1 w - - 0 1', 'w'), []);
});

test('risky squares are the ones that lose material', () => {
  const g = after('e4 e5 Qh5 Nc6');
  assert.equal(isRisky(g.fen(), 'h5f7'), true); // the king takes the queen
  assert.equal(isRisky(g.fen(), 'f1c4'), false);
  assert.equal(isRisky(after('e4 d5').fen(), 'e4d5'), false); // an even trade
});

test('moves are explained by what they do on the board', () => {
  assert.equal(explainMove(START, 'e2e4').short, 'Takes the centre');
  assert.equal(explainMove(START, 'g1f3').short, 'Knight comes out');
  assert.equal(explainMove(after('e4 e5 Nf3 a6').fen(), 'f3e5').short, 'Wins a pawn');
  assert.equal(explainMove(after('e4 e5 Bc4 Nc6 Qh5 Nf6').fen(), 'h5f7').short, 'Checkmate');
  assert.equal(explainMove(after('e4 e5 Nf3 Nc6 Bc4 Bc5').fen(), 'e1g1').short, 'Castles');
  assert.equal(explainMove(after('e4 e5 Nf3 Nc6 Bc4 Bc5 O-O Nge7').fen(), 'f1e1').long, 'Guards the pawn on e4.');
  const d = after('e4 d5 exd5');
  assert.equal(explainMove(d.fen(), 'd8d5', { to: 'd5', captured: 'p' }).short, 'Takes back');
});

test('grades follow the chance given away', () => {
  assert.equal(winChance({ cp: 0 }), 50);
  assert.equal(winChance({ mate: 3 }), 100);
  assert.equal(gradeMove({ uci: 'a', cp: 30 }, { uci: 'a', cp: 30 }).grade, 'best');
  assert.equal(gradeMove({ uci: 'a', cp: 30 }, { uci: 'b', cp: 10 }).grade, 'good');
  assert.equal(gradeMove({ uci: 'a', cp: 50 }, { uci: 'b', cp: -120 }).grade, 'slip');
  assert.equal(gradeMove({ uci: 'a', cp: 0 }, { uci: 'b', cp: -900 }).grade, 'blunder');
  assert.equal(gradeMove({ uci: 'a', mate: 1 }, { uci: 'b', cp: 1500 }).missedMate, 1);
  assert.ok(moveAccuracy(0) === 100 && moveAccuracy(30) < 40);
});

test('the turning point is the move that gave the most away', () => {
  const r = (ply, grade, drop) => ({ ply, grade, drop, san: 'x', text: '' });
  const s = summarise([r(0, 'best', 0), r(2, 'slip', 14), r(4, 'blunder', 40), r(6, 'good', 3)]);
  assert.equal(s.turning.ply, 4);
  assert.equal(s.slips, 2);
  assert.equal(summarise([]).accuracy, null);
  assert.equal(summarise([r(0, 'best', 0)]).turning, null);
});

test('trades cancel out along a line', () => {
  const m = lineMaterial(after('e4 d5').fen(), ['e4d5', 'd8d5', 'b1c3']);
  assert.equal(m.net, 0);
});

test('the tip points at danger, and at mate when the engine has seen one', () => {
  const g = after('e4 e5 Nf3 d6 Bc4 Bg4 Nc3 Nc6 h3 Bh5');
  assert.match(lookAt(g, { candidates: [{ to: 'e5', san: 'Nxe5' }], showMoves: false }), /\./);
  assert.match(lookAt(after('e4 e5 Bc4 Nc6 Qh5 Nf6'), { candidates: [{ to: 'f7', san: 'Qxf7#', mate: 1 }] }), /Qxf7#/);
  assert.match(lookAt(after('e4 e5 Bc4 Nc6 Qh5 Nf6'), { candidates: [{ to: 'f7', san: 'Qxf7#', mate: 1 }], showMoves: false }), /checkmate here/);
});

test('without danger or a prize the tip gives ideas taken from the best moves', () => {
  const g = after('e4 e5 Nf3 Nc6');
  assert.equal(lookAt(g, { candidates: [{ to: 'c3', san: 'Nc3', short: 'Knight comes out' }, { to: 'd4', san: 'd4', short: 'Attacks the pawn' }, { to: 'b5', san: 'Bb5', short: 'Quiet move' }] }),
    'Ideas here: bring a knight out, or attack the pawn.');
});

test('the engine grades a move against the best one', async () => {
  const engine = new CoachEngine(); // no Worker in Node, so it searches on the page
  const g = after('e4 e5 Bc4 Nc6 Qh5');
  const bad = await judge(engine, { fen: g.fen(), uci: 'g8f6', ply: 5, ms: 300 });
  assert.equal(bad.grade, 'blunder');
  assert.match(bad.text, /checkmate/);
  assert.ok(bad.after > bad.before); // White's chance went up
  const good = await judge(engine, { fen: g.fen(), uci: 'g7g6', ply: 5, ms: 300 });
  assert.ok(['best', 'good'].includes(good.grade), good.grade);
  // With lines already known there is nothing to search for.
  const known = await judge(null, { fen: START, uci: 'd2d4', lines: [{ uci: 'e2e4', cp: 30, pv: ['e2e4'] }, { uci: 'd2d4', cp: 25, pv: ['d2d4'] }] });
  assert.equal(known.grade, 'best');
  assert.equal(known.bestSan, 'e4');
});

test('`only` limits a search to the moves asked for', async () => {
  const engine = new CoachEngine();
  const r = await engine.run({ fen: START, depth: 4, movetime: 400, multipv: 2, skill: 20, only: ['a2a3', 'h2h4'] });
  assert.deepEqual(r.lines.map((l) => l.uci).sort(), ['a2a3', 'h2h4']);
});

test('a verdict on a slip names the better move', () => {
  const fen = after('e4 e5 Nf3 Nc6').fen();
  const text = verdict(fen, { grade: 'slip', missedMate: 0 }, { uci: 'f1b5', cp: 40, pv: ['f1b5'] }, { uci: 'g2g4', cp: -80, pv: ['g2g4', 'd7d5'] });
  assert.match(text, /Bb5/);
});

test('a move that lets the other side checkmate says how soon and with which move', () => {
  const fen = 'rnbqkbnr/pppp1ppp/8/4p3/8/5P2/PPPPP1PP/RNBQKBNR w KQkq - 0 2';
  const best = { uci: 'e2e4', pv: ['e2e4'], cp: -40 };
  const played = { uci: 'g2g4', pv: ['g2g4', 'd8h4'], mate: -1 };
  assert.equal(replyTo(fen, played), 'Qh4#');
  assert.equal(verdict(fen, gradeMove(best, played), best, played), 'It lets Black checkmate at once with Qh4#. e4 was safer.');
  assert.match(verdict(fen, gradeMove(best, played), best, { ...played, mate: -3 }), /^It lets Black force checkmate in 3, starting with Qh4#\./);
  assert.match(verdict(fen, gradeMove(best, played), best, { ...played, mate: -9 }), /^It gives Black a winning attack, starting with/);
  assert.equal(replyTo(fen, { uci: 'g2g4', pv: ['g2g4'] }), '');
});
