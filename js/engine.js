// Stockfish (UCI) running in a Web Worker. Jobs run one at a time; a newer
// request can cancel analysis that is no longer relevant.

export class StockfishEngine {
  constructor(url = 'lib/stockfish.js') {
    this.worker = new Worker(url);
    this.queue = [];
    this.current = null;
    this.failed = false;
    this.readyPromise = new Promise((resolve, reject) => {
      this.resolveReady = resolve;
      this.rejectReady = reject;
    });
    this.worker.onmessage = (event) => this.handleLine(String(event.data));
    this.worker.onerror = (err) => {
      this.failed = true;
      this.rejectReady(err);
      console.error('[Engine] worker error', err);
    };
    this.send('uci');
    this.send('setoption name Threads value 1');
    this.send('setoption name Hash value 32');
  }

  send(cmd) {
    this.worker.postMessage(cmd);
  }

  ready() {
    return this.readyPromise;
  }

  setSkill(level) {
    this.send(`setoption name Skill Level value ${level}`);
  }

  handleLine(line) {
    if (line === 'uciok') {
      this.send('isready');
    } else if (line === 'readyok') {
      this.resolveReady(true);
    } else if (line.startsWith('info ') && this.current) {
      this.parseInfo(line);
    } else if (line.startsWith('bestmove')) {
      this.finishCurrent(line.split(/\s+/)[1]);
    }
  }

  parseInfo(line) {
    if (!line.includes(' pv ')) return;
    const tokens = line.split(/\s+/);
    const get = (key) => {
      const i = tokens.indexOf(key);
      return i >= 0 ? tokens[i + 1] : undefined;
    };
    const depth = Number(get('depth'));
    const multipv = Number(get('multipv') || 1);
    const pvIndex = tokens.indexOf('pv');
    const pv = tokens.slice(pvIndex + 1);
    const scoreIdx = tokens.indexOf('score');
    if (scoreIdx < 0 || !pv.length) return;
    const kind = tokens[scoreIdx + 1];
    const value = Number(tokens[scoreIdx + 2]);
    const score = kind === 'mate' ? { mate: value } : { cp: value };
    const lines = this.current.lines;
    if (!lines[multipv] || depth >= lines[multipv].depth) {
      lines[multipv] = { multipv, depth, ...score, uci: pv[0], pv };
    }
  }

  finishCurrent(bestmove) {
    const job = this.current;
    if (!job) return;
    clearTimeout(job.watchdog);
    this.current = null;
    const lines = Object.values(job.lines).sort((a, b) => a.multipv - b.multipv);
    job.resolve(job.cancelled ? null : { bestmove, lines });
    this.pump();
  }

  pump() {
    if (this.current || this.queue.length === 0) return;
    const job = this.queue.shift();
    this.current = job;
    this.send(`setoption name MultiPV value ${job.multipv}`);
    this.send(`position fen ${job.fen}`);
    let go = 'go';
    if (job.depth) go += ` depth ${job.depth}`;
    if (job.movetime) go += ` movetime ${job.movetime}`;
    this.send(go);
    // Watchdog: make sure a long search always ends.
    job.watchdog = setTimeout(() => this.send('stop'), (job.movetime || 8000) + 1500);
  }

  /**
   * Run a search. Resolves to { bestmove, lines } or null if cancelled.
   * lines: [{ multipv, depth, cp|mate, uci, pv }]
   */
  run({ fen, depth = 12, movetime = 0, multipv = 1 }) {
    return new Promise((resolve) => {
      this.queue.push({ fen, depth, movetime, multipv, lines: {}, resolve, cancelled: false });
      this.pump();
    });
  }

  /** Drop queued searches and stop the running one. Pending promises resolve to null. */
  cancelAll() {
    for (const job of this.queue) job.resolve(null);
    this.queue = [];
    if (this.current) {
      this.current.cancelled = true;
      this.send('stop');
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
