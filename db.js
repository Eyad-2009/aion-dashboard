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
  google_bridge_url: '',
  google_bridge_token: ''
};

const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => ymd(new Date());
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
  async function getSettings() {
    const rows = await sb('GET', 'settings', { query: 'select=key,value' });
    const map = { ...DEFAULTS };
    for (const r of (rows || [])) map[r.key] = r.value;
    map.savings_current = map.savings_starting ?? map.savings_current ?? '0';
    map.savings_starting = map.savings_current;
    return map;
  }

  async function updateSettings(b) {
    const allowed = [
      'savings_goal_name', 'savings_goal', 'monthly_budget', 'savings_current', 'savings_starting',
      'daily_calorie_target', 'daily_protein_target', 'daily_brief',
      'google_bridge_url', 'google_bridge_token', 'currency'
    ];
    const rows = [];
    for (const k of allowed) {
      if (b[k] !== undefined) {
        const dbKey = k === 'savings_current' ? 'savings_starting' : k;
        const val = typeof b[k] === 'object' && b[k] !== null ? JSON.stringify(b[k]) : String(b[k]);
        rows.push({ key: dbKey, value: val });
      }
    }
    if (rows.length) {
      const uniq = Object.values(Object.fromEntries(rows.map(r => [r.key, r])));
      await sb('POST', 'settings', { query: 'on_conflict=key', body: uniq, prefer: 'resolution=merge-duplicates,return=minimal' });
    }
    return getSettings();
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

  async function completeGoogleTask(t) {
    try {
      const s = await getSettings();
      if (!s.google_bridge_url || !t.google_task_id) return;
      await fetch(s.google_bridge_url, {
        method: 'POST',
        redirect: 'follow',
        signal: AbortSignal.timeout(4500),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: s.google_bridge_token || '',
          action: 'complete',
          listId: t.google_list_id || '',
          googleTaskId: t.google_task_id
        })
      });
    } catch (e) {
      console.error('Google Task complete sync failed:', e.message);
    }
  }

  async function updateTask(id, b) {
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
    if (!t.done && patch.completed === true && t.google_task_id) {
      await completeGoogleTask(t);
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

  // ---- Google Apps Script Sync ----
  async function syncGoogle() {
    const s = await getSettings();
    const baseUrl = (s.google_bridge_url || '').trim();
    const token = (s.google_bridge_token || '').trim();
    if (!baseUrl) throw err(400, 'google_bridge_url is not configured');
    let url;
    try {
      url = new URL(baseUrl);
      if (token) url.searchParams.set('token', token);
    } catch {
      throw err(400, 'Invalid google_bridge_url');
    }
    const resp = await fetch(url.toString(), { redirect: 'follow' });
    const text = await resp.text();
    if (!resp.ok) throw err(502, `Google Bridge HTTP ${resp.status}`);
    let data;
    try { data = JSON.parse(text); } catch { throw err(502, 'Google Bridge returned non-JSON response'); }
    if (data.error) throw err(502, `Google Bridge error: ${data.error}`);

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
    return { ok: true, syncedAt, eventsCount, tasksCount };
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
      getSettings(),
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

  // ---- safe table wrapper for optional/new tables ----
  async function safeQuery(fn, fallback = []) {
    try { return { data: await fn(), missing: false }; }
    catch (e) {
      if (isMissingTableErr(e)) return { data: fallback, missing: true };
      throw e;
    }
  }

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
    const params = ['select=*', 'order=log_date.desc,created_at.desc', `limit=${Math.min(500, +q.limit || 200)}`];
    const d = q.date || q.log_date;
    if (d) params.push(`log_date=eq.${enc(normDate(d))}`);
    const r = await safeQuery(() => sb('GET', 'calorie_logs', { query: params.join('&') }), []);
    return (r.data || []).map(mapCalorie);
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
    const rows = await sb('POST', 'calorie_logs', { body: payload, prefer: 'return=representation' });
    return mapCalorie(rows[0]);
  }

  async function updateCalorie(id, b) {
    const rows = await sb('GET', 'calorie_logs', { query: `select=*&id=eq.${enc(id)}&limit=1` });
    if (!rows || !rows[0]) throw err(404, 'calorie log not found');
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
    const updated = await sb('PATCH', 'calorie_logs', {
      query: `id=eq.${enc(id)}`,
      body: patch,
      prefer: 'return=representation'
    });
    return mapCalorie((updated && updated[0]) || { ...rows[0], ...patch });
  }

  async function deleteCalorie(id) {
    await sb('DELETE', 'calorie_logs', { query: `id=eq.${enc(id)}` });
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
    const r = await safeQuery(() => sb('GET', 'meal_presets', { query: 'select=*&order=name.asc' }), []);
    return (r.data || []).map(mapPreset);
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
    const rows = await sb('POST', 'meal_presets', { query: 'on_conflict=name', body: [payload], prefer: 'resolution=merge-duplicates,return=representation' });
    return mapPreset(rows[0]);
  }

  async function updateMealPreset(id, b) {
    const patch = {};
    if (b.name !== undefined) patch.name = String(b.name).trim();
    if (b.calories !== undefined) patch.calories = Math.max(0, Number(b.calories) || 0);
    if (b.protein_g !== undefined) patch.protein_g = Math.max(0, Number(b.protein_g) || 0);
    if (b.carbs_g !== undefined) patch.carbs_g = Math.max(0, Number(b.carbs_g) || 0);
    if (b.fat_g !== undefined) patch.fat_g = Math.max(0, Number(b.fat_g) || 0);
    const updated = await sb('PATCH', 'meal_presets', { query: `id=eq.${enc(id)}`, body: patch, prefer: 'return=representation' });
    if (!updated || !updated[0]) throw err(404, 'meal preset not found');
    return mapPreset(updated[0]);
  }

  async function deleteMealPreset(id) {
    await sb('DELETE', 'meal_presets', { query: `id=eq.${enc(id)}` });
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
    const params = ['select=*', 'order=log_date.desc,created_at.desc', `limit=${Math.min(500, +q.limit || 200)}`];
    const d = q.date || q.log_date;
    if (d) params.push(`log_date=eq.${enc(normDate(d))}`);
    const r = await safeQuery(() => sb('GET', 'workout_logs', { query: params.join('&') }), []);
    return (r.data || []).map(mapWorkout);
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
    const rows = await sb('POST', 'workout_logs', { body: payload, prefer: 'return=representation' });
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
    const rows = await sb('POST', 'workout_logs', { body: payloads, prefer: 'return=representation' });
    return { ok: true, created: (rows || []).map(mapWorkout) };
  }

  async function updateWorkout(id, b) {
    const rows = await sb('GET', 'workout_logs', { query: `select=*&id=eq.${enc(id)}&limit=1` });
    if (!rows || !rows[0]) throw err(404, 'workout log not found');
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
    const updated = await sb('PATCH', 'workout_logs', {
      query: `id=eq.${enc(id)}`,
      body: patch,
      prefer: 'return=representation'
    });
    return mapWorkout((updated && updated[0]) || { ...rows[0], ...patch });
  }

  async function deleteWorkout(id) {
    await sb('DELETE', 'workout_logs', { query: `id=eq.${enc(id)}` });
    return { ok: true };
  }

  // ---- workout templates ----
  function mapTemplate(r) {
    return {
      id: r.id,
      name: r.name || '',
      exercises: Array.isArray(r.exercises) ? r.exercises : [],
      created_at: r.created_at
    };
  }

  async function listWorkoutTemplates() {
    const r = await safeQuery(() => sb('GET', 'workout_templates', { query: 'select=*&order=name.asc' }), []);
    return (r.data || []).map(mapTemplate);
  }

  async function createWorkoutTemplate(b) {
    const name = String(b.name || '').trim();
    if (!name) throw err(400, 'name required');
    const exercises = Array.isArray(b.exercises) ? b.exercises : [];
    const rows = await sb('POST', 'workout_templates', {
      query: 'on_conflict=name',
      body: [{ name, exercises }],
      prefer: 'resolution=merge-duplicates,return=representation'
    });
    return mapTemplate(rows[0]);
  }

  async function updateWorkoutTemplate(id, b) {
    const patch = {};
    if (b.name !== undefined) patch.name = String(b.name).trim();
    if (b.exercises !== undefined) patch.exercises = Array.isArray(b.exercises) ? b.exercises : [];
    const updated = await sb('PATCH', 'workout_templates', { query: `id=eq.${enc(id)}`, body: patch, prefer: 'return=representation' });
    if (!updated || !updated[0]) throw err(404, 'workout template not found');
    return mapTemplate(updated[0]);
  }

  async function deleteWorkoutTemplate(id) {
    await sb('DELETE', 'workout_templates', { query: `id=eq.${enc(id)}` });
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
    const params = ['select=*', 'order=log_date.desc,created_at.desc', `limit=${Math.min(365, +q.limit || 90)}`];
    const r = await safeQuery(() => sb('GET', 'bodyweight_logs', { query: params.join('&') }), []);
    return (r.data || []).map(mapBodyweight);
  }

  async function createBodyweight(b) {
    const w = Number(b.weight_kg ?? b.weight);
    if (!w || !isFinite(w) || w <= 0) throw err(400, 'weight_kg must be a positive number');
    const payload = {
      log_date: normDate(b.log_date || b.date) || today(),
      weight_kg: w,
      notes: String(b.notes || '')
    };
    const rows = await sb('POST', 'bodyweight_logs', { body: payload, prefer: 'return=representation' });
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
    const updated = await sb('PATCH', 'bodyweight_logs', { query: `id=eq.${enc(id)}`, body: patch, prefer: 'return=representation' });
    if (!updated || !updated[0]) throw err(404, 'bodyweight log not found');
    return mapBodyweight(updated[0]);
  }

  async function deleteBodyweight(id) {
    await sb('DELETE', 'bodyweight_logs', { query: `id=eq.${enc(id)}` });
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
    const r = await safeQuery(() => sb('GET', 'countdowns', { query: 'select=*&order=target_date.asc' }), []);
    return (r.data || []).map(mapCountdown);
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
    const rows = await sb('POST', 'countdowns', { body: payload, prefer: 'return=representation' });
    return mapCountdown(rows[0]);
  }

  async function updateCountdown(id, b) {
    const patch = {};
    if (b.title !== undefined) patch.title = String(b.title).trim();
    if (b.target_date !== undefined || b.date !== undefined) patch.target_date = normDate(b.target_date || b.date);
    if (b.category !== undefined) patch.category = String(b.category).trim();
    if (b.color !== undefined) patch.color = String(b.color).trim();
    const updated = await sb('PATCH', 'countdowns', { query: `id=eq.${enc(id)}`, body: patch, prefer: 'return=representation' });
    if (!updated || !updated[0]) throw err(404, 'countdown not found');
    return mapCountdown(updated[0]);
  }

  async function deleteCountdown(id) {
    await sb('DELETE', 'countdowns', { query: `id=eq.${enc(id)}` });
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
    const params = ['select=*', 'order=completed_at.desc', `limit=${Math.min(500, +q.limit || 100)}`];
    const d = q.date || q.log_date;
    if (d) params.push(`log_date=eq.${enc(normDate(d))}`);
    const r = await safeQuery(() => sb('GET', 'focus_sessions', { query: params.join('&') }), []);
    return (r.data || []).map(mapFocusSession);
  }

  async function createFocusSession(b) {
    const dur = Math.max(1, Math.round(Number(b.duration_min ?? b.duration) || 25));
    const payload = {
      log_date: normDate(b.log_date || b.date) || today(),
      duration_min: dur,
      label: String(b.label || 'Study Block').trim()
    };
    const rows = await sb('POST', 'focus_sessions', { body: payload, prefer: 'return=representation' });
    return mapFocusSession(rows[0]);
  }

  async function deleteFocusSession(id) {
    await sb('DELETE', 'focus_sessions', { query: `id=eq.${enc(id)}` });
    return { ok: true };
  }

  async function focusStats() {
    const t = today();
    const weekStart = addDays(t, -6);
    const r = await safeQuery(() => sb('GET', 'focus_sessions', { query: `select=*&log_date=gte.${enc(weekStart)}&order=completed_at.desc` }), []);
    const list = (r.data || []).map(mapFocusSession);
    let today_min = 0, week_min = 0;
    for (const s of list) {
      week_min += s.duration_min;
      if (s.log_date === t) today_min += s.duration_min;
    }
    return { today_min, week_min, sessions: list, schemaPending: r.missing };
  }

  async function fitnessSummary(date) {
    const d = normDate(date) || today();
    const s = await getSettings();
    const [mealsRes, workoutsRes, presetsRes, templatesRes, bwRes] = await Promise.all([
      safeQuery(() => sb('GET', 'calorie_logs', { query: `select=*&log_date=eq.${enc(d)}&order=created_at.desc` }), []),
      safeQuery(() => sb('GET', 'workout_logs', { query: 'select=*&order=log_date.desc,created_at.desc&limit=100' }), []),
      safeQuery(() => sb('GET', 'meal_presets', { query: 'select=*&order=name.asc' }), []),
      safeQuery(() => sb('GET', 'workout_templates', { query: 'select=*&order=name.asc' }), []),
      safeQuery(() => sb('GET', 'bodyweight_logs', { query: 'select=*&order=log_date.desc,created_at.desc&limit=60' }), [])
    ]);
    const meals = (mealsRes.data || []).map(mapCalorie);
    const allWorkouts = (workoutsRes.data || []).map(mapWorkout);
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
      presets: (presetsRes.data || []).map(mapPreset),
      templates: (templatesRes.data || []).map(mapTemplate),
      bodyweight: (bwRes.data || []).map(mapBodyweight),
      schemaPending: mealsRes.missing || workoutsRes.missing || presetsRes.missing || templatesRes.missing || bwRes.missing
    };
  }

  // ---- full backup export ----
  async function exportAll() {
    const [
      settingsMap, tasks, transactions, habits, habitLogs,
      calories, workouts, mealPresets, workoutTemplates,
      bodyweight, countdowns, focusSessions
    ] = await Promise.all([
      getSettings(),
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
      listFocusSessions({ limit: 500 })
    ]);
    // Strip bridge token from exported JSON for safety
    const safeSettings = { ...settingsMap };
    delete safeSettings.google_bridge_token;
    return {
      exported_at: new Date().toISOString(),
      app: 'AION',
      settings: safeSettings,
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

  async function getOverview() {
    const t = today();
    const [focus, schedule, finance, habits, s, fitness, cdRes, focusSt] = await Promise.all([
      focusQueue(),
      listTasks({ date: t }),
      financeSummary(),
      habitStats(),
      getSettings(),
      fitnessSummary(t),
      safeQuery(() => sb('GET', 'countdowns', { query: 'select=*&order=target_date.asc' }), []),
      focusStats()
    ]);
    const countdowns = (cdRes.data || []).map(mapCountdown);
    return {
      today: t,
      focus,
      schedule,
      finance,
      habits,
      fitness,
      countdowns,
      focus_stats: focusSt,
      brief: parseBrief(s.daily_brief),
      settings: s,
      categories: CATEGORIES,
      schemaPending: Boolean(fitness.schemaPending || cdRes.missing || focusSt.schemaPending)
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
    fitnessSummary, exportAll,
    getOverview
  };
}

const defaultDb = createDb(() => (typeof process !== 'undefined' && process.env) || {});
module.exports = Object.assign(defaultDb, { createDb });
