/* particle-clouds.js — Optimized Curl-Noise Two-Cloud Volumetric Mist (60fps Iris Xe tuned)
 * ~9,600 desktop / 4,000 mobile pinpoint particles (1.05px radius, DPR capped at 1.5),
 * drifting organic cloud centers, rotating 2D curl-noise flow, soft ambient screen wash,
 * pulsing multi-layer volumetric cloud lights, 240px cursor radial push + tangential swirl
 * with smooth spring-damped return, soft palette-tinted cursor glow halo, and 1.2s tab morphing.
 */
(() => {
  'use strict';

  const PALETTES = {
    overview: ['#E07A5F', '#F2B06B', '#9F8FEF'],
    planner:  ['#5E92E5', '#8DB8FA', '#857CE6'],
    finance:  ['#E5B254', '#5FB8A2', '#F2D08B'],
    habits:   ['#E36F84', '#B580CC', '#E89B72'],
    fitness:  ['#4ECDC4', '#F2A65A', '#7EA8BE']
  };

  const MAX_COUNT = 9600;                       // lush 9.6k desktop pool (smooth 60fps on Iris Xe)
  const MOBILE_COUNT = 4000;                    // 4k tablet pool (480..767px)
  const PHONE_COUNT = 2800;                     // iPhone-sized viewports (<480px)
  const COUNT = MAX_COUNT;
  const countFor = w => (w < 480 ? PHONE_COUNT : w < 768 ? MOBILE_COUNT : MAX_COUNT);
  let activeCount = countFor(window.innerWidth || 1280);

  const RADIUS = 1.05;                          // slightly larger pinpoint for lush density
  const DIAM = RADIUS * 2;
  const ALPHAS = [0.34, 0.45, 0.56, 0.68];
  const MORPH_MS = 1200;
  const CURSOR_R = 240;                         // wider 240px interaction radius
  const CURSOR_R2 = CURSOR_R * CURSOR_R;

  // Base cloud anchors — slowly drift along organic Lissajous curves over time
  const CLOUDS = [
    {
      cx: 0.24, cy: 0.28, curCx: 0.24, curCy: 0.28,
      driftX: 0.085, driftY: 0.075, freqX: 0.19, freqY: 0.14, phase: 0.4,
      sx: 0.155, sy: 0.165, scrollY: -0.14, scrollX: 0.04, glowR: 0.42,
      colorBias: [0.46, 0.34, 0.20]
    },
    {
      cx: 0.78, cy: 0.72, curCx: 0.78, curCy: 0.72,
      driftX: 0.080, driftY: 0.070, freqX: 0.16, freqY: 0.21, phase: 2.6,
      sx: 0.160, sy: 0.170, scrollY: 0.10, scrollX: -0.04, glowR: 0.44,
      colorBias: [0.24, 0.26, 0.50]
    }
  ];

  // Inject or reuse <canvas id="particle-canvas">
  let canvas = document.getElementById('particle-canvas');
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.id = 'particle-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    document.body.prepend(canvas);
  }
  Object.assign(canvas.style, {
    position: 'fixed',
    inset: '0',
    width: '100vw',
    height: '100vh',
    zIndex: '0',
    pointerEvents: 'none',
    display: 'block'
  });

  const ctx = canvas.getContext('2d', { alpha: true });
  if (!ctx) return;

  // ---------- fast PRNG + Gaussian ----------
  let seed = 0x5f3759df;
  const rand = () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const gauss = () => {
    let u = 0, v = 0;
    while (u === 0) u = rand();
    while (v === 0) v = rand();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  const pickWeighted = weights => {
    const r = rand();
    let acc = 0;
    for (let i = 0; i < weights.length; i++) {
      acc += weights[i];
      if (r <= acc) return i;
    }
    return weights.length - 1;
  };

  // ---------- particle state buffers ----------
  const px = new Float32Array(COUNT);
  const py = new Float32Array(COUNT);
  const offX = new Float32Array(COUNT);
  const offY = new Float32Array(COUNT);
  const ovx = new Float32Array(COUNT);
  const ovy = new Float32Array(COUNT);
  const age = new Float32Array(COUNT);
  const maxAge = new Float32Array(COUNT);
  const speedScale = new Float32Array(COUNT);
  const colorIdx = new Uint8Array(COUNT);
  const cloudIdx = new Uint8Array(COUNT);

  const BUCKETS = 3 * ALPHAS.length;
  const bucketData = Array.from({ length: BUCKETS }, () => new Uint32Array(COUNT));
  const bucketLen = new Int32Array(BUCKETS);

  let W = 1280, H = 800, dpr = 1;

  function updateCloudCenters(t) {
    for (let c = 0; c < CLOUDS.length; c++) {
      const cl = CLOUDS[c];
      cl.curCx = cl.cx + Math.sin(t * cl.freqX + cl.phase) * cl.driftX
                       + Math.cos(t * cl.freqX * 0.55 + cl.phase * 1.7) * (cl.driftX * 0.38);
      cl.curCy = cl.cy + Math.cos(t * cl.freqY + cl.phase * 1.3) * cl.driftY
                       + Math.sin(t * cl.freqY * 0.62 + cl.phase) * (cl.driftY * 0.35);
    }
  }

  function spawnParticle(i, randomAge) {
    const c = i & 1;
    const cl = CLOUDS[c];
    let gx = gauss(), gy = gauss();
    const r = Math.hypot(gx, gy);
    if (r > 2.35) { const s = 2.35 / r; gx *= s; gy *= s; }

    const ang = c === 0 ? -0.35 : 0.32;
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const rx = gx * cl.sx * W;
    const ry = gy * cl.sy * H;
    px[i] = cl.curCx * W + rx * ca - ry * sa;
    py[i] = cl.curCy * H + rx * sa + ry * ca;
    offX[i] = 0; offY[i] = 0; ovx[i] = 0; ovy[i] = 0;

    const life = 260 + rand() * 340;
    maxAge[i] = life;
    age[i] = randomAge ? rand() * life : 0;
    speedScale[i] = 0.55 + rand() * 0.78;
    cloudIdx[i] = c;
    colorIdx[i] = pickWeighted(cl.colorBias);
  }

  // Rotating 2D trigonometric curl-noise advection
  function advectStep(t, stepSize, scrollPushX, scrollPushY, countLimit) {
    const t2 = t * 0.76;
    const t3 = t * 0.44;
    // Slowly rotate the curl velocity field direction over time so currents turn organically
    const flowRot = Math.sin(t * 0.24) * 1.15 + t * 0.14;
    const cosF = Math.cos(flowRot), sinF = Math.sin(flowRot);
    const maxR = 0.35 * Math.max(W, H);
    const maxR2 = maxR * maxR;

    for (let i = 0; i < countLimit; i++) {
      let x = px[i], y = py[i];

      const rawVx = Math.cos(y * 0.004 + t) + Math.sin(x * 0.003 - t) + 0.44 * Math.cos((x + y) * 0.0024 - t2);
      const rawVy = Math.sin(x * 0.004 + t) - Math.cos(y * 0.003 + t) + 0.44 * Math.sin((x - y) * 0.0024 + t3);
      const vx = rawVx * cosF - rawVy * sinF;
      const vy = rawVx * sinF + rawVy * cosF;

      const sp = speedScale[i] * stepSize;
      x += vx * sp + scrollPushX * (i & 1 ? -1 : 1);
      y += vy * sp + scrollPushY * (i & 1 ? 1 : -1);

      // Soft tether toward the slowly drifting cloud center
      const cl = CLOUDS[cloudIdx[i]];
      const targetX = cl.curCx * W;
      const targetY = cl.curCy * H;
      const dcx = x - targetX;
      const dcy = y - targetY;
      const d2 = dcx * dcx + dcy * dcy;
      if (d2 > maxR2) {
        x -= dcx * 0.008;
        y -= dcy * 0.008;
      } else {
        // Gentle cohesive pull so particles follow their drifting cloud center
        x -= dcx * 0.00055;
        y -= dcy * 0.00055;
      }

      px[i] = x;
      py[i] = y;
      age[i] += 1;
      if (age[i] >= maxAge[i]) spawnParticle(i, false);
    }
  }

  function initParticles() {
    updateCloudCenters(0);
    for (let i = 0; i < COUNT; i++) spawnParticle(i, true);
    for (let k = 0; k < 60; k++) {
      const kt = k * 0.018;
      updateCloudCenters(kt);
      advectStep(kt, 0.72, 0, 0, COUNT);
    }
  }

  // ---------- smooth 1.2s palette morphing ----------
  const hexToRgb = hex => {
    const h = hex.replace('#', '');
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  };
  const toRgbSet = name => (PALETTES[name] || PALETTES.overview).map(hexToRgb);
  let themeName = document.body?.dataset?.view && PALETTES[document.body.dataset.view] ? document.body.dataset.view : 'overview';
  let fromColors = toRgbSet(themeName);
  let toColors = fromColors;
  let curColors = fromColors.map(c => c.slice());
  let morphStart = 0;
  let morphing = false;
  const easeInOut = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

  function updateColors(now) {
    if (!morphing) return;
    const p = Math.min(1, (now - morphStart) / MORPH_MS);
    const e = easeInOut(p);
    for (let c = 0; c < 3; c++) {
      for (let k = 0; k < 3; k++) {
        curColors[c][k] = fromColors[c][k] + (toColors[c][k] - fromColors[c][k]) * e;
      }
    }
    if (p >= 1) morphing = false;
  }

  function setTheme(name) {
    if (!PALETTES[name] || name === themeName) return;
    themeName = name;
    fromColors = curColors.map(c => c.slice());
    toColors = toRgbSet(name);
    morphStart = performance.now();
    morphing = true;
  }

  // ---------- HiDPI sizing (DPR capped at 1.5 for smooth 60fps on Intel Iris Xe) ----------
  let initialized = false;
  function resize() {
    const prevW = W, prevH = H;
    dpr = Math.min(1.5, window.devicePixelRatio || 1);
    W = window.innerWidth || document.documentElement.clientWidth || 1280;
    H = window.innerHeight || document.documentElement.clientHeight || 800;
    activeCount = countFor(W);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!initialized) {
      initParticles();
      initialized = true;
    } else if (prevW > 0 && prevH > 0) {
      const sx = W / prevW, sy = H / prevH;
      for (let i = 0; i < COUNT; i++) { px[i] *= sx; py[i] *= sy; }
    }
  }

  // ---------- scroll, wheel & enhanced cursor reactivity ----------
  let scrollTarget = window.scrollY || 0;
  let scrollCur = scrollTarget;
  let wheelImpulse = 0;

  let mouseX = -9999, mouseY = -9999;
  let smoothMouseX = -9999, smoothMouseY = -9999;
  let mouseActive = false;
  let mouseStrength = 0;

  window.addEventListener('scroll', () => { scrollTarget = window.scrollY || 0; }, { passive: true });
  window.addEventListener('wheel', e => {
    wheelImpulse = Math.max(-420, Math.min(420, wheelImpulse + e.deltaY * 0.35));
  }, { passive: true });
  window.addEventListener('pointermove', e => {
    mouseX = e.clientX;
    mouseY = e.clientY;
    if (!mouseActive) { smoothMouseX = mouseX; smoothMouseY = mouseY; }
    mouseActive = true;
  }, { passive: true });
  const resetPointer = () => { mouseActive = false; };
  window.addEventListener('pointerleave', resetPointer, { passive: true });
  document.addEventListener('pointerleave', resetPointer, { passive: true });
  window.addEventListener('blur', resetPointer, { passive: true });

  // ---------- ambient screen wash + pulsing multi-layer volumetric cloud glows ----------
  function drawVolumetricLights(offsetScroll, t) {
    const U = Math.max(W, H);
    const c0 = curColors[0], c1 = curColors[1], c2 = curColors[2];

    // 1. Soft full-screen ambient color wash so the obsidian canvas feels luminous and rich
    ctx.globalCompositeOperation = 'source-over';
    const wash = ctx.createRadialGradient(W * 0.5, H * 0.48, 0, W * 0.5, H * 0.48, U * 0.85);
    wash.addColorStop(0,    `rgba(${c2[0] | 0},${c2[1] | 0},${c2[2] | 0},0.055)`);
    wash.addColorStop(0.55, `rgba(${c0[0] | 0},${c0[1] | 0},${c0[2] | 0},0.032)`);
    wash.addColorStop(1,    'rgba(7,8,12,0)');
    ctx.fillStyle = wash;
    ctx.fillRect(0, 0, W, H);

    // 2. Pulsing multi-layer volumetric nebula lights behind both drifting clouds
    ctx.globalCompositeOperation = 'lighter';
    for (let c = 0; c < CLOUDS.length; c++) {
      const cl = CLOUDS[c];
      const gx = cl.curCx * W + offsetScroll * cl.scrollX;
      const gy = cl.curCy * H + offsetScroll * cl.scrollY;
      const pulseA = 0.88 + 0.14 * Math.sin(t * 0.85 + c * 2.3);
      const pulseB = 0.86 + 0.16 * Math.cos(t * 0.62 + c * 1.7);

      const primary = c === 0 ? c0 : c2;
      const secondary = c1;
      const accent = c === 0 ? c2 : c0;

      // Outer wide atmospheric aura
      const outerR = cl.glowR * U * (0.96 + 0.06 * Math.sin(t * 0.5 + c));
      const outer = ctx.createRadialGradient(gx, gy, 0, gx, gy, outerR);
      outer.addColorStop(0,    `rgba(${primary[0] | 0},${primary[1] | 0},${primary[2] | 0},${(0.145 * pulseA).toFixed(4)})`);
      outer.addColorStop(0.45, `rgba(${secondary[0] | 0},${secondary[1] | 0},${secondary[2] | 0},${(0.085 * pulseB).toFixed(4)})`);
      outer.addColorStop(0.78, `rgba(${accent[0] | 0},${accent[1] | 0},${accent[2] | 0},${(0.035 * pulseA).toFixed(4)})`);
      outer.addColorStop(1,    'rgba(0,0,0,0)');
      ctx.fillStyle = outer;
      ctx.beginPath();
      ctx.arc(gx, gy, outerR, 0, Math.PI * 2);
      ctx.fill();

      // Inner offset pulsing core light (adds volumetric depth behind the cloud folds)
      const ox = gx + Math.cos(t * 0.45 + c * 3.1) * U * 0.055;
      const oy = gy + Math.sin(t * 0.39 + c * 2.1) * U * 0.045;
      const innerR = cl.glowR * U * 0.54;
      const inner = ctx.createRadialGradient(ox, oy, 0, ox, oy, innerR);
      inner.addColorStop(0,   `rgba(${secondary[0] | 0},${secondary[1] | 0},${secondary[2] | 0},${(0.125 * pulseB).toFixed(4)})`);
      inner.addColorStop(0.5, `rgba(${primary[0] | 0},${primary[1] | 0},${primary[2] | 0},${(0.060 * pulseA).toFixed(4)})`);
      inner.addColorStop(1,   'rgba(0,0,0,0)');
      ctx.fillStyle = inner;
      ctx.beginPath();
      ctx.arc(ox, oy, innerR, 0, Math.PI * 2);
      ctx.fill();
    }

    // 3. Soft palette-tinted radial glow halo around the mouse cursor
    if (mouseStrength > 0.015) {
      const haloR = CURSOR_R * 0.92;
      const halo = ctx.createRadialGradient(smoothMouseX, smoothMouseY, 0, smoothMouseX, smoothMouseY, haloR);
      halo.addColorStop(0,    `rgba(${c1[0] | 0},${c1[1] | 0},${c1[2] | 0},${(0.14 * mouseStrength).toFixed(4)})`);
      halo.addColorStop(0.42, `rgba(${c0[0] | 0},${c0[1] | 0},${c0[2] | 0},${(0.075 * mouseStrength).toFixed(4)})`);
      halo.addColorStop(0.76, `rgba(${c2[0] | 0},${c2[1] | 0},${c2[2] | 0},${(0.03 * mouseStrength).toFixed(4)})`);
      halo.addColorStop(1,    'rgba(0,0,0,0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(smoothMouseX, smoothMouseY, haloR, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // ---------- main animation loop ----------
  let simTime = 60 * 0.018;
  let lastNow = performance.now();
  let rafId = 0;

  function frame(now) {
    rafId = 0;
    if (document.hidden) return; // paused while backgrounded (saves battery); resumed on visibilitychange
    const dt = Math.min(40, Math.max(8, now - lastNow));
    lastNow = now;
    simTime += dt * 0.00034;

    updateCloudCenters(simTime);

    const vel = scrollTarget - scrollCur;
    scrollCur += vel * 0.075;
    wheelImpulse *= 0.91;
    const motion = Math.max(-360, Math.min(360, vel + wheelImpulse));

    // Smoothly track cursor position & fade strength in/out on enter/leave
    mouseStrength += ((mouseActive ? 1 : 0) - mouseStrength) * 0.095;
    if (mouseActive) {
      smoothMouseX += (mouseX - smoothMouseX) * 0.22;
      smoothMouseY += (mouseY - smoothMouseY) * 0.22;
    }
    const cursorOn = mouseStrength > 0.015;

    updateColors(now);

    const step = (dt / 16.67) * 0.44;
    advectStep(simTime, step, motion * 0.0035, motion * 0.006, activeCount);

    ctx.clearRect(0, 0, W, H);

    const effScroll = scrollCur + wheelImpulse * 0.25;
    drawVolumetricLights(effScroll, simTime);

    bucketLen.fill(0);
    for (let i = 0; i < activeCount; i++) {
      const c = cloudIdx[i];
      const cl = CLOUDS[c];
      let ox = offX[i], oy = offY[i];
      let vx = ovx[i], vy = ovy[i];

      const baseX = px[i] + effScroll * cl.scrollX;
      const baseY = py[i] + effScroll * cl.scrollY;

      // Stronger 240px radial push + tangential eddy swirl around cursor
      if (cursorOn) {
        const rx = (baseX + ox) - smoothMouseX;
        const ry = (baseY + oy) - smoothMouseY;
        const d2 = rx * rx + ry * ry;
        if (d2 < CURSOR_R2 && d2 > 0.25) {
          const dist = Math.sqrt(d2);
          const falloff = 1 - dist / CURSOR_R;
          const force = falloff * falloff * mouseStrength;
          const invD = 1 / dist;
          const nx = rx * invD, ny = ry * invD;
          const swirlDir = c === 0 ? 1 : -1;
          vx += (nx * 2.85 - ny * 2.10 * swirlDir) * force;
          vy += (ny * 2.85 + nx * 2.10 * swirlDir) * force;
        }
      }

      // Smooth spring-damped return to curl-noise flow
      if (ox !== 0 || oy !== 0 || vx !== 0 || vy !== 0) {
        vx = (vx - ox * 0.036) * 0.85;
        vy = (vy - oy * 0.036) * 0.85;
        ox += vx;
        oy += vy;
        if (Math.abs(ox) < 0.04 && Math.abs(oy) < 0.04 && Math.abs(vx) < 0.04 && Math.abs(vy) < 0.04) {
          ox = 0; oy = 0; vx = 0; vy = 0;
        }
        offX[i] = ox; offY[i] = oy; ovx[i] = vx; ovy[i] = vy;
      }

      const lifeRatio = age[i] / maxAge[i];
      const env = Math.sin(Math.PI * lifeRatio);
      if (env < 0.06) continue;

      const sx = baseX + ox;
      const sy = baseY + oy;
      if (sx < -4 || sy < -4 || sx > W + 4 || sy > H + 4) continue;

      const dcx = (px[i] - cl.curCx * W) / (cl.sx * W * 2.2);
      const dcy = (py[i] - cl.curCy * H) / (cl.sy * H * 2.2);
      const coreFactor = Math.max(0, 1 - (dcx * dcx + dcy * dcy) * 0.55);
      const wave = 0.5 + 0.5 * Math.sin(px[i] * 0.006 + py[i] * 0.006 + simTime);
      const intensity = env * (0.45 * coreFactor + 0.55 * wave);

      let aIdx = (intensity * 4) | 0;
      if (aIdx > 3) aIdx = 3;
      const b = colorIdx[i] * ALPHAS.length + aIdx;
      bucketData[b][bucketLen[b]++] = i;
    }

    ctx.globalCompositeOperation = 'lighter';
    for (let b = 0; b < BUCKETS; b++) {
      const len = bucketLen[b];
      if (!len) continue;
      const col = curColors[(b / ALPHAS.length) | 0];
      const a = ALPHAS[b % ALPHAS.length];
      ctx.fillStyle = `rgba(${col[0] | 0},${col[1] | 0},${col[2] | 0},${a})`;
      const list = bucketData[b];
      for (let j = 0; j < len; j++) {
        const i = list[j];
        const cl = CLOUDS[cloudIdx[i]];
        const x = px[i] + effScroll * cl.scrollX + offX[i];
        const y = py[i] + effScroll * cl.scrollY + offY[i];
        ctx.fillRect(x - RADIUS, y - RADIUS, DIAM, DIAM);
      }
    }
    ctx.globalCompositeOperation = 'source-over';

    rafId = requestAnimationFrame(frame);
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !rafId) {
      lastNow = performance.now();
      rafId = requestAnimationFrame(frame);
    }
  });

  window.addEventListener('resize', resize, { passive: true });
  resize();
  rafId = requestAnimationFrame(frame);

  // Optional theme hook: override the 3-color palette with an [[r,g,b],[r,g,b],[r,g,b]] triplet (or null to reset)
  function setPaletteOverride(rgbTriplet) {
    if (!rgbTriplet) { toColors = toRgbSet(themeName); }
    else if (Array.isArray(rgbTriplet) && rgbTriplet.length === 3) { toColors = rgbTriplet.map(c => c.slice()); }
    else return;
    fromColors = curColors.map(c => c.slice());
    morphStart = performance.now();
    morphing = true;
  }

  window.ParticleClouds = { setTheme, setPaletteOverride, get theme() { return themeName; }, get count() { return activeCount; }, radius: RADIUS };
})();
