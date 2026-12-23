# Chess Coach (MOKE Apps)

A static, offline-first chess app by MOKE Apps. Play the computer (or a friend on the same screen) and get a
live coach after every move: the top 3 moves as arrows and cards, red threat markers, and the
name of the opening and pawn structure from the chess books. Installable on a phone as a PWA.

## Features
- **Four tabs**: Home, Play, Learn and Settings, under the MOKE Apps intro and a title board that plays itself.
- **Home**: your game with Continue (or Look back once it is over), a word from the coach about it, four picture
  tiles, and your climb: the six levels as pieces from the pawn to the king, ticked once you have beaten them.
- **Play**: the board as big as the phone allows, with no page scrolling. Tap a piece and a square, or drag it.
  - The **coach line** says how your last move went (Best move, Good move, Playable, Slip, Big slip), why, and the
    one thing to look at now. Tap it for the full notes.
  - **Three suggested moves** as arrows and cards, each with a few words on what it does. Tap one to read more,
    again to play it. They can show every move, only when you tap Hint, or not at all.
  - **Marks**: red boxes on pieces that can be won from you, a green corner on pieces you can win. Every mark is
    worked out by playing the captures to the end, so a guarded or pinned piece doesn't raise a false alarm.
  - New, Undo, Hint, Coach notes, and More (music, sounds, marks, what the marks mean, offer a draw, resign).
- **After a game** the result sits under the board: how accurate you were, the move it turned on, and the next level.
  **Look back** steps through every move with the better one drawn, a graph of who was ahead, and "Try that again",
  which lets you play on from before a slip without touching your numbers.
- **Learn**: five good habits, the famous openings, and 3,865 named lines as little boards, searchable by name
  (either spelling of defence), ECO code or first moves. A lesson plays the line and says what each move does,
  then you **try it yourself** from memory. Lines you get through are marked learned.
- **Settings**: tiles that show what they are set to. Auto, day or night colours.
- **Two players** on one phone sit face to face: White at the bottom, Black at the top with their pieces turned.
  The coach only helps when somebody taps Hint.
- Six levels: Novice, Easy, Normal, Intermediate, Advanced, Chess Master. Your side sits at the bottom, and the
  board never turns during a game.
- Upright and sideways, 320 px phones to tablets. Works offline, saves on the phone only, follows Reduce Motion.
- If a browser cannot start the engine's Web Worker, the computer still plays, searching on the page for up to a
  second a move, and moves are graded after the game instead of during it.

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
npm test     # coach judgement, motifs, opening lookup, engine (perft, legality vs chess.js, tactics), ads/purchase logic
```
`tests/browser/phones.html`, served with the app, opens it in phone-size frames. **Play every flow** plays whole
games and lessons, checks every screen at twelve sizes, and stretches the game through every height to see that
nothing slips under the tab bar. Type part of a name in the box to run only those; the box also takes a script (Run).

## Project layout
```
index.html          App shell: intro, tabs, views, sheets, piece and icon sprites
css/style.css       Mobile-first styling
js/app.js           Game flow, coach, settings, openings view
js/engine.js        Engine wrapper (queue, MultiPV, skill, cancel)
js/engine-core.js   Coach engine: move generator, evaluation, search (pure, tested)
js/engine-worker.js Runs the engine in a Web Worker
js/monetization*.js Ads and Remove ads (iOS app only, off by default)
js/fit.js           Sizes the board so everything under it stays in view
js/page-swipe.js    Swipe back or slide down to close Learn, Settings or a lesson
js/coach.js         The coach's judgement: dangers, reasons, grades, turning point, tips (pure, tested)
js/judge.js         Grades one move with the engine
js/review.js        The result under the board and the look back
js/learn.js         Learn: habits, openings, lessons, trying a line from memory
js/levels.js        The six levels and the climb
js/board.js         Board, dragging, slides, arrows, marks
js/mini-board.js    Small still boards on a canvas
js/ui.js            Small page helpers
js/game-extras.js   Captured pieces and coach move counts
js/sound.js         Move sounds made with Web Audio
js/haptics.js       A light tap on moves (Capacitor Haptics in the app, navigator.vibrate in a browser)
js/music.js         Background music: a calm loop made with Web Audio, quiet under the move sounds
js/stats.js         Results, levels beaten and recent accuracy (pure, tested)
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
