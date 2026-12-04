# Offline Chess Coach

A static, offline-first chess app. Play Stockfish (or a friend on the same screen) and get a
live coach after every move: the top 3 moves as arrows and cards, red threat markers, and the
name of the opening and pawn structure from the chess books. Installable on a phone as a PWA.

## Features
- **1 Player** vs Stockfish 17 (in-browser, Web Worker) or **2 Players** pass-and-play.
- Side selection; the board flips so your side is at the bottom.
- Six levels: Novice, Easy, Normal, Intermediate, Advanced, Chess Master.
- **Top 3 moves** (MultiPV 3): green #1, teal #2, gold #3 arrows plus cards showing SAN and eval.
  Tap a card or arrow once to select it, again to play it.
- **Red marks**: hanging pieces (pulsing ring), pieces attacked by a cheaper piece, capturable
  enemy pieces (corner), and squares the opponent controls (small dot; can be turned off).
- **Opening names**: the current line from the book (Lichess ECO data), and the book's next
  moves as tappable chips with the name of the line each one leads to.
- **Position names**: isolated, doubled, hanging and passed pawns, bishop pair, fianchetto,
  castling, open and half-open files.
- **Openings tab** (replaces puzzles): opening techniques, a searchable list of 3,865 named
  lines, plans and watch-outs for the main opening families, and "Load on board and play".
- New, Undo, Flip, and Coach on/off. Games resume after reloading (saved in the browser).

## Run it locally
The app uses ES modules and a Web Worker, so it must be served over HTTP (not opened as a file).

```bash
cd offline-chess-coach
python3 -m http.server 8080      # or: npx serve .
# open http://localhost:8080 on the computer, or http://<your-computer-ip>:8080 on a phone on the same Wi-Fi
```

## Host on GitHub Pages (offline on your phone)
1. Push this folder to a GitHub repository (the `.nojekyll` file is included).
2. Settings → Pages → Deploy from branch → `main` / root.
3. Open the Pages URL on your phone, let it load once, then:
   - **iPhone (Safari):** Share → Add to Home Screen.
   - **Android (Chrome):** menu → Install app.
4. The service worker caches everything (about 8 MB, mostly the engine). After that the app
   works with no network.

Note: the lite single-threaded Stockfish build is used on purpose. It needs no
SharedArrayBuffer or COOP/COEP headers, so GitHub Pages works without extra configuration.

## Updating
- Change any shipped file → bump `CACHE` in `sw.js` so phones fetch the new version.
- Rebuild the opening data: `node tools/build-openings.mjs [folder]` (defaults to `tools/source/*.tsv`, copies of the CC0 data in Mokedad/chess--openings, forked from lichess-org/chess-openings).

## Tests
```bash
npm test     # node --test tests/unit.test.mjs (threats, motifs, opening lookup, legal lines)
```

## Project layout
```
index.html          UI shell, piece sprite, setup sheet
css/style.css       Mobile-first styling
js/app.js           Game flow, coach, settings, openings view
js/engine.js        Stockfish UCI wrapper (queue, MultiPV, cancel)
js/board.js         Board, arrows, red markers
js/analysis.js      Attacks, threats, captures, pawn-structure names (pure, tested)
js/openings.js      Opening lookup and book continuations (pure, tested)
js/opening-notes.js Plans and watch-outs for main opening families
data/openings.json  Generated opening book
lib/                chess.js (BSD-2), stockfish.js/.wasm (GPL-3), licence texts
sw.js, manifest.json, assets/icons/   PWA
tools/              Opening-book builder and CC0 source TSVs
```

## Licences and credits
- Opening names and lines: Lichess chess-openings, CC0 (`tools/source/`).
- chess.js: BSD-2-Clause (`lib/CHESSJS-LICENSE.txt`).
- Stockfish 17.1 (lite, single-threaded build): GPL-3.0 (`lib/STOCKFISH-COPYING.txt`).
  If you distribute the app, the GPL terms for Stockfish apply to that bundle.
- Piece artwork, icons and UI are original to this project.

## Not included yet
- Clocks and time controls (the reference app has them; a natural next step).
- Accounts, sync, payments: parked until after the beta.
