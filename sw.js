// Offline cache for the chess coach. Bump CACHE when any shipped file changes.
const CACHE = 'offline-chess-coach-v52';
const ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './css/moke-kit.css',
  './css/style.css',
  './js/moke-kit.js',
  './js/moke-icons.js',
  './js/moke-juice.js',
  './js/title-scene.js',
  './js/app.js',
  './js/engine.js',
  './js/engine-core.js',
  './js/engine-worker.js',
  './js/monetization.js',
  './js/monetization-config.js',
  './js/board.js',
  './js/mini-board.js',
  './js/coach.js',
  './js/judge.js',
  './js/review.js',
  './js/learn.js',
  './js/levels.js',
  './js/ui.js',
  './js/fit.js',
  './js/page-swipe.js',
  './js/game-extras.js',
  './js/sound.js',
  './js/haptics.js',
  './js/music.js',
  './js/stats.js',
  './js/analysis.js',
  './js/openings.js',
  './js/opening-notes.js',
  './js/move-notes.js',
  './lib/chess.js',
  './data/openings.json',
  './assets/icons/icon.svg',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/apple-touch-icon.png',
];

// Piece PNGs are cached individually so a missing file never blocks the install.
const PIECE_FILES = ['w', 'b'].flatMap((c) => ['P', 'R', 'N', 'B', 'Q', 'K'].map((t) => `./pieces/${c}${t}.png`));

self.addEventListener('install', (event) => {
  // addAll resolves to nothing, so keep hold of the cache for the piece images.
  event.waitUntil(caches.open(CACHE)
    .then((cache) => cache.addAll(ASSETS).then(() => Promise.all(PIECE_FILES.map((url) => cache.add(url).catch(() => null)))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Network-first for same-origin GET requests: always fetch the latest files when online,
// and fall back to the cached copy when offline. Successful responses refresh the cache.
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith(
    fetch(req).then((res) => {
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then((cache) => cache.put(req, copy));
      }
      return res;
    }).catch(() => caches.match(req).then((hit) => hit || caches.match('./index.html')))
  );
});
