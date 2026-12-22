// Board rendering: squares, pieces, last-move highlight, legal-move dots, the coach's arrows and the
// red threat / capture markers. Squares and piece images stay in the page between redraws and only what
// changed is touched, so nothing flickers on a phone. Pieces move by tap (tap, tap) or by dragging.

const FILES = 'abcdefgh';
export const ARROW_COLORS = ['#22c55e', '#14b8c4', '#f5b301'];
const SVG_NS = 'http://www.w3.org/2000/svg';

// Square name -> board coordinates (col 0-7 left->right, row 0-7 top->bottom).
export function squareToCoords(sq, flipped) {
  const f = FILES.indexOf(sq[0]);
  const r = Number(sq[1]) - 1;
  return flipped ? { col: 7 - f, row: r } : { col: f, row: 7 - r };
}

// PNG piece art from ./pieces/ (e.g. wK.png); falls back to the built-in SVG sprite if a file is missing.
export function pieceImageSrc(piece) {
  return `./pieces/${piece.color}${piece.type.toUpperCase()}.png`;
}

function pieceElement(piece) {
  const colourClass = piece.color === 'w' ? 'white' : 'black';
  const img = document.createElement('img');
  img.className = 'piece piece-img ' + colourClass;
  img.alt = '';
  img.draggable = false;
  img.src = pieceImageSrc(piece);
  img.onerror = () => {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'piece ' + colourClass);
    svg.setAttribute('viewBox', '0 0 45 45');
    const use = document.createElementNS(SVG_NS, 'use');
    use.setAttribute('href', `#${piece.color === 'w' ? 'w' : 'b'}-${piece.type}`);
    svg.appendChild(use);
    img.replaceWith(svg);
  };
  return img;
}

const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const reducedMotion = () => Boolean(globalThis.matchMedia && globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches);
const pieceKey = (p) => (p ? p.color + p.type : '');

export class BoardView {
  /**
   * onSquare(sq): a tap. onPick(sq): a drag starts here; return the Set of squares it may go to, or null.
   * onDrop(from, to): the piece was dropped on one of those squares.
   */
  constructor(el, { onSquare, onPick = null, onDrop = null }) {
    this.el = el;
    this.anims = [];
    this.frame = 0;
    this.onSquare = onSquare;
    this.onPick = onPick;
    this.onDrop = onDrop;
    this.cells = new Map(); // square -> { el, key, piece }
    this.squares = document.createElement('div');
    this.squares.className = 'squares';
    this.overlay = document.createElementNS(SVG_NS, 'svg');
    this.overlay.setAttribute('class', 'overlay');
    this.overlay.setAttribute('viewBox', '0 0 8 8');
    this.overlay.setAttribute('preserveAspectRatio', 'none');
    this.el.append(this.squares, this.overlay);
    this.el.addEventListener('click', (event) => this.handleClick(event));
    if (onPick && onDrop) this.bindDrag();
  }

  handleClick(event) {
    if (this.dragged) { this.dragged = false; return; } // the end of a drag is not also a tap
    const sqEl = event.target.closest && event.target.closest('[data-sq]');
    if (sqEl) this.onSquare(sqEl.dataset.sq);
  }

  // ---------- Dragging ----------

  bindDrag() {
    const el = this.el;
    el.addEventListener('pointerdown', (e) => {
      this.dragged = false;
      if (!e.isPrimary || e.button) return;
      const cell = e.target.closest && e.target.closest('[data-sq]');
      this.drag = cell ? { id: e.pointerId, from: cell.dataset.sq, x: e.clientX, y: e.clientY, live: false } : null;
    });
    el.addEventListener('pointermove', (e) => {
      const d = this.drag;
      if (!d || e.pointerId !== d.id) return;
      if (!d.live) {
        if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 7) return;
        const targets = this.onPick(d.from);
        if (!targets) { this.drag = null; return; }
        d.live = true;
        d.targets = targets;
        try { el.setPointerCapture(e.pointerId); } catch { /* the finger has already gone */ }
      }
      this.moveDrag(e.clientX, e.clientY);
    });
    const end = (e) => {
      const d = this.drag;
      if (!d || e.pointerId !== d.id) return;
      this.drag = null;
      if (!d.live) return;
      this.dragged = true;
      setTimeout(() => { this.dragged = false; }, 60);
      this.clearDrag();
      const to = e.type === 'pointerup' ? this.squareAt(e.clientX, e.clientY) : null;
      if (to && d.targets.has(to)) this.onDrop(d.from, to);
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }

  squareAt(x, y) {
    const r = this.squares.getBoundingClientRect();
    const col = Math.floor(((x - r.left) / r.width) * 8);
    const row = Math.floor(((y - r.top) / r.height) * 8);
    if (col < 0 || col > 7 || row < 0 || row > 7) return null;
    return this.lastFlipped ? FILES[7 - col] + (row + 1) : FILES[col] + (8 - row);
  }

  moveDrag(x, y) {
    const d = this.drag;
    const cell = this.cells.get(d.from);
    if (!cell || !cell.piece) return;
    const r = cell.el.getBoundingClientRect();
    const turned = this.turned(cell.piece) ? -1 : 1;
    // Held a little above the finger (or below it for the player at the top), so the thumb doesn't hide it.
    const dx = (x - (r.left + r.width / 2)) * turned;
    const dy = (y - (r.top + r.height / 2)) * turned - r.height * 0.55;
    cell.piece.style.transition = 'none';
    cell.piece.style.transform = `translate(${dx}px, ${dy}px) scale(1.35)`;
    cell.piece.classList.add('moving');
    const over = this.squareAt(x, y);
    if (over !== this.hover) {
      if (this.hover && this.cells.get(this.hover)) this.cells.get(this.hover).el.classList.remove('drop-here');
      this.hover = over && d.targets.has(over) ? over : null;
      if (this.hover) this.cells.get(this.hover).el.classList.add('drop-here');
    }
  }

  clearDrag() {
    for (const cell of this.cells.values()) {
      cell.el.classList.remove('drop-here');
      if (cell.piece && cell.piece.classList.contains('moving') && !this.anims.some((a) => a.to === cell.el.dataset.sq)) {
        cell.piece.style.transition = '';
        cell.piece.style.transform = '';
        cell.piece.classList.remove('moving');
      }
    }
    this.hover = null;
  }

  turned(pieceEl) {
    return this.el.classList.contains('face-to-face') && pieceEl.classList.contains('black');
  }

  // ---------- Drawing ----------

  build(flipped) {
    this.cells.clear();
    const frag = document.createDocumentFragment();
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const f = flipped ? 7 - col : col;
        const r = flipped ? row : 7 - row;
        const sq = FILES[f] + (r + 1);
        const el = document.createElement('div');
        el.dataset.sq = sq;
        const base = 'sq ' + ((f + r) % 2 === 1 ? 'light' : 'dark');
        if (col === 0) el.appendChild(this.label(String(r + 1), 'rank-label'));
        if (row === 7) el.appendChild(this.label(FILES[f], 'file-label'));
        this.cells.set(sq, { el, base, cls: '', key: '', piece: null });
        frag.appendChild(el);
      }
    }
    this.squares.replaceChildren(frag);
    this.lastFlipped = flipped;
  }

  /**
   * @param state {
   *   pieces: Map<sq, {type,color}>, flipped, selected, targets:Set, last:{from,to}|null,
   *   check: sq|null, fallen: sq|null, threatened: [{sq,kind}], capturable: [{sq,kind}],
   *   enemyControlled:Set, showEnemy:boolean, arrows:[{from,to,rank,color}], selectedArrow:number|null,
   *   animate: { from, to, ms, victim:{sq,piece}|null, rook:{from,to}|null, onLand }
   * }
   */
  render(state) {
    const flipped = Boolean(state.flipped);
    if (!this.cells.size || flipped !== this.lastFlipped) this.build(flipped);
    // Two players across the table: Black's pieces turn to face the player at the top.
    this.el.classList.toggle('face-to-face', Boolean(state.faceToFace));
    const threatMap = new Map((state.threatened || []).map((t) => [t.sq, t.kind]));
    const captureMap = new Map((state.capturable || []).map((t) => [t.sq, t.kind]));
    const last = state.last || {};

    // Piece images that are no longer where they were are reused on the squares that need them.
    const spare = new Map();
    for (const [sq, cell] of this.cells) {
      const key = pieceKey(state.pieces.get(sq));
      if (cell.key === key || !cell.piece) continue;
      if (!spare.has(cell.key)) spare.set(cell.key, []);
      spare.get(cell.key).push(cell.piece);
      cell.piece.remove();
      cell.piece = null;
      cell.key = '';
    }
    for (const [sq, cell] of this.cells) {
      const piece = state.pieces.get(sq);
      const key = pieceKey(piece);
      if (piece && cell.key !== key) {
        const again = (spare.get(key) || []).pop();
        cell.piece = again && again.tagName === 'IMG' ? again : pieceElement(piece);
        cell.piece.style.transform = '';
        cell.piece.style.transition = '';
        cell.piece.classList.remove('moving', 'fallen');
        cell.key = key;
        cell.el.appendChild(cell.piece);
      }
      if (cell.piece) cell.piece.classList.toggle('fallen', sq === state.fallen);

      let cls = cell.base;
      if (sq === last.from || sq === last.to) cls += ' last';
      if (sq === state.selected) cls += ' selected';
      if (sq === state.check) cls += ' check';
      if (state.targets && state.targets.has(sq)) {
        cls += state.pieces.has(sq) ? ' capture-target' : ' target';
        if (state.riskyTargets && state.riskyTargets.has(sq)) cls += ' target-risky';
      }
      if (threatMap.has(sq)) cls += threatMap.get(sq) === 'hanging' ? ' threat-hanging' : ' threat-lower';
      if (captureMap.has(sq)) cls += ' capturable';
      if (state.showEnemy && state.enemyControlled && state.enemyControlled.has(sq)) cls += ' enemy-control';
      if (sq === this.hover) cls += ' drop-here';
      if (cell.cls !== cls || cell.el.className !== cls) { cell.el.className = cls; cell.cls = cls; }
    }
    if (state.animate) this.slide(state.animate);
    this.stepAnims(performance.now());
    this.renderArrows(state.arrows || [], flipped, state.selectedArrow);
  }

  /** Drop every slide at once, without its landing (undo, a new game, stepping through a review). */
  settle() {
    for (const anim of this.anims) {
      if (anim.ghost) anim.ghost.remove();
      const cell = this.cells.get(anim.to);
      if (cell && cell.piece) { cell.piece.style.transform = ''; cell.piece.classList.remove('moving'); }
    }
    this.anims = [];
  }

  /** Milliseconds until the piece sliding to `sq` lands (0 when nothing is on its way there). */
  landsIn(sq) {
    const a = this.anims.find((x) => x.to === sq);
    return a ? Math.max(0, a.start + a.ms - performance.now()) : 0;
  }

  /** Start a slide. The taken piece stays on its square, and onLand waits, until the mover arrives. */
  slide({ from, to, ms, victim = null, rook = null, onLand = null }) {
    const start = performance.now();
    if (reducedMotion() || !ms) {
      if (victim) this.burst(victim.sq);
      if (rook && !reducedMotion()) this.anims.push({ from: rook.from, to: rook.to, ms: 450, start, ghost: null, burst: null, onLand: null });
      if (onLand) onLand();
      return;
    }
    let ghost = null;
    if (victim && this.cells.get(victim.sq)) {
      ghost = pieceElement(victim.piece);
      ghost.classList.add('taken');
      this.cells.get(victim.sq).el.appendChild(ghost);
    }
    this.anims.push({ from, to, ms, start, ghost, burst: victim && victim.sq, onLand });
    if (rook) this.anims.push({ from: rook.from, to: rook.to, ms, start, ghost: null, burst: null, onLand: null });
  }

  // Slides moved pieces from their start squares to their destinations with a gentle ease in and
  // out. Each frame looks the piece up again, so a redraw during the slide (e.g. coach analysis
  // arriving) carries on from the same point instead of cutting it short. The length of each slide
  // comes from the caller and is not changed here.
  stepAnims(now) {
    const landed = [];
    this.anims = this.anims.filter((anim) => {
      const to = this.cells.get(anim.to);
      const from = this.cells.get(anim.from);
      const pieceEl = to && to.piece;
      const progress = Math.min(1, (now - anim.start) / anim.ms);
      if (!from || !pieceEl || progress >= 1) {
        if (pieceEl) {
          pieceEl.style.transform = '';
          pieceEl.classList.remove('moving');
        }
        if (anim.ghost) anim.ghost.remove();
        if (anim.burst && progress >= 1) this.burst(anim.burst);
        landed.push(anim);
        return false;
      }
      const a = from.el.getBoundingClientRect();
      const b = to.el.getBoundingClientRect();
      // A piece turned to face the top player is rotated, so its slide runs the other way round.
      const left = (1 - easeInOut(progress)) * (this.turned(pieceEl) ? -1 : 1);
      pieceEl.style.transition = 'none';
      pieceEl.style.transform = `translate(${(a.left - b.left) * left}px, ${(a.top - b.top) * left}px)`;
      pieceEl.classList.add('moving');
      return true;
    });
    if (this.anims.length && !this.frame) {
      this.frame = requestAnimationFrame((t) => {
        this.frame = 0;
        this.stepAnims(t);
      });
    }
    for (const anim of landed) if (anim.onLand) anim.onLand();
  }

  // A short ring on the square where a piece was taken.
  burst(sq) {
    const { col, row } = squareToCoords(sq, this.lastFlipped);
    const ring = document.createElement('div');
    ring.className = 'burst';
    ring.style.left = `${col * 12.5}%`;
    ring.style.top = `${row * 12.5}%`;
    ring.addEventListener('animationend', () => ring.remove());
    this.el.appendChild(ring);
    setTimeout(() => ring.remove(), 1200);
  }

  label(text, cls) {
    const span = document.createElement('span');
    span.className = cls;
    span.textContent = text;
    return span;
  }

  /** Solid arrows, best move on top. Display only: taps on pieces always reach the board. */
  renderArrows(arrows, flipped, selectedArrow) {
    const svg = this.overlay;
    svg.replaceChildren();
    const order = arrows.map((arrow, index) => ({ arrow, index })).reverse();
    for (const { arrow, index } of order) {
      const a = squareToCoords(arrow.from, flipped);
      const b = squareToCoords(arrow.to, flipped);
      const len = Math.hypot(b.col - a.col, b.row - a.row) || 1;
      const picked = selectedArrow === index;
      const dimmed = selectedArrow !== null && selectedArrow !== undefined && !picked;
      const w = picked || arrow.rank === 0 ? 0.095 : 0.07; // half the shaft's width
      const start = 0.34;
      const end = len - 0.12;
      const neck = end - 0.34;
      const path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', `M${start},${-w * 0.7} L${neck},${-w} L${neck},${-w * 2.5} L${end},0 L${neck},${w * 2.5} L${neck},${w} L${start},${w * 0.7} Z`);
      path.setAttribute('transform', `translate(${a.col + 0.5} ${a.row + 0.5}) rotate(${(Math.atan2(b.row - a.row, b.col - a.col) * 180) / Math.PI})`);
      path.setAttribute('fill', arrow.color || ARROW_COLORS[arrow.rank]);
      path.setAttribute('stroke', 'rgba(255,255,255,0.75)');
      path.setAttribute('stroke-width', '0.03');
      path.setAttribute('stroke-linejoin', 'round');
      path.setAttribute('opacity', dimmed ? '0.22' : picked ? '0.95' : arrow.rank === 0 || arrow.color ? '0.8' : '0.55');
      path.setAttribute('class', 'arrow');
      svg.appendChild(path);
    }
  }
}
