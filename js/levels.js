// The six levels, weakest piece to the king, and the row that shows how far you have climbed.
import { make } from './ui.js';

// Depth is in plies for the coach engine; skill (0-20) makes the lower levels choose plausible
// second-best moves; Novice and Easy also play some random moves.
export const LEVELS = {
  novice: { label: 'Novice', piece: 'wP', sees: 'Sees 1 move', skill: 0, depth: 1, blunder: 0.2 },
  easy: { label: 'Easy', piece: 'wN', sees: 'Sees 2 moves', skill: 4, depth: 2, blunder: 0.05 },
  normal: { label: 'Normal', piece: 'wB', sees: 'Sees 3 moves', skill: 9, depth: 3, blunder: 0 },
  intermediate: { label: 'Intermediate', piece: 'bR', sees: 'Up to 5 moves', skill: 14, depth: 5, movetime: 1500, blunder: 0 },
  advanced: { label: 'Advanced', piece: 'bQ', sees: 'Up to 8 moves', skill: 18, depth: 8, movetime: 2000, blunder: 0 },
  master: { label: 'Chess Master', piece: 'bK', sees: 'As far as it can', skill: 20, depth: 64, movetime: 3000, blunder: 0 },
};
export const LEVEL_KEYS = Object.keys(LEVELS);
export const nextLevel = (key) => LEVEL_KEYS[LEVEL_KEYS.indexOf(key) + 1] || null;

function tick() {
  const n = make('i', 'beaten-tick');
  n.innerHTML = '<svg aria-hidden="true"><use href="#i-tick"/></svg>';
  return n;
}

/**
 * Six pieces to tap. big: the New game sheet's tiles, with what each level sees.
 * @param {{ current: string, suggest: string|null, beaten: Object, onPick: Function, big: boolean }} o
 */
export function renderClimb(box, { current, suggest = null, beaten = {}, onPick, big = false }) {
  box.replaceChildren(...LEVEL_KEYS.map((key) => {
    const lv = LEVELS[key];
    const wins = beaten[key] || 0;
    const b = make('button', big ? 'lv' : 'step');
    b.dataset.level = key;
    const img = make('img');
    img.src = `pieces/${lv.piece}.png`;
    img.alt = '';
    b.append(img, make('span', 'lv-name', key === 'master' && !big ? 'Master' : key === 'intermediate' && !big ? 'Inter' : lv.label));
    if (big) b.append(make('span', 'lv-sub', wins ? `Beaten ${wins} time${wins === 1 ? '' : 's'}` : lv.sees));
    if (wins) { b.classList.add('beaten'); b.append(tick()); }
    if (key === current) b.classList.add('on');
    if (key === suggest) b.classList.add('next');
    b.setAttribute('aria-label', `${lv.label}${wins ? `, beaten ${wins} times` : ''}`);
    b.addEventListener('click', () => onPick(key));
    return b;
  }));
}
