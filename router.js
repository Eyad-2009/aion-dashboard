// AION — Shared Web-Standard API Router + crypto.subtle HMAC Auth
// Runs natively on Vercel Serverless Functions, Cloudflare Workers, and local Node server.js
const { createDb } = require('./db');

const COOKIE_NAME = 'cc_session';
const SESSION_MAX_AGE_SEC = 30 * 24 * 60 * 60; // 30 days
const te = new TextEncoder();

async function sha256(str) {
  return new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', te.encode(String(str))));
}

async function safeEqual(a, b) {
  if (!a || !b) return false;
  const ha = await sha256(a);
  const hb = await sha256(b);
  let diff = 0;
  for (let i = 0; i < ha.length; i++) diff |= ha[i] ^ hb[i];
  return diff === 0;
}

function getAuthConfig(env) {
  return {
    password: String(env.APP_PASSWORD || '').trim(),
    apiKey: String(env.API_KEY || '').trim()
  };
}

async function signSession(expMs, env) {
  const { password, apiKey } = getAuthConfig(env);
  const secretBytes = await sha256(`cc-auth-v1:${password}:${apiKey}:${env.SUPABASE_SERVICE_ROLE_KEY || ''}`);
  const key = await globalThis.crypto.subtle.importKey(
    'raw', secretBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  );
  const payload = `v1.${expMs}`;
  const sigBuf = await globalThis.crypto.subtle.sign('HMAC', key, te.encode(payload));
  const hex = [...new Uint8Array(sigBuf)].map(b => b.toString(16).padStart(2, '0')).join('');
  return `${payload}.${hex}`;
}

async function verifySession(token, env) {
  if (!token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return false;
  const expMs = Number(parts[1]);
  if (!Number.isFinite(expMs) || Date.now() > expMs) return false;
  const expected = await signSession(expMs, env);
  return safeEqual(token, expected);
}

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  for (const part of String(cookieHeader).split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function getHeader(headers, name) {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers || {})) {
    if (k.toLowerCase() === lower) return Array.isArray(v) ? v[0] : v;
  }
  return '';
}

function makeCookie(value, maxAge, isHttps) {
  return `${COOKIE_NAME}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${isHttps ? '; Secure' : ''}`;
}

async function isAuthorized(headers, env) {
  const { password, apiKey } = getAuthConfig(env);
  if (!password && !apiKey) return true;
  const providedKey = String(getHeader(headers, 'x-api-key') || '').trim();
  if (providedKey) {
    if (apiKey && await safeEqual(providedKey, apiKey)) return true;
    if (password && await safeEqual(providedKey, password)) return true;
  }
  const cookies = parseCookies(getHeader(headers, 'cookie'));
  if (cookies[COOKIE_NAME] && await verifySession(cookies[COOKIE_NAME], env)) return true;
  return false;
}

// ---- Route table ----
const routes = [];
const R = (m, p, fn) => routes.push([m, new RegExp('^' + p.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '/?$'), fn]);

R('GET', '/api/overview', ({ db }) => db.getOverview());
R('GET', '/api/export', ({ db }) => db.exportAll());

R('GET', '/api/tasks', ({ db, q }) => db.listTasks(q));
R('POST', '/api/tasks', ({ db, b }) => db.createTask(b));
R('POST', '/api/tasks/bulk', ({ db, b }) => db.createTasksBulk(b.tasks));
R('GET', '/api/tasks/focus', ({ db }) => db.focusQueue());
R('PATCH', '/api/tasks/:id', ({ db, p, b }) => db.updateTask(p.id, b));
R('PUT', '/api/tasks/:id', ({ db, p, b }) => db.updateTask(p.id, b));
R('POST', '/api/tasks/:id/complete', ({ db, p, b }) => db.updateTask(p.id, { done: b.done !== false }));
R('DELETE', '/api/tasks/:id', ({ db, p }) => db.deleteTask(p.id));

R('GET', '/api/transactions', ({ db, q }) => db.listTransactions(q));
R('POST', '/api/transactions', ({ db, b }) => db.addTransaction(b.type === 'income' ? 'income' : 'expense', b));
R('POST', '/api/expenses', ({ db, b }) => db.addTransaction('expense', b));
R('POST', '/api/income', ({ db, b }) => db.addTransaction('income', b));
R('PATCH', '/api/transactions/:id', ({ db, p, b }) => db.updateTransaction(p.id, b));
R('PUT', '/api/transactions/:id', ({ db, p, b }) => db.updateTransaction(p.id, b));
R('DELETE', '/api/transactions/:id', ({ db, p }) => db.deleteTransaction(p.id));
R('GET', '/api/finance/summary', ({ db, q }) => db.financeSummary(q.month));

R('GET', '/api/habits', ({ db }) => db.habitStats());
R('POST', '/api/habits', ({ db, b }) => db.createHabit(b));
R('PATCH', '/api/habits/:id', ({ db, p, b }) => db.updateHabit(p.id, b));
R('PUT', '/api/habits/:id', ({ db, p, b }) => db.updateHabit(p.id, b));
R('POST', '/api/habits/checkin', ({ db, b }) => db.checkinHabit(b));
R('DELETE', '/api/habits/:id', ({ db, p }) => db.deleteHabit(p.id));

R('GET', '/api/calories', ({ db, q }) => db.listCalories(q));
R('POST', '/api/calories', ({ db, b }) => db.createCalorie(b));
R('PATCH', '/api/calories/:id', ({ db, p, b }) => db.updateCalorie(p.id, b));
R('PUT', '/api/calories/:id', ({ db, p, b }) => db.updateCalorie(p.id, b));
R('DELETE', '/api/calories/:id', ({ db, p }) => db.deleteCalorie(p.id));

R('GET', '/api/meal-presets', ({ db }) => db.listMealPresets());
R('POST', '/api/meal-presets', ({ db, b }) => db.createMealPreset(b));
R('PATCH', '/api/meal-presets/:id', ({ db, p, b }) => db.updateMealPreset(p.id, b));
R('PUT', '/api/meal-presets/:id', ({ db, p, b }) => db.updateMealPreset(p.id, b));
R('DELETE', '/api/meal-presets/:id', ({ db, p }) => db.deleteMealPreset(p.id));

R('GET', '/api/workouts', ({ db, q }) => db.listWorkouts(q));
R('POST', '/api/workouts', ({ db, b }) => db.createWorkout(b));
R('POST', '/api/workouts/bulk', ({ db, b }) => db.createWorkoutsBulk(b.workouts));
R('PATCH', '/api/workouts/:id', ({ db, p, b }) => db.updateWorkout(p.id, b));
R('PUT', '/api/workouts/:id', ({ db, p, b }) => db.updateWorkout(p.id, b));
R('DELETE', '/api/workouts/:id', ({ db, p }) => db.deleteWorkout(p.id));

R('GET', '/api/workout-templates', ({ db }) => db.listWorkoutTemplates());
R('POST', '/api/workout-templates', ({ db, b }) => db.createWorkoutTemplate(b));
R('PATCH', '/api/workout-templates/:id', ({ db, p, b }) => db.updateWorkoutTemplate(p.id, b));
R('PUT', '/api/workout-templates/:id', ({ db, p, b }) => db.updateWorkoutTemplate(p.id, b));
R('DELETE', '/api/workout-templates/:id', ({ db, p }) => db.deleteWorkoutTemplate(p.id));

R('GET', '/api/bodyweight', ({ db, q }) => db.listBodyweight(q));
R('POST', '/api/bodyweight', ({ db, b }) => db.createBodyweight(b));
R('PATCH', '/api/bodyweight/:id', ({ db, p, b }) => db.updateBodyweight(p.id, b));
R('PUT', '/api/bodyweight/:id', ({ db, p, b }) => db.updateBodyweight(p.id, b));
R('DELETE', '/api/bodyweight/:id', ({ db, p }) => db.deleteBodyweight(p.id));

R('GET', '/api/countdowns', ({ db }) => db.listCountdowns());
R('POST', '/api/countdowns', ({ db, b }) => db.createCountdown(b));
R('PATCH', '/api/countdowns/:id', ({ db, p, b }) => db.updateCountdown(p.id, b));
R('PUT', '/api/countdowns/:id', ({ db, p, b }) => db.updateCountdown(p.id, b));
R('DELETE', '/api/countdowns/:id', ({ db, p }) => db.deleteCountdown(p.id));

R('GET', '/api/focus-sessions', ({ db, q }) => db.listFocusSessions(q));
R('POST', '/api/focus-sessions', ({ db, b }) => db.createFocusSession(b));
R('DELETE', '/api/focus-sessions/:id', ({ db, p }) => db.deleteFocusSession(p.id));

R('GET', '/api/fitness/summary', ({ db, q }) => db.fitnessSummary(q.date));

R('GET', '/api/settings', ({ db }) => db.getSettings());
R('PUT', '/api/settings', ({ db, b }) => db.updateSettings(b));
R('PATCH', '/api/settings', ({ db, b }) => db.updateSettings(b));
R('PATCH', '/api/brief', ({ db, b }) => db.updateBrief(b));
R('PUT', '/api/brief', ({ db, b }) => db.updateBrief(b));

R('POST', '/api/sync/google', ({ db }) => db.syncGoogle());

function parseBody(raw) {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try { return JSON.parse(raw); }
  catch { return Object.fromEntries(new URLSearchParams(raw)); }
}

async function handleApiRequest({ method, pathname, query = {}, headers = {}, rawBody = '', isHttps = false, env }) {
  const runtimeEnv = env || (typeof process !== 'undefined' && process.env) || {};
  const db = createDb(runtimeEnv);
  const origin = getHeader(headers, 'origin');
  const baseHeaders = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': origin || '*',
    'Access-Control-Allow-Headers': 'Content-Type, x-api-key',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS'
  };
  if (origin) baseHeaders['Access-Control-Allow-Credentials'] = 'true';

  const respond = (status, data, extraHeaders = {}) => ({
    status,
    headers: { ...baseHeaders, ...extraHeaders },
    body: status === 204 ? '' : JSON.stringify(data)
  });

  if (method === 'OPTIONS') return respond(204, null);

  const cleanPath = pathname.replace(/\/+$/, '') || '/';

  try {
    if (method === 'GET' && cleanPath === '/api/health') {
      return respond(200, { ok: true, today: db.today(), storage: 'supabase' });
    }
    if (method === 'GET' && cleanPath === '/api/auth/status') {
      const { password, apiKey } = getAuthConfig(runtimeEnv);
      const required = Boolean(password || apiKey);
      return respond(200, { required, authenticated: await isAuthorized(headers, runtimeEnv) });
    }
    if (method === 'POST' && cleanPath === '/api/auth/login') {
      const b = parseBody(rawBody);
      const { password } = getAuthConfig(runtimeEnv);
      if (!password) return respond(200, { ok: true, authenticated: true });
      if (!b.password || !(await safeEqual(String(b.password), password))) {
        return respond(401, { error: 'Incorrect password' });
      }
      const token = await signSession(Date.now() + SESSION_MAX_AGE_SEC * 1000, runtimeEnv);
      return respond(200, { ok: true, authenticated: true }, {
        'Set-Cookie': makeCookie(token, SESSION_MAX_AGE_SEC, isHttps)
      });
    }
    if (method === 'POST' && cleanPath === '/api/auth/logout') {
      return respond(200, { ok: true, authenticated: false }, {
        'Set-Cookie': makeCookie('', 0, isHttps)
      });
    }

    if (!(await isAuthorized(headers, runtimeEnv))) {
      return respond(401, { error: 'Authentication required', authRequired: true });
    }

    const b = parseBody(rawBody);
    for (const [m, re, fn] of routes) {
      const mt = re.exec(cleanPath);
      if (m === method && mt) {
        const result = await fn({ db, p: mt.groups || {}, q: query, b });
        return respond(200, result);
      }
    }
    return respond(404, { error: 'no such endpoint' });
  } catch (e) {
    return respond(e.status || 500, { error: e.message || 'Internal server error' });
  }
}

module.exports = { handleApiRequest };
