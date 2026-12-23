/* feedback.js — Subtle Liquid Glass Web Audio API & Haptics (zero external files)
 * Soft, warm, low-register micro-sounds. Lazy-creates and unlocks AudioContext on first gesture.
 * Persists preferences in localStorage:
 *   - aion_sound_enabled   (default true)
 *   - aion_haptics_enabled (default true)
 *   - aion_sound_volume    (default 0.20, 0..1)
 */
(() => {
  'use strict';

  const K_SOUND = 'aion_sound_enabled';
  const K_HAPTIC = 'aion_haptics_enabled';
  const K_VOL = 'aion_sound_volume';
  const K_MIGRATE = 'aion_sound_v2_subtle';

  const HAPTICS = {
    tap:   [5],
    check: [8, 24, 10],
    log:   [8],
    open:  [4],
    close: [3],
    timer: [40, 50, 40, 50, 90],
    sync:  [6, 20, 6],
    error: [25, 35, 25]
  };

  function readBool(key, fallback) {
    try {
      const v = localStorage.getItem(key);
      if (v === null) return fallback;
      return v === 'true' || v === '1';
    } catch { return fallback; }
  }
  function readNum(key, fallback) {
    try {
      const v = localStorage.getItem(key);
      if (v === null) return fallback;
      const n = Number(v);
      return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : fallback;
    } catch { return fallback; }
  }

  // One-time migration: old default (0.35) was too loud — move existing browsers to the subtle default
  try {
    if (!localStorage.getItem(K_MIGRATE)) {
      const old = localStorage.getItem(K_VOL);
      if (old === null || Math.abs(Number(old) - 0.35) < 0.001) localStorage.setItem(K_VOL, '0.2');
      localStorage.setItem(K_MIGRATE, '1');
    }
  } catch { /* ignore */ }

  let soundEnabled = readBool(K_SOUND, true);
  let hapticsEnabled = readBool(K_HAPTIC, true);
  let volume = readNum(K_VOL, 0.20);
  // perceptual curve: slider 0..1 -> gentle gain
  const effective = v => Math.pow(v, 1.5) * 0.85;

  let ctx = null;
  let masterGain = null;
  let masterFilter = null;

  function ensureContext() {
    if (ctx) {
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      return ctx;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try {
      ctx = new AC();
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 90;

      masterFilter = ctx.createBiquadFilter();
      masterFilter.type = 'lowpass';
      masterFilter.frequency.value = 1650;
      masterFilter.Q.value = 0.45;

      masterGain = ctx.createGain();
      masterGain.gain.value = effective(volume);

      hp.connect(masterFilter);
      masterFilter.connect(masterGain);
      masterGain.connect(ctx.destination);
      masterFilter = hp; // tones connect into the head of the chain
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    } catch {
      ctx = null;
    }
    return ctx;
  }

  function unlock() {
    ensureContext();
    if (ctx && ctx.state === 'running') {
      window.removeEventListener('pointerdown', unlock, true);
      window.removeEventListener('keydown', unlock, true);
    }
  }
  window.addEventListener('pointerdown', unlock, { capture: true, passive: true });
  window.addEventListener('keydown', unlock, { capture: true, passive: true });

  // Click-free tone envelope
  function tone(c, { type = 'sine', f0 = 440, f1 = f0, start = 0, dur = 0.06, gain = 0.1, attack = 0.006 }) {
    const t0 = c.currentTime + start;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t0);
    if (f1 !== f0) osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + dur);

    const a = Math.min(attack, dur * 0.4);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    osc.connect(g);
    g.connect(masterFilter);
    osc.start(t0);
    osc.stop(t0 + dur + 0.015);
  }

  const SOUNDS = {
    tap(c)   { tone(c, { f0: 480, f1: 320, dur: 0.015, gain: 0.09 }); },
    check(c) {
      tone(c, { f0: 440, dur: 0.07, gain: 0.095 });
      tone(c, { f0: 659.25, start: 0.036, dur: 0.11, gain: 0.10 });
    },
    log(c)   { tone(c, { f0: 392, f1: 523.25, dur: 0.055, gain: 0.095 }); },
    open(c)  { tone(c, { f0: 310, f1: 410, dur: 0.05, gain: 0.065 }); },
    close(c) { tone(c, { f0: 375, f1: 280, dur: 0.048, gain: 0.06 }); },
    timer(c) {
      tone(c, { f0: 392, dur: 0.85, gain: 0.12, attack: 0.022 });
      tone(c, { f0: 587.33, start: 0.03, dur: 0.8, gain: 0.08, attack: 0.022 });
      tone(c, { f0: 783.99, start: 0.06, dur: 0.75, gain: 0.045, attack: 0.022 });
    },
    sync(c) {
      tone(c, { f0: 493.88, dur: 0.09, gain: 0.065 });
      tone(c, { f0: 659.25, start: 0.045, dur: 0.11, gain: 0.065 });
    },
    error(c) {
      tone(c, { f0: 165, f1: 128, dur: 0.055, gain: 0.11 });
      tone(c, { f0: 165, f1: 128, start: 0.08, dur: 0.055, gain: 0.11 });
    }
  };

  function vibrate(name) {
    if (!hapticsEnabled) return;
    const pattern = HAPTICS[name];
    if (!pattern) return;
    try {
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator && typeof navigator.vibrate === 'function') {
        navigator.vibrate(pattern);
      }
    } catch { /* ignore unsupported devices */ }
  }

  function play(name) {
    vibrate(name);
    if (!soundEnabled || volume <= 0.001) return;
    const fn = SOUNDS[name];
    if (!fn) return;
    const c = ensureContext();
    if (!c) return;
    try {
      if (masterGain) masterGain.gain.setTargetAtTime(effective(volume), c.currentTime, 0.008);
      fn(c);
    } catch { /* ignore */ }
  }

  function setSound(val) {
    soundEnabled = Boolean(val);
    try { localStorage.setItem(K_SOUND, String(soundEnabled)); } catch {}
  }
  function setHaptics(val) {
    hapticsEnabled = Boolean(val);
    try { localStorage.setItem(K_HAPTIC, String(hapticsEnabled)); } catch {}
  }
  function setVolume(val) {
    const n = Math.max(0, Math.min(1, Number(val)));
    if (!Number.isFinite(n)) return;
    volume = n;
    try { localStorage.setItem(K_VOL, String(volume)); } catch {}
    if (ctx && masterGain) {
      try { masterGain.gain.setTargetAtTime(effective(volume), ctx.currentTime, 0.01); } catch {}
    }
  }

  window.AionFeedback = {
    play,
    setSound,
    setHaptics,
    setVolume,
    get soundEnabled() { return soundEnabled; },
    get hapticsEnabled() { return hapticsEnabled; },
    get volume() { return volume; }
  };
})();
