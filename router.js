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

async function hmacHex(payload, env) {
  const { password, apiKey } = getAuthConfig(env);
  const secretBytes = await sha256(`cc-auth-v1:${password}:${apiKey}:${env.SUPABASE_SERVICE_ROLE_KEY || ''}`);
  const key = await globalThis.crypto.subtle.importKey(
    'raw', secretBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  );
  const sigBuf = await globalThis.crypto.subtle.sign('HMAC', key, te.encode(payload));
  return [...new Uint8Array(sigBuf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

const b64uEncode = obj => btoa(unescape(encodeURIComponent(JSON.stringify(obj)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64uDecode = s => {
  try {
    const pad = s.length % 4 ? '='.repeat(4 - (s.length % 4)) : '';
    return JSON.parse(decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad))));
  } catch { return null; }
};

// v1 = legacy PIN session, v2 = session carrying { email, name }
async function signSession(expMs, env, user = null) {
  if (!user) {
    const payload = `v1.${expMs}`;
    return `${payload}.${await hmacHex(payload, env)}`;
  }
  const payload = `v2.${expMs}.${b64uEncode({ email: user.email || '', name: user.name || '' })}`;
  return `${payload}.${await hmacHex(payload, env)}`;
}

// Returns { user } (user may be null) for a valid session token, otherwise null
async function verifySession(token, env) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  const ver = parts[0];
  if (ver === 'v1' && parts.length === 3) {
    const expMs = Number(parts[1]);
    if (!Number.isFinite(expMs) || Date.now() > expMs) return null;
    return (await safeEqual(token, await signSession(expMs, env))) ? { user: null } : null;
  }
  if (ver === 'v2' && parts.length === 4) {
    const expMs = Number(parts[1]);
    if (!Number.isFinite(expMs) || Date.now() > expMs) return null;
    const payload = `v2.${parts[1]}.${parts[2]}`;
    if (!(await safeEqual(parts[3], await hmacHex(payload, env)))) return null;
    return { user: b64uDecode(parts[2]) || null };
  }
  return null;
}

// Short-lived OAuth state (distinct prefix so it can never be used as a session cookie)
async function signOAuthState(env) {
  const payload = `o1.${Date.now() + 10 * 60 * 1000}`;
  return `${payload}.${await hmacHex(payload, env)}`;
}
async function verifyOAuthState(state, env) {
  const parts = String(state || '').split('.');
  if (parts.length !== 3 || parts[0] !== 'o1') return false;
  if (!Number.isFinite(Number(parts[1])) || Date.now() > Number(parts[1])) return false;
  return safeEqual(parts[2], await hmacHex(`o1.${parts[1]}`, env));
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

// Returns { ok, user }
async function getAuth(headers, env) {
  const { password, apiKey } = getAuthConfig(env);
  if (!password && !apiKey) return { ok: true, user: null };
  const providedKey = String(getHeader(headers, 'x-api-key') || '').trim();
  if (providedKey) {
    if (apiKey && await safeEqual(providedKey, apiKey)) return { ok: true, user: null };
    if (password && await safeEqual(providedKey, password)) return { ok: true, user: null };
  }
  const cookies = parseCookies(getHeader(headers, 'cookie'));
  if (cookies[COOKIE_NAME]) {
    const s = await verifySession(cookies[COOKIE_NAME], env);
    if (s) return { ok: true, user: s.user };
  }
  return { ok: false, user: null };
}
async function isAuthorized(headers, env) { return (await getAuth(headers, env)).ok; }

// ---- Supabase Auth (GoTrue) helpers ----
async function gotrue(method, path, env, body) {
  const base = String(env.SUPABASE_URL || '').replace(/\/+$/, '');
  const key = String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!base || !key) return { ok: false, status: 500, data: { msg: 'Supabase is not configured' } };
  const headers = { apikey: key, 'Content-Type': 'application/json' };
  if (!key.startsWith('sb_secret_') && !key.startsWith('sb_publishable_')) headers.Authorization = `Bearer ${key}`;
  try {
    const res = await fetch(`${base}/auth/v1${path}`, {
      method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(8000)
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  } catch (e) {
    return { ok: false, status: 502, data: { msg: e.message } };
  }
}
let usersCache = { at: 0, value: false };
async function hasUsers(env) {
  if (Date.now() - usersCache.at < 30000) return usersCache.value;
  const r = await gotrue('GET', '/admin/users?per_page=1', env);
  const value = r.ok && Array.isArray(r.data.users) && r.data.users.length > 0;
  usersCache = { at: Date.now(), value };
  return value;
}
const validEmail = e => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(e || ''));

// ---- Route table ----
const routes = [];
const R = (m, p, fn) => routes.push([m, new RegExp('^' + p.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '/?$'), fn]);

R('GET', '/api/overview', async ({ db, lm }) => db.getOverview({ localMedia: lm ? await lm.get() : null }));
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
R('POST', '/api/google/disconnect', ({ db }) => db.disconnectGoogleOAuth());

R('GET', '/api/media/now-playing', async ({ db, lm }) => db.getNowPlaying({ localMedia: lm ? await lm.get() : null }));
R('POST', '/api/media/now-playing', ({ db, b }) => db.updateNowPlaying(b));
R('POST', '/api/media/control', async ({ db, b, lm }) => {
  if (!lm) throw Object.assign(new Error('Media controls only work when AION runs locally on your PC'), { status: 400 });
  await lm.control(String(b.action || ''));
  return db.getNowPlaying({ localMedia: await lm.get() });
});

R('GET', '/api/foods', ({ db, q }) => db.listFoods(q));
R('POST', '/api/foods', ({ db, b }) => db.createFood(b));
R('DELETE', '/api/foods/:id', ({ db, p }) => db.deleteFood(p.id));

function parseBody(raw) {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try { return JSON.parse(raw); }
  catch { return Object.fromEntries(new URLSearchParams(raw)); }
}

async function handleApiRequest({ method, pathname, query = {}, headers = {}, rawBody = '', isHttps = false, env, localMedia = null }) {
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
  const redirect = location => ({ status: 302, headers: { ...baseHeaders, Location: location }, body: '' });

  if (method === 'OPTIONS') return respond(204, null);

  const cleanPath = pathname.replace(/\/+$/, '') || '/';
  const proto = getHeader(headers, 'x-forwarded-proto') || (isHttps ? 'https' : 'http');
  const host = getHeader(headers, 'x-forwarded-host') || getHeader(headers, 'host') || 'localhost:3000';
  const reqOrigin = `${proto}://${host}`;
  const sessionCookie = user => signSession(Date.now() + SESSION_MAX_AGE_SEC * 1000, runtimeEnv, user)
    .then(token => ({ 'Set-Cookie': makeCookie(token, SESSION_MAX_AGE_SEC, isHttps) }));

  try {
    if (method === 'GET' && cleanPath === '/api/health') {
      return respond(200, { ok: true, today: db.today(), storage: 'supabase' });
    }
    if (method === 'GET' && cleanPath === '/api/auth/status') {
      const { password, apiKey } = getAuthConfig(runtimeEnv);
      const required = Boolean(password || apiKey);
      const auth = await getAuth(headers, runtimeEnv);
      return respond(200, {
        required,
        authenticated: auth.ok,
        user: auth.user,
        hasUsers: await hasUsers(runtimeEnv),
        pinRequiredForSignup: Boolean(password)
      });
    }
    if (method === 'POST' && cleanPath === '/api/auth/signup') {
      const b = parseBody(rawBody);
      const { password } = getAuthConfig(runtimeEnv);
      const email = String(b.email || '').trim().toLowerCase();
      const name = String(b.name || '').trim();
      if (!validEmail(email)) return respond(400, { error: 'Enter a valid email address' });
      if (String(b.password || '').length < 6) return respond(400, { error: 'Password must be at least 6 characters' });
      const authed = (await getAuth(headers, runtimeEnv)).ok;
      if (password) {
        if (!authed && !(await safeEqual(String(b.workspacePin || ''), password))) {
          return respond(403, { error: 'Invalid Workspace PIN — enter your existing AION password to create an account' });
        }
      } else if (!authed && await hasUsers(runtimeEnv)) {
        return respond(403, { error: 'Sign up is closed. Sign in with an existing account.' });
      }
      const r = await gotrue('POST', '/admin/users', runtimeEnv, {
        email, password: String(b.password), email_confirm: true, user_metadata: { name }
      });
      if (!r.ok) {
        const msg = r.data.msg || r.data.message || r.data.error_description || 'Could not create account';
        return respond(r.status === 422 ? 409 : 400, { error: /already|registered|exists/i.test(msg) ? 'An account with this email already exists' : msg });
      }
      usersCache = { at: Date.now(), value: true };
      const user = { email, name };
      return respond(200, { ok: true, authenticated: true, user }, await sessionCookie(user));
    }
    if (method === 'POST' && cleanPath === '/api/auth/login') {
      const b = parseBody(rawBody);
      const { password } = getAuthConfig(runtimeEnv);
      if (b.email) {
        const r = await gotrue('POST', '/token?grant_type=password', runtimeEnv, { email: String(b.email).trim().toLowerCase(), password: String(b.password || '') });
        if (!r.ok || !r.data.user) return respond(401, { error: 'Incorrect email or password' });
        const user = { email: r.data.user.email || '', name: (r.data.user.user_metadata && r.data.user.user_metadata.name) || '' };
        return respond(200, { ok: true, authenticated: true, user }, await sessionCookie(user));
      }
      if (!password) return respond(200, { ok: true, authenticated: true });
      if (!b.password || !(await safeEqual(String(b.password), password))) {
        return respond(401, { error: 'Incorrect password' });
      }
      const user = { email: '', name: 'Owner (PIN)' };
      return respond(200, { ok: true, authenticated: true, user }, await sessionCookie(user));
    }
    if (method === 'POST' && cleanPath === '/api/auth/logout') {
      return respond(200, { ok: true, authenticated: false }, {
        'Set-Cookie': makeCookie('', 0, isHttps)
      });
    }

    // Google OAuth callback — public, protected by signed one-time state
    if (method === 'GET' && cleanPath === '/api/google/oauth/callback') {
      if (query.error) return redirect(`${reqOrigin}/?google_error=${encodeURIComponent(query.error)}`);
      if (!(await verifyOAuthState(query.state, runtimeEnv))) return redirect(`${reqOrigin}/?google_error=invalid_state`);
      try {
        await db.connectGoogleWithCode(String(query.code || ''), `${reqOrigin}/api/google/oauth/callback`);
      } catch (e) {
        return redirect(`${reqOrigin}/?google_error=${encodeURIComponent(e.message || 'failed')}`);
      }
      db.syncGoogle().catch(() => {});
      return redirect(`${reqOrigin}/?google=connected`);
    }

    if (!(await isAuthorized(headers, runtimeEnv))) {
      return respond(401, { error: 'Authentication required', authRequired: true });
    }

    if (method === 'GET' && cleanPath === '/api/google/oauth/start') {
      const { clientId } = await db.getGoogleOAuthConfig();
      if (!clientId) return redirect(`${reqOrigin}/?google_error=missing_client_id`);
      const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: `${reqOrigin}/api/google/oauth/callback`,
        response_type: 'code',
        access_type: 'offline',
        prompt: 'consent',
        include_granted_scopes: 'true',
        scope: 'https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/tasks openid email',
        state: await signOAuthState(runtimeEnv)
      });
      return redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params}`);
    }

    const b = parseBody(rawBody);
    for (const [m, re, fn] of routes) {
      const mt = re.exec(cleanPath);
      if (m === method && mt) {
        const result = await fn({ db, p: mt.groups || {}, q: query, b, lm: localMedia });
        return respond(200, result);
      }
    }
    return respond(404, { error: 'no such endpoint' });
  } catch (e) {
    return respond(e.status || 500, { error: e.message || 'Internal server error' });
  }
}

module.exports = { handleApiRequest };
