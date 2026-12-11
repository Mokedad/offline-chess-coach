// Win, draw and loss counts for games against the computer, kept on the phone only.
// Pure helpers so they can be tested without a browser.

export const STATS_KEY = 'offline-chess-coach:stats';

export function emptyStats() {
  return { played: 0, wins: 0, draws: 0, losses: 0, coachMoves: 0, coachTop3: 0 };
}

/** Reads saved stats, filling any missing field with 0. */
export function parseStats(raw) {
  const base = emptyStats();
  if (!raw) return base;
  try {
    const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
    for (const key of Object.keys(base)) {
      const n = Number(data && data[key]);
      if (Number.isFinite(n) && n >= 0) base[key] = Math.floor(n);
    }
  } catch {
    // Broken data starts again from zero.
  }
  return base;
}

/**
 * The result of a finished game for the human player: 'win', 'loss' or 'draw'.
 * resigned is the colour that resigned (or null); mated is the colour that was checkmated (or null).
 */
export function outcomeFor({ human, resigned = null, mated = null }) {
  if (resigned) return resigned === human ? 'loss' : 'win';
  if (mated) return mated === human ? 'loss' : 'win';
  return 'draw';
}

/** Adds one finished game. records are the coach records ({ ply, rank }) for the player's moves. */
export function addGame(stats, outcome, records = []) {
  const next = { ...emptyStats(), ...stats };
  next.played += 1;
  if (outcome === 'win') next.wins += 1;
  else if (outcome === 'loss') next.losses += 1;
  else next.draws += 1;
  const counted = records.filter((r) => r && r.rank !== undefined && r.rank !== null);
  next.coachMoves += counted.length;
  next.coachTop3 += counted.filter((r) => r.rank >= 0).length;
  return next;
}

/** One line for the home screen about how often the player picks one of the coach's top 3. */
export function coachLine(stats) {
  // Wait for a handful of moves so one game's first moves don't give a misleading figure.
  if (stats.coachMoves < 5) return '';
  const pct = Math.round((stats.coachTop3 / stats.coachMoves) * 100);
  return `You played one of the coach's top 3 moves ${pct}% of the time.`;
}
