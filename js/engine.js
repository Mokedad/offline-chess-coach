// The coach engine (js/engine-core.js) running in a Web Worker. Jobs run one at a time.
// A search inside the worker cannot be interrupted by a message, so cancelling a running
// search replaces the worker with a fresh one (cheap: no WebAssembly to load).
import { pickWithSkill } from './engine-core.js';

export class CoachEngine {
  constructor(url = 'js/engine-worker.js') {
    this.url = url;
    this.queue = [];
    this.current = null;
    this.failed = false;
    this.skill = 20;
    this.nextId = 1;
    this.readyPromise = new Promise((resolve, reject) => {
      this.resolveReady = resolve;
      this.rejectReady = reject;
    });
    this.spawn();
  }

  spawn() {
    this.worker = new Worker(this.url, { type: 'module' });
    this.worker.onmessage = (event) => this.handleMessage(event.data || {});
    this.worker.onerror = (err) => {
      this.failed = true;
      this.rejectReady(err);
      console.error('[Engine] worker error', err);
      if (this.current) this.finishCurrent(null);
    };
  }

  ready() {
    return this.readyPromise;
  }

  /** Skill 0-20, as the old Stockfish option: below 20 the engine picks among its top lines with noise. */
  setSkill(level) {
    this.skill = Math.max(0, Math.min(20, Number(level) || 0));
  }

  handleMessage(data) {
    if (data.ready) {
      this.resolveReady(true);
      return;
    }
    if (!this.current || data.id !== this.current.id) return;
    if (data.error) console.error('[Engine] search error', data.error);
    this.finishCurrent(data.result || null);
  }

  finishCurrent(result) {
    const job = this.current;
    if (!job) return;
    this.current = null;
    if (result && job.skill < 20 && result.lines.length > 1) {
      result = { ...result, bestmove: pickWithSkill(result.lines, job.skill) || result.bestmove };
      result.lines = result.lines.slice(0, job.multipv);
    }
    job.resolve(job.cancelled || !result ? null : result);
    this.pump();
  }

  pump() {
    if (this.current || this.queue.length === 0) return;
    const job = this.queue.shift();
    this.current = job;
    // Weaker skills need a few candidate lines to choose from.
    const multipv = job.skill < 20 ? Math.max(job.multipv, 4) : job.multipv;
    this.worker.postMessage({ id: job.id, fen: job.fen, depth: job.depth, movetime: job.movetime, multipv });
  }

  /**
   * Run a search (skill defaults to the last setSkill value). Resolves to { bestmove, lines } or null if cancelled.
   * lines: [{ multipv, depth, cp|mate, uci, pv }]
   */
  run({ fen, depth = 12, movetime = 0, multipv = 1, skill = this.skill }) {
    return new Promise((resolve) => {
      this.queue.push({ id: this.nextId++, fen, depth, movetime, multipv, skill, resolve, cancelled: false });
      this.pump();
    });
  }

  /** Drop queued searches and stop the running one. Pending promises resolve to null. */
  cancelAll() {
    for (const job of this.queue) job.resolve(null);
    this.queue = [];
    if (this.current) {
      const job = this.current;
      this.current = null;
      job.resolve(null);
      this.worker.terminate();
      this.spawn();
    }
  }
}

/** Format a UCI score from the side-to-move perspective, e.g. "+0.4", "-1.2", "M3". */
export function formatScore(line) {
  if (line.mate !== undefined) {
    return line.mate === 0 ? 'Mate' : (line.mate > 0 ? 'M' : '-M') + Math.abs(line.mate);
  }
  const pawns = line.cp / 100;
  const sign = pawns > 0 ? '+' : '';
  return sign + pawns.toFixed(1);
}
