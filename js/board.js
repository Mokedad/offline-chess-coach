// Board rendering: squares, SVG pieces, last-move highlight, legal-move dots,
// the Top-3 arrow overlay and the red threat / capture markers.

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

export class BoardView {
  constructor(el, { onSquare, onArrow }) {
    this.el = el;
    this.anims = [];
    this.onSquare = onSquare;
    this.onArrow = onArrow;
    this.squares = document.createElement('div');
    this.squares.className = 'squares';
    this.overlay = document.createElementNS(SVG_NS, 'svg');
    this.overlay.setAttribute('class', 'overlay');
    this.overlay.setAttribute('viewBox', '0 0 8 8');
    this.overlay.setAttribute('preserveAspectRatio', 'none');
    this.el.append(this.squares, this.overlay);
    this.el.addEventListener('click', (event) => this.handleClick(event));
  }

  handleClick(event) {
    const arrow = event.target.closest && event.target.closest('[data-arrow]');
    if (arrow) {
      this.onArrow(Number(arrow.dataset.arrow));
      return;
    }
    const sqEl = event.target.closest && event.target.closest('[data-sq]');
    if (sqEl) this.onSquare(sqEl.dataset.sq);
  }

  /**
   * @param state {
   *   pieces: Map<sq, {type,color}>, flipped, selected, targets:Set, last:{from,to}|null,
   *   check: sq|null, threatened: [{sq,kind}], capturable: [{sq,kind}],
   *   enemyControlled:Set, showEnemy:boolean, arrows:[{from,to,rank}], selectedArrow:number|null
   * }
   */
  render(state) {
    const { flipped } = state;
    const threatMap = new Map((state.threatened || []).map((t) => [t.sq, t.kind]));
    const captureMap = new Map((state.capturable || []).map((t) => [t.sq, t.kind]));
    const last = state.last || {};
    const frag = document.createDocumentFragment();

    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const f = flipped ? 7 - col : col;
        const r = flipped ? row : 7 - row;
        const sq = FILES[f] + (r + 1);
        const isLight = (f + r) % 2 === 1;
        const cell = document.createElement('div');
        cell.className = 'sq ' + (isLight ? 'light' : 'dark');
        cell.dataset.sq = sq;
        if (sq === last.from || sq === last.to) cell.classList.add('last');
        if (sq === state.selected) cell.classList.add('selected');
        if (sq === state.check) cell.classList.add('check');
        if (state.targets && state.targets.has(sq)) {
          cell.classList.add(state.pieces.has(sq) ? 'capture-target' : 'target');
          if (state.riskyTargets && state.riskyTargets.has(sq)) cell.classList.add('target-risky');
        }
        if (threatMap.has(sq)) {
          cell.classList.add(threatMap.get(sq) === 'hanging' ? 'threat-hanging' : 'threat-lower');
        }
        if (captureMap.has(sq)) cell.classList.add('capturable');
        if (state.showEnemy && state.enemyControlled && state.enemyControlled.has(sq)) {
          cell.classList.add('enemy-control');
        }

        const piece = state.pieces.get(sq);
        if (piece) {
          cell.appendChild(pieceElement(piece));
        }

        if (col === 0) cell.appendChild(this.label(String(r + 1), 'rank-label'));
        if (row === 7) cell.appendChild(this.label(FILES[f], 'file-label'));
        frag.appendChild(cell);
      }
    }
    this.squares.replaceChildren(frag);
    if (state.animate) this.anims.push({ ...state.animate, start: performance.now() });
    this.anims = this.anims.filter((anim) => this.animateMove(anim));
    this.renderArrows(state.arrows || [], flipped, state.selectedArrow);
  }

  // Slides the moved piece from its start square to its destination. The slide is remembered
  // so that a redraw during the slide (e.g. coach analysis arriving) resumes it instead of cutting it short.
  animateMove(anim) {
    const { from, to, ms, start } = anim;
    const remaining = ms - (performance.now() - start);
    if (remaining <= 0) return false;
    const fromEl = this.squares.querySelector(`[data-sq="${from}"]`);
    const toEl = this.squares.querySelector(`[data-sq="${to}"]`);
    const pieceEl = toEl && toEl.querySelector('.piece');
    if (!fromEl || !pieceEl) return false;
    const a = fromEl.getBoundingClientRect();
    const b = toEl.getBoundingClientRect();
    const share = remaining / ms;
    pieceEl.style.transition = 'none';
    pieceEl.style.transform = `translate(${(a.left - b.left) * share}px, ${(a.top - b.top) * share}px)`;
    pieceEl.getBoundingClientRect(); // force reflow so the start position is applied
    pieceEl.style.transition = `transform ${Math.round(remaining)}ms linear`;
    pieceEl.style.transform = '';
    return true;
  }

  label(text, cls) {
    const span = document.createElement('span');
    span.className = cls;
    span.textContent = text;
    return span;
  }

  renderArrows(arrows, flipped, selectedArrow) {
    const svg = this.overlay;
    svg.replaceChildren();
    const defs = document.createElementNS(SVG_NS, 'defs');
    ARROW_COLORS.forEach((color, i) => {
      const marker = document.createElementNS(SVG_NS, 'marker');
      marker.setAttribute('id', `ah-${i}`);
      marker.setAttribute('markerWidth', '4');
      marker.setAttribute('markerHeight', '4');
      marker.setAttribute('refX', '2.5');
      marker.setAttribute('refY', '2');
      marker.setAttribute('orient', 'auto');
      marker.setAttribute('markerUnits', 'strokeWidth');
      const tip = document.createElementNS(SVG_NS, 'path');
      tip.setAttribute('d', 'M0,0 L4,2 L0,4 z');
      tip.setAttribute('fill', color);
      marker.appendChild(tip);
      defs.appendChild(marker);
    });
    svg.appendChild(defs);

    arrows.forEach((arrow, index) => {
      const a = squareToCoords(arrow.from, flipped);
      const b = squareToCoords(arrow.to, flipped);
      const x1 = a.col + 0.5;
      const y1 = a.row + 0.5;
      let x2 = b.col + 0.5;
      let y2 = b.row + 0.5;
      // Stop the shaft just short of the target square centre so the head sits on it.
      const dx = x2 - x1;
      const dy = y2 - y1;
      const len = Math.hypot(dx, dy) || 1;
      x2 -= (dx / len) * 0.18;
      y2 -= (dy / len) * 0.18;
      const selected = selectedArrow === index;
      const line = document.createElementNS(SVG_NS, 'line');
      line.setAttribute('x1', x1);
      line.setAttribute('y1', y1);
      line.setAttribute('x2', x2);
      line.setAttribute('y2', y2);
      line.setAttribute('stroke', ARROW_COLORS[arrow.rank]);
      line.setAttribute('stroke-width', selected ? '0.16' : '0.1');
      line.setAttribute('stroke-linecap', 'round');
      line.setAttribute('opacity', selected ? '0.6' : '0.3');
      line.setAttribute('marker-end', `url(#ah-${arrow.rank})`);
      line.setAttribute('class', 'arrow');
      svg.appendChild(line);

      // Arrows are display-only: taps on pieces always reach the board; cards select suggestions.
    });
  }
}
