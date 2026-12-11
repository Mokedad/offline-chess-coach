import test from 'node:test';
import assert from 'node:assert/strict';
import { createMusic, barNotes, CHORDS, MELODY, midiToFreq } from '../js/music.js';

function fakeWindow() {
  const listeners = {};
  const made = { oscillators: 0, ctx: null };
  const param = () => ({ value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {}, cancelScheduledValues() {} });
  const node = (extra = {}) => ({ connect(t) { return t; }, ...extra });
  class FakeCtx {
    constructor() { made.ctx = this; this.currentTime = 0; this.state = 'suspended'; this.destination = node(); }
    resume() { this.state = 'running'; }
    suspend() { this.state = 'suspended'; }
    createGain() { return node({ gain: param() }); }
    createBiquadFilter() { return node({ type: '', frequency: param() }); }
    createOscillator() { made.oscillators++; return node({ type: '', frequency: param(), detune: param(), start() {}, stop() {} }); }
  }
  const win = {
    AudioContext: FakeCtx,
    document: { hidden: false, addEventListener() {} },
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
    tap() { for (const fn of listeners.click || []) fn(); },
  };
  return { win, made };
}

test('the loop is four chords and an eight-bar tune in a calm register', () => {
  assert.equal(CHORDS.length, 4);
  assert.ok(MELODY.every(([bar, beat, midi]) => bar >= 0 && bar < 8 && beat >= 0 && beat < 4 && midi >= 60 && midi <= 84));
  assert.equal(Math.round(midiToFreq(69)), 440);
  const bar = barNotes(0);
  assert.equal(bar.pads.length, 4);
  assert.ok(bar.plucks.length > 0);
  assert.deepEqual(barNotes(8), barNotes(0), 'repeats every eight bars');
});

test('music waits for the intro and a tap, then plays; the switch stops it', () => {
  const { win, made } = fakeWindow();
  const music = createMusic(win);
  music.setEnabled(true);
  win.tap();
  assert.equal(music.playing, false, 'nothing before the intro has gone');
  assert.equal(made.ctx, null, 'no audio created yet');
  music.allow();
  win.tap();
  assert.equal(music.playing, true);
  assert.ok(made.oscillators > 0, 'notes were scheduled');
  music.setEnabled(false);
  assert.equal(music.playing, false);
  win.tap();
  assert.equal(music.playing, false, 'a tap does not restart it while switched off');
  music.setEnabled(true);
  assert.equal(music.playing, true, 'switching it back on inside a tap plays at once');
  music.setEnabled(false); // stop the scheduler so the test can end
});

test('music stays off when it was switched off last time', () => {
  const { win } = fakeWindow();
  const music = createMusic(win);
  music.setEnabled(false);
  music.allow();
  win.tap();
  assert.equal(music.playing, false);
});
