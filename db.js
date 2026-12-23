// AION — Zero-dependency Supabase PostgREST helper
// 100% Web Standard (native fetch, URL, AbortSignal) — runs on Vercel, Cloudflare Workers & Node 20+

const CATEGORIES = ['Food', 'Transport', 'Gym/Supplements', 'Tech/DIY', 'Savings', 'Misc', 'Salary'];
const PRI = { high: 0, medium: 1, low: 2 };
const DEFAULTS = {
  currency: 'EGP',
  savings_goal_name: 'Savings Goal',
  savings_goal: '50000',
  monthly_budget: '15000',
  savings_starting: '0',
  daily_calorie_target: '2400',
  daily_protein_target: '160',
  daily_brief: '',
  google_client_id: '',
  spotify_client_id: '',
  listenbrainz_user: '',
  lastfm_user: '',
  media_source_pref: 'auto'
};

// Settings keys that must never be sent to the browser or into backups
const HIDDEN_SETTINGS = new Set(['google_client_secret', 'spotify_client_secret', 'lastfm_api_key', 'owner_user_id']);
const SECRET_INPUTS = new Set(['google_client_secret', 'spotify_client_secret', 'lastfm_api_key']);
function publicSettings(raw, tokenInfo = null, env = {}) {
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    if (k.startsWith('kv_table:') || k.startsWith('google_oauth_') || k.startsWith('google_bridge_') || k.startsWith('spotify_oauth_') || k.startsWith('__') || HIDDEN_SETTINGS.has(k)) continue;
    if (k.startsWith('media_') && k !== 'media_source_pref') continue;
    out[k] = v;
  }
  const hasClientId = Boolean(env.GOOGLE_CLIENT_ID || raw.google_client_id);
  const hasClientSecret = Boolean(env.GOOGLE_CLIENT_SECRET || raw.google_client_secret);
  out.google_client_id = env.GOOGLE_CLIENT_ID || raw.google_client_id || '';
  out.has_google_client_secret = hasClientSecret;
  out.google_refresh_configured = Boolean(hasClientId && hasClientSecret);
  out.google_oauth_connected = Boolean(tokenInfo ? (tokenInfo.access_token || tokenInfo.refresh_token) : false);
  out.google_has_refresh_token = Boolean(tokenInfo && tokenInfo.refresh_token);
  out.google_connected_email = (tokenInfo && tokenInfo.email) || raw.owner_email || '';
  out.google_token_expires_at = (tokenInfo && tokenInfo.expires_at) || null;
  out.spotify_client_id = env.SPOTIFY_CLIENT_ID || raw.spotify_client_id || '';
  out.has_spotify_client_secret = Boolean(env.SPOTIFY_CLIENT_SECRET || raw.spotify_client_secret);
  out.spotify_connected = Boolean(raw.spotify_oauth_refresh_token);
  out.spotify_user = raw.spotify_oauth_user || '';
  out.spotify_last_error = raw.spotify_oauth_last_error || '';
  out.has_lastfm_api_key = Boolean(raw.lastfm_api_key);
  return out;
}

const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date()); }
  catch { return ymd(new Date()); }
};
const addDays = (s, n) => { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + n); return ymd(d); };
const err = (status, msg) => Object.assign(new Error(msg), { status });
const normPri = p => { p = String(p || 'medium').toLowerCase(); if (!(p in PRI)) throw err(400, 'priority must be high|medium|low'); return p; };
const safePri = p => { const v = String(p || 'medium').toLowerCase(); return v in PRI ? v : 'medium'; };
const normDate = d => { if (!d) return null; if (d === 'today') return today(); if (d === 'tomorrow') return addDays(today(), 1); if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw err(400, 'date must be YYYY-MM-DD'); return d; };
const normTime = t => { if (t == null || t === '') return null; if (!/^\d{1,2}:\d{2}$/.test(t)) throw err(400, 'start must be HH:MM'); return t.padStart(5, '0'); };
const isUuid = s => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(s || ''));
const enc = v => encodeURIComponent(String(v));
const isMissingTableErr = e => /Could not find the table|PGRST205|does not exist|relation .* does not exist/i.test(String(e?.message || ''));

function createDb(envOrFn) {
  const getEnv = () => (typeof envOrFn === 'function' ? envOrFn() : envOrFn) || {};

  function cfg() {
    const e = getEnv();
    const url = String(e.SUPABASE_URL || '').replace(/\/+$/, '');
    const key = String(e.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    if (!url || !key) throw err(500, 'SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY env vars are required');
    return { url, key };
  }

  async function sb(method, table, { query = '', body, prefer } = {}) {
    const { url, key } = cfg();
    const headers = { apikey: key, 'Content-Type': 'application/json' };
    if (!key.startsWith('sb_secret_') && !key.startsWith('sb_publishable_')) {
      headers.Authorization = `Bearer ${key}`;
    }
    if (prefer) headers.Prefer = prefer;
    const endpoint = `${url}/rest/v1/${table}${query ? (query.startsWith('?') ? query : '?' + query) : ''}`;
    const res = await fetch(endpoint, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
    const text = await res.text();
    let data = null;
    if (text) { try { data = JSON.parse(text); } catch { data = text; } }
    if (!res.ok) {
      const msg = (data && (data.message || data.error || data.hint)) || `Supabase HTTP ${res.status}`;
      throw err(res.status === 404 ? 404 : 502, msg);
    }
    return data;
  }

  // ---- settings & brief ----
  async function getSettingsRaw() {
    const rows = await sb('GET', 'settings', { query: 'select=key,value&key=not.like.kv_table:*' });
    const map = { ...DEFAULTS };
    for (const r of (rows || [])) map[r.key] = r.value;
    map.savings_current = map.savings_starting ?? map.savings_current ?? '0';
    map.savings_starting = map.savings_current;
    return map;
  }

  async function getSettings(userId = null) {
    const [raw, tok] = await Promise.all([getSettingsRaw(), getUserGoogleTokens(userId).catch(() => null)]);
    return publicSettings(raw, tok, getEnv());
  }

  async function updateSettings(b, userId = null) {
    const allowed = [
      'savings_goal_name', 'savings_goal', 'monthly_budget', 'savings_current', 'savings_starting',
      'daily_calorie_target', 'daily_protein_target', 'daily_brief', 'currency',
      'google_client_id', 'google_client_secret', 'spotify_client_id', 'spotify_client_secret',
      'listenbrainz_user', 'lastfm_user', 'lastfm_api_key', 'media_source_pref'
    ];
    const rows = [];
    for (const k of allowed) {
      if (b[k] !== undefined) {
        if (SECRET_INPUTS.has(k) && String(b[k]).trim() === '') continue; // blank secret = keep existing
        const dbKey = k === 'savings_current' ? 'savings_starting' : k;
        const val = typeof b[k] === 'object' && b[k] !== null ? JSON.stringify(b[k]) : String(b[k]);
        rows.push({ key: dbKey, value: val });
      }
    }
    if (rows.length) {
      const uniq = Object.values(Object.fromEntries(rows.map(r => [r.key, r])));
      await sb('POST', 'settings', { query: 'on_conflict=key', body: uniq, prefer: 'resolution=merge-duplicates,return=minimal' });
    }
    return getSettings(userId);
  }

  async function setSetting(key, value) {
    await sb('POST', 'settings', { query: 'on_conflict=key', body: [{ key, value: String(value) }], prefer: 'resolution=merge-duplicates,return=minimal' });
  }

  function parseBrief(raw) {
    if (!raw) return { note: '', headline: '', updated_at: null };
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        return {
          headline: String(parsed.headline || ''),
          note: String(parsed.note || parsed.text || parsed.summary || ''),
          updated_at: parsed.updated_at || null
        };
      }
    } catch { /* plain text fallback */ }
    return { headline: '', note: String(raw), updated_at: null };
  }

  async function updateBrief(b) {
    const payload = {
      headline: String(b.headline || '').trim(),
      note: String(b.note ?? b.text ?? b.summary ?? '').trim(),
      updated_at: new Date().toISOString()
    };
    await setSetting('daily_brief', JSON.stringify(payload));
    return payload;
  }

  // ---- tasks ----
  function mapTask(r) {
    if (!r) return null;
    return {
      id: r.id,
      title: r.title,
      priority: safePri(r.priority),
      done: r.completed ? 1 : 0,
      completed: !!r.completed,
      date: r.due_date || null,
      start: r.start_time || null,
      duration: 30,
      notes: '',
      google_event_id: r.google_event_id || null,
      google_task_id: r.google_task_id || null,
      google_list_id: r.google_list_id || null,
      created_at: r.created_at
    };
  }

  function sortTasks(list) {
    return [...list].sort((a, b) =>
      (a.done - b.done) ||
      ((PRI[a.priority] ?? 1) - (PRI[b.priority] ?? 1)) ||
      String(a.date || '9999').localeCompare(String(b.date || '9999')) ||
      String(a.start || '99:99').localeCompare(String(b.start || '99:99')) ||
      String(a.created_at || '').localeCompare(String(b.created_at || ''))
    );
  }

  async function listTasks(q = {}) {
    const params = ['select=*'];
    if (q.date) params.push(`due_date=eq.${enc(normDate(q.date))}`);
    if (q.done != null) {
      const isDone = q.done === 'true' || q.done === '1' || q.done === true;
      params.push(`completed=eq.${isDone}`);
    }
    if (q.priority) params.push(`priority=eq.${enc(normPri(q.priority))}`);
    const rows = await sb('GET', 'tasks', { query: params.join('&') });
    return sortTasks((rows || []).map(mapTask));
  }

  async function getTask(id) {
    const rows = await sb('GET', 'tasks', { query: `select=*&id=eq.${enc(id)}&limit=1` });
    return rows && rows[0] ? mapTask(rows[0]) : null;
  }

  async function createTask(b) {
    if (!b.title || !String(b.title).trim()) throw err(400, 'title required');
    const due = b.date === undefined && b.due_date === undefined
      ? (b.start || b.start_time ? today() : null)
      : normDate(b.date !== undefined ? b.date : b.due_date);
    const start = normTime(b.start !== undefined ? b.start : b.start_time);
    const payload = {
      title: String(b.title).trim(),
      priority: normPri(b.priority),
      due_date: due,
      start_time: start,
      completed: false
    };
    const rows = await sb('POST', 'tasks', { body: payload, prefer: 'return=representation' });
    return mapTask(rows[0]);
  }

  async function createTasksBulk(items) {
    if (!Array.isArray(items) || !items.length) throw err(400, 'tasks array required');
    const payloads = items.map(b => {
      if (!b.title || !String(b.title).trim()) throw err(400, 'title required');
      const due = b.date === undefined ? (b.start ? today() : null) : normDate(b.date);
      return {
        title: String(b.title).trim(),
        priority: normPri(b.priority),
        due_date: due,
        start_time: normTime(b.start),
        completed: false
      };
    });
    const rows = await sb('POST', 'tasks', { body: payloads, prefer: 'return=representation' });
    return { ok: true, created: (rows || []).map(mapTask) };
  }

  async function syncGoogleTaskCompletion(t, completed, userId = null) {
    if (!t.google_task_id || !t.google_list_id) return;
    const patchBody = completed
      ? { status: 'completed', completed: new Date().toISOString() }
      : { status: 'needsAction', completed: null };
    const url = `https://tasks.googleapis.com/tasks/v1/lists/${enc(t.google_list_id)}/tasks/${enc(t.google_task_id)}`;
    for (const forceRefresh of [false, true]) {
      try {
        const { accessToken } = await getValidGoogleAccessToken(userId, { forceRefresh });
        const res = await fetch(url, {
          method: 'PATCH',
          signal: AbortSignal.timeout(6000),
          headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(patchBody)
        });
        if (res.status === 401 && !forceRefresh) continue;
        return;
      } catch (e) {
        if (!forceRefresh) console.error('Google Task two-way sync failed:', e.message);
        return;
      }
    }
  }

  async function updateTask(id, b, userId = null) {
    const t = await getTask(id);
    if (!t) throw err(404, 'task not found');
    const patch = {};
    if (b.title !== undefined) patch.title = String(b.title).trim();
    if (b.priority !== undefined) patch.priority = normPri(b.priority);
    if (b.date !== undefined) patch.due_date = normDate(b.date);
    else if (b.due_date !== undefined) patch.due_date = normDate(b.due_date);
    if (b.start !== undefined) patch.start_time = normTime(b.start);
    else if (b.start_time !== undefined) patch.start_time = normTime(b.start_time);
    const doneInput = b.done !== undefined ? b.done : b.completed;
    if (doneInput !== undefined) patch.completed = !!(doneInput === true || doneInput === 1 || doneInput === 'true' || doneInput === '1');
    if (Object.keys(patch).length) {
      await sb('PATCH', 'tasks', { query: `id=eq.${enc(id)}`, body: patch, prefer: 'return=minimal' });
    }
    if (patch.completed !== undefined && Boolean(t.done) !== patch.completed && t.google_task_id) {
      await syncGoogleTaskCompletion(t, patch.completed, userId);
    }
    return getTask(id);
  }

  async function deleteTask(id) {
    await sb('DELETE', 'tasks', { query: `id=eq.${enc(id)}` });
    return { ok: true };
  }

  async function focusQueue() {
    const tday = today();
    const rows = await sb('GET', 'tasks', { query: 'select=*&completed=eq.false&google_event_id=is.null' });
    const eligible = (rows || []).map(mapTask).filter(t => !t.date || t.date <= tday);
    return sortTasks(eligible).slice(0, 3);
  }

  // ---- Direct Google Calendar v3 & Google Tasks v1 Sync (Supabase Google OAuth + silent refresh) ----
  async function syncGoogle(userId = null) {
    let tokenInfo = await getValidGoogleAccessToken(userId, { forceRefresh: false });
    let data;
    try {
      data = await fetchGoogleData(tokenInfo.accessToken);
    } catch (e) {
      if (e.status === 401) {
        tokenInfo = await getValidGoogleAccessToken(userId, { forceRefresh: true });
        data = await fetchGoogleData(tokenInfo.accessToken);
      } else {
        throw e;
      }
    }

    const tday = today();
    let eventsCount = 0, tasksCount = 0;

    const existingSynced = await sb('GET', 'tasks', { query: 'select=id,google_event_id,google_task_id,due_date,completed&or=(google_event_id.not.is.null,google_task_id.not.is.null)' });
    const byEventId = new Map();
    const byTaskId = new Map();
    for (const r of (existingSynced || [])) {
      if (r.google_event_id) byEventId.set(r.google_event_id, r);
      if (r.google_task_id) byTaskId.set(r.google_task_id, r);
    }

    if (Array.isArray(data.events)) {
      const seenEventIds = new Set();
      const toInsert = [];
      for (const ev of data.events) {
        const evId = ev.id || ev.googleEventId || ev.eventId;
        const title = String(ev.title || ev.summary || '').trim();
        if (!evId || !title || seenEventIds.has(evId)) continue;
        seenEventIds.add(evId);
        let start = null;
        try { start = normTime(ev.start); } catch { start = null; }
        let date = tday;
        if (ev.date) { try { date = normDate(ev.date) || tday; } catch { date = tday; } }
        const existing = byEventId.get(evId);
        if (existing) {
          await sb('PATCH', 'tasks', {
            query: `id=eq.${enc(existing.id)}`,
            body: { title, due_date: date, start_time: start },
            prefer: 'return=minimal'
          });
        } else {
          toInsert.push({ title, priority: 'low', due_date: date, start_time: start, completed: false, google_event_id: evId });
        }
        eventsCount++;
      }
      if (toInsert.length) {
        await sb('POST', 'tasks', { body: toInsert, prefer: 'return=minimal' });
      }
      for (const [evId, row] of byEventId.entries()) {
        if (row.due_date === tday && !seenEventIds.has(evId)) {
          await sb('DELETE', 'tasks', { query: `id=eq.${enc(row.id)}` });
        }
      }
    }

    if (Array.isArray(data.tasks)) {
      const seenTaskIds = new Set();
      const toInsert = [];
      for (const tk of data.tasks) {
        const gId = tk.googleTaskId || tk.id;
        const title = String(tk.title || '').trim();
        if (!gId || !title || seenTaskIds.has(gId)) continue;
        seenTaskIds.add(gId);
        const pri = safePri(tk.priority);
        const listId = String(tk.listId || tk.googleListId || '');
        let due = null;
        if (tk.due || tk.date) {
          try { due = normDate(String(tk.due || tk.date).slice(0, 10)); } catch { due = null; }
        }
        const existing = byTaskId.get(gId);
        if (existing) {
          const patch = { title, priority: pri, google_list_id: listId };
          if (due) patch.due_date = due;
          await sb('PATCH', 'tasks', { query: `id=eq.${enc(existing.id)}`, body: patch, prefer: 'return=minimal' });
        } else {
          toInsert.push({ title, priority: pri, due_date: due, completed: false, google_task_id: gId, google_list_id: listId });
        }
        tasksCount++;
      }
      if (toInsert.length) {
        await sb('POST', 'tasks', { body: toInsert, prefer: 'return=minimal' });
      }
      for (const [gId, row] of byTaskId.entries()) {
        if (!row.completed && !seenTaskIds.has(gId)) {
          await sb('PATCH', 'tasks', { query: `id=eq.${enc(row.id)}`, body: { completed: true }, prefer: 'return=minimal' });
        }
      }
    }

    const syncedAt = new Date().toISOString();
    await setSetting('last_google_sync', syncedAt);
    return { ok: true, mode: 'supabase_google_oauth', email: tokenInfo.email || '', refreshed: tokenInfo.refreshed, syncedAt, eventsCount, tasksCount };
  }

  // ---- finance ----
  function mapTx(r) {
    return {
      id: r.id,
      type: r.type,
      amount: Number(r.amount) || 0,
      category: r.category || 'Misc',
      note: r.note || '',
      date: String(r.created_at || today()).slice(0, 10),
      created_at: r.created_at
    };
  }

  function monthBounds(month) {
    const [yr, mo] = month.split('-').map(Number);
    const start = `${yr}-${pad(mo)}-01T00:00:00Z`;
    const nextYr = mo === 12 ? yr + 1 : yr;
    const nextMo = mo === 12 ? 1 : mo + 1;
    const end = `${nextYr}-${pad(nextMo)}-01T00:00:00Z`;
    return { yr, mo, start, end, daysInMonth: new Date(yr, mo, 0).getDate() };
  }

  async function listTransactions(q = {}) {
    const params = ['select=*', 'order=created_at.desc', `limit=${Math.min(500, +q.limit || 200)}`];
    if (q.type) params.push(`type=eq.${enc(q.type)}`);
    if (q.month && /^\d{4}-\d{2}$/.test(q.month)) {
      const { start, end } = monthBounds(q.month);
      params.push(`created_at=gte.${enc(start)}`, `created_at=lt.${enc(end)}`);
    }
    const rows = await sb('GET', 'transactions', { query: params.join('&') });
    return (rows || []).map(mapTx);
  }

  async function addTransaction(type, b) {
    const amount = Math.abs(+b.amount);
    if (!amount || !isFinite(amount)) throw err(400, 'amount must be a positive number');
    const cat = b.category ? String(b.category) : (type === 'income' ? 'Salary' : 'Misc');
    const dateStr = normDate(b.date);
    const payload = {
      type,
      amount,
      category: cat,
      note: b.note || b.title || ''
    };
    if (dateStr && dateStr !== today()) {
      payload.created_at = `${dateStr}T12:00:00Z`;
    }
    const rows = await sb('POST', 'transactions', { body: payload, prefer: 'return=representation' });
    return mapTx(rows[0]);
  }

  async function updateTransaction(id, b) {
    const rows = await sb('GET', 'transactions', { query: `select=*&id=eq.${enc(id)}&limit=1` });
    if (!rows || !rows[0]) throw err(404, 'transaction not found');
    const patch = {};
    if (b.type !== undefined) {
      if (b.type !== 'income' && b.type !== 'expense') throw err(400, 'type must be income|expense');
      patch.type = b.type;
    }
    if (b.amount !== undefined) {
      const amount = Math.abs(+b.amount);
      if (!amount || !isFinite(amount)) throw err(400, 'amount must be a positive number');
      patch.amount = amount;
    }
    if (b.category !== undefined) patch.category = String(b.category);
    if (b.note !== undefined) patch.note = String(b.note);
    if (b.date !== undefined) {
      const d = normDate(b.date);
      if (d) patch.created_at = `${d}T12:00:00Z`;
    }
    const updated = await sb('PATCH', 'transactions', {
      query: `id=eq.${enc(id)}`,
      body: patch,
      prefer: 'return=representation'
    });
    return mapTx((updated && updated[0]) || { ...rows[0], ...patch });
  }

  async function deleteTransaction(id) {
    await sb('DELETE', 'transactions', { query: `id=eq.${enc(id)}` });
    return { ok: true };
  }

  async function financeSummary(month) {
    month = (month && /^\d{4}-\d{2}$/.test(month)) ? month : today().slice(0, 7);
    const [s, allRows] = await Promise.all([
      getSettingsRaw(),
      sb('GET', 'transactions', { query: 'select=type,amount,category,created_at&order=created_at.asc' })
    ]);
    const all = (allRows || []).map(mapTx);
    const { daysInMonth } = monthBounds(month);
    const t = today();
    const isCurrentMonth = month === t.slice(0, 7);
    const remainingDays = isCurrentMonth ? Math.max(1, daysInMonth - Number(t.slice(8, 10)) + 1) : (month > t.slice(0, 7) ? daysInMonth : 0);
    const end14 = isCurrentMonth ? t : `${month}-${pad(daysInMonth)}`;
    const start14 = addDays(end14, -13);

    let income = 0, expense = 0, balance = 0, savedFromTx = 0;
    const catMap = {}, dailyMap = {}, map14 = {};

    for (const tx of all) {
      balance += tx.type === 'income' ? tx.amount : -tx.amount;
      if (tx.type === 'expense' && tx.category === 'Savings') savedFromTx += tx.amount;
      if (tx.date.startsWith(month)) {
        if (tx.type === 'income') income += tx.amount;
        else {
          expense += tx.amount;
          catMap[tx.category] = (catMap[tx.category] || 0) + tx.amount;
          dailyMap[tx.date] = (dailyMap[tx.date] || 0) + tx.amount;
        }
      }
      if (tx.date >= start14 && tx.date <= end14) {
        const slot = (map14[tx.date] ||= { expense: 0, income: 0 });
        if (tx.type === 'income') slot.income += tx.amount;
        else slot.expense += tx.amount;
      }
    }

    const byCategory = Object.entries(catMap)
      .map(([category, total]) => ({ category, total }))
      .sort((a, b) => b.total - a.total);
    const daily = Object.entries(dailyMap)
      .map(([date, total]) => ({ date, total }))
      .sort((a, b) => a.date.localeCompare(b.date));
    const daily14 = [];
    for (let i = 0; i < 14; i++) {
      const d = addDays(start14, i);
      daily14.push({ date: d, expense: map14[d]?.expense || 0, income: map14[d]?.income || 0 });
    }

    const manual = +(s.savings_starting || s.savings_current || 0);
    return {
      month,
      currency: s.currency || 'EGP',
      income,
      expense,
      net: income - expense,
      balance,
      budget: +(s.monthly_budget || 15000),
      daysInMonth,
      remainingDays,
      byCategory,
      savings: { name: s.savings_goal_name || 'Savings Goal', goal: +(s.savings_goal || 50000), saved: savedFromTx + manual },
      daily,
      daily14
    };
  }

  // ---- habits ----
  async function habitStats() {
    const t = today(), from = addDays(t, -364);
    const [habits, logs] = await Promise.all([
      sb('GET', 'habits', { query: 'select=*&order=sort_order.asc,name.asc' }),
      sb('GET', 'habit_logs', { query: 'select=habit_id,log_date&order=log_date.asc' })
    ]);
    const logsByHabit = new Map();
    for (const l of (logs || [])) {
      if (!logsByHabit.has(l.habit_id)) logsByHabit.set(l.habit_id, new Set());
      logsByHabit.get(l.habit_id).add(String(l.log_date).slice(0, 10));
    }
    return (habits || []).map(h => {
      const set = logsByHabit.get(h.id) || new Set();
      const dates = [...set].sort();
      let cur = 0, d = set.has(t) ? t : addDays(t, -1);
      while (set.has(d)) { cur++; d = addDays(d, -1); }
      let best = 0, run = 0, prev = null;
      for (const x of dates) { run = prev && addDays(prev, 1) === x ? run + 1 : 1; best = Math.max(best, run); prev = x; }
      return {
        id: h.id,
        name: h.name,
        icon: h.icon || '✅',
        sort_order: h.sort_order ?? 0,
        doneToday: set.has(t),
        current: cur,
        longest: best,
        total: dates.length,
        history: dates.filter(x => x >= from)
      };
    });
  }

  async function createHabit(b) {
    if (!b.name || !String(b.name).trim()) throw err(400, 'name required');
    const existing = await sb('GET', 'habits', { query: 'select=id,name,sort_order' });
    const name = String(b.name).trim();
    if ((existing || []).some(h => h.name.toLowerCase() === name.toLowerCase())) {
      throw err(409, 'habit already exists');
    }
    const maxSort = Math.max(0, ...(existing || []).map(h => +h.sort_order || 0));
    await sb('POST', 'habits', {
      body: { name, icon: b.icon || '✅', sort_order: maxSort + 1 },
      prefer: 'return=minimal'
    });
    return habitStats();
  }

  async function updateHabit(id, b) {
    const rows = await sb('GET', 'habits', { query: `select=*&id=eq.${enc(id)}&limit=1` });
    if (!rows || !rows[0]) throw err(404, 'habit not found');
    const patch = {};
    if (b.name !== undefined) {
      const name = String(b.name).trim();
      if (!name) throw err(400, 'name cannot be empty');
      patch.name = name;
    }
    if (b.icon !== undefined) patch.icon = String(b.icon);
    if (b.sort_order !== undefined) patch.sort_order = Number(b.sort_order) || 0;
    if (Object.keys(patch).length) {
      await sb('PATCH', 'habits', { query: `id=eq.${enc(id)}`, body: patch, prefer: 'return=minimal' });
    }
    return (await habitStats()).find(x => x.id === id);
  }

  async function checkinHabit(b) {
    const key = b.habit ?? b.name ?? b.habit_id ?? b.id;
    if (key == null || String(key).trim() === '') throw err(400, 'habit (name or id) required');
    const keyStr = String(key).trim();
    let h;
    if (isUuid(keyStr)) {
      const rows = await sb('GET', 'habits', { query: `select=*&id=eq.${enc(keyStr)}&limit=1` });
      h = rows && rows[0];
    } else {
      const rows = await sb('GET', 'habits', { query: `select=*&name=ilike.${enc(keyStr)}&limit=1` });
      h = rows && rows[0];
    }
    if (!h) throw err(404, 'habit not found: ' + keyStr);
    const date = normDate(b.date) || today();
    const done = b.done === undefined ? true : (b.done === true || b.done === 'true' || b.done === 1 || b.done === '1');
    if (done) {
      const existing = await sb('GET', 'habit_logs', { query: `select=id&habit_id=eq.${enc(h.id)}&log_date=eq.${enc(date)}&limit=1` });
      if (!existing || !existing.length) {
        await sb('POST', 'habit_logs', { body: { habit_id: h.id, log_date: date }, prefer: 'return=minimal' });
      }
    } else {
      await sb('DELETE', 'habit_logs', { query: `habit_id=eq.${enc(h.id)}&log_date=eq.${enc(date)}` });
    }
    return (await habitStats()).find(x => x.id === h.id);
  }

  async function deleteHabit(id) {
    await sb('DELETE', 'habits', { query: `id=eq.${enc(id)}` });
    return { ok: true };
  }

  // ---- optional tables: native Supabase table, transparent KV fallback in `settings` ----
  const KV_PREFIX = 'kv_table:';
  const sqlMissing = new Set();
  const newId = () => globalThis.crypto.randomUUID();

  async function kvRead(name) {
    const rows = await sb('GET', 'settings', { query: `select=value&key=eq.${enc(KV_PREFIX + name)}&limit=1` });
    if (!rows || !rows[0] || !rows[0].value) return [];
    try { const v = JSON.parse(rows[0].value); return Array.isArray(v) ? v : []; } catch { return []; }
  }
  async function kvWrite(name, rows) {
    await sb('POST', 'settings', {
      query: 'on_conflict=key',
      body: [{ key: KV_PREFIX + name, value: JSON.stringify(rows) }],
      prefer: 'resolution=merge-duplicates,return=minimal'
    });
  }
  function buildQs({ eq = {}, gte = {}, order = [], limit } = {}) {
    const p = ['select=*'];
    for (const [k, v] of Object.entries(eq)) p.push(`${k}=eq.${enc(v)}`);
    for (const [k, v] of Object.entries(gte)) p.push(`${k}=gte.${enc(v)}`);
    if (order.length) p.push('order=' + order.map(([c, d]) => `${c}.${d}`).join(','));
    if (limit) p.push(`limit=${limit}`);
    return p.join('&');
  }
  function kvApply(rows, { eq = {}, gte = {}, order = [], limit } = {}) {
    let out = rows.filter(r =>
      Object.entries(eq).every(([k, v]) => String(r[k]) === String(v)) &&
      Object.entries(gte).every(([k, v]) => String(r[k] ?? '') >= String(v)));
    if (order.length) {
      out = [...out].sort((a, b) => {
        for (const [c, d] of order) {
          const x = a[c], y = b[c];
          const cmp = (typeof x === 'number' && typeof y === 'number') ? x - y : String(x ?? '').localeCompare(String(y ?? ''));
          if (cmp) return d === 'desc' ? -cmp : cmp;
        }
        return 0;
      });
    }
    return limit ? out.slice(0, limit) : out;
  }

  function table(name) {
    async function guard(sqlFn, kvFn) {
      try { return await sqlFn(); }
      catch (e) {
        if (!isMissingTableErr(e)) throw e;
        sqlMissing.add(name);
        return kvFn();
      }
    }
    const api = {
      list: opts => guard(
        () => sb('GET', name, { query: buildQs(opts) }),
        async () => kvApply(await kvRead(name), opts)),
      async get(id) { return (await api.list({ eq: { id }, limit: 1 }))[0] || null; },
      insert: rows => guard(
        () => sb('POST', name, { body: rows, prefer: 'return=representation' }),
        async () => {
          const cur = await kvRead(name);
          const now = new Date().toISOString();
          const made = rows.map(r => ({ id: newId(), created_at: now, ...r }));
          await kvWrite(name, [...cur, ...made]);
          return made;
        }),
      upsert: (rows, key) => guard(
        () => sb('POST', name, { query: `on_conflict=${key}`, body: rows, prefer: 'resolution=merge-duplicates,return=representation' }),
        async () => {
          const cur = await kvRead(name);
          const now = new Date().toISOString();
          const out = [];
          for (const r of rows) {
            const i = cur.findIndex(x => x[key] === r[key]);
            if (i >= 0) { cur[i] = { ...cur[i], ...r }; out.push(cur[i]); }
            else { const n = { id: newId(), created_at: now, ...r }; cur.push(n); out.push(n); }
          }
          await kvWrite(name, cur);
          return out;
        }),
      patch: (id, patch) => guard(
        () => sb('PATCH', name, { query: `id=eq.${enc(id)}`, body: patch, prefer: 'return=representation' }),
        async () => {
          const cur = await kvRead(name);
          const i = cur.findIndex(x => String(x.id) === String(id));
          if (i < 0) return [];
          cur[i] = { ...cur[i], ...patch };
          await kvWrite(name, cur);
          return [cur[i]];
        }),
      remove: id => guard(
        () => sb('DELETE', name, { query: `id=eq.${enc(id)}` }),
        async () => {
          const cur = await kvRead(name);
          await kvWrite(name, cur.filter(x => String(x.id) !== String(id)));
          return null;
        })
    };
    return api;
  }

  const T = {
    calories: table('calorie_logs'),
    foods: table('food_items'),
    presets: table('meal_presets'),
    workouts: table('workout_logs'),
    templates: table('workout_templates'),
    bodyweight: table('bodyweight_logs'),
    countdowns: table('countdowns'),
    focus: table('focus_sessions')
  };

  // ---- calories ----
  function mapCalorie(r) {
    return {
      id: r.id,
      log_date: String(r.log_date || today()).slice(0, 10),
      meal_name: r.meal_name || '',
      calories: Number(r.calories) || 0,
      protein_g: Number(r.protein_g) || 0,
      carbs_g: Number(r.carbs_g) || 0,
      fat_g: Number(r.fat_g) || 0,
      notes: r.notes || '',
      created_at: r.created_at
    };
  }

  async function listCalories(q = {}) {
    const eq = {};
    const d = q.date || q.log_date;
    if (d) eq.log_date = normDate(d);
    const rows = await T.calories.list({ eq, order: [['log_date', 'desc'], ['created_at', 'desc']], limit: Math.min(500, +q.limit || 200) });
    return (rows || []).map(mapCalorie);
  }

  async function createCalorie(b) {
    const mealName = String(b.meal_name || b.meal || b.title || '').trim();
    if (!mealName) throw err(400, 'meal_name required');
    const payload = {
      log_date: normDate(b.log_date || b.date) || today(),
      meal_name: mealName,
      calories: Math.max(0, Number(b.calories) || 0),
      protein_g: Math.max(0, Number(b.protein_g ?? b.protein) || 0),
      carbs_g: Math.max(0, Number(b.carbs_g ?? b.carbs) || 0),
      fat_g: Math.max(0, Number(b.fat_g ?? b.fat) || 0),
      notes: String(b.notes || '')
    };
    const rows = await T.calories.insert([payload]);
    return mapCalorie(rows[0]);
  }

  async function updateCalorie(id, b) {
    const cur = await T.calories.get(id);
    if (!cur) throw err(404, 'calorie log not found');
    const patch = {};
    if (b.log_date !== undefined || b.date !== undefined) patch.log_date = normDate(b.log_date || b.date) || today();
    if (b.meal_name !== undefined || b.meal !== undefined) {
      const name = String(b.meal_name ?? b.meal).trim();
      if (!name) throw err(400, 'meal_name cannot be empty');
      patch.meal_name = name;
    }
    if (b.calories !== undefined) patch.calories = Math.max(0, Number(b.calories) || 0);
    if (b.protein_g !== undefined || b.protein !== undefined) patch.protein_g = Math.max(0, Number(b.protein_g ?? b.protein) || 0);
    if (b.carbs_g !== undefined || b.carbs !== undefined) patch.carbs_g = Math.max(0, Number(b.carbs_g ?? b.carbs) || 0);
    if (b.fat_g !== undefined || b.fat !== undefined) patch.fat_g = Math.max(0, Number(b.fat_g ?? b.fat) || 0);
    if (b.notes !== undefined) patch.notes = String(b.notes);
    const updated = await T.calories.patch(id, patch);
    return mapCalorie((updated && updated[0]) || { ...cur, ...patch });
  }

  async function deleteCalorie(id) {
    await T.calories.remove(id);
    return { ok: true };
  }

  // ---- meal presets ----
  function mapPreset(r) {
    return {
      id: r.id,
      name: r.name || '',
      calories: Number(r.calories) || 0,
      protein_g: Number(r.protein_g) || 0,
      carbs_g: Number(r.carbs_g) || 0,
      fat_g: Number(r.fat_g) || 0,
      created_at: r.created_at
    };
  }

  async function listMealPresets() {
    const rows = await T.presets.list({ order: [['name', 'asc']] });
    return (rows || []).map(mapPreset);
  }

  async function createMealPreset(b) {
    const name = String(b.name || b.meal_name || '').trim();
    if (!name) throw err(400, 'name required');
    const payload = {
      name,
      calories: Math.max(0, Number(b.calories) || 0),
      protein_g: Math.max(0, Number(b.protein_g ?? b.protein) || 0),
      carbs_g: Math.max(0, Number(b.carbs_g ?? b.carbs) || 0),
      fat_g: Math.max(0, Number(b.fat_g ?? b.fat) || 0)
    };
    const rows = await T.presets.upsert([payload], 'name');
    return mapPreset(rows[0]);
  }

  async function updateMealPreset(id, b) {
    const patch = {};
    if (b.name !== undefined) patch.name = String(b.name).trim();
    if (b.calories !== undefined) patch.calories = Math.max(0, Number(b.calories) || 0);
    if (b.protein_g !== undefined) patch.protein_g = Math.max(0, Number(b.protein_g) || 0);
    if (b.carbs_g !== undefined) patch.carbs_g = Math.max(0, Number(b.carbs_g) || 0);
    if (b.fat_g !== undefined) patch.fat_g = Math.max(0, Number(b.fat_g) || 0);
    const updated = await T.presets.patch(id, patch);
    if (!updated || !updated[0]) throw err(404, 'meal preset not found');
    return mapPreset(updated[0]);
  }

  async function deleteMealPreset(id) {
    await T.presets.remove(id);
    return { ok: true };
  }

  // ---- workouts ----
  function mapWorkout(r) {
    return {
      id: r.id,
      log_date: String(r.log_date || today()).slice(0, 10),
      exercise: r.exercise || '',
      sets: Number(r.sets) || 0,
      reps: Number(r.reps) || 0,
      weight_kg: Number(r.weight_kg) || 0,
      notes: r.notes || '',
      created_at: r.created_at
    };
  }

  async function listWorkouts(q = {}) {
    const eq = {};
    const d = q.date || q.log_date;
    if (d) eq.log_date = normDate(d);
    const rows = await T.workouts.list({ eq, order: [['log_date', 'desc'], ['created_at', 'desc']], limit: Math.min(500, +q.limit || 200) });
    return (rows || []).map(mapWorkout);
  }

  async function createWorkout(b) {
    const exercise = String(b.exercise || b.name || b.title || '').trim();
    if (!exercise) throw err(400, 'exercise required');
    const payload = {
      log_date: normDate(b.log_date || b.date) || today(),
      exercise,
      sets: Math.max(1, Math.round(Number(b.sets) || 3)),
      reps: Math.max(1, Math.round(Number(b.reps) || 10)),
      weight_kg: Math.max(0, Number(b.weight_kg ?? b.weight) || 0),
      notes: String(b.notes || '')
    };
    const rows = await T.workouts.insert([payload]);
    return mapWorkout(rows[0]);
  }

  async function createWorkoutsBulk(items) {
    if (!Array.isArray(items) || !items.length) throw err(400, 'workouts array required');
    const payloads = items.map(b => ({
      log_date: normDate(b.log_date || b.date) || today(),
      exercise: String(b.exercise || b.name || '').trim(),
      sets: Math.max(1, Math.round(Number(b.sets) || 3)),
      reps: Math.max(1, Math.round(Number(b.reps) || 10)),
      weight_kg: Math.max(0, Number(b.weight_kg ?? b.weight) || 0),
      notes: String(b.notes || '')
    })).filter(x => x.exercise);
    const rows = await T.workouts.insert(payloads);
    return { ok: true, created: (rows || []).map(mapWorkout) };
  }

  async function updateWorkout(id, b) {
    const cur = await T.workouts.get(id);
    if (!cur) throw err(404, 'workout log not found');
    const patch = {};
    if (b.log_date !== undefined || b.date !== undefined) patch.log_date = normDate(b.log_date || b.date) || today();
    if (b.exercise !== undefined || b.name !== undefined) {
      const ex = String(b.exercise ?? b.name).trim();
      if (!ex) throw err(400, 'exercise cannot be empty');
      patch.exercise = ex;
    }
    if (b.sets !== undefined) patch.sets = Math.max(1, Math.round(Number(b.sets) || 1));
    if (b.reps !== undefined) patch.reps = Math.max(1, Math.round(Number(b.reps) || 1));
    if (b.weight_kg !== undefined || b.weight !== undefined) patch.weight_kg = Math.max(0, Number(b.weight_kg ?? b.weight) || 0);
    if (b.notes !== undefined) patch.notes = String(b.notes);
    const updated = await T.workouts.patch(id, patch);
    return mapWorkout((updated && updated[0]) || { ...cur, ...patch });
  }

  async function deleteWorkout(id) {
    await T.workouts.remove(id);
    return { ok: true };
  }

  // ---- workout templates ----
  const DEFAULT_TEMPLATES = [
    { name: 'Push', exercises: [
      { exercise: 'Incline Dumbbell Press', sets: 4, reps: 10, weight_kg: 25, notes: 'Controlled eccentric' },
      { exercise: 'Overhead Shoulder Press', sets: 3, reps: 10, weight_kg: 18, notes: '' },
      { exercise: 'Lateral Raises', sets: 4, reps: 15, weight_kg: 10, notes: '' },
      { exercise: 'Triceps Rope Pushdown', sets: 3, reps: 12, weight_kg: 25, notes: '' }] },
    { name: 'Pull', exercises: [
      { exercise: 'Lat Pulldown', sets: 4, reps: 10, weight_kg: 55, notes: '' },
      { exercise: 'Seated Cable Row', sets: 4, reps: 10, weight_kg: 50, notes: '' },
      { exercise: 'Face Pulls', sets: 3, reps: 15, weight_kg: 20, notes: '' },
      { exercise: 'Incline Dumbbell Curl', sets: 3, reps: 12, weight_kg: 12, notes: '' }] },
    { name: 'Legs', exercises: [
      { exercise: 'Barbell Back Squat', sets: 4, reps: 8, weight_kg: 80, notes: '' },
      { exercise: 'Romanian Deadlift', sets: 3, reps: 10, weight_kg: 60, notes: '' },
      { exercise: 'Leg Press', sets: 3, reps: 12, weight_kg: 120, notes: '' },
      { exercise: 'Standing Calf Raises', sets: 4, reps: 15, weight_kg: 40, notes: '' }] }
  ];

  function mapTemplate(r) {
    return {
      id: r.id,
      name: r.name || '',
      exercises: Array.isArray(r.exercises) ? r.exercises : [],
      created_at: r.created_at
    };
  }

  async function listWorkoutTemplates() {
    let rows = await T.templates.list({ order: [['name', 'asc']] });
    if (!rows.length && sqlMissing.has('workout_templates')) {
      const seeded = await kvRead('__seeded_templates');
      if (!seeded.length) {
        await T.templates.insert(DEFAULT_TEMPLATES);
        await kvWrite('__seeded_templates', [1]);
        rows = await T.templates.list({ order: [['name', 'asc']] });
      }
    }
    return (rows || []).map(mapTemplate);
  }

  async function createWorkoutTemplate(b) {
    const name = String(b.name || '').trim();
    if (!name) throw err(400, 'name required');
    const exercises = Array.isArray(b.exercises) ? b.exercises : [];
    const rows = await T.templates.upsert([{ name, exercises }], 'name');
    return mapTemplate(rows[0]);
  }

  async function updateWorkoutTemplate(id, b) {
    const patch = {};
    if (b.name !== undefined) patch.name = String(b.name).trim();
    if (b.exercises !== undefined) patch.exercises = Array.isArray(b.exercises) ? b.exercises : [];
    const updated = await T.templates.patch(id, patch);
    if (!updated || !updated[0]) throw err(404, 'workout template not found');
    return mapTemplate(updated[0]);
  }

  async function deleteWorkoutTemplate(id) {
    await T.templates.remove(id);
    return { ok: true };
  }

  // ---- bodyweight logs ----
  function mapBodyweight(r) {
    return {
      id: r.id,
      log_date: String(r.log_date || today()).slice(0, 10),
      weight_kg: Number(r.weight_kg) || 0,
      notes: r.notes || '',
      created_at: r.created_at
    };
  }

  async function listBodyweight(q = {}) {
    const rows = await T.bodyweight.list({ order: [['log_date', 'desc'], ['created_at', 'desc']], limit: Math.min(365, +q.limit || 90) });
    return (rows || []).map(mapBodyweight);
  }

  async function createBodyweight(b) {
    const w = Number(b.weight_kg ?? b.weight);
    if (!w || !isFinite(w) || w <= 0) throw err(400, 'weight_kg must be a positive number');
    const payload = {
      log_date: normDate(b.log_date || b.date) || today(),
      weight_kg: w,
      notes: String(b.notes || '')
    };
    const rows = await T.bodyweight.insert([payload]);
    return mapBodyweight(rows[0]);
  }

  async function updateBodyweight(id, b) {
    const patch = {};
    if (b.log_date !== undefined || b.date !== undefined) patch.log_date = normDate(b.log_date || b.date) || today();
    if (b.weight_kg !== undefined || b.weight !== undefined) {
      const w = Number(b.weight_kg ?? b.weight);
      if (!w || !isFinite(w) || w <= 0) throw err(400, 'weight_kg must be positive');
      patch.weight_kg = w;
    }
    if (b.notes !== undefined) patch.notes = String(b.notes);
    const updated = await T.bodyweight.patch(id, patch);
    if (!updated || !updated[0]) throw err(404, 'bodyweight log not found');
    return mapBodyweight(updated[0]);
  }

  async function deleteBodyweight(id) {
    await T.bodyweight.remove(id);
    return { ok: true };
  }

  // ---- exam / deadline countdowns ----
  function mapCountdown(r) {
    const target = String(r.target_date || today()).slice(0, 10);
    const t0 = new Date(today() + 'T00:00:00');
    const t1 = new Date(target + 'T00:00:00');
    const days_left = Math.round((t1 - t0) / 86400000);
    return {
      id: r.id,
      title: r.title || '',
      target_date: target,
      category: r.category || 'Exam',
      color: r.color || '#FB923C',
      days_left,
      created_at: r.created_at
    };
  }

  async function listCountdowns() {
    const rows = await T.countdowns.list({ order: [['target_date', 'asc']] });
    return (rows || []).map(mapCountdown);
  }

  async function createCountdown(b) {
    const title = String(b.title || '').trim();
    const target = normDate(b.target_date || b.date);
    if (!title || !target) throw err(400, 'title and target_date (YYYY-MM-DD) required');
    const payload = {
      title,
      target_date: target,
      category: String(b.category || 'Exam').trim(),
      color: String(b.color || '#FB923C').trim()
    };
    const rows = await T.countdowns.insert([payload]);
    return mapCountdown(rows[0]);
  }

  async function updateCountdown(id, b) {
    const patch = {};
    if (b.title !== undefined) patch.title = String(b.title).trim();
    if (b.target_date !== undefined || b.date !== undefined) patch.target_date = normDate(b.target_date || b.date);
    if (b.category !== undefined) patch.category = String(b.category).trim();
    if (b.color !== undefined) patch.color = String(b.color).trim();
    const updated = await T.countdowns.patch(id, patch);
    if (!updated || !updated[0]) throw err(404, 'countdown not found');
    return mapCountdown(updated[0]);
  }

  async function deleteCountdown(id) {
    await T.countdowns.remove(id);
    return { ok: true };
  }

  // ---- focus sessions (logged Pomodoro study hours) ----
  function mapFocusSession(r) {
    return {
      id: r.id,
      log_date: String(r.log_date || today()).slice(0, 10),
      duration_min: Number(r.duration_min) || 25,
      label: r.label || 'Study Block',
      completed_at: r.completed_at
    };
  }

  async function listFocusSessions(q = {}) {
    const eq = {};
    const d = q.date || q.log_date;
    if (d) eq.log_date = normDate(d);
    const rows = await T.focus.list({ eq, order: [['completed_at', 'desc']], limit: Math.min(500, +q.limit || 100) });
    return (rows || []).map(mapFocusSession);
  }

  async function createFocusSession(b) {
    const dur = Math.max(1, Math.round(Number(b.duration_min ?? b.duration) || 25));
    const payload = {
      log_date: normDate(b.log_date || b.date) || today(),
      duration_min: dur,
      label: String(b.label || 'Study Block').trim(),
      completed_at: new Date().toISOString()
    };
    const rows = await T.focus.insert([payload]);
    return mapFocusSession(rows[0]);
  }

  async function deleteFocusSession(id) {
    await T.focus.remove(id);
    return { ok: true };
  }

  async function focusStats() {
    const t = today();
    const weekStart = addDays(t, -6);
    const rows = await T.focus.list({ gte: { log_date: weekStart }, order: [['completed_at', 'desc']] });
    const list = (rows || []).map(mapFocusSession);
    let today_min = 0, week_min = 0;
    for (const s of list) {
      week_min += s.duration_min;
      if (s.log_date === t) today_min += s.duration_min;
    }
    return { today_min, week_min, sessions: list, schemaPending: sqlMissing.has('focus_sessions') };
  }

  async function fitnessSummary(date) {
    const d = normDate(date) || today();
    const s = await getSettingsRaw();
    const [meals, allWorkouts, presets, templates, bodyweight] = await Promise.all([
      listCalories({ date: d }),
      listWorkouts({ limit: 100 }),
      listMealPresets(),
      listWorkoutTemplates(),
      listBodyweight({ limit: 60 })
    ]);
    const todayWorkouts = allWorkouts.filter(w => w.log_date === d);
    const totals = meals.reduce((acc, m) => {
      acc.calories += m.calories;
      acc.protein_g += m.protein_g;
      acc.carbs_g += m.carbs_g;
      acc.fat_g += m.fat_g;
      return acc;
    }, { calories: 0, protein_g: 0, carbs_g: 0, fat_g: 0 });
    return {
      date: d,
      ...totals,
      calorie_target: +(s.daily_calorie_target || 2400),
      protein_target: +(s.daily_protein_target || 160),
      meals,
      today_workouts: todayWorkouts,
      recent_workouts: allWorkouts.slice(0, 12),
      all_workouts: allWorkouts,
      presets,
      templates,
      bodyweight,
      schemaPending: false,
      sqlUpgradeAvailable: sqlMissing.size > 0
    };
  }

  // ---- food database (built-in catalog + custom foods + optional OpenFoodFacts) ----
  let _catalog = null;
  function loadCatalog() {
    if (_catalog) return _catalog;
    try { _catalog = require('./public/foods-catalog.js'); } catch { _catalog = []; }
    return _catalog;
  }
  const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  function mapFood(r, extra = {}) {
    return {
      id: r.id,
      name: r.name || '',
      category: r.category || 'General',
      serving_label: r.serving_label || '100g',
      serving_grams: Number(r.serving_grams) || 100,
      calories: Number(r.calories) || 0,
      protein_g: Number(r.protein_g) || 0,
      carbs_g: Number(r.carbs_g) || 0,
      fat_g: Number(r.fat_g) || 0,
      ...extra
    };
  }

  async function listFoods(q = {}) {
    const term = String(q.q || '').trim().toLowerCase();
    const category = String(q.category || '').trim().toLowerCase();
    const tokens = term.split(/\s+/).filter(Boolean);
    const matches = f => {
      if (category && String(f.category).toLowerCase() !== category) return false;
      const hay = `${f.name} ${f.category}`.toLowerCase();
      return tokens.every(t => hay.includes(t));
    };
    const custom = (await T.foods.list({ order: [['name', 'asc']] }).catch(() => [])).map(r => mapFood(r, { is_custom: true }));
    const builtin = loadCatalog().map(r => mapFood({ ...r, id: 'cat_' + slug(r.name) }, { is_custom: false }));
    let out = [...custom, ...builtin].filter(matches);
    const online = q.online === '1' || q.online === 'true' || q.online === true;
    if (online && term.length >= 2) {
      try {
        const res = await fetch(`https://world.openfoodfacts.org/cgi/search.pl?search_terms=${enc(term)}&search_simple=1&action=process&json=1&page_size=8`, { signal: AbortSignal.timeout(5000) });
        const j = await res.json();
        for (const p of (j.products || [])) {
          const n = p.nutriments || {};
          const kcal = Number(n['energy-kcal_100g']);
          if (!p.product_name || !isFinite(kcal)) continue;
          out.push(mapFood({
            id: 'off_' + (p.code || slug(p.product_name)),
            name: p.brands ? `${p.product_name} (${String(p.brands).split(',')[0]})` : p.product_name,
            category: 'Online (OpenFoodFacts)',
            serving_label: '100g', serving_grams: 100,
            calories: kcal,
            protein_g: Number(n.proteins_100g) || 0,
            carbs_g: Number(n.carbohydrates_100g) || 0,
            fat_g: Number(n.fat_100g) || 0
          }, { is_custom: false, is_online: true }));
        }
      } catch { /* online lookup is best-effort */ }
    }
    return out.slice(0, 200);
  }

  async function createFood(b) {
    const name = String(b.name || '').trim();
    if (!name) throw err(400, 'name required');
    const payload = {
      name,
      category: String(b.category || 'Custom').trim(),
      serving_label: String(b.serving_label || '1 serving').trim(),
      serving_grams: Math.max(1, Number(b.serving_grams) || 100),
      calories: Math.max(0, Number(b.calories) || 0),
      protein_g: Math.max(0, Number(b.protein_g ?? b.protein) || 0),
      carbs_g: Math.max(0, Number(b.carbs_g ?? b.carbs) || 0),
      fat_g: Math.max(0, Number(b.fat_g ?? b.fat) || 0)
    };
    const rows = await T.foods.upsert([payload], 'name');
    return mapFood(rows[0], { is_custom: true });
  }

  async function deleteFood(id) {
    if (/^(cat_|off_)/.test(String(id))) throw err(400, 'built-in and online foods cannot be deleted');
    await T.foods.remove(id);
    return { ok: true };
  }

  // ---- Apple Music / device media "Now Playing" ----
  const artCache = new Map();
  const toBool = v => v === true || v === 1 || /^(1|true|yes|playing)$/i.test(String(v ?? ''));
  const emptyTrack = () => ({ title: '', artist: '', album: '', artwork_url: '', apple_music_url: '', is_playing: false, duration_sec: 0, position_sec: 0, source: '', updated_at: null, controllable: false, idle: true });

  async function enrichAppleMusic(track) {
    if (!track || !track.title) return track;
    if (track.artwork_url && track.apple_music_url) return track;
    const key = `${track.title}|${track.artist || ''}`.toLowerCase();
    let meta = artCache.get(key);
    if (meta === undefined) {
      try {
        const q1 = `${track.artist ? track.artist + ' ' : ''}${track.title}`.trim();
        let res = await fetch(`https://itunes.apple.com/search?term=${enc(q1)}&media=music&limit=5`, { signal: AbortSignal.timeout(4000) });
        let j = await res.json();
        let list = (j.results || []).filter(r => r.artworkUrl100);
        if (!list.length && track.artist) {
          res = await fetch(`https://itunes.apple.com/search?term=${enc(track.title)}&media=music&limit=5`, { signal: AbortSignal.timeout(4000) });
          j = await res.json();
          list = (j.results || []).filter(r => r.artworkUrl100);
        }
        const al = String(track.artist || '').toLowerCase();
        const it = (al && list.find(r => String(r.artistName || '').toLowerCase().includes(al))) || list[0];
        meta = it ? {
          artwork_url: String(it.artworkUrl100 || '').replace('100x100bb', '600x600bb'),
          apple_music_url: it.trackViewUrl || it.collectionViewUrl || '',
          album: it.collectionName || '',
          duration_sec: Math.round((it.trackTimeMillis || 0) / 1000)
        } : null;
        if (artCache.size > 200) artCache.clear();
        artCache.set(key, meta);
      } catch { meta = null; }
    }
    if (!meta) return track;
    return {
      ...track,
      artwork_url: track.artwork_url || meta.artwork_url,
      apple_music_url: track.apple_music_url || meta.apple_music_url,
      album: track.album || meta.album,
      duration_sec: track.duration_sec || meta.duration_sec
    };
  }

  function withLive(t) {
    if (!t || !t.title) return emptyTrack();
    const ageSec = t.updated_at ? Math.max(0, (Date.now() - Date.parse(t.updated_at)) / 1000) : 0;
    const limit = Math.max((t.duration_sec || 0) + 60, 600);
    const playing = Boolean(t.is_playing) && ageSec <= limit;
    let pos = Number(t.position_sec) || 0;
    if (playing) pos += ageSec;
    if (t.duration_sec) pos = Math.min(pos, t.duration_sec);
    return { ...emptyTrack(), ...t, is_playing: playing, position_sec: Math.round(pos), idle: false };
  }

  async function readStoredTrack() {
    const rows = await sb('GET', 'settings', { query: 'select=value&key=eq.media_now_playing&limit=1' });
    if (!rows || !rows[0] || !rows[0].value) return null;
    try { return JSON.parse(rows[0].value); } catch { return null; }
  }

  // Accepts numeric seconds ("95", 95.4) or "m:ss" / "h:mm:ss" strings from iOS Shortcuts
  function parseSec(v) {
    if (v === undefined || v === null || v === '') return null;
    if (typeof v === 'number') return Number.isFinite(v) ? Math.max(0, v) : null;
    const s = String(v).trim();
    if (!s) return null;
    if (/^\d+(?:\.\d+)?$/.test(s)) return Math.max(0, Number(s));
    if (/^\d{1,2}:\d{2}(?::\d{2})?$/.test(s)) {
      const parts = s.split(':').map(Number);
      return parts.length === 3 ? parts[0] * 3600 + parts[1] * 60 + parts[2] : parts[0] * 60 + parts[1];
    }
    return null;
  }

  async function updateNowPlaying(b = {}) {
    const prev = await readStoredTrack();
    const now = new Date().toISOString();
    const rawTitle = String(b.title ?? b.song ?? b.track ?? '').trim();
    const rawArtist = String(b.artist ?? '').trim();
    const posInput = parseSec(b.position_sec ?? b.position ?? b.elapsed ?? b.elapsed_sec ?? b.current_time);
    const durInput = parseSec(b.duration_sec ?? b.duration);
    const urlInput = String(b.apple_music_url ?? b.url ?? '').trim();
    const artInput = String(b.artwork_url ?? b.artwork ?? '').trim();
    const albumInput = String(b.album ?? '').trim();
    const hasPlayFlag = (b.is_playing ?? b.playing) !== undefined;

    if (toBool(b.stopped) || (!rawTitle && !prev?.title)) {
      const livePrev = prev ? withLive(prev) : null;
      const t = {
        ...(prev || {}),
        is_playing: false,
        position_sec: posInput !== null ? posInput : (livePrev ? livePrev.position_sec : 0),
        updated_at: now
      };
      if (prev) await setSetting('media_now_playing', JSON.stringify(t));
      return withLive(t);
    }

    const sameTrack = Boolean(
      prev && prev.title && (
        !rawTitle || (
          prev.title.toLowerCase() === rawTitle.toLowerCase() &&
          (!rawArtist || !prev.artist || prev.artist.toLowerCase() === rawArtist.toLowerCase())
        )
      )
    );

    if (sameTrack) {
      const livePrev = withLive(prev);
      let t = {
        ...prev,
        title: rawTitle || prev.title,
        artist: rawArtist || prev.artist || '',
        album: albumInput || prev.album || '',
        artwork_url: artInput || prev.artwork_url || '',
        apple_music_url: urlInput || prev.apple_music_url || '',
        is_playing: hasPlayFlag ? toBool(b.is_playing ?? b.playing) : livePrev.is_playing,
        duration_sec: durInput !== null ? durInput : (prev.duration_sec || 0),
        position_sec: posInput !== null ? posInput : livePrev.position_sec,
        source: String(b.source || prev.source || 'Apple Music').trim(),
        started_at: prev.started_at || prev.updated_at || now,
        updated_at: now
      };
      t = await enrichAppleMusic(t);
      await setSetting('media_now_playing', JSON.stringify(t));
      return withLive(t);
    }

    let t = {
      title: rawTitle,
      artist: rawArtist,
      album: albumInput,
      artwork_url: artInput,
      apple_music_url: urlInput,
      is_playing: hasPlayFlag ? toBool(b.is_playing ?? b.playing) : true,
      duration_sec: durInput !== null ? durInput : 0,
      position_sec: posInput !== null ? posInput : 0,
      source: String(b.source || 'Apple Music').trim(),
      started_at: now,
      updated_at: now
    };
    t = await enrichAppleMusic(t);
    await setSetting('media_now_playing', JSON.stringify(t));
    return withLive(t);
  }

  async function fetchListenBrainz(user) {
    try {
      const res = await fetch(`https://api.listenbrainz.org/1/user/${enc(user)}/playing-now`, { signal: AbortSignal.timeout(3500) });
      const j = await res.json();
      const l = j.payload && j.payload.listens && j.payload.listens[0];
      if (l && l.track_metadata) {
        const m = l.track_metadata, info = m.additional_info || {};
        return { title: m.track_name || '', artist: m.artist_name || '', album: m.release_name || '', is_playing: true,
          duration_sec: Math.round((info.duration_ms || (info.duration ? info.duration * 1000 : 0)) / 1000),
          source: 'ListenBrainz', updated_at: new Date().toISOString() };
      }
      // Fallback to most recent scrobble (ListenBrainz Spotify/Apple Music imports often land in /listens rather than /playing-now)
      const r2 = await fetch(`https://api.listenbrainz.org/1/user/${enc(user)}/listens?count=1`, { signal: AbortSignal.timeout(3500) });
      const j2 = await r2.json();
      const l2 = j2.payload && j2.payload.listens && j2.payload.listens[0];
      if (l2 && l2.track_metadata) {
        const m = l2.track_metadata, info = m.additional_info || {};
        const dur = Math.round((info.duration_ms || (info.duration ? info.duration * 1000 : 0)) / 1000);
        const listenedAtMs = (l2.listened_at || 0) * 1000;
        const recent = listenedAtMs > 0 && (Date.now() - listenedAtMs) < 10 * 60 * 1000;
        if (recent) {
          return { title: m.track_name || '', artist: m.artist_name || '', album: m.release_name || '', is_playing: false,
            duration_sec: dur, source: 'ListenBrainz', updated_at: new Date(listenedAtMs).toISOString() };
        }
      }
    } catch { /* ignore */ }
    return null;
  }

  async function fetchLastFm(user, key) {
    try {
      const res = await fetch(`https://ws.audioscrobbler.com/2.0/?method=user.getrecenttracks&user=${enc(user)}&api_key=${enc(key)}&format=json&limit=1`, { signal: AbortSignal.timeout(3500) });
      const j = await res.json();
      const tr = j.recenttracks && j.recenttracks.track && (Array.isArray(j.recenttracks.track) ? j.recenttracks.track[0] : j.recenttracks.track);
      if (tr && tr['@attr'] && tr['@attr'].nowplaying === 'true') {
        return { title: tr.name || '', artist: (tr.artist && (tr.artist['#text'] || tr.artist.name)) || '', album: (tr.album && tr.album['#text']) || '',
          is_playing: true, source: 'Last.fm', updated_at: new Date().toISOString() };
      }
    } catch { /* ignore */ }
    return null;
  }

  // ---- Spotify Web API OAuth 2.0, Now Playing & Playback Controls ----
  async function getSpotifyConfig() {
    const e = getEnv();
    const s = await getSettingsRaw();
    return {
      clientId: String(e.SPOTIFY_CLIENT_ID || s.spotify_client_id || '').trim(),
      clientSecret: String(e.SPOTIFY_CLIENT_SECRET || s.spotify_client_secret || '').trim()
    };
  }

  async function saveSpotifyTokens({ access_token, refresh_token, expires_in, user }) {
    const rows = [];
    if (refresh_token) rows.push({ key: 'spotify_oauth_refresh_token', value: refresh_token });
    if (access_token) {
      rows.push({ key: 'spotify_oauth_access_token', value: access_token });
      rows.push({ key: 'spotify_oauth_expires_at', value: String(Date.now() + Math.max(60, Number(expires_in) || 3500) * 1000) });
    }
    if (user) rows.push({ key: 'spotify_oauth_user', value: String(user) });
    if (rows.length) {
      await sb('POST', 'settings', { query: 'on_conflict=key', body: rows, prefer: 'resolution=merge-duplicates,return=minimal' });
    }
  }

  async function disconnectSpotify() {
    await sb('DELETE', 'settings', { query: 'key=like.spotify_oauth_*' });
    return { ok: true };
  }

  async function spotifyTokenRequest(params) {
    const { clientId, clientSecret } = await getSpotifyConfig();
    if (!clientId || !clientSecret) throw err(400, 'Spotify Client ID and Client Secret are not configured');
    const auth = btoa(`${clientId}:${clientSecret}`);
    const res = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params),
      signal: AbortSignal.timeout(8000)
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw err(502, `Spotify token error: ${j.error_description || j.error || res.status}`);
    return j;
  }

  async function connectSpotifyWithCode(code, redirectUri) {
    const tok = await spotifyTokenRequest({ code, redirect_uri: redirectUri, grant_type: 'authorization_code' });
    let user = '';
    try {
      const me = await fetch('https://api.spotify.com/v1/me', {
        headers: { Authorization: `Bearer ${tok.access_token}` },
        signal: AbortSignal.timeout(5000)
      });
      const u = await me.json().catch(() => ({}));
      user = u.display_name || u.email || u.id || '';
    } catch { /* optional */ }
    await saveSpotifyTokens({ access_token: tok.access_token, refresh_token: tok.refresh_token, expires_in: tok.expires_in, user });
    return { ok: true, user };
  }

  async function getValidSpotifyToken(forceRefresh = false) {
    const s = await getSettingsRaw();
    if (!s.spotify_oauth_refresh_token) return null;
    if (!forceRefresh && s.spotify_oauth_access_token && Number(s.spotify_oauth_expires_at || 0) > Date.now() + 60000) {
      return s.spotify_oauth_access_token;
    }
    const tok = await spotifyTokenRequest({ refresh_token: s.spotify_oauth_refresh_token, grant_type: 'refresh_token' });
    await saveSpotifyTokens({ access_token: tok.access_token, refresh_token: tok.refresh_token, expires_in: tok.expires_in });
    return tok.access_token;
  }

  async function fetchSpotifyNowPlaying() {
    const tok = await getValidSpotifyToken(false).catch(() => null);
    if (!tok) return null;
    try {
      let res = await fetch('https://api.spotify.com/v1/me/player/currently-playing', {
        headers: { Authorization: `Bearer ${tok}` },
        signal: AbortSignal.timeout(4000)
      });
      if (res.status === 401) {
        const fresh = await getValidSpotifyToken(true).catch(() => null);
        if (!fresh) return null;
        res = await fetch('https://api.spotify.com/v1/me/player/currently-playing', {
          headers: { Authorization: `Bearer ${fresh}` },
          signal: AbortSignal.timeout(4000)
        });
      }
      if (res.status === 204) return null;
      if (res.status === 403) {
        const txt = await res.text().catch(() => '');
        const msg = /premium/i.test(txt) ? 'Spotify Web API requires Spotify Premium (HTTP 403)' : 'Spotify Web API access denied (HTTP 403)';
        await setSetting('spotify_oauth_last_error', msg).catch(() => {});
        return null;
      }
      if (!res.ok) return null;
      await setSetting('spotify_oauth_last_error', '').catch(() => {});
      const j = await res.json().catch(() => null);
      if (!j || !j.item) return null;
      const it = j.item;
      return {
        title: it.name || '',
        artist: Array.isArray(it.artists) ? it.artists.map(a => a.name).join(', ') : '',
        album: (it.album && it.album.name) || '',
        artwork_url: (it.album && it.album.images && it.album.images[0] && it.album.images[0].url) || '',
        spotify_url: (it.external_urls && it.external_urls.spotify) || '',
        apple_music_url: '',
        is_playing: Boolean(j.is_playing),
        duration_sec: Math.round((it.duration_ms || 0) / 1000),
        position_sec: Math.round((j.progress_ms || 0) / 1000),
        source: 'Spotify',
        controllable: true,
        updated_at: new Date().toISOString()
      };
    } catch {
      return null;
    }
  }

  async function controlSpotify(action) {
    const tok = await getValidSpotifyToken(false);
    if (!tok) return false;
    let method = 'POST', url = '';
    if (action === 'next') url = 'https://api.spotify.com/v1/me/player/next';
    else if (action === 'prev') url = 'https://api.spotify.com/v1/me/player/previous';
    else if (action === 'play_pause') {
      const cur = await fetchSpotifyNowPlaying();
      method = 'PUT';
      url = cur && cur.is_playing ? 'https://api.spotify.com/v1/me/player/pause' : 'https://api.spotify.com/v1/me/player/play';
    } else {
      throw err(400, 'action must be play_pause|next|prev');
    }
    const res = await fetch(url, { method, headers: { Authorization: `Bearer ${tok}` }, signal: AbortSignal.timeout(5000) });
    if (res.status === 403) throw err(403, 'Spotify playback controls require Spotify Premium');
    if (res.status === 404) throw err(404, 'No active Spotify device found — start playing on a device first');
    return true;
  }

  async function getNowPlaying({ localMedia = null, quick = false } = {}) {
    if (!quick) {
      const sp = await fetchSpotifyNowPlaying();
      if (sp && sp.title && sp.is_playing) return withLive(sp);
    }
    if (localMedia && localMedia.title) {
      const t = await enrichAppleMusic({ ...localMedia, updated_at: new Date().toISOString(), controllable: true });
      if (t.is_playing) return withLive(t);
    }
    if (!quick) {
      const s = await getSettingsRaw();
      const [lb, lf] = await Promise.all([
        s.listenbrainz_user ? fetchListenBrainz(s.listenbrainz_user) : null,
        (s.lastfm_user && s.lastfm_api_key) ? fetchLastFm(s.lastfm_user, s.lastfm_api_key) : null
      ]);
      const live = lb || lf;
      if (live && live.title) return withLive(await enrichAppleMusic(live));
    }
    const stored = withLive(await readStoredTrack());
    if (!stored.idle) return stored;
    if (!quick) {
      const spPaused = await fetchSpotifyNowPlaying();
      if (spPaused && spPaused.title) return withLive(spPaused);
    }
    if (localMedia && localMedia.title) return withLive(await enrichAppleMusic({ ...localMedia, updated_at: new Date().toISOString(), controllable: true }));
    return stored;
  }

  // ---- Supabase Google OAuth tokens (public.user_google_tokens + silent refresh) ----
  async function getGoogleOAuthConfig() {
    const e = getEnv();
    const s = await getSettingsRaw();
    return {
      clientId: String(e.GOOGLE_CLIENT_ID || s.google_client_id || '').trim(),
      clientSecret: String(e.GOOGLE_CLIENT_SECRET || s.google_client_secret || '').trim()
    };
  }

  async function claimOrVerifyWorkspaceOwner({ userId, email }) {
    const e = getEnv();
    const normEmail = String(email || '').trim().toLowerCase();
    const allowRaw = String(e.ALLOWED_EMAILS || '').trim();
    if (allowRaw) {
      const allowed = allowRaw.split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
      if (allowed.length && !allowed.includes(normEmail)) {
        throw err(403, 'Access denied — this Google account is not in ALLOWED_EMAILS for this workspace.');
      }
    }
    const s = await getSettingsRaw();
    if (!s.owner_user_id && !s.owner_email) {
      await sb('POST', 'settings', {
        query: 'on_conflict=key',
        body: [
          { key: 'owner_user_id', value: String(userId) },
          { key: 'owner_email', value: normEmail }
        ],
        prefer: 'resolution=merge-duplicates,return=minimal'
      });
      return true;
    }
    const matchesId = s.owner_user_id && String(s.owner_user_id) === String(userId);
    const matchesEmail = s.owner_email && String(s.owner_email).toLowerCase() === normEmail;
    if (!allowRaw && !matchesId && !matchesEmail) {
      throw err(403, 'Access denied — this private AION workspace belongs to another Google account.');
    }
    if (!s.owner_user_id && matchesEmail && userId) {
      await setSetting('owner_user_id', String(userId));
    }
    return true;
  }

  async function getUserGoogleTokens(userId = null) {
    let targetId = userId;
    if (!targetId) {
      const s = await getSettingsRaw();
      targetId = s.owner_user_id || null;
    }
    try {
      const query = targetId
        ? `select=*&user_id=eq.${enc(targetId)}&limit=1`
        : 'select=*&order=updated_at.desc&limit=1';
      const rows = await sb('GET', 'user_google_tokens', { query });
      return (rows && rows[0]) || null;
    } catch (e) {
      if (!isMissingTableErr(e)) throw e;
      sqlMissing.add('user_google_tokens');
      const rows = await kvRead('user_google_tokens');
      if (targetId) return rows.find(r => String(r.user_id) === String(targetId)) || null;
      return rows.sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')))[0] || null;
    }
  }

  async function saveUserGoogleTokens({ userId, email = '', accessToken = '', refreshToken = '', expiresIn = 3500, scopes = 'https://www.googleapis.com/auth/calendar https://www.googleapis.com/auth/tasks' }) {
    if (!userId) throw err(400, 'userId (auth.uid) is required');
    const existing = await getUserGoogleTokens(userId).catch(() => null);
    const now = new Date();
    const finalAccess = String(accessToken || '').trim() || (existing && existing.access_token) || '';
    // Never overwrite a valid stored refresh_token with empty/null on subsequent sessions
    const finalRefresh = String(refreshToken || '').trim() || (existing && existing.refresh_token) || '';
    const expiresAt = String(accessToken || '').trim()
      ? new Date(now.getTime() + Math.max(60, Number(expiresIn) || 3500) * 1000).toISOString()
      : ((existing && existing.expires_at) || null);
    const row = {
      user_id: String(userId),
      email: String(email || (existing && existing.email) || '').trim().toLowerCase(),
      access_token: finalAccess,
      refresh_token: finalRefresh,
      expires_at: expiresAt,
      scopes: String(scopes || (existing && existing.scopes) || 'https://www.googleapis.com/auth/calendar https://www.googleapis.com/auth/tasks'),
      updated_at: now.toISOString()
    };
    try {
      const saved = await sb('POST', 'user_google_tokens', {
        query: 'on_conflict=user_id',
        body: [row],
        prefer: 'resolution=merge-duplicates,return=representation'
      });
      return (saved && saved[0]) || row;
    } catch (e) {
      if (!isMissingTableErr(e)) throw e;
      sqlMissing.add('user_google_tokens');
      const cur = await kvRead('user_google_tokens');
      const idx = cur.findIndex(x => String(x.user_id) === String(userId));
      if (idx >= 0) cur[idx] = { ...cur[idx], ...row };
      else cur.push(row);
      await kvWrite('user_google_tokens', cur);
      return row;
    }
  }

  async function disconnectGoogleOAuth(userId = null) {
    const existing = await getUserGoogleTokens(userId).catch(() => null);
    const uid = userId || (existing && existing.user_id);
    if (!uid) return { ok: true };
    try {
      await sb('DELETE', 'user_google_tokens', { query: `user_id=eq.${enc(uid)}` });
    } catch (e) {
      if (!isMissingTableErr(e)) throw e;
      const cur = await kvRead('user_google_tokens');
      await kvWrite('user_google_tokens', cur.filter(x => String(x.user_id) !== String(uid)));
    }
    return { ok: true };
  }

  async function refreshGoogleAccessToken(refreshToken) {
    const { clientId, clientSecret } = await getGoogleOAuthConfig();
    if (!clientId || !clientSecret) {
      throw err(400, 'Google access token expired — add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (in Vercel env or Settings → Integrations) to enable automatic background token refresh.');
    }
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: 'refresh_token'
      }),
      signal: AbortSignal.timeout(8000)
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || !j.access_token) {
      throw err(res.status === 400 || res.status === 401 ? 401 : 502, `Google token refresh failed: ${j.error_description || j.error || res.status}`);
    }
    return j;
  }

  async function getValidGoogleAccessToken(userId = null, { forceRefresh = false } = {}) {
    const row = await getUserGoogleTokens(userId);
    if (!row || (!row.access_token && !row.refresh_token)) {
      throw err(400, 'Google Calendar & Tasks not connected yet — sign in with Google to grant access.');
    }
    const expMs = row.expires_at ? Date.parse(row.expires_at) : 0;
    const stillValid = !forceRefresh && row.access_token && expMs > Date.now() + 60000;
    if (stillValid) {
      return { accessToken: row.access_token, email: row.email || '', expiresAt: row.expires_at, refreshed: false };
    }
    if (!row.refresh_token) {
      if (!forceRefresh && row.access_token && !expMs) {
        return { accessToken: row.access_token, email: row.email || '', expiresAt: null, refreshed: false };
      }
      throw err(401, 'Google refresh token missing — click "Reconnect Google Permissions" in Settings.');
    }
    const tok = await refreshGoogleAccessToken(row.refresh_token);
    const updated = await saveUserGoogleTokens({
      userId: row.user_id,
      email: row.email,
      accessToken: tok.access_token,
      refreshToken: tok.refresh_token || row.refresh_token,
      expiresIn: tok.expires_in || 3600,
      scopes: tok.scope || row.scopes
    });
    return { accessToken: updated.access_token, email: updated.email || '', expiresAt: updated.expires_at, refreshed: true };
  }

  async function googleGet(url, token) {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) });
    const j = await res.json().catch(() => ({}));
    if (res.status === 401) throw err(401, 'Google access token unauthorized or expired');
    if (!res.ok) throw err(502, `Google API error: ${(j.error && (j.error.message || j.error)) || res.status}`);
    return j;
  }

  function formatEventInTz(dt, tz) {
    if (!dt) return { date: '', start: '' };
    // If Google returns an explicit local offset like 2026-12-24T14:30:00+02:00, slice directly
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(dt) && !dt.endsWith('Z')) {
      return { date: dt.slice(0, 10), start: dt.slice(11, 16) };
    }
    const d = new Date(dt);
    if (Number.isNaN(d.getTime())) return { date: dt.slice(0, 10), start: '' };
    try {
      const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
        timeZone: tz || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false
      }).formatToParts(d).map(p => [p.type, p.value]));
      const hh = parts.hour === '24' ? '00' : parts.hour;
      return { date: `${parts.year}-${parts.month}-${parts.day}`, start: `${hh}:${parts.minute}` };
    } catch {
      return { date: dt.slice(0, 10), start: dt.slice(11, 16) };
    }
  }

  async function fetchGoogleData(token) {
    const now = new Date();
    const max = new Date(now.getTime() + 7 * 86400000);
    const events = [], tasks = [];
    try {
      const cal = await googleGet(`https://www.googleapis.com/calendar/v3/calendars/primary/events?timeMin=${enc(new Date(now.getTime() - 12 * 3600000).toISOString())}&timeMax=${enc(max.toISOString())}&singleEvents=true&orderBy=startTime&maxResults=50`, token);
      const calTz = cal.timeZone || 'UTC';
      for (const ev of (cal.items || [])) {
        if (ev.status === 'cancelled') continue;
        const st = ev.start || {};
        if (st.dateTime) {
          const { date, start } = formatEventInTz(st.dateTime, st.timeZone || calTz);
          events.push({ id: ev.id, title: ev.summary || '(No title)', date, start });
        } else if (st.date) {
          events.push({ id: ev.id, title: ev.summary || '(No title)', date: st.date.slice(0, 10), start: '' });
        }
      }
    } catch (e) { if (e.status === 401 || !/403|404|disabled/i.test(e.message)) throw e; }
    try {
      const lists = await googleGet('https://tasks.googleapis.com/tasks/v1/users/@me/lists?maxResults=10', token);
      for (const l of (lists.items || [])) {
        const ts = await googleGet(`https://tasks.googleapis.com/tasks/v1/lists/${enc(l.id)}/tasks?showCompleted=false&maxResults=50`, token);
        for (const t of (ts.items || [])) {
          if (t.status === 'completed' || t.deleted) continue;
          tasks.push({ googleTaskId: t.id, title: t.title || '', listId: l.id, priority: 'medium', due: t.due ? String(t.due).slice(0, 10) : '' });
        }
      }
    } catch (e) { if (e.status === 401 || !/403|404|disabled/i.test(e.message)) throw e; }
    return { events, tasks };
  }

  // ---- full backup export ----
  async function exportAll() {
    const [
      settingsMap, tasks, transactions, habits, habitLogs,
      calories, workouts, mealPresets, workoutTemplates,
      bodyweight, countdowns, focusSessions, customFoods
    ] = await Promise.all([
      getSettingsRaw(),
      listTasks({}),
      listTransactions({ limit: 500 }),
      sb('GET', 'habits', { query: 'select=*&order=sort_order.asc,name.asc' }).catch(() => []),
      sb('GET', 'habit_logs', { query: 'select=*&order=log_date.desc' }).catch(() => []),
      listCalories({ limit: 500 }),
      listWorkouts({ limit: 500 }),
      listMealPresets(),
      listWorkoutTemplates(),
      listBodyweight({ limit: 365 }),
      listCountdowns(),
      listFocusSessions({ limit: 500 }),
      T.foods.list({ order: [['name', 'asc']] }).catch(() => [])
    ]);
    const safeSettings = publicSettings(settingsMap, null, getEnv());
    return {
      exported_at: new Date().toISOString(),
      app: 'AION',
      settings: safeSettings,
      food_items: customFoods,
      tasks,
      transactions,
      habits,
      habit_logs: habitLogs,
      calorie_logs: calories,
      workout_logs: workouts,
      meal_presets: mealPresets,
      workout_templates: workoutTemplates,
      bodyweight_logs: bodyweight,
      countdowns,
      focus_sessions: focusSessions
    };
  }

  async function getOverview({ localMedia = null, userId = null, date = null } = {}) {
    const t = normDate(date) || today();
    const [focus, schedule, finance, habits, s, tok, fitness, countdowns, focusSt, nowPlaying] = await Promise.all([
      focusQueue(),
      listTasks({ date: t }),
      financeSummary(),
      habitStats(),
      getSettingsRaw(),
      getUserGoogleTokens(userId).catch(() => null),
      fitnessSummary(t),
      listCountdowns(),
      focusStats(),
      getNowPlaying({ localMedia, quick: true }).catch(() => null)
    ]);
    return {
      today: t,
      focus,
      schedule,
      finance,
      habits,
      fitness,
      countdowns,
      focus_stats: focusSt,
      now_playing: nowPlaying,
      brief: parseBrief(s.daily_brief),
      settings: publicSettings(s, tok, getEnv()),
      categories: CATEGORIES,
      sqlUpgradeAvailable: sqlMissing.size > 0,
      schemaPending: false
    };
  }

  return {
    CATEGORIES, today, err,
    getSettings, updateSettings, updateBrief,
    listTasks, getTask, createTask, createTasksBulk, updateTask, deleteTask, focusQueue,
    syncGoogle,
    listTransactions, addTransaction, updateTransaction, deleteTransaction, financeSummary,
    habitStats, createHabit, updateHabit, checkinHabit, deleteHabit,
    listCalories, createCalorie, updateCalorie, deleteCalorie,
    listMealPresets, createMealPreset, updateMealPreset, deleteMealPreset,
    listWorkouts, createWorkout, createWorkoutsBulk, updateWorkout, deleteWorkout,
    listWorkoutTemplates, createWorkoutTemplate, updateWorkoutTemplate, deleteWorkoutTemplate,
    listBodyweight, createBodyweight, updateBodyweight, deleteBodyweight,
    listCountdowns, createCountdown, updateCountdown, deleteCountdown,
    listFocusSessions, createFocusSession, deleteFocusSession, focusStats,
    listFoods, createFood, deleteFood,
    getNowPlaying, updateNowPlaying,
    getSpotifyConfig, connectSpotifyWithCode, disconnectSpotify, controlSpotify,
    getGoogleOAuthConfig, claimOrVerifyWorkspaceOwner,
    getUserGoogleTokens, saveUserGoogleTokens, getValidGoogleAccessToken, disconnectGoogleOAuth,
    fitnessSummary, exportAll,
    getOverview
  };
}

const defaultDb = createDb(() => (typeof process !== 'undefined' && process.env) || {});
module.exports = Object.assign(defaultDb, { createDb });
