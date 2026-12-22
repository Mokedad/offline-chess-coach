import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyStats, parseStats, outcomeFor, addGame, addAccuracy, statLine, coachLine } from '../js/stats.js';
import { createHaptics } from '../js/haptics.js';

test('parseStats fills gaps and survives broken data', () => {
  assert.deepEqual(parseStats(null), emptyStats());
  assert.deepEqual(parseStats('not json'), emptyStats());
  assert.equal(parseStats('{"wins":3,"losses":-2}').wins, 3);
  assert.equal(parseStats('{"wins":3,"losses":-2}').losses, 0);
});

test('outcomeFor covers resign, mate and draw for both colours', () => {
  assert.equal(outcomeFor({ human: 'w', resigned: 'w' }), 'loss');
  assert.equal(outcomeFor({ human: 'b', resigned: 'w' }), 'win');
  assert.equal(outcomeFor({ human: 'w', mated: 'b' }), 'win');
  assert.equal(outcomeFor({ human: 'w', mated: 'w' }), 'loss');
  assert.equal(outcomeFor({ human: 'w' }), 'draw');
});

test('addGame counts the result and the coach moves', () => {
  let s = emptyStats();
  s = addGame(s, 'win', [{ ply: 0, rank: 0 }, { ply: 2, rank: -1 }, { ply: 4, rank: 2 }]);
  s = addGame(s, 'draw', []);
  assert.equal(s.played, 2);
  assert.equal(s.wins, 1);
  assert.equal(s.draws, 1);
  assert.equal(s.coachMoves, 3);
  assert.equal(s.coachTop3, 2);
});

test('coachLine waits for five moves, then gives a percentage', () => {
  assert.equal(coachLine({ ...emptyStats(), coachMoves: 3, coachTop3: 3 }), '');
  assert.match(coachLine({ ...emptyStats(), coachMoves: 8, coachTop3: 6 }), /75%/);
});

test('haptics uses navigator.vibrate in a browser and can be switched off', () => {
  const calls = [];
  const h = createHaptics({ navigator: { vibrate: (ms) => calls.push(ms) } });
  assert.equal(h.tap('light'), true);
  h.setEnabled(false);
  assert.equal(h.tap('heavy'), false);
  assert.deepEqual(calls, [10]);
});

test('haptics prefers the native plugin inside the app', () => {
  const styles = [];
  const win = {
    Capacitor: { isNativePlatform: () => true, Plugins: { Haptics: { impact: (o) => { styles.push(o.style); return Promise.resolve(); } } } },
    navigator: { vibrate: () => { throw new Error('should not vibrate'); } },
  };
  const h = createHaptics(win);
  h.tap('medium');
  assert.deepEqual(styles, ['MEDIUM']);
});

test('haptics does nothing where neither exists', () => {
  assert.equal(createHaptics({ navigator: {} }).tap(), false);
});

test('levels beaten and recent accuracy are kept, and old saves still load', () => {
  let s = parseStats('{"played":4,"wins":2}');
  assert.deepEqual([s.beaten, s.recent], [{}, []]);
  s = addGame(s, 'win', [], 'easy');
  s = addGame(s, 'loss', [], 'normal');
  assert.deepEqual(s.beaten, { easy: 1 });
  for (let i = 0; i < 12; i++) s = addAccuracy(s, 80);
  assert.equal(s.recent.length, 10);
  assert.deepEqual(parseStats(JSON.stringify(s)), s);
  assert.equal(statLine(s), '6 games · 3 won · 80% accurate');
  assert.equal(statLine(emptyStats()), '');
});
