import test from 'node:test';
import assert from 'node:assert/strict';
import { CoachEngine } from '../js/engine.js';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

test('engine searches on the page when the browser cannot start a worker', async () => {
  const saved = globalThis.Worker;
  globalThis.Worker = class { constructor() { throw new Error('blocked'); } };
  try {
    const engine = new CoachEngine('js/engine-worker.js');
    assert.equal(await engine.ready(), true);
    const result = await engine.run({ fen: START, depth: 3, movetime: 300, multipv: 3 });
    assert.ok(result && result.bestmove, 'a move comes back');
    assert.equal(result.lines.length, 3);
    assert.equal(engine.failed, false);
  } finally {
    globalThis.Worker = saved;
  }
});

test('engine switches to the page when the worker reports an error', async () => {
  const saved = globalThis.Worker;
  globalThis.Worker = class {
    constructor() { setTimeout(() => this.onerror && this.onerror(new Error('no module workers')), 5); }
    postMessage() {}
    terminate() {}
  };
  try {
    const engine = new CoachEngine('js/engine-worker.js');
    const result = await engine.run({ fen: START, depth: 2, movetime: 200, multipv: 1 });
    assert.ok(result && result.bestmove, 'the queued search is rerun on the page');
  } finally {
    globalThis.Worker = saved;
  }
});
