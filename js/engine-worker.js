// Web Worker that runs the coach engine off the main thread.
// Messages in:  { id, fen, depth, movetime, multipv }
// Messages out: { id, result: { bestmove, lines } } or { id, error }
import { Searcher } from './engine-core.js';

const searcher = new Searcher();

self.onmessage = (event) => {
  const { id, fen, depth, movetime, multipv } = event.data || {};
  try {
    const result = searcher.search(fen, { depth, movetime, multipv });
    self.postMessage({ id, result: { bestmove: result.bestmove, lines: result.lines } });
  } catch (err) {
    self.postMessage({ id, error: String((err && err.message) || err) });
  }
};

self.postMessage({ ready: true });
