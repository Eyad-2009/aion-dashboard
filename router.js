// AION — Shared Web-Standard API Router + Supabase Google OAuth Session & HMAC Cookie
// Runs natively on Vercel Serverless Functions, Cloudflare Workers, and local Node server.js
const { createDb } = require('./db');

const COOKIE_NAME = 'cc_session';
const SESSION_MAX_AGE_SEC = 30 * 24 * 60 * 60; // 30 days (no 1-hour re-logins)
const te = new TextEncoder();

async function sha256(str) {
  return new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', te.encode(String(str))));
}

async function sha256Hex(str) {
  return [...(await sha256(str))].map(b => b.toString(16).padStart(2, '0')).join('');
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
    apiKey: String(env.API_KEY || '').trim(),
    supabaseUrl: String(env.SUPABASE_URL || '').replace(/\/+$/, ''),
    supabaseAnonKey: String(env.SUPABASE_ANON_KEY || env.SUPABASE_PUBLISHABLE_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '').trim()
  };
}

async function hmacHex(payload, env) {
  const { password, apiKey } = getAuthConfig(env);
  const secretBytes = await sha256(`cc-auth-v2:${password}:${apiKey}:${env.SUPABASE_SERVICE_ROLE_KEY || ''}`);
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

// v2 session carrying { id (auth.uid), email, name, avatar }
async function signSession(expMs, env, user) {
  const u = {
    id: String(user?.id || ''),
    email: String(user?.email || ''),
    name: String(user?.name || ''),
    avatar: String(user?.avatar || '')
  };
  const payload = `v2.${expMs}.${b64uEncode(u)}`;
  return `${payload}.${await hmacHex(payload, env)}`;
}

async function verifySession(token, env) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts[0] === 'v2' && parts.length === 4) {
    const expMs = Number(parts[1]);
    if (!Number.isFinite(expMs) || Date.now() > expMs) return null;
    const payload = `v2.${parts[1]}.${parts[2]}`;
    if (!(await safeEqual(parts[3], await hmacHex(payload, env)))) return null;
    const user = b64uDecode(parts[2]);
    return user && user.id ? { user } : null;
  }
  return null;
}

// Short-lived OAuth state for Spotify connect flow
async function signOAuthState(env) {
  const payload = `sp1.${Date.now() + 10 * 60 * 1000}`;
  return `${payload}.${await hmacHex(payload, env)}`;
}
async function verifyOAuthState(state, env) {
  const parts = String(state || '').split('.');
  if (parts.length !== 3 || parts[0] !== 'sp1') return false;
  if (!Number.isFinite(Number(parts[1])) || Date.now() > Number(parts[1])) return false;
  return safeEqual(parts[2], await hmacHex(`sp1.${parts[1]}`, env));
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

// Verify a Supabase Auth JWT directly against Supabase GoTrue (/auth/v1/user)
const jwtCache = new Map();
async function verifySupabaseJwt(jwt, env) {
  if (!jwt || typeof jwt !== 'string') return null;
  const cacheKey = await sha256Hex(jwt);
  const hit = jwtCache.get(cacheKey);
  if (hit && Date.now() - hit.at < 60000) return hit.user;

  const base = String(env.SUPABASE_URL || '').replace(/\/+$/, '');
  const key = String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!base || !key) return null;
  try {
    const res = await fetch(`${base}/auth/v1/user`, {
      method: 'GET',
      headers: { apikey: key, Authorization: `Bearer ${jwt}` },
      signal: AbortSignal.timeout(8000)
    });
    if (!res.ok) return null;
    const u = await res.json().catch(() => null);
    if (!u || !u.id) return null;
    const meta = u.user_metadata || {};
    const user = {
      id: u.id,
      email: u.email || '',
      name: meta.full_name || meta.name || (u.email ? u.email.split('@')[0] : 'User'),
      avatar: meta.avatar_url || meta.picture || ''
    };
    if (jwtCache.size > 100) jwtCache.clear();
    jwtCache.set(cacheKey, { at: Date.now(), user });
    return user;
  } catch {
    return null;
  }
}

// Returns { ok, user }
async function getAuth(headers, env, db) {
  const { password, apiKey, supabaseUrl } = getAuthConfig(env);
  // 1. x-api-key for Apple Shortcuts, media-bridge.js, and webhooks
  const providedKey = String(getHeader(headers, 'x-api-key') || '').trim();
  if (providedKey) {
    if (apiKey && await safeEqual(providedKey, apiKey)) return { ok: true, user: null };
    if (password && await safeEqual(providedKey, password)) return { ok: true, user: null };
  }
  // 2. Long-lived 30-day HttpOnly session cookie (survives past Google's 1-hour access_token expiry)
  const cookies = parseCookies(getHeader(headers, 'cookie'));
  if (cookies[COOKIE_NAME]) {
    const s = await verifySession(cookies[COOKIE_NAME], env);
    if (s) return { ok: true, user: s.user };
  }
  // 3. Direct Supabase Bearer JWT
  const authHeader = String(getHeader(headers, 'authorization') || '').trim();
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    const jwt = authHeader.slice(7).trim();
    const user = await verifySupabaseJwt(jwt, env);
    if (user) {
      try {
        await db.claimOrVerifyWorkspaceOwner({ userId: user.id, email: user.email });
        return { ok: true, user };
      } catch {
        return { ok: false, user: null };
      }
    }
  }
  // Local dev fallback only when neither Supabase nor keys are configured
  if (!supabaseUrl && !password && !apiKey) return { ok: true, user: null };
  return { ok: false, user: null };
}

// ---- Route table ----
const routes = [];
const R = (m, p, fn) => routes.push([m, new RegExp('^' + p.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '/?$'), fn]);

R('GET', '/api/overview', async ({ db, q, lm, uid }) => db.getOverview({ localMedia: lm ? await lm.get() : null, userId: uid, date: q.date }));
R('GET', '/api/export', ({ db }) => db.exportAll());

R('GET', '/api/tasks', ({ db, q }) => db.listTasks(q));
R('POST', '/api/tasks', ({ db, b }) => db.createTask(b));
R('POST', '/api/tasks/bulk', ({ db, b }) => db.createTasksBulk(b.tasks));
R('GET', '/api/tasks/focus', ({ db }) => db.focusQueue());
R('PATCH', '/api/tasks/:id', ({ db, p, b, uid }) => db.updateTask(p.id, b, uid));
R('PUT', '/api/tasks/:id', ({ db, p, b, uid }) => db.updateTask(p.id, b, uid));
R('POST', '/api/tasks/:id/complete', ({ db, p, b, uid }) => db.updateTask(p.id, { done: b.done !== false }, uid));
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

R('GET', '/api/settings', ({ db, uid }) => db.getSettings(uid));
R('PUT', '/api/settings', ({ db, b, uid }) => db.updateSettings(b, uid));
R('PATCH', '/api/settings', ({ db, b, uid }) => db.updateSettings(b, uid));
R('PATCH', '/api/brief', ({ db, b }) => db.updateBrief(b));
R('PUT', '/api/brief', ({ db, b }) => db.updateBrief(b));

// Direct Google Calendar v3 & Google Tasks v1 sync + silent background token refresh
R('POST', '/api/sync/google', ({ db, uid }) => db.syncGoogle(uid));
R('POST', '/api/google/disconnect', ({ db, uid }) => db.disconnectGoogleOAuth(uid));
R('GET', '/api/google/token', async ({ db, q, uid }) => {
  const t = await db.getValidGoogleAccessToken(uid, { forceRefresh: q.refresh === '1' || q.refresh === 'true' });
  return { ok: true, access_token: t.accessToken, email: t.email, expires_at: t.expiresAt, refreshed: t.refreshed };
});

R('GET', '/api/media/now-playing', async ({ db, lm }) => db.getNowPlaying({ localMedia: lm ? await lm.get() : null }));
R('POST', '/api/media/now-playing', ({ db, b }) => db.updateNowPlaying(b));
R('POST', '/api/media/control', async ({ db, b, lm }) => {
  const action = String(b.action || '');
  const spHandled = await db.controlSpotify(action).catch(e => {
    if (e.status === 403 || e.status === 404 || e.status === 400) throw e;
    return false;
  });
  if (spHandled) return db.getNowPlaying({ localMedia: lm ? await lm.get() : null });
  if (!lm) throw Object.assign(new Error('Connect Spotify (Premium) or run AION locally on PC for playback controls'), { status: 400 });
  await lm.control(action);
  return db.getNowPlaying({ localMedia: await lm.get() });
});
R('POST', '/api/spotify/disconnect', ({ db }) => db.disconnectSpotify());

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
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-api-key',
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
      const cfg = getAuthConfig(runtimeEnv);
      const auth = await getAuth(headers, runtimeEnv, db);
      return respond(200, {
        required: Boolean(cfg.supabaseUrl || cfg.password || cfg.apiKey),
        authenticated: auth.ok,
        user: auth.user,
        supabaseUrl: cfg.supabaseUrl,
        supabaseAnonKey: cfg.supabaseAnonKey
      });
    }
    // Capture Supabase Google OAuth session + provider_token + provider_refresh_token -> user_google_tokens
    if (method === 'POST' && (cleanPath === '/api/auth/session' || cleanPath === '/api/auth/google-tokens')) {
      const b = parseBody(rawBody);
      const accessJwt = String(b.access_token || '').trim();
      if (!accessJwt) return respond(400, { error: 'Missing Supabase session access_token' });
      const user = await verifySupabaseJwt(accessJwt, runtimeEnv);
      if (!user) return respond(401, { error: 'Invalid or expired Supabase session token' });

      await db.claimOrVerifyWorkspaceOwner({ userId: user.id, email: user.email });

      const providerToken = String(b.provider_token || '').trim();
      const providerRefreshToken = String(b.provider_refresh_token || '').trim();
      if (providerToken || providerRefreshToken) {
        await db.saveUserGoogleTokens({
          userId: user.id,
          email: user.email,
          accessToken: providerToken,
          refreshToken: providerRefreshToken,
          expiresIn: Number(b.expires_in) || 3500,
          scopes: 'https://www.googleapis.com/auth/calendar https://www.googleapis.com/auth/tasks'
        });
      }

      return respond(
        200,
        { ok: true, authenticated: true, user, googleTokensSaved: Boolean(providerToken || providerRefreshToken) },
        await sessionCookie(user)
      );
    }
    if (method === 'POST' && cleanPath === '/api/auth/logout') {
      return respond(200, { ok: true, authenticated: false }, {
        'Set-Cookie': makeCookie('', 0, isHttps)
      });
    }

    // Spotify OAuth callback (public, validated by signed 10-min state)
    if (method === 'GET' && cleanPath === '/api/spotify/oauth/callback') {
      if (query.error) return redirect(`${reqOrigin}/?spotify_error=${encodeURIComponent(query.error)}`);
      if (!(await verifyOAuthState(query.state, runtimeEnv))) return redirect(`${reqOrigin}/?spotify_error=invalid_state`);
      try {
        await db.connectSpotifyWithCode(String(query.code || ''), `${reqOrigin}/api/spotify/oauth/callback`);
      } catch (e) {
        return redirect(`${reqOrigin}/?spotify_error=${encodeURIComponent(e.message || 'failed')}`);
      }
      return redirect(`${reqOrigin}/?spotify=connected`);
    }

    const auth = await getAuth(headers, runtimeEnv, db);
    if (!auth.ok) {
      return respond(401, { error: 'Authentication required', authRequired: true });
    }

    if (method === 'GET' && cleanPath === '/api/spotify/oauth/start') {
      const { clientId } = await db.getSpotifyConfig();
      if (!clientId) return redirect(`${reqOrigin}/?spotify_error=missing_client_id`);
      const params = new URLSearchParams({
        response_type: 'code',
        client_id: clientId,
        scope: 'user-read-currently-playing user-read-playback-state user-modify-playback-state',
        redirect_uri: `${reqOrigin}/api/spotify/oauth/callback`,
        state: await signOAuthState(runtimeEnv)
      });
      return redirect(`https://accounts.spotify.com/authorize?${params}`);
    }

    const b = parseBody(rawBody);
    const uid = auth.user?.id || null;
    for (const [m, re, fn] of routes) {
      const mt = re.exec(cleanPath);
      if (m === method && mt) {
        const result = await fn({ db, p: mt.groups || {}, q: query, b, lm: localMedia, uid, user: auth.user });
        return respond(200, result);
      }
    }
    return respond(404, { error: 'no such endpoint' });
  } catch (e) {
    return respond(e.status || 500, { error: e.message || 'Internal server error' });
  }
}

module.exports = { handleApiRequest };
