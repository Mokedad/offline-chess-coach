// Chess Coach background music: a calm loop written for this app and played with Web Audio,
// so there are no audio files to license or download. Soft chord pads with a few quiet
// plucked notes on top, kept well under the move sounds.
//
// iPhone Safari only lets audio start inside a tap, so the music waits for the first tap after
// the app allows it (once the MOKE Apps intro has gone), and pauses while the app is hidden.

const BAR = 4.8; // seconds per chord
const LEVEL = 0.055; // overall volume; the move sounds peak around 0.2

// Four chords, as MIDI notes: Cmaj7, Am7, Fmaj7, G6.
export const CHORDS = [
  [48, 55, 59, 64],
  [45, 52, 55, 60],
  [41, 48, 52, 57],
  [43, 50, 55, 59],
];

// A short tune over the loop: [bar, beat within the bar (0-4), MIDI note]. Eight bars, then it repeats.
export const MELODY = [
  [0, 0.5, 76], [0, 2.5, 79], [0, 3.5, 74],
  [1, 1, 72], [1, 3, 76],
  [2, 0.5, 77], [2, 2, 76], [2, 3.5, 72],
  [3, 1.5, 74], [3, 3, 71],
  [4, 0.5, 79], [4, 2, 76], [4, 3.5, 79],
  [5, 1, 81], [5, 3, 76],
  [6, 0.5, 72], [6, 2.5, 69],
  [7, 1, 71], [7, 3, 74],
];

export const midiToFreq = (n) => 440 * 2 ** ((n - 69) / 12);

/** Notes to play in one bar of the loop: pads and plucks, with start times in seconds from the bar's start. */
export function barNotes(index) {
  const chord = CHORDS[index % CHORDS.length];
  const melodyBar = index % 8;
  return {
    pads: chord.map((midi) => ({ freq: midiToFreq(midi) })),
    plucks: MELODY.filter(([bar]) => bar === melodyBar).map(([, beat, midi]) => ({ at: (beat * BAR) / 4, freq: midiToFreq(midi) })),
  };
}

export function createMusic(win = globalThis.window) {
  const AudioCtx = win && (win.AudioContext || win.webkitAudioContext);
  let ctx = null;
  let master = null;
  let enabled = true;
  let allowed = false; // set once the intro has gone
  let playing = false;
  let timer = null;
  let nextBar = 0;
  let barIndex = 0;

  function ensureContext() {
    if (!AudioCtx) return false;
    if (!ctx) {
      ctx = new AudioCtx();
      master = ctx.createGain();
      master.gain.value = 0.0001;
      // A gentle low-pass keeps the loop soft and out of the way of the move sounds.
      const tone = ctx.createBiquadFilter();
      tone.type = 'lowpass';
      tone.frequency.value = 1800;
      master.connect(tone).connect(ctx.destination);
    }
    if (ctx.state === 'suspended' && !(win.document && win.document.hidden)) ctx.resume();
    return true;
  }

  function pad(freq, t) {
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(0.16, t + 1.4);
    env.gain.setValueAtTime(0.16, t + BAR - 0.6);
    env.gain.exponentialRampToValueAtTime(0.0001, t + BAR + 1.2);
    env.connect(master);
    for (const detune of [-6, 6]) {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      osc.detune.setValueAtTime(detune, t);
      osc.connect(env);
      osc.start(t);
      osc.stop(t + BAR + 1.3);
    }
  }

  function pluck(freq, t) {
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(0.22, t + 0.02);
    env.gain.exponentialRampToValueAtTime(0.0001, t + 2.2);
    env.connect(master);
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, t);
    osc.connect(env);
    osc.start(t);
    osc.stop(t + 2.3);
  }

  function schedule() {
    if (!playing || !ctx) return;
    // Keep about a second and a half of music queued ahead.
    while (nextBar < ctx.currentTime + 1.5) {
      const { pads, plucks } = barNotes(barIndex);
      for (const note of pads) pad(note.freq, nextBar);
      for (const note of plucks) pluck(note.freq, nextBar + note.at);
      nextBar += BAR;
      barIndex += 1;
    }
  }

  function start() {
    if (playing || !enabled || !allowed || !ensureContext()) return false;
    playing = true;
    const now = ctx.currentTime;
    nextBar = now + 0.1;
    master.gain.cancelScheduledValues(now);
    master.gain.setValueAtTime(Math.max(master.gain.value, 0.0001), now);
    master.gain.exponentialRampToValueAtTime(LEVEL, now + 2.5);
    schedule();
    timer = setInterval(schedule, 400);
    return true;
  }

  function stop() {
    if (!playing) return;
    playing = false;
    clearInterval(timer);
    timer = null;
    if (ctx && master) {
      const now = ctx.currentTime;
      master.gain.cancelScheduledValues(now);
      master.gain.setValueAtTime(Math.max(master.gain.value, 0.0001), now);
      master.gain.exponentialRampToValueAtTime(0.0001, now + 0.8);
    }
  }

  // iPhone Safari counts the end of a tap as permission to play sound.
  const onTap = () => { if (enabled && allowed && !playing) start(); else if (playing) ensureContext(); };
  if (win && win.addEventListener) {
    for (const type of ['pointerup', 'touchend', 'click']) win.addEventListener(type, onTap, { capture: true, passive: true });
  }
  // Pause while the app is in the background, carry on when it comes back.
  if (win && win.document && win.document.addEventListener) {
    win.document.addEventListener('visibilitychange', () => {
      if (!ctx) return;
      if (win.document.hidden) ctx.suspend && ctx.suspend();
      else if (playing) ctx.resume();
    });
  }

  return {
    /** Allow the music and start it now. Where the browser holds sound back, the first touch lets it through. */
    allow() { allowed = true; if (enabled) start(); },
    setEnabled(on) {
      enabled = Boolean(on);
      if (!enabled) stop();
      else start();
    },
    get enabled() { return enabled; },
    get playing() { return playing; },
  };
}
