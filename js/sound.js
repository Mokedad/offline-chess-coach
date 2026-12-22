// Short move sounds made in code with the Web Audio API, so there are no sound files to
// license. A soft wooden knock for a move, a sharper double knock for a capture, a bright
// tone for check and a short chime when the game ends.

const RECIPES = {
  move: [{ at: 0, freq: 220, len: 0.07, gain: 0.5, noise: 0.6 }],
  capture: [
    { at: 0, freq: 260, len: 0.06, gain: 0.55, noise: 0.7 },
    { at: 0.05, freq: 180, len: 0.08, gain: 0.45, noise: 0.6 },
  ],
  check: [
    { at: 0, freq: 220, len: 0.07, gain: 0.45, noise: 0.6 },
    { at: 0.06, freq: 880, len: 0.12, gain: 0.18, noise: 0 },
  ],
  end: [
    { at: 0, freq: 523, len: 0.18, gain: 0.18, noise: 0 },
    { at: 0.12, freq: 659, len: 0.18, gain: 0.16, noise: 0 },
    { at: 0.24, freq: 784, len: 0.3, gain: 0.16, noise: 0 },
  ],
  // A lost game ends on two soft, low notes: over, not told off.
  lose: [
    { at: 0, freq: 392, len: 0.3, gain: 0.13, noise: 0 },
    { at: 0.2, freq: 330, len: 0.5, gain: 0.12, noise: 0 },
  ],
};

export function createSounds(win = globalThis.window) {
  const AudioCtx = win && (win.AudioContext || win.webkitAudioContext);
  let ctx = null;
  let enabled = true;

  // iOS only lets audio start after a tap, so the context is created on the first touch.
  const unlock = () => {
    if (!AudioCtx) return;
    if (!ctx) ctx = new AudioCtx();
    if (ctx.state === 'suspended') ctx.resume();
  };
  if (win && win.addEventListener) {
    // iPhone Safari only counts the end of a tap (touchend, pointerup, click) as permission to play.
    for (const type of ['pointerdown', 'pointerup', 'touchend', 'click']) {
      win.addEventListener(type, unlock, { capture: true, passive: true });
    }
  }

  function knock(note, t0) {
    const t = t0 + note.at;
    const out = ctx.createGain();
    out.gain.setValueAtTime(0.0001, t);
    out.gain.exponentialRampToValueAtTime(note.gain, t + 0.005);
    out.gain.exponentialRampToValueAtTime(0.0001, t + note.len);
    out.connect(ctx.destination);

    const osc = ctx.createOscillator();
    osc.type = note.noise ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(note.freq, t);
    if (note.noise) osc.frequency.exponentialRampToValueAtTime(note.freq * 0.6, t + note.len);
    osc.connect(out);
    osc.start(t);
    osc.stop(t + note.len + 0.02);

    if (note.noise) {
      // A burst of filtered noise gives the knock its wooden click.
      const frames = Math.floor(ctx.sampleRate * 0.03);
      const buffer = ctx.createBuffer(1, frames, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < frames; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / frames);
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 1800;
      const ng = ctx.createGain();
      ng.gain.value = note.noise * note.gain;
      src.connect(filter).connect(ng).connect(ctx.destination);
      src.start(t);
    }
  }

  return {
    setEnabled(on) { enabled = Boolean(on); },
    get enabled() { return enabled; },
    play(name) {
      const recipe = RECIPES[name];
      if (!enabled || !recipe || !ctx || ctx.state !== 'running') return false;
      try {
        const t0 = ctx.currentTime + 0.01;
        for (const note of recipe) knock(note, t0);
        return true;
      } catch (err) {
        console.warn('[Sound]', err);
        return false;
      }
    },
  };
}
