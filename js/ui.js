// Small page helpers shared by the screens.
import { GRADES } from './coach.js';

export const $ = (id) => document.getElementById(id);

export function make(tag, cls = '', text = null) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== null) n.textContent = text;
  return n;
}

export function openModal(id) { $(id).hidden = false; }
export function closeModal(id) { $(id).hidden = true; }

/** A MOKE drawn icon as markup, or '' if the set isn't loaded. */
export const icon = (name) => (window.MokeIcons && window.MokeIcons.svg(name)) || '';

/** Opening names come from an American book: show them the Australian way. */
export const auName = (name) => name.replace(/\bDefense\b/g, 'Defence');

/** "Vienna Game: Anderssen Defense" -> ["Vienna Game", "Anderssen Defence"] */
export function splitName(name) {
  const n = auName(name);
  const i = n.indexOf(':');
  return i < 0 ? [n, ''] : [n.slice(0, i), n.slice(i + 1).trim()];
}

/** Everything a still board leaves out. */
export const STILL = {
  selected: null, targets: new Set(), last: null, check: null, threatened: [], capturable: [],
  enemyControlled: new Set(), showEnemy: false, arrows: [], selectedArrow: null, flipped: false,
};

export function setBadge(node, grade, text = null) {
  const g = GRADES[grade];
  node.className = `g-badge ${g ? g.tone : 'plain'}`;
  node.textContent = text ?? (g ? g.label : '');
  node.hidden = !node.textContent;
}

/** A game's moves as a row of small wooden chips, two to a move number. */
export function fillMoves(box, sans, { grades = new Map(), active = -1, onTap = null } = {}) {
  box.replaceChildren();
  let now = null;
  let pair = null;
  sans.forEach((san, i) => {
    if (i % 2 === 0) {
      pair = make('span', 'mv-pair');
      pair.append(make('span', 'mv-no', `${i / 2 + 1}`));
      box.append(pair);
    }
    const chip = make(onTap ? 'button' : 'span', 'mv', san);
    const grade = grades.get(i);
    if (grade && GRADES[grade]) chip.append(make('i', `g-dot ${GRADES[grade].tone}`));
    if (i === active) { chip.classList.add('on'); now = chip; }
    if (onTap) chip.addEventListener('click', () => onTap(i));
    pair.append(chip);
  });
  // Keep the newest (or current) move in view without moving the page.
  if (now) box.scrollLeft = now.offsetLeft - box.clientWidth / 2 + now.offsetWidth / 2;
  else if (active === -1) box.scrollLeft = box.scrollWidth;
}
