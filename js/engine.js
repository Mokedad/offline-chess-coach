// The coach engine (js/engine-core.js) running in a Web Worker. Jobs run one at a time.
// A search inside the worker cannot be interrupted by a message, so cancelling a running
// search replaces the worker with a fresh one (cheap: no WebAssembly to load).
import { pickWithSkill, Searcher } from './engine-core.js';

/**
 * Same messages as engine-worker.js, but run on the page itself. Used only when the browser
 * cannot start the module worker (some embedded or older iPhone browsers), so the game still plays.
 * Each search is capped at about a second so the screen never freezes for long.
 */
export class InlineWorker {
  constructor(onmessage) {
    this.onmessage = onmessage;
    this.searcher = new Searcher();
    this.dead = false;
    setTimeout(() => { if (!this.dead) this.onmessage({ data: { ready: true } }); }, 0);
  }

  postMessage(msg) {
    // Wait a moment so the board can show the last move before the search blocks the page.
    setTimeout(() => {
      if (this.dead) return;
      let out;
      try {
        const movetime = msg.movetime ? Math.min(msg.movetime, 1000) : 1000;
        const result = this.searcher.search(msg.fen, { depth: msg.depth, movetime, multipv: msg.multipv, only: msg.only });
        out = { id: msg.id, result: { bestmove: result.bestmove, lines: result.lines } };
      } catch (err) {
        out = { id: msg.id, error: String((err && err.message) || err) };
      }
      if (!this.dead) this.onmessage({ data: out });
    }, 60);
  }

  terminate() {
    this.dead = true;
  }
}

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
    if (this.inline || typeof Worker === 'undefined') {
      this.useInline();
      return;
    }
    let worker;
    try {
      worker = new Worker(this.url, { type: 'module' });
    } catch (err) {
      console.warn('[Engine] worker unavailable, searching on the page', err);
      this.useInline();
      return;
    }
    this.worker = worker;
    let started = false;
    // If the worker never reports in, fall back rather than leave the computer silent.
    const timer = setTimeout(() => { if (!started && this.worker === worker) this.fallBack(worker); }, 5000);
    worker.onmessage = (event) => {
      const data = event.data || {};
      if (data.ready) { started = true; clearTimeout(timer); }
      this.handleMessage(data);
    };
    worker.onerror = (err) => {
      clearTimeout(timer);
      console.warn('[Engine] worker error, searching on the page', err);
      if (this.worker === worker) this.fallBack(worker);
    };
  }

  /** Swap a broken worker for the on-page search and rerun the search that was in progress. */
  fallBack(worker) {
    try { worker.terminate(); } catch { /* already gone */ }
    const job = this.current;
    this.current = null;
    this.useInline();
    if (job) this.queue.unshift(job);
    this.pump();
  }

  useInline() {
    this.inline = true;
    this.worker = new InlineWorker((event) => this.handleMessage(event.data || {}));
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
    this.worker.postMessage({ id: job.id, fen: job.fen, depth: job.depth, movetime: job.movetime, multipv, only: job.only });
  }

  /**
   * Run a search (skill defaults to the last setSkill value). Resolves to { bestmove, lines } or null if cancelled.
   * lines: [{ multipv, depth, cp|mate, uci, pv }]. `only` limits the search to a few moves, to compare them fairly.
   */
  run({ fen, depth = 12, movetime = 0, multipv = 1, skill = this.skill, only = null }) {
    return new Promise((resolve) => {
      this.queue.push({ id: this.nextId++, fen, depth, movetime, multipv, skill, only, resolve, cancelled: false });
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
  const text = pawns.toFixed(1);
  if (Number(text) === 0) return '0.0';
  return (pawns > 0 ? '+' : '') + text;
}
