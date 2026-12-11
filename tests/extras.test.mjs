import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from '../lib/chess.js';
import { capturedPieces, recordCoachMove, coachSummary } from '../js/game-extras.js';
import { createSounds } from '../js/sound.js';

function play(sans) {
  const game = new Chess();
  for (const san of sans) assert.ok(game.move(san), san);
  return game.history({ verbose: true });
}

test('captured pieces: none at the start', () => {
  const cap = capturedPieces([]);
  assert.deepEqual(cap, { w: [], b: [], lead: { color: null, points: 0 } });
});

test('captured pieces: lists what each side took and who leads', () => {
  // 1.e4 d5 2.exd5 Qxd5 3.Nc3 Qxg2: White took a pawn, Black took two pawns.
  const cap = capturedPieces(play(['e4', 'd5', 'exd5', 'Qxd5', 'Nc3', 'Qxg2']));
  assert.deepEqual(cap.w, ['p']);
  assert.deepEqual(cap.b, ['p', 'p']);
  assert.deepEqual(cap.lead, { color: 'b', points: 1 });
});

test('captured pieces: strongest first, and a promotion counts toward the lead', () => {
  const cap = capturedPieces([
    { color: 'w', captured: 'p' },
    { color: 'w', captured: 'q' },
    { color: 'b', captured: 'n' },
    { color: 'b', promotion: 'q' },
  ]);
  assert.deepEqual(cap.w, ['q', 'p']);
  assert.deepEqual(cap.b, ['n']);
  // White 10, Black 3 + 8 for the new queen.
  assert.deepEqual(cap.lead, { color: 'b', points: 1 });
});

test('coach records: rank of the move played, none without analysis, trimmed after undo', () => {
  const cands = [{ uci: 'e2e4' }, { uci: 'd2d4' }, { uci: 'g1f3' }];
  let r = recordCoachMove([], 0, cands, 'd2d4');
  assert.deepEqual(r, [{ ply: 0, rank: 1 }]);
  r = recordCoachMove(r, 2, [], 'a2a3');
  assert.deepEqual(r, [{ ply: 0, rank: 1 }]);
  r = recordCoachMove(r, 2, cands, 'a2a3');
  assert.deepEqual(r, [{ ply: 0, rank: 1 }, { ply: 2, rank: -1 }]);
  // Undo back to ply 2 and play again: the old entry for ply 2 is replaced.
  r = recordCoachMove(r, 2, cands, 'e2e4');
  assert.deepEqual(r, [{ ply: 0, rank: 1 }, { ply: 2, rank: 0 }]);
});

test('coach summary: needs three moves, counts only moves still on the board', () => {
  const records = [{ ply: 0, rank: 0 }, { ply: 2, rank: 2 }, { ply: 4, rank: -1 }, { ply: 6, rank: 0 }];
  assert.equal(coachSummary(records.slice(0, 2), 10), '');
  assert.equal(coachSummary(records, 10), "You played one of the coach's top 3 moves 3 of 4 times (75%), and its first choice 2 times.");
  assert.equal(coachSummary(records, 5), "You played one of the coach's top 3 moves 2 of 3 times (67%), and its first choice 1 time.");
});

function fakeWindow() {
  const listeners = {};
  const made = [];
  class Node { connect(next) { return next || this; } }
  class Param { setValueAtTime() {} exponentialRampToValueAtTime() {} }
  class FakeCtx {
    constructor() { this.state = 'suspended'; this.currentTime = 0; this.sampleRate = 8000; this.destination = new Node(); made.push(this); }
    resume() { this.state = 'running'; }
    createGain() { return Object.assign(new Node(), { gain: new Param() }); }
    createOscillator() { return Object.assign(new Node(), { frequency: new Param(), start() {}, stop() {} }); }
    createBuffer(_c, n) { return { getChannelData: () => new Float32Array(n) }; }
    createBufferSource() { return Object.assign(new Node(), { start() {} }); }
    createBiquadFilter() { return Object.assign(new Node(), { frequency: {} }); }
  }
  return {
    made,
    AudioContext: FakeCtx,
    addEventListener: (name, fn) => { listeners[name] = fn; },
    tap: () => listeners.pointerdown(),
  };
}

test('sounds: silent until the first tap, then play; can be switched off', () => {
  const win = fakeWindow();
  const sounds = createSounds(win);
  assert.equal(sounds.play('move'), false);
  win.tap();
  assert.equal(win.made.length, 1);
  for (const name of ['move', 'capture', 'check', 'end']) assert.equal(sounds.play(name), true, name);
  assert.equal(sounds.play('nope'), false);
  sounds.setEnabled(false);
  assert.equal(sounds.play('move'), false);
});

test('sounds: no audio support is not an error', () => {
  const sounds = createSounds({ addEventListener() {} });
  assert.equal(sounds.play('move'), false);
  assert.equal(createSounds(undefined).play('move'), false);
});
