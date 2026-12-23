/* feedback.js — Apple-inspired Liquid Glass Web Audio API & Haptics (zero external files)
 * Lazy-creates and unlocks AudioContext on first pointerdown/keydown (iOS Safari & desktop safe).
 * Persists preferences in localStorage:
 *   - aion_sound_enabled   (default true)
 *   - aion_haptics_enabled (default true)
 *   - aion_sound_volume    (default 0.35, 0..1)
 */
(() => {
  'use strict';

  const K_SOUND = 'aion_sound_enabled';
  const K_HAPTIC = 'aion_haptics_enabled';
  const K_VOL = 'aion_sound_volume';

  const HAPTICS = {
    tap:   [8],
    check: [12, 30, 18],
    log:   [15],
    open:  [6],
    close: [5],
    timer: [60, 50, 60, 50, 120],
    sync:  [10, 24, 10],
    error: [35, 35, 35]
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

  let soundEnabled = readBool(K_SOUND, true);
  let hapticsEnabled = readBool(K_HAPTIC, true);
  let volume = readNum(K_VOL, 0.35);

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
      masterFilter = ctx.createBiquadFilter();
      masterFilter.type = 'lowpass';
      masterFilter.frequency.value = 3400;
      masterFilter.Q.value = 0.6;

      masterGain = ctx.createGain();
      masterGain.gain.value = volume;

      masterFilter.connect(masterGain);
      masterGain.connect(ctx.destination);
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    } catch {
      ctx = null;
    }
    return ctx;
  }

  // Unlock AudioContext cleanly on the first user gesture
  function unlock() {
    ensureContext();
    if (ctx && ctx.state === 'running') {
      window.removeEventListener('pointerdown', unlock, true);
      window.removeEventListener('keydown', unlock, true);
    }
  }
  window.addEventListener('pointerdown', unlock, { capture: true, passive: true });
  window.addEventListener('keydown', unlock, { capture: true, passive: true });

  // Helper to schedule a clean, click-free tone envelope
  function tone(c, { type = 'sine', f0 = 600, f1 = f0, start = 0, dur = 0.08, gain = 0.25 }) {
    const t0 = c.currentTime + start;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t0);
    if (f1 !== f0) osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + dur);

    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + Math.min(0.008, dur * 0.2));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    osc.connect(g);
    g.connect(masterFilter);
    osc.start(t0);
    osc.stop(t0 + dur + 0.015);
  }

  const SOUNDS = {
    // Crisp glassy micro-tick for nav pills, tabs & primary buttons
    tap(c) {
      tone(c, { type: 'sine', f0: 1220, f1: 780, dur: 0.028, gain: 0.20 });
      tone(c, { type: 'triangle', f0: 2100, f1: 1400, dur: 0.016, gain: 0.07 });
    },
    // Warm soft rising two-note chime for completing a task or checking off a habit
    check(c) {
      tone(c, { type: 'sine', f0: 880, f1: 880, start: 0, dur: 0.13, gain: 0.22 });
      tone(c, { type: 'sine', f0: 1318.5, f1: 1318.5, start: 0.055, dur: 0.18, gain: 0.24 });
      tone(c, { type: 'triangle', f0: 1760, f1: 1760, start: 0.055, dur: 0.12, gain: 0.05 });
    },
    // Subtle bright pop/ding for logging expense, meal, workout, or Quick-Add item
    log(c) {
      tone(c, { type: 'sine', f0: 620, f1: 980, start: 0, dur: 0.07, gain: 0.22 });
      tone(c, { type: 'sine', f0: 1480, f1: 1480, start: 0.03, dur: 0.12, gain: 0.14 });
    },
    // Ultra-soft airy rising tone for opening modals / Command Palette
    open(c) {
      tone(c, { type: 'sine', f0: 440, f1: 680, start: 0, dur: 0.075, gain: 0.15 });
    },
    // Ultra-soft airy falling tone for closing modals
    close(c) {
      tone(c, { type: 'sine', f0: 560, f1: 370, start: 0, dur: 0.065, gain: 0.12 });
    },
    // Clean resonant zen bell chord when a Pomodoro session finishes
    timer(c) {
      tone(c, { type: 'sine', f0: 523.25, f1: 523.25, start: 0, dur: 1.15, gain: 0.26 });
      tone(c, { type: 'sine', f0: 783.99, f1: 783.99, start: 0.04, dur: 1.05, gain: 0.18 });
      tone(c, { type: 'sine', f0: 1046.5, f1: 1046.5, start: 0.08, dur: 0.95, gain: 0.14 });
      tone(c, { type: 'triangle', f0: 1567.98, f1: 1567.98, start: 0.08, dur: 0.65, gain: 0.05 });
    },
    // Gentle shimmer tone when Google Sync succeeds
    sync(c) {
      tone(c, { type: 'sine', f0: 659.25, f1: 659.25, start: 0, dur: 0.12, gain: 0.13 });
      tone(c, { type: 'sine', f0: 880, f1: 880, start: 0.05, dur: 0.14, gain: 0.14 });
      tone(c, { type: 'sine', f0: 1318.5, f1: 1318.5, start: 0.10, dur: 0.18, gain: 0.12 });
    },
    // Muted low soft double-thud for invalid login or failed requests
    error(c) {
      tone(c, { type: 'triangle', f0: 190, f1: 135, start: 0, dur: 0.075, gain: 0.26 });
      tone(c, { type: 'triangle', f0: 165, f1: 115, start: 0.095, dur: 0.09, gain: 0.24 });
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
      if (masterGain) masterGain.gain.setTargetAtTime(volume, c.currentTime, 0.008);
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
      try { masterGain.gain.setTargetAtTime(volume, ctx.currentTime, 0.01); } catch {}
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
