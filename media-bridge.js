// AION media bridge — pushes your PC's Apple Music / device "Now Playing" to your AION site.
// Run:  node media-bridge.js        (optional: set AION_URL, default is your Vercel site)
// Reads APP_PASSWORD / API_KEY from .env automatically. Windows only.
const fs = require('node:fs');
const path = require('node:path');
for (const f of ['.env', '.env.local']) {
  const p = path.join(__dirname, f);
  if (!fs.existsSync(p)) continue;
  for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
const media = require('./local-media');
const URL_BASE = (process.env.AION_URL || 'https://command-center-beta-cyan.vercel.app').replace(/\/+$/, '');
const KEY = process.env.API_KEY || process.env.APP_PASSWORD || '';
if (!KEY) { console.error('No API_KEY or APP_PASSWORD found in .env'); process.exit(1); }

let last = '';
let lastSent = 0;
async function tick() {
  const t = await media.get();
  const sig = t ? `${t.title}|${t.artist}|${t.is_playing}` : 'none';
  const stale = Date.now() - lastSent > 60000;
  if (sig === last && !(t && t.is_playing && stale)) return;
  last = sig;
  try {
    const body = t ? { ...t } : { stopped: true };
    const r = await fetch(`${URL_BASE}/api/media/now-playing`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': KEY },
      body: JSON.stringify(body)
    });
    lastSent = Date.now();
    console.log(new Date().toLocaleTimeString(), r.status, t ? `${t.is_playing ? '▶' : '⏸'} ${t.title} — ${t.artist}` : 'idle');
  } catch (e) {
    console.error('push failed:', e.message);
  }
}
console.log(`AION media bridge → ${URL_BASE} (Ctrl+C to stop)`);
tick();
setInterval(tick, 3000);
