# Chess Coach (MOKE Apps)

A static, offline-first chess app by MOKE Apps. Play the computer (or a friend on the same screen) and get a
live coach after every move: the top 3 moves as arrows and cards, red threat markers, and the
name of the opening and pawn structure from the chess books. Installable on a phone as a PWA.

## Features
- **App layout**: a short MOKE Apps intro on launch (off-white, black wordmark, a small shooting star; it
  doubles as the loading screen and a tap skips it), then four tabs: **Home**, **Play**, **Learn** and **Settings**.
- **Home**: the current game on a small board with Continue, quick starts (computer or friend), and your
  wins, draws and losses against the computer (kept on the phone only).
- **Play**: a full-width board sized to fit the phone with no page scrolling, player strips, three compact
  coach cards, and icon buttons for New, Undo and Hint. **More** opens a small menu with Coach notes
  (threats, both last moves with notes, the best line, the opening and its book moves, pawn structures)
  and Resign game, plus a **Music** switch.
- **Background music**: a calm loop written for this app and played with Web Audio (no audio files). It
  stays quiet under the move sounds, starts on the first tap after the intro (iPhone Safari needs a tap),
  pauses when the app is in the background, and the Music switch in More is remembered.
- **Settings**: Auto, Light or Dark theme, sounds, vibration on moves, coach and hint options; each saves at once.
- Built for phones only: no desktop layout, safe-area padding for the iPhone notch and home bar, large
  touch targets, and taps, sounds and press states that work in iPhone Safari. If a browser cannot start
  the engine's Web Worker, the computer still plays, searching on the page for up to a second a move.
- **1 Player** vs the built-in coach engine (`js/engine-core.js`, runs in a Web Worker) or **2 Players** pass-and-play.
- Side selection; your side sits at the bottom, and the board never turns during a game.
- Two players on one phone sit face to face: White at the bottom, Black at the top, with Black's pieces, name and promotion choice turned to face the top player.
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
- New, Undo, and Coach on/off. Games resume after reloading (saved in the browser).
- **Hints on request**: show the top 3 moves every turn, or only when you tap **Hint** (Settings tab).
- **Resign** (tap twice), and an end-of-game line on how often you played one of the coach's top 3 moves.
- Player strips above and below the board with the pieces each side has taken and the material lead.
- Small touches: eased piece slides (same length as before), a lifted picked-up piece, a ring on captures,
  a pulsing check square, and move sounds made in code with Web Audio (no sound files; can be turned off).
  All motion follows the phone's Reduce Motion setting.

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
4. The service worker caches everything (about 1.5 MB). After that the app works with no network.

The engine is plain JavaScript with no WebAssembly, SharedArrayBuffer or COOP/COEP headers,
so GitHub Pages works without extra configuration.

## iOS app (App Store)
The same files are wrapped with Capacitor for the App Store, free with optional ads and a
one-off "Remove ads" purchase (both off by default). See [APP_STORE.md](APP_STORE.md).

## Updating
- Change any shipped file → bump `CACHE` in `sw.js` so phones fetch the new version.
- Rebuild the opening data: `node tools/build-openings.mjs [folder]` (defaults to `tools/source/*.tsv`, copies of the CC0 data in Mokedad/chess--openings, forked from lichess-org/chess-openings).

## Tests
```bash
npm test     # threats, motifs, opening lookup, engine (perft, legality vs chess.js, tactics), ads/purchase logic
```

## Project layout
```
index.html          App shell: intro, tabs, views, sheets, piece and icon sprites
css/style.css       Mobile-first styling
js/app.js           Game flow, coach, settings, openings view
js/engine.js        Engine wrapper (queue, MultiPV, skill, cancel)
js/engine-core.js   Coach engine: move generator, evaluation, search (pure, tested)
js/engine-worker.js Runs the engine in a Web Worker
js/monetization*.js Ads and Remove ads (iOS app only, off by default)
js/board.js         Board, arrows, red markers
js/game-extras.js   Captured pieces and the end-of-game coach summary
js/sound.js         Move sounds made with Web Audio
js/haptics.js       A light tap on moves (Capacitor Haptics in the app, navigator.vibrate in a browser)
js/music.js         Background music: a calm loop made with Web Audio, quiet under the move sounds
js/stats.js         Win, draw and loss counts for the Home screen (pure, tested)
js/analysis.js      Attacks, threats, captures, pawn-structure names (pure, tested)
js/openings.js      Opening lookup and book continuations (pure, tested)
js/opening-notes.js Plans and watch-outs for main opening families
data/openings.json  Generated opening book
lib/                chess.js (BSD-2) and its licence
sw.js, manifest.json, assets/icons/   PWA
tools/              Opening-book builder, CC0 source TSVs, iOS build helpers
capacitor.config.json, ios-config/, resources/icon.png   iOS app setup
```

## Licences and credits
- Opening names and lines: Lichess chess-openings, CC0 (`tools/source/`).
- chess.js: BSD-2-Clause (`lib/CHESSJS-LICENSE.txt`).
- Coach engine: written for this project (no third-party engine code).
- Piece artwork (AI-generated by the author), icons and UI are original to this project.

## Not included yet
- Clocks and time controls (the reference app has them; a natural next step).
- Accounts and sync.
