// Small still boards drawn on a canvas: light enough for a whole page of openings.
import { pieceImageSrc } from './board.js';

const images = new Map();
let loading = null;

function load() {
  if (loading) return loading;
  loading = Promise.all(['w', 'b'].flatMap((c) => ['p', 'n', 'b', 'r', 'q', 'k'].map((t) => new Promise((done) => {
    const img = new Image();
    img.onload = () => { images.set(c + t, img); done(); };
    img.onerror = done;
    img.src = pieceImageSrc({ color: c, type: t });
  }))));
  return loading;
}

const css = (name, fallback) => (getComputedStyle(document.documentElement).getPropertyValue(name) || '').trim() || fallback;

/** Draw a position on a canvas. pieces: Map of square to { type, color }. */
export async function drawMini(canvas, pieces, { flipped = false, last = null, size = 0 } = {}) {
  await load();
  const px = Math.round((size || canvas.clientWidth || 150) * Math.min(2, window.devicePixelRatio || 1));
  canvas.width = px;
  canvas.height = px;
  const c = canvas.getContext('2d');
  if (!c) return;
  const s = px / 8;
  const light = css('--light-sq', '#f0dab4');
  const dark = css('--dark-sq', '#b07d52');
  const at = (sq) => {
    const f = sq.charCodeAt(0) - 97;
    const r = Number(sq[1]) - 1;
    return flipped ? [7 - f, r] : [f, 7 - r];
  };
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { c.fillStyle = (x + y) % 2 ? dark : light; c.fillRect(x * s, y * s, s + 0.5, s + 0.5); }
  if (last) {
    c.fillStyle = 'rgba(255, 226, 90, 0.55)';
    for (const sq of [last.from, last.to]) { const [x, y] = at(sq); c.fillRect(x * s, y * s, s, s); }
  }
  // Far pieces first, so near ones overlap them. Each picture is cropped to the piece itself.
  const list = [...pieces].map(([sq, p]) => [...at(sq), p]).sort((a, b) => a[1] - b[1]);
  for (const [x, y, p] of list) {
    const img = images.get(p.color + p.type);
    if (img) c.drawImage(img, 64, 8, 128, 236, (x + 0.16) * s, (y - 0.13) * s, s * 0.68, s * 1.12);
  }
}

/** Draw each canvas when it first comes near the screen. draw(canvas) does the drawing. */
export function lazily(root, draw) {
  if (typeof IntersectionObserver === 'undefined') return (canvas) => draw(canvas);
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) { io.unobserve(e.target); draw(e.target); }
  }, { root, rootMargin: '300px' });
  return (canvas) => io.observe(canvas);
}
