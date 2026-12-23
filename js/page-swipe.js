// Swipe back (to the right) or slide down to leave a page. The page follows the finger, and the screen it
// goes back to is already there underneath, so only the page being swiped moves.
// Touch events (not pointer events), so iPhone Safari lets the page take the drag instead of scrolling.

const START = 5; // px before the finger's direction counts
const EDGE = 26; // px from the left edge where a swipe back beats a sideways row
const QUIET = 300; // ms a page must have rested at its top, so a hard scroll up doesn't close it

/**
 * @param o.main     what scrolls, and holds the pages
 * @param o.bar      the top bar: sliding down from it works wherever the page has been scrolled to
 * @param o.where    () => null, or { page, under, arrive } : what moves, what shows beneath it, what to do once it has gone
 * @param o.busy     (target) => true when that spot needs the finger for itself
 * Returns { clear } : puts everything back at once, for when the screen changes some other way.
 */
export function createPageSwipe({ main, bar, where, busy }) {
  let g = null; // the finger
  let out = null; // the page on the move
  let timer = 0;
  let movedAt = 0;
  let scrolledAt = 0;

  main.addEventListener('scroll', () => { if (!out) scrolledAt = Date.now(); }, { passive: true });

  /** Lays the screen underneath exactly where it will be once the page has gone. */
  function lift(axis) {
    const pad = getComputedStyle(main);
    const px = (side) => parseFloat(pad[`padding${side}`]);
    const { page, under, before } = g.plan;
    if (before) before();
    out = { ...g.plan, axis, size: axis === 'x' ? main.clientWidth : main.clientHeight };
    const room = main.clientHeight - px('Top') - px('Bottom');
    Object.assign(under.style, { top: `${main.scrollTop + px('Top')}px`, left: `${px('Left')}px`, right: `${px('Right')}px`, minHeight: `${room}px` });
    page.style.setProperty('--edges', `${-px('Top')}px ${-px('Right')}px ${-px('Bottom')}px ${-px('Left')}px`);
    page.style.setProperty('--tall', `${room}px`);
    under.classList.add('page-under');
    page.classList.add('page-out');
    under.hidden = false;
    main.classList.add('sliding');
  }

  function place(d, ms = 0) {
    out.page.style.transition = ms ? `transform ${ms}ms ${d ? 'ease-in' : 'ease'}` : 'none';
    out.page.style.transform = out.axis === 'x' ? `translateX(${d}px)` : `translateY(${d}px)`;
  }

  function clear() {
    g = null;
    clearTimeout(timer);
    if (!out) return;
    const { page, under, gone } = out;
    out = null;
    page.classList.remove('page-out');
    under.classList.remove('page-under');
    for (const k of ['transition', 'transform']) page.style[k] = '';
    for (const k of ['--edges', '--tall']) page.style.removeProperty(k);
    for (const k of ['top', 'left', 'right', 'minHeight']) under.style[k] = '';
    if (!gone) under.hidden = true;
    main.classList.remove('sliding');
  }

  function begin(x, y, target) {
    if (out) return;
    const plan = where();
    g = null;
    if (!plan || busy(target)) return;
    const onBar = bar.contains(target);
    const row = target.closest('.ideas, .filters, .moves-row');
    const left = main.getBoundingClientRect().left;
    g = {
      plan, x0: x, y0: y, x, y, t0: Date.now(), t: Date.now(), v: 0, onBar,
      down: onBar || (main.scrollTop <= 0 && Date.now() - scrolledAt > QUIET),
      back: !row || (x - left < EDGE && row.scrollLeft <= 0),
    };
  }

  /** @returns true when the finger is ours, so the page must not scroll */
  function follow(x, y, mayStop = true) {
    if (!g) return false;
    const dx = x - g.x0;
    const dy = y - g.y0;
    const now = Date.now();
    if (!out) {
      if (Math.hypot(dx, dy) < START) return g.down && dy > Math.abs(dx);
      const axis = dx > Math.abs(dy) * 1.3 && g.back ? 'x' : dy > Math.abs(dx) * 1.3 && g.down ? 'y' : null;
      if (!axis || !mayStop) { g = null; return false; } // a scroll, or a sideways row
      lift(axis);
    }
    const step = out.axis === 'x' ? x - g.x : y - g.y;
    if (now > g.t) g.v = step / (now - g.t);
    Object.assign(g, { x, y, t: now });
    place(Math.max(0, out.axis === 'x' ? dx : dy));
    return true;
  }

  function finish() {
    const f = g;
    g = null;
    if (!f || !out) return;
    movedAt = Date.now();
    const d = Math.max(0, out.axis === 'x' ? f.x - f.x0 : f.y - f.y0);
    const quick = Date.now() - f.t0 < 300 && d > (out.axis === 'y' && !f.onBar ? 70 : 45);
    const far = d > (out.axis === 'x' ? out.size * 0.3 : Math.min(120, out.size * 0.3));
    if ((quick || far) && f.v > -0.15) {
      place(out.size, 200);
      const { arrive } = out;
      timer = setTimeout(() => { if (out) out.gone = true; clear(); arrive(); }, 200);
    } else {
      place(0, 200);
      timer = setTimeout(clear, 200);
    }
  }

  const drop = () => { if (g && out) { g = null; place(0, 200); timer = setTimeout(clear, 200); } g = null; };

  for (const box of [main, bar]) {
    box.addEventListener('touchstart', (e) => { if (e.touches.length === 1) begin(e.touches[0].clientX, e.touches[0].clientY, e.target); else drop(); }, { passive: true });
    box.addEventListener('touchmove', (e) => {
      if (g && e.touches.length === 1 && follow(e.touches[0].clientX, e.touches[0].clientY, e.cancelable) && e.cancelable) e.preventDefault();
    }, { passive: false });
    box.addEventListener('touchend', finish);
    box.addEventListener('touchcancel', drop);
    // The same with a mouse, on a computer.
    box.addEventListener('mousedown', (e) => { if (!e.button && !e.target.closest('input')) begin(e.clientX, e.clientY, e.target); });
    // A swipe that ends on a button is not also a tap on it.
    box.addEventListener('click', (e) => { if (Date.now() - movedAt < 350) { e.preventDefault(); e.stopPropagation(); } }, true);
  }
  window.addEventListener('mousemove', (e) => { if (g) follow(e.clientX, e.clientY); });
  window.addEventListener('mouseup', () => { if (g) finish(); });

  return { clear };
}
