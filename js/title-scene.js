/* The title screen's board: a wooden board seen from the player's chair, with standing pieces that play a short famous
   game over and over. Drawn from the app's own pieces and board colours. */
window.ChessScene = (function () {
  'use strict';
  var FILES = 'abcdefgh', BACK = 'RNBQKBNR';
  // Legal's mate, 1750: seven quick moves with a queen given away. from, to
  var GAME = 'e2e4 e7e5 g1f3 d7d6 f1c4 c8g4 b1c3 g7g6 f3e5 g4d1 c4f7 e8e7 c3d5'.split(' ');
  var host, svg, pieces, timer, step = 0, G = null, still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  function geo() {
    var r = host.getBoundingClientRect(), W = r.width, H = r.height, wide = innerWidth > innerHeight;
    // near edge of the board a little wider than the view, far edge about half that
    var near = wide ? Math.min(W * 1.16, H * 1.9) : Math.min(W * 1.22, H * 1.35), k = 0.105;
    var top = near / 8 * 0.98, y0 = H - (wide ? 10 : 16), far = 1 / (1 + 8 * k);
    var hor = y0 - (y0 - top) / (1 - far);
    return { W: W, H: H, cx: W / 2, cell: near / 8, k: k, y0: y0, hor: hor };
  }
  function pt(x, z) { var s = 1 / (1 + z * G.k); return [G.cx + (x - 4) * G.cell * s, G.hor + (G.y0 - G.hor) * s, s]; }
  function poly(a) { return a.map(function (p) { return p[0].toFixed(1) + ',' + p[1].toFixed(1); }).join(' '); }
  function drawBoard() {
    var o = '', x, z, e = 0.28;
    o += '<polygon class="cs-side" points="' + poly([pt(-e, -e), pt(8 + e, -e), [pt(8 + e, -e)[0], pt(0, -e)[1] + 40], [pt(-e, -e)[0], pt(0, -e)[1] + 40]]) + '"/>';
    o += '<polygon class="cs-frame" points="' + poly([pt(-e, -e), pt(8 + e, -e), pt(8 + e, 8 + e), pt(-e, 8 + e)]) + '"/>';
    for (z = 0; z < 8; z++) for (x = 0; x < 8; x++)
      o += '<polygon class="' + ((x + z) % 2 ? 'cs-l' : 'cs-d') + '" data-s="' + FILES[x] + (z + 1) + '" points="' + poly([pt(x, z), pt(x + 1, z), pt(x + 1, z + 1), pt(x, z + 1)]) + '"/>';
    svg.setAttribute('viewBox', '0 0 ' + G.W + ' ' + G.H);
    svg.innerHTML = o;
  }
  function place(p) {
    var a = pt(FILES.indexOf(p.at[0]) + 0.5, +p.at[1] - 0.5), w = G.cell * 1.85 * a[2];
    p.el.style.width = p.el.style.height = (G.cell * 1.85) + 'px';
    p.el.style.transform = 'translate(' + (a[0] - w / 2).toFixed(1) + 'px,' + (a[1] - w * 0.94).toFixed(1) + 'px) scale(' + a[2].toFixed(3) + ')';
    p.el.style.zIndex = 20 - (+p.at[1]);
  }
  function setUp() {
    host.querySelectorAll('.cs-p').forEach(function (n) { n.remove(); });
    pieces = [];
    var add = function (c, t, at) {
      var d = document.createElement('div'); d.className = 'cs-p';
      d.innerHTML = '<img src="pieces/' + c + t + '.png" alt="" draggable="false">';
      host.appendChild(d); var p = { el: d, at: at, c: c, t: t }; pieces.push(p); place(p);
    };
    for (var i = 0; i < 8; i++) {
      add('b', BACK[i], FILES[i] + '8'); add('b', 'P', FILES[i] + '7');
      add('w', 'P', FILES[i] + '2'); add('w', BACK[i], FILES[i] + '1');
    }
    step = 0;
  }
  function mark(sqs) {
    svg.querySelectorAll('.cs-on').forEach(function (n) { n.classList.remove('cs-on'); });
    sqs.forEach(function (s) { var n = svg.querySelector('[data-s="' + s + '"]'); if (n) n.classList.add('cs-on'); });
  }
  function next() {
    if (!host) return;
    if (step >= GAME.length) {
      var k = pieces.find(function (p) { return p.c === 'b' && p.t === 'K'; });
      if (k && !k.down) { k.down = true; k.el.classList.add('cs-down'); timer = setTimeout(next, 2600); return; }
      host.classList.add('cs-reset');
      timer = setTimeout(function () { if (!host) return; setUp(); mark([]); host.classList.remove('cs-reset'); timer = setTimeout(next, 1500); }, 600);
      return;
    }
    var m = GAME[step++], a = m.slice(0, 2), b = m.slice(2);
    var p = pieces.find(function (q) { return q.at === a && !q.out; }), v = pieces.find(function (q) { return q.at === b && !q.out; });
    if (v) { v.out = true; v.el.classList.add('cs-out'); }
    if (p) { p.at = b; place(p); p.el.classList.remove('cs-hop'); void p.el.offsetWidth; p.el.classList.add('cs-hop'); }
    mark([a, b]);
    timer = setTimeout(next, 1350);
  }
  function resize() { if (!host) return; G = geo(); drawBoard(); pieces.forEach(function (p) { if (!p.out) place(p); }); }
  return {
    build: function (el) {
      host = el; host.innerHTML = '<svg class="cs-board" aria-hidden="true"></svg>'; svg = host.firstChild;
      G = geo(); drawBoard(); setUp(); addEventListener('resize', resize);
    },
    play: function () { if (host && !still) { resize(); clearTimeout(timer); timer = setTimeout(next, 900); } },
    stop: function () { clearTimeout(timer); removeEventListener('resize', resize); host = null; },
  };
})();
