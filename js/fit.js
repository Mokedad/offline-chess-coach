// Sizes the Play screen so that everything under the board is always in full view.
// It measures the panel that is showing, takes the roomiest of three layouts that still leaves the board
// its full width, and only then gives the board whatever height is left.

const STEPS = [[], ['snug'], ['snug', 'tight']];

/** @param view the Play screen. Returns fit(): cheap to call after every render, it only measures when something changed. */
export function createFit(view) {
  const main = view.parentElement;
  const shown = (el) => el && el.getClientRects().length > 0;
  let last = '';

  /** Heights of what sits around the board: the two name strips, the space round the board, and the panel at its natural size. */
  function measure(panel, stacked) {
    const wrap = view.querySelector('.board-wrap');
    const gap = getComputedStyle(wrap);
    let need = panel.offsetHeight + (stacked ? parseFloat(gap.marginTop) + parseFloat(gap.marginBottom) : 0);
    for (const el of view.querySelectorAll('.strip, .error')) if (shown(el)) need += el.offsetHeight;
    return Math.ceil(need);
  }

  return function fit() {
    const panel = [...view.querySelectorAll('.under')].find((p) => !p.hidden);
    if (!shown(view) || !panel) return;
    const pad = getComputedStyle(main);
    const width = main.clientWidth - parseFloat(pad.paddingLeft) - parseFloat(pad.paddingRight);
    const height = main.clientHeight - parseFloat(pad.paddingTop) - parseFloat(pad.paddingBottom);
    const parts = [...panel.children].map((c) => (c.hidden ? 0 : 1)).join('');
    const key = [Math.round(width), Math.round(height), panel.id, parts, view.classList.contains('over'), shown(view.querySelector('.error'))].join();
    if (key === last || width < 50 || height < 50) return;
    last = key;
    const stacked = getComputedStyle(view).display === 'flex';
    const full = Math.min(width - 18, 440);
    view.classList.add('measuring');
    let need = 0;
    for (const step of STEPS) {
      view.classList.remove('snug', 'tight');
      view.classList.add(...step);
      need = measure(panel, stacked);
      if (stacked ? height - need >= full : height >= need) break;
    }
    view.classList.remove('measuring');
    view.style.setProperty('--rows', `${need}px`);
  };
}
