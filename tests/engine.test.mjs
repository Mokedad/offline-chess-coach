import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from '../lib/chess.js';
import { Position, perft, Searcher, moveToUci, pickWithSkill } from '../js/engine-core.js';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const KIWIPETE = 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1';

test('move generator matches known perft counts', () => {
  assert.equal(perft(new Position(START), 3), 8902);
  assert.equal(perft(new Position(KIWIPETE), 2), 2039);
  assert.equal(perft(new Position('8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1'), 4), 43238);
  assert.equal(perft(new Position('r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1'), 3), 9467);
  assert.equal(perft(new Position('rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8'), 3), 62379);
});

test('legal moves agree with chess.js across random games', () => {
  let seed = 7;
  const rand = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  for (let g = 0; g < 20; g++) {
    const game = new Chess();
    for (let ply = 0; ply < 80 && !game.isGameOver(); ply++) {
      const ours = new Position(game.fen()).legalMoves().map(moveToUci).sort();
      const theirs = game.moves({ verbose: true }).map((m) => m.from + m.to + (m.promotion || '')).sort();
      assert.deepEqual(ours, theirs, game.fen());
      const moves = game.moves();
      game.move(moves[Math.floor(rand() * moves.length)]);
    }
  }
});

test('finds mate in one and reports it as mate', () => {
  const r = new Searcher().search('6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1', { depth: 4 });
  assert.equal(r.bestmove, 'a1a8');
  assert.equal(r.lines[0].mate, 1);
});

test('takes a free queen', () => {
  const r = new Searcher().search('4k3/8/8/3q4/8/8/8/3RK3 w - - 0 1', { depth: 4 });
  assert.equal(r.bestmove, 'd1d5');
});

test('returns three distinct legal lines with scores in the UCI shape the app uses', () => {
  const r = new Searcher().search(START, { depth: 4, multipv: 3 });
  assert.equal(r.lines.length, 3);
  assert.equal(new Set(r.lines.map((l) => l.uci)).size, 3);
  for (const [i, line] of r.lines.entries()) {
    assert.equal(line.multipv, i + 1);
    assert.equal(typeof line.cp, 'number');
    assert.ok(line.pv.length >= 1 && line.pv[0] === line.uci);
    // The principal variation must be playable.
    const g = new Chess(START);
    for (const uci of line.pv) assert.ok(g.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }), uci);
  }
  assert.ok(r.lines[0].cp >= r.lines[1].cp && r.lines[1].cp >= r.lines[2].cp);
});

test('respects a time limit', () => {
  const t = Date.now();
  const r = new Searcher().search(KIWIPETE, { depth: 64, movetime: 300 });
  assert.ok(Date.now() - t < 1500);
  assert.ok(r.bestmove && r.bestmove !== '(none)');
});

test('no legal moves gives (none)', () => {
  const r = new Searcher().search('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1', { depth: 3 });
  assert.equal(r.bestmove, '(none)');
});

test('skill 20 plays the best line; low skill sometimes does not', () => {
  const lines = [{ uci: 'a', cp: 50 }, { uci: 'b', cp: 30 }, { uci: 'c', cp: 10 }];
  assert.equal(pickWithSkill(lines, 20), 'a');
  let other = 0;
  let r = 1;
  const rand = () => { r = (r * 48271) % 2147483647; return r / 2147483647; };
  for (let i = 0; i < 200; i++) if (pickWithSkill(lines, 0, rand) !== 'a') other++;
  assert.ok(other > 20, `weak skill should vary its move (${other})`);
  // A mate is not thrown away for a small edge in noise at a middling skill.
  const mateLines = [{ uci: 'm', mate: 1 }, { uci: 'x', cp: 20 }];
  for (let i = 0; i < 50; i++) assert.equal(pickWithSkill(mateLines, 10, rand), 'm');
});

test('CoachEngine wrapper: runs jobs, applies skill, cancels by replacing the worker', async () => {
  // Minimal stand-in for a browser Worker that runs the real worker logic on a timer.
  const { CoachEngine } = await import('../js/engine.js');
  const created = [];
  globalThis.Worker = class {
    constructor() {
      this.searcher = new Searcher();
      this.terminated = false;
      created.push(this);
      setTimeout(() => this.onmessage && this.onmessage({ data: { ready: true } }), 0);
    }
    postMessage({ id, fen, depth, movetime, multipv }) {
      setTimeout(() => {
        if (this.terminated) return;
        const r = this.searcher.search(fen, { depth, movetime, multipv });
        this.onmessage({ data: { id, result: { bestmove: r.bestmove, lines: r.lines } } });
      }, 5);
    }
    terminate() { this.terminated = true; }
  };
  try {
    const engine = new CoachEngine();
    await engine.ready();
    const best = await engine.run({ fen: START, depth: 3, multipv: 3, skill: 20 });
    assert.equal(best.lines.length, 3);
    const weak = await engine.run({ fen: START, depth: 2, multipv: 1, skill: 0 });
    assert.equal(weak.lines.length, 1, 'extra lines used for skill are not returned');
    assert.ok(new Chess().moves({ verbose: true }).some((m) => m.from + m.to === weak.bestmove));
    const pending = engine.run({ fen: START, depth: 3 });
    engine.cancelAll();
    assert.equal(await pending, null);
    assert.equal(created.length, 2, 'a fresh worker replaces the cancelled one');
    const after = await engine.run({ fen: START, depth: 2 });
    assert.ok(after && after.bestmove);
  } finally {
    delete globalThis.Worker;
  }
});
