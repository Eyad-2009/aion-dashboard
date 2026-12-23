const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const api = async (method, url, body) => {
  const r = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && j.authRequired) {
    showLockScreen();
    throw new Error('Please unlock AION');
  }
  if (!r.ok) throw new Error(j.error || 'Request failed');
  return j;
};
const toast = m => { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2300); };
const fb = name => window.AionFeedback?.play(name);
const fd = f => Object.fromEntries(new FormData(f));
const act = fn => async (...a) => { try { await fn(...a); } catch (e) { fb('error'); toast(e.message); } };
const pad = n => String(n).padStart(2, '0');
const fmt12 = hhmm => {
  if (!hhmm || !/^\d{1,2}:\d{2}/.test(String(hhmm))) return hhmm || '';
  const [h, m] = String(hhmm).split(':').map(Number);
  const ap = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 || 12;
  return `${h12}:${pad(m)} ${ap}`;
};
const fmtHour12 = h => `${h % 12 || 12} ${h >= 12 ? 'PM' : 'AM'}`;
const fmtClock12 = (d = new Date()) => {
  const h = d.getHours(), ap = h >= 12 ? 'PM' : 'AM';
  return `${h % 12 || 12}:${pad(d.getMinutes())}:${pad(d.getSeconds())}<span class="clock-ampm">${ap}</span>`;
};
const fmtIso12 = iso => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
};
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const TODAY = () => ymd(new Date());
const egp = n => new Intl.NumberFormat('en-EG', { style: 'currency', currency: 'EGP', maximumFractionDigits: 0 }).format(n || 0);
const fmtHrs = mins => { const m = Math.round(mins || 0); const h = Math.floor(m / 60), r = m % 60; return h ? (r ? `${h}h ${r}m` : `${h}h`) : `${r}m`; };
const COLORS = ['#a78bfa', '#fb923c', '#5eead4', '#f97316', '#f472b6', '#60a5fa', '#4ade80'];
const CATS = ['Food', 'Transport', 'Gym/Supplements', 'Tech/DIY', 'Savings', 'Misc'];

let view = 'overview', prevView = 'overview', plannerDate = TODAY(), finMonth = TODAY().slice(0, 7), fitDate = TODAY();
let todayScheduleCache = [], focusCache = [], focusStatsCache = { today_min: 0, week_min: 0 };
let selectedExercise = '', fitnessCache = null;

// ---------- persistent Pomodoro timer + auto-logging ----------
const pomo = { preset: 25, left: 25 * 60, running: false, endAt: 0 };
const fmtTimer = sec => `${pad(Math.floor(sec / 60))}:${pad(sec % 60)}`;
function pomoSetPreset(mins) {
  fb('tap');
  pomo.preset = mins; pomo.running = false; pomo.left = mins * 60; pomo.endAt = 0;
  updateLiveWidgets();
}
function pomoToggle() {
  fb('tap');
  if (pomo.running) {
    pomo.left = Math.max(0, Math.round((pomo.endAt - Date.now()) / 1000));
    pomo.running = false;
  } else {
    if (pomo.left <= 0) pomo.left = pomo.preset * 60;
    pomo.endAt = Date.now() + pomo.left * 1000;
    pomo.running = true;
  }
  updateLiveWidgets();
}
function pomoReset() {
  fb('tap');
  pomo.running = false; pomo.left = pomo.preset * 60; pomo.endAt = 0;
  updateLiveWidgets();
}
async function logCompletedPomodoro(mins) {
  fb('timer');
  try {
    await api('POST', '/api/focus-sessions', { duration_min: mins, label: `${mins}m Study Block`, log_date: TODAY() });
    focusStatsCache.today_min = (focusStatsCache.today_min || 0) + mins;
    focusStatsCache.week_min = (focusStatsCache.week_min || 0) + mins;
    toast(`Logged ${mins}m study session 🎉`);
    if (view === 'overview' || view === 'desk' || view === 'planner') render();
  } catch {
    toast('Study block complete! 🎉');
  }
}

function computeNextScheduleEvent(schedule) {
  const now = new Date();
  const nowSec = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
  const timed = (schedule || []).filter(t => !t.done && t.start).map(t => {
    const [h, m] = t.start.split(':').map(Number);
    const startSec = h * 3600 + m * 60;
    const endSec = startSec + (+t.duration || 30) * 60;
    return { ...t, startSec, endSec };
  }).sort((a, b) => a.startSec - b.startSec);

  const current = timed.find(t => nowSec >= t.startSec && nowSec < t.endSec);
  if (current) {
    const remMin = Math.max(1, Math.ceil((current.endSec - nowSec) / 60));
    return { status: 'now', id: String(current.id), event: current, pill: `Happening now · ${remMin}m left`, label: 'In Progress', title: current.title, badge: `${remMin}m left` };
  }
  const next = timed.find(t => t.startSec > nowSec);
  if (next) {
    const diffSec = Math.max(1, next.startSec - nowSec);
    const totalMin = Math.ceil(diffSec / 60);
    const hrs = Math.floor(totalMin / 60), mins = totalMin % 60;
    const shortTime = hrs ? `${hrs}h ${pad(mins)}m` : `${mins}m`;
    const shortTitle = next.title.length > 20 ? next.title.slice(0, 19) + '…' : next.title;
    return { status: 'upcoming', id: String(next.id), event: next, pill: hrs ? `Next in ${shortTime} · ${shortTitle}` : `In ${shortTime} · ${shortTitle}`, label: `Up Next · ${fmt12(next.start)}`, title: next.title, badge: `in ${shortTime}` };
  }
  return { status: 'clear', id: null, event: null, pill: 'All clear today', label: 'Up Next', title: 'Schedule clear for today', badge: 'Free' };
}
function computeUpNext(schedule, focus) {
  const ev = computeNextScheduleEvent(schedule);
  if (ev.status !== 'clear') return ev;
  if (focus && focus.length) return { label: 'Top Focus', title: focus[0].title, badge: focus[0].priority.toUpperCase() };
  return ev;
}
function updateLiveWidgets() {
  if (pomo.running) {
    pomo.left = Math.max(0, Math.round((pomo.endAt - Date.now()) / 1000));
    if (pomo.left === 0) {
      pomo.running = false;
      logCompletedPomodoro(pomo.preset);
    }
  }
  const deskClock = $('#deskClock');
  if (deskClock) {
    deskClock.innerHTML = fmtClock12(new Date());
  }
  const disp = $('#pomoDisplay');
  if (disp) {
    disp.textContent = fmtTimer(pomo.left);
    disp.classList.toggle('running', pomo.running);
  }
  const bar = $('#pomoBar');
  if (bar) {
    const pct = ((pomo.preset * 60 - pomo.left) / (pomo.preset * 60)) * 100;
    bar.style.width = `${Math.max(0, Math.min(100, pct))}%`;
  }
  const btn = $('#pomoStartBtn');
  if (btn) btn.textContent = pomo.running ? 'Pause' : 'Start';
  document.querySelectorAll('[data-a="preset"]').forEach(b => b.classList.toggle('active-pill', +b.dataset.m === pomo.preset));
  const schedInfo = computeNextScheduleEvent(todayScheduleCache);
  const schedCd = $('#schedCountdown');
  if (schedCd) {
    schedCd.textContent = schedInfo.pill;
    schedCd.className = 'sched-cd tnum' + (schedInfo.status === 'now' ? ' now' : schedInfo.status === 'clear' ? ' clear' : '');
  }
  document.querySelectorAll('#schedList .item[data-sched-id]').forEach(el => {
    const isMatch = schedInfo.id && el.dataset.schedId === schedInfo.id;
    el.classList.toggle('happening-now', Boolean(isMatch && schedInfo.status === 'now'));
    el.classList.toggle('next-up', Boolean(isMatch && schedInfo.status === 'upcoming'));
    const chip = el.querySelector('.next-chip');
    if (chip) { chip.hidden = !isMatch; chip.textContent = schedInfo.status === 'now' ? 'Now' : 'Next'; }
  });
  const up = $('#upNextBox');
  if (up) {
    const info = computeUpNext(todayScheduleCache, focusCache);
    up.innerHTML = `<div style="min-width:0"><div class="lbl">${esc(info.label)}</div><div class="title">${esc(info.title)}</div></div><span class="cd">${esc(info.badge)}</span>`;
  }
}
setInterval(updateLiveWidgets, 1000);

const titles = { overview: 'Overview', planner: 'Planner', finance: 'Finance', habits: 'Habits', fitness: 'Fitness', desk: 'Desk Mode' };

// ---------- shell, Google Sync, Backup & Webhooks ----------
let syncInFlight = false;
function setSyncUi(state, msg) {
  const btn = $('#syncBtn'), dot = $('#syncDot'), st = $('#syncStatusText');
  if (btn) btn.classList.toggle('syncing', state === 'busy');
  if (dot) dot.className = 'sync-dot ' + (state === 'ok' ? 'ok' : state === 'err' ? 'err' : state === 'busy' ? 'busy' : '');
  if (st && msg) st.textContent = msg;
}
async function loadSyncSettings() {
  try {
    const s = await api('GET', '/api/settings');
    $('#syncUrlInput').value = s.google_bridge_url || '';
    $('#syncTokenInput').value = s.google_bridge_token || '';
    if (s.last_google_sync) {
      setSyncUi('ok', `Last synced ${fmtIso12(s.last_google_sync)}`);
    }
  } catch { /* ignore */ }
}
async function runGoogleSync({ silent = false } = {}) {
  if (syncInFlight) return;
  syncInFlight = true;
  setSyncUi('busy', 'Syncing…');
  try {
    const r = await api('POST', '/api/sync/google');
    setSyncUi('ok', `${r.eventsCount} events · ${r.tasksCount} tasks (${fmtIso12(r.syncedAt)})`);
    if (!silent) { fb('sync'); toast(`Synced ${r.eventsCount} events & ${r.tasksCount} tasks`); }
    if (view === 'overview' || view === 'planner' || view === 'desk') await render();
  } catch (e) {
    setSyncUi('err', 'Sync failed');
    if (!silent) { fb('error'); toast('Sync failed: ' + e.message); }
  } finally {
    syncInFlight = false;
  }
}

$('#syncBtn').onclick = e => {
  e.stopPropagation();
  const pop = $('#syncPopover');
  const open = pop.hidden;
  fb(open ? 'open' : 'close');
  pop.hidden = !open;
  $('#syncBtn').classList.toggle('open', open);
  if (open) { loadSyncSettings(); syncFeedbackControls(); }
};
function syncFeedbackControls() {
  const F = window.AionFeedback;
  if (!F) return;
  const st = $('#fbSoundToggle'), ht = $('#fbHapticsToggle'), vs = $('#fbVolumeSlider'), vv = $('#fbVolumeVal');
  if (st) st.checked = F.soundEnabled;
  if (ht) ht.checked = F.hapticsEnabled;
  if (vs) vs.value = String(F.volume);
  if (vv) vv.textContent = Math.round(F.volume * 100) + '%';
}
$('#fbSoundToggle')?.addEventListener('change', e => {
  window.AionFeedback?.setSound(e.target.checked);
  if (e.target.checked) fb('tap');
});
$('#fbHapticsToggle')?.addEventListener('change', e => {
  window.AionFeedback?.setHaptics(e.target.checked);
  if (e.target.checked) fb('tap');
});
$('#fbVolumeSlider')?.addEventListener('input', e => {
  const v = Number(e.target.value);
  window.AionFeedback?.setVolume(v);
  const vv = $('#fbVolumeVal');
  if (vv) vv.textContent = Math.round(v * 100) + '%';
});
$('#fbTestBtn')?.addEventListener('click', () => fb('check'));
syncFeedbackControls();
$('#syncPopover').onclick = e => e.stopPropagation();
document.addEventListener('click', () => {
  const pop = $('#syncPopover');
  if (pop && !pop.hidden) { pop.hidden = true; $('#syncBtn').classList.remove('open'); }
});
$('#syncForm').addEventListener('submit', e => {
  e.preventDefault();
  act(async () => {
    await api('PUT', '/api/settings', fd(e.currentTarget));
    toast('Google Sync settings saved');
    $('#syncPopover').hidden = true;
    $('#syncBtn').classList.remove('open');
    await runGoogleSync({ silent: false });
  })();
});
$('#syncNowBtn').onclick = () => runGoogleSync({ silent: false });
$('#logoutBtn').onclick = act(async () => {
  await api('POST', '/api/auth/logout');
  $('#syncPopover').hidden = true;
  $('#syncBtn').classList.remove('open');
  showLockScreen();
  toast('AION locked');
});

// One-Tap Backup (JSON & CSV)
function downloadBlob(filename, content, mime) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type: mime }));
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}
$('#exportJsonBtn').onclick = act(async () => {
  toast('Preparing JSON backup…');
  const dump = await api('GET', '/api/export');
  downloadBlob(`aion-backup-${TODAY()}.json`, JSON.stringify(dump, null, 2), 'application/json');
  toast('Downloaded JSON backup');
});
$('#exportCsvBtn').onclick = act(async () => {
  toast('Preparing CSV snapshot…');
  const d = await api('GET', '/api/export');
  const csvEsc = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['type', 'date', 'title_or_name', 'value_1', 'value_2', 'value_3', 'notes']];
  for (const t of (d.transactions || [])) rows.push(['transaction', t.date, t.category, t.type, t.amount + ' EGP', '', t.note]);
  for (const m of (d.calorie_logs || [])) rows.push(['meal', m.log_date, m.meal_name, m.calories + ' kcal', m.protein_g + 'g P', m.carbs_g + 'g C / ' + m.fat_g + 'g F', m.notes]);
  for (const w of (d.workout_logs || [])) rows.push(['workout', w.log_date, w.exercise, w.sets + 'x' + w.reps, w.weight_kg + ' kg', '', w.notes]);
  for (const tk of (d.tasks || [])) rows.push(['task', tk.date || '', tk.title, tk.priority, tk.done ? 'done' : 'open', tk.start || '', '']);
  const csv = rows.map(r => r.map(csvEsc).join(',')).join('\r\n');
  downloadBlob(`aion-snapshot-${TODAY()}.csv`, csv, 'text/csv;charset=utf-8');
  toast('Downloaded CSV snapshot');
});

// In-App Quick Webhook Guide (never exposes real secret keys)
$('#webhookGuideBtn').onclick = () => {
  $('#syncPopover').hidden = true;
  $('#syncBtn').classList.remove('open');
  const base = location.origin;
  const templates = [
    { name: 'Log Expense (EGP)', cmd: `curl -X POST "${base}/api/expenses" -H "Content-Type: application/json" -H "x-api-key: <YOUR_API_KEY>" -d '{"amount":85,"category":"Food","note":"Lunch"}'` },
    { name: 'Habit Check-In', cmd: `curl -X POST "${base}/api/habits/checkin" -H "Content-Type: application/json" -H "x-api-key: <YOUR_API_KEY>" -d '{"habit":"Gym","done":true}'` },
    { name: 'Log Meal / Calories', cmd: `curl -X POST "${base}/api/calories" -H "Content-Type: application/json" -H "x-api-key: <YOUR_API_KEY>" -d '{"meal_name":"Protein Shake","calories":420,"protein_g":40,"carbs_g":32,"fat_g":10}'` },
    { name: 'Log Workout Set', cmd: `curl -X POST "${base}/api/workouts" -H "Content-Type: application/json" -H "x-api-key: <YOUR_API_KEY>" -d '{"exercise":"Incline DB Press","sets":4,"reps":10,"weight_kg":30}'` },
    { name: 'Update Morning Brief', cmd: `curl -X PATCH "${base}/api/brief" -H "Content-Type: application/json" -H "x-api-key: <YOUR_API_KEY>" -d '{"headline":"Deep Focus Day","note":"Finish physics chapter before 17:00 Push session."}'` }
  ];
  modal(`<h2>⚡ API & Apple Shortcuts Guide</h2>
    <p class="muted" style="font-size:12.5px">Send header <code>x-api-key: &lt;YOUR_API_KEY&gt;</code> and <code>Content-Type: application/json</code> from Apple Shortcuts ("Get Contents of URL") or an external assistant.</p>
    ${templates.map((t, i) => `<div>
      <div class="row between" style="margin-bottom:4px"><b style="font-size:12.5px">${esc(t.name)}</b><button type="button" class="btn sm" data-copy-idx="${i}">Copy</button></div>
      <pre>${esc(t.cmd)}</pre>
    </div>`).join('')}
    <div class="row between"><span class="muted" style="font-size:11.5px">Full CRUD also available on /api/tasks, /api/countdowns, /api/bodyweight</span><button type="button" class="btn primary sm" id="cx">Done</button></div>`);
  $('#cx').onclick = closeModal;
  $('#modalBody').querySelectorAll('[data-copy-idx]').forEach(btn => {
    btn.onclick = () => {
      navigator.clipboard?.writeText(templates[+btn.dataset.copyIdx].cmd).then(() => toast('Copied to clipboard'));
    };
  });
};

// ---------- Login Gate ----------
function showLockScreen() {
  document.body.classList.add('locked');
  $('#authGate').hidden = false;
  $('#authErr').textContent = '';
  const inp = $('#authPass');
  if (inp) { inp.value = ''; setTimeout(() => inp.focus(), 40); }
}
function unlockDashboard() {
  document.body.classList.remove('locked');
  $('#authGate').hidden = true;
  render();
  loadSyncSettings();
  if (view === 'overview' || view === 'desk') runGoogleSync({ silent: true });
}
$('#authForm').addEventListener('submit', async e => {
  e.preventDefault();
  const btn = $('#authBtn'), errEl = $('#authErr'), card = $('#authCard');
  const password = $('#authPass').value;
  btn.disabled = true; btn.textContent = 'Unlocking…'; errEl.textContent = '';
  try {
    const r = await fetch('/api/auth/login', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password })
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      fb('error');
      errEl.textContent = j.error || 'Incorrect password';
      card.classList.remove('shake'); void card.offsetWidth; card.classList.add('shake');
      $('#authPass').select();
      return;
    }
    fb('check');
    unlockDashboard();
  } catch {
    fb('error');
    errEl.textContent = 'Connection error — please try again';
  } finally {
    btn.disabled = false; btn.textContent = 'Unlock AION';
  }
});

// ---------- Navigation & Desk Mode ----------
function updateNavIndicator() {
  const nav = $('#nav'), ind = $('#navIndicator');
  const active = nav?.querySelector('button[data-view].active');
  if (!nav || !ind || !active) return;
  ind.style.width = active.offsetWidth + 'px';
  ind.style.transform = `translateX(${active.offsetLeft}px)`;
  ind.classList.add('ready');
}
window.addEventListener('resize', updateNavIndicator, { passive: true });
document.fonts?.ready?.then(updateNavIndicator);

$('#nav').onclick = e => {
  const b = e.target.closest('button[data-view]');
  if (b) { fb('tap'); go(b.dataset.view); }
};
$('#deskBtn').onclick = () => {
  fb('tap');
  prevView = view === 'desk' ? 'overview' : view;
  go('desk');
};

function go(v) {
  if (v !== 'desk') prevView = v;
  view = v;
  document.body.classList.toggle('desk-mode', v === 'desk');
  const themeKey = v === 'desk' ? 'overview' : v;
  document.body.dataset.view = themeKey;
  window.ParticleClouds?.setTheme(themeKey);
  if (v === 'desk') history.replaceState(null, '', '/desk');
  else history.replaceState(null, '', '/#' + v);
  render();
  if (v === 'overview' || v === 'desk') runGoogleSync({ silent: true });
}
async function render() {
  document.body.classList.toggle('desk-mode', view === 'desk');
  const themeKey = view === 'desk' ? 'overview' : view;
  document.body.dataset.view = themeKey;
  window.ParticleClouds?.setTheme(themeKey);
  document.querySelectorAll('#nav button[data-view]').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  requestAnimationFrame(updateNavIndicator);
  $('#title').textContent = titles[view] || 'Overview';
  $('#subtitle').textContent = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  try { $('#view').innerHTML = await views[view](); bind(); updateLiveWidgets(); }
  catch (e) { $('#view').innerHTML = `<div class="glass empty">${esc(e.message)}</div>`; }
}

function modal(html) { $('#modalBody').innerHTML = html; $('#modal').hidden = false; fb('open'); }
const closeModal = () => { if (!$('#modal').hidden) fb('close'); $('#modal').hidden = true; };
$('#modal').onclick = e => { if (e.target.id === 'modal') closeModal(); };

// ---------- Quick-Add Command Palette (Ctrl+K / Cmd+K + FAB) ----------
function inferExpenseCategory(note) {
  const s = note.toLowerCase();
  if (/lunch|dinner|breakfast|coffee|food|meal|burger|pizza|shawarma|snack|grocery|groceries|eat/.test(s)) return 'Food';
  if (/uber|careem|taxi|bus|metro|gas|fuel|transport|parking/.test(s)) return 'Transport';
  if (/gym|whey|protein|creatine|supplement|preworkout/.test(s)) return 'Gym/Supplements';
  if (/cable|ssd|keyboard|mouse|tech|diy|esp|arduino|solder|app|cloud/.test(s)) return 'Tech/DIY';
  if (/save|saving|savings|deposit/.test(s)) return 'Savings';
  return 'Misc';
}
function parseQuickAdd(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;

  // 1. Income: "+1500 freelance"
  const incM = text.match(/^\+\s*(\d+(?:\.\d+)?)\s*(.*)$/);
  if (incM) {
    return {
      kind: 'income', badge: 'Income (EGP)', method: 'POST', url: '/api/income',
      summary: `+${egp(+incM[1])} · ${incM[2].trim() || 'Salary'}`,
      body: { amount: +incM[1], category: 'Salary', note: incM[2].trim() }
    };
  }

  // 2. Workout set: "bench 4x8 60kg" or "incline press 3×10 25 kg"
  const woM = text.match(/^(.+?)\s+(\d+)\s*[x×]\s*(\d+)(?:\s+(\d+(?:\.\d+)?)\s*kg)?(.*)$/i);
  if (woM && woM[1].trim().length >= 2) {
    const ex = woM[1].trim(), sets = +woM[2], reps = +woM[3], w = woM[4] ? +woM[4] : 0, notes = (woM[5] || '').trim();
    return {
      kind: 'workout', badge: 'Workout Set', method: 'POST', url: '/api/workouts',
      summary: `${ex} · ${sets}×${reps}${w ? ` @ ${w}kg` : ''}`,
      body: { exercise: ex, sets, reps, weight_kg: w, notes, log_date: TODAY() }
    };
  }

  // 3. Meal / calories: "shake 420kcal 40p 30c 8f" or "chicken rice 650 cal 55p"
  const calM = text.match(/(\d+(?:\.\d+)?)\s*(?:kcal|cal)\b/i);
  if (calM) {
    const calories = +calM[1];
    const pM = text.match(/(\d+(?:\.\d+)?)\s*p(?:rotein)?\b/i);
    const cM = text.match(/(\d+(?:\.\d+)?)\s*c(?:arbs?)?\b/i);
    const fM = text.match(/(\d+(?:\.\d+)?)\s*f(?:at)?\b/i);
    const meal = text
      .replace(/(\d+(?:\.\d+)?)\s*(?:kcal|cal)\b/ig, '')
      .replace(/(\d+(?:\.\d+)?)\s*(?:p(?:rotein)?|c(?:arbs?)?|f(?:at)?)\b/ig, '')
      .replace(/\s+/g, ' ').trim() || 'Quick Meal';
    const protein_g = pM ? +pM[1] : 0, carbs_g = cM ? +cM[1] : 0, fat_g = fM ? +fM[1] : 0;
    return {
      kind: 'meal', badge: 'Meal / Calories', method: 'POST', url: '/api/calories',
      summary: `${meal} · ${calories} kcal${protein_g ? ` · ${protein_g}g P` : ''}`,
      body: { meal_name: meal, calories, protein_g, carbs_g, fat_g, log_date: TODAY() }
    };
  }

  // 4. Expense: "85 lunch" or "220 uber"
  const expM = text.match(/^(\d+(?:\.\d+)?)\s+(?:egp\s+)?(.+)$/i);
  if (expM) {
    const amount = +expM[1], note = expM[2].trim(), category = inferExpenseCategory(note);
    return {
      kind: 'expense', badge: `Expense · ${category}`, method: 'POST', url: '/api/expenses',
      summary: `−${egp(amount)} · ${note} (${category})`,
      body: { amount, category, note }
    };
  }

  // 5. Fallback: Task for today
  return {
    kind: 'task', badge: 'Task (Today)', method: 'POST', url: '/api/tasks',
    summary: text,
    body: { title: text, priority: 'medium', date: TODAY() }
  };
}

function openCommandPalette() {
  modal(`<h2>⌘ Quick-Add Command Palette</h2>
    <form id="cmdForm" style="display:contents">
      <input class="cmd-input" id="cmdInput" type="text" placeholder="85 lunch · +1500 freelance · bench 4x8 60kg · shake 420kcal 40p · Buy milk" autocomplete="off" required>
      <div class="cmd-route" id="cmdRoute">
        <span class="muted">Type a quick command to auto-route…</span>
      </div>
      <div class="cmd-examples">
        <button type="button" class="btn sm" data-ex="85 lunch">85 lunch</button>
        <button type="button" class="btn sm" data-ex="+1500 freelance">+1500 freelance</button>
        <button type="button" class="btn sm" data-ex="bench 4x8 60kg">bench 4x8 60kg</button>
        <button type="button" class="btn sm" data-ex="shake 420kcal 40p">shake 420kcal 40p</button>
        <button type="button" class="btn sm" data-ex="Finish physics sheet">Task</button>
      </div>
      <div class="row between" style="margin-top:4px">
        <button type="button" class="btn sm" id="cx">Esc to close</button>
        <button type="submit" class="btn primary sm" id="cmdSubmit">Add</button>
      </div>
    </form>`);
  const inp = $('#cmdInput'), routeEl = $('#cmdRoute'), sub = $('#cmdSubmit');
  const update = () => {
    const p = parseQuickAdd(inp.value);
    if (!p) {
      routeEl.innerHTML = '<span class="muted">Type a quick command to auto-route…</span>';
      sub.textContent = 'Add';
      return;
    }
    routeEl.innerHTML = `<span class="streak-badge">${esc(p.badge)}</span><span class="t" style="flex:1;text-align:right;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(p.summary)}</span>`;
    sub.textContent = `Log ${p.badge.split('·')[0].trim()}`;
  };
  inp.oninput = update;
  setTimeout(() => inp.focus(), 30);
  $('#cx').onclick = closeModal;
  $('#modalBody').querySelectorAll('[data-ex]').forEach(b => {
    b.onclick = () => { inp.value = b.dataset.ex; update(); inp.focus(); };
  });
  $('#cmdForm').onsubmit = act(async e => {
    e.preventDefault();
    const p = parseQuickAdd(inp.value);
    if (!p) return;
    await api(p.method, p.url, p.body);
    $('#modal').hidden = true;
    fb('log');
    toast(`Logged: ${p.summary}`);
    render();
  });
}

$('#fabQuick').onclick = openCommandPalette;
$('#cmdOpenBtn').onclick = openCommandPalette;
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    if (document.body.classList.contains('locked')) return;
    e.preventDefault();
    openCommandPalette();
  } else if (e.key === 'Escape' && !$('#modal').hidden) {
    closeModal();
  }
});

// ---------- floating hover tooltip for SVG/charts ----------
const tip = $('#chartTip');
document.addEventListener('pointermove', e => {
  const el = e.target.closest('[data-tip]');
  if (!el) { tip.hidden = true; return; }
  tip.innerHTML = el.dataset.tip;
  tip.hidden = false;
  tip.style.left = Math.min(window.innerWidth - 90, Math.max(90, e.clientX)) + 'px';
  tip.style.top = Math.max(48, e.clientY - 12) + 'px';
});
document.addEventListener('pointerleave', () => { tip.hidden = true; }, true);

// ---------- shared pieces & SVG widgets ----------
const prioSelect = (v = 'medium') => `<select name="priority">${['high', 'medium', 'low'].map(p => `<option ${p === v ? 'selected' : ''} value="${p}">${p[0].toUpperCase() + p.slice(1)}</option>`).join('')}</select>`;
const gBadge = t => t.google_event_id ? '<span class="g-pill cal" title="Synced from Google Calendar">Cal</span>' : (t.google_task_id ? '<span class="g-pill" title="Synced with Google Tasks (two-way)">G</span>' : '');
const taskRow = t => `<div class="item ${t.done ? 'done' : ''}">
  <button class="chk ${t.done ? 'on' : ''}" data-a="toggle" data-id="${t.id}" aria-label="Complete">${t.done ? '✓' : ''}</button>
  <span class="t">${esc(t.title)}${gBadge(t)}${t.start ? ` <span class="muted mono">${fmt12(t.start)}</span>` : ''}${t.date && t.date !== TODAY() ? ` <span class="muted mono">${t.date}</span>` : ''}</span>
  <span class="tag ${t.priority}">${t.priority}</span>
  <button class="btn sm ghost" data-a="edit" data-id="${t.id}" aria-label="Edit">✎</button></div>`;

function donut(data, size = 148) {
  const total = data.reduce((s, d) => s + d.total, 0); if (!total) return '<div class="empty">No expenses yet</div>';
  let a = 0; const R = 54, C = 2 * Math.PI * R;
  const arcs = data.map((d, i) => {
    const len = d.total / total * C;
    const s = `<circle class="hit" r="${R}" cx="70" cy="70" fill="none" stroke="${COLORS[i % 7]}" stroke-width="22" stroke-dasharray="${len} ${C - len}" stroke-dashoffset="${-a}" transform="rotate(-90 70 70)" data-tip="<b>${esc(d.category)}</b><br>${egp(d.total)} (${Math.round(d.total / total * 100)}%)"/>`;
    a += len; return s;
  }).join('');
  return `<div class="donut-wrap"><svg width="${size}" height="${size}" viewBox="0 0 140 140">${arcs}<text x="70" y="67" text-anchor="middle" fill="#b4b9ce" font-size="10">Spent</text><text x="70" y="84" text-anchor="middle" fill="#f7f7fc" font-size="13" font-weight="700">${egp(total)}</text></svg>
  <div class="legend">${data.map((d, i) => `<div><span class="dot" style="background:${COLORS[i % 7]}"></span>${esc(d.category)}<b>${egp(d.total)}</b></div>`).join('')}</div></div>`;
}

const goalBar = s => {
  const p = s.goal ? Math.min(100, s.saved / s.goal * 100) : 0;
  return `<div class="row between"><b>${esc(s.name)}</b><span class="muted">${p.toFixed(0)}%</span></div><div class="bar" style="margin:10px 0"><div style="width:${p}%"></div></div><div class="row between muted"><span>${egp(s.saved)}</span><span>${egp(s.goal)}</span></div>`;
};

function sparklineSvg(points, unit = 'kg', color = '#4ECDC4') {
  if (!points || points.length < 2) {
    return `<div class="empty" style="padding:18px 8px;font-size:12.5px">Log at least 2 entries to view trend</div>`;
  }
  const W = 280, H = 92, pX = 10, pY = 14;
  const vals = points.map(p => p.value);
  const min = Math.min(...vals), max = Math.max(...vals);
  const span = Math.max(0.5, max - min);
  const coords = points.map((p, i) => {
    const x = pX + (i / (points.length - 1)) * (W - pX * 2);
    const y = pY + (1 - (p.value - min) / span) * (H - pY * 2 - 12);
    return { ...p, x, y };
  });
  const line = coords.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const area = `${line} L${coords[coords.length - 1].x.toFixed(1)},${H - 12} L${coords[0].x.toFixed(1)},${H - 12} Z`;
  const uid = 'sp_' + Math.random().toString(36).slice(2, 6);
  const first = points[0].value, last = points[points.length - 1].value, diff = +(last - first).toFixed(1);
  return `<div class="row between" style="margin-bottom:4px;font-size:12px">
    <span class="muted">${points[0].date.slice(5)} → ${points[points.length - 1].date.slice(5)}</span>
    <span class="mono tnum" style="color:${color}"><b>${last}${unit}</b> <span class="muted">(${diff >= 0 ? '+' : ''}${diff}${unit})</span></span>
  </div>
  <svg class="svg-chart" viewBox="0 0 ${W} ${H}">
    <defs><linearGradient id="${uid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${color}" stop-opacity=".34"/><stop offset="100%" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
    <path d="${area}" fill="url(#${uid})"/>
    <path d="${line}" fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
    ${coords.map(p => `<circle class="hit" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4" fill="${color}" stroke="#08090D" stroke-width="1.5" data-tip="<b>${p.date}</b><br>${p.value} ${unit}"/>`).join('')}
  </svg>`;
}

function nutritionRing(fit) {
  const calPct = fit.calorie_target ? Math.min(100, (fit.calories / fit.calorie_target) * 100) : 0;
  const proPct = fit.protein_target ? Math.min(100, (fit.protein_g / fit.protein_target) * 100) : 0;
  const R1 = 46, C1 = 2 * Math.PI * R1, R2 = 34, C2 = 2 * Math.PI * R2;
  const gid = 'nr_' + Math.random().toString(36).slice(2, 6);
  return `<div class="safe-wrap">
    <svg width="112" height="112" viewBox="0 0 112 112" style="flex:none">
      <defs>
        <linearGradient id="${gid}a" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#4ECDC4"/><stop offset="100%" stop-color="#F2A65A"/></linearGradient>
        <linearGradient id="${gid}b" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#a78bfa"/><stop offset="100%" stop-color="#fb923c"/></linearGradient>
      </defs>
      <circle cx="56" cy="56" r="${R1}" fill="none" stroke="rgba(255,255,255,.09)" stroke-width="8"/>
      <circle cx="56" cy="56" r="${R1}" fill="none" stroke="url(#${gid}a)" stroke-width="8" stroke-linecap="round" stroke-dasharray="${(calPct / 100) * C1} ${C1}" transform="rotate(-90 56 56)"/>
      <circle cx="56" cy="56" r="${R2}" fill="none" stroke="rgba(255,255,255,.07)" stroke-width="7"/>
      <circle cx="56" cy="56" r="${R2}" fill="none" stroke="url(#${gid}b)" stroke-width="7" stroke-linecap="round" stroke-dasharray="${(proPct / 100) * C2} ${C2}" transform="rotate(-90 56 56)"/>
      <text x="56" y="54" text-anchor="middle" fill="#f5f6fb" font-size="14" font-weight="700">${Math.round(calPct)}%</text>
      <text x="56" y="68" text-anchor="middle" fill="#a6acc2" font-size="9">kcal</text>
    </svg>
    <div class="safe-meta">
      <div class="sub">Calories · ${Math.round(fit.calories)} / ${fit.calorie_target}</div>
      <div class="big">${Math.max(0, Math.round(fit.calorie_target - fit.calories))} <small class="muted" style="font-size:13px">kcal left</small></div>
      <div class="sub">Protein · <b>${Math.round(fit.protein_g)}g</b> / ${fit.protein_target}g</div>
    </div>
  </div>`;
}

function safeToSpendWidget(f) {
  const daysLeft = f.remainingDays ?? Math.max(1, new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0).getDate() - new Date().getDate() + 1);
  const left = f.budget - f.expense;
  const perDay = daysLeft > 0 ? Math.max(0, left / daysLeft) : 0;
  const pctLeft = f.budget > 0 ? Math.max(0, Math.min(100, (left / f.budget) * 100)) : 0;
  const R = 42, C = 2 * Math.PI * R, dash = (pctLeft / 100) * C;
  const gid = 'ringG_' + Math.random().toString(36).slice(2, 6);
  const over = left < 0;
  return `<div class="safe-wrap">
    <svg width="104" height="104" viewBox="0 0 104 104" style="flex:none">
      <defs><linearGradient id="${gid}" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${over ? '#ff6b81' : '#a78bfa'}"/><stop offset="100%" stop-color="${over ? '#f97316' : '#fb923c'}"/></linearGradient></defs>
      <circle cx="52" cy="52" r="${R}" fill="none" stroke="rgba(255,255,255,0.09)" stroke-width="9"/>
      <circle cx="52" cy="52" r="${R}" fill="none" stroke="url(#${gid})" stroke-width="9" stroke-linecap="round" stroke-dasharray="${dash} ${C}" transform="rotate(-90 52 52)"/>
      <text x="52" y="50" text-anchor="middle" fill="#f7f7fc" font-size="16" font-weight="700">${over ? '0%' : Math.round(pctLeft) + '%'}</text>
      <text x="52" y="65" text-anchor="middle" fill="#b4b9ce" font-size="9.5">budget left</text>
    </svg>
    <div class="safe-meta">
      <div class="sub">Safe to spend / day</div>
      <div class="big ${over ? 'neg' : ''}">${egp(perDay)}</div>
      <div class="sub">${over ? `${egp(Math.abs(left))} over budget` : `${egp(left)} left · ${daysLeft}d remaining`}</div>
    </div>
  </div>`;
}

function cashflowChart(f, height = 165) {
  const daysInMonth = f.daysInMonth || 30;
  const allowance = (f.budget || 0) / daysInMonth;
  let data = f.daily14;
  if (!data || !data.length) {
    const map = Object.fromEntries((f.daily || []).map(d => [d.date, d.total]));
    data = []; const now = new Date();
    for (let i = 13; i >= 0; i--) { const d = new Date(now); d.setDate(now.getDate() - i); const k = ymd(d); data.push({ date: k, expense: map[k] || 0, income: 0 }); }
  }
  const W = 520, H = height, padL = 8, padR = 8, padT = 16, padB = 24;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const maxVal = Math.max(allowance * 1.25, ...data.map(d => d.expense), 100);
  const y = v => padT + plotH - (v / maxVal) * plotH;
  const step = plotW / data.length;
  const barW = Math.max(8, step * 0.44);
  const uid = 'cf_' + Math.random().toString(36).slice(2, 6);
  const pts = data.map((d, i) => [padL + i * step + step / 2, y(d.expense)]);
  const linePath = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L${pts[pts.length - 1][0].toFixed(1)},${(padT + plotH).toFixed(1)} L${pts[0][0].toFixed(1)},${(padT + plotH).toFixed(1)} Z`;
  const allowY = y(allowance);
  const bars = data.map((d, i) => {
    const cx = padL + i * step + step / 2;
    const bh = Math.max(d.expense > 0 ? 3 : 0, (d.expense / maxVal) * plotH);
    const over = allowance > 0 && d.expense > allowance;
    const tipTxt = `<b>${d.date.slice(5)}</b><br>Spent: ${egp(d.expense)}${d.income ? `<br>Income: +${egp(d.income)}` : ''}<br>Allowance: ${egp(allowance)}/d`;
    const lbl = i === 0 || i === 6 || i === 13 ? `<text x="${cx}" y="${H - 5}" text-anchor="middle" fill="#b4b9ce" font-size="10">${d.date.slice(5)}</text>` : '';
    return `<rect x="${(cx - barW / 2).toFixed(1)}" y="${(padT + plotH - bh).toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="4" fill="url(#${over ? uid + 'o' : uid + 'b'})"/>
      <circle cx="${cx.toFixed(1)}" cy="${y(d.expense).toFixed(1)}" r="${d.expense > 0 ? 3 : 1.5}" fill="${over ? '#fb923c' : '#a78bfa'}"/>
      <rect class="hit" x="${(padL + i * step).toFixed(1)}" y="${padT}" width="${step.toFixed(1)}" height="${plotH}" fill="transparent" data-tip="${esc(tipTxt)}"/>${lbl}`;
  }).join('');
  return `<div class="chart-legend" style="margin-bottom:8px">
      <span><i class="swatch" style="background:linear-gradient(135deg,#a78bfa,#fb923c)"></i>Daily Spend</span>
      <span><i class="swatch-line"></i>Daily Allowance (${egp(allowance)})</span>
    </div>
    <svg class="svg-chart" viewBox="0 0 ${W} ${H}">
      <defs>
        <linearGradient id="${uid}a" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#a78bfa" stop-opacity=".34"/><stop offset="65%" stop-color="#fb923c" stop-opacity=".14"/><stop offset="100%" stop-color="#fb923c" stop-opacity="0"/></linearGradient>
        <linearGradient id="${uid}b" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#a78bfa" stop-opacity=".85"/><stop offset="100%" stop-color="#8b5cf6" stop-opacity=".35"/></linearGradient>
        <linearGradient id="${uid}o" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#fb923c" stop-opacity=".95"/><stop offset="100%" stop-color="#f97316" stop-opacity=".45"/></linearGradient>
      </defs>
      <path d="${areaPath}" fill="url(#${uid}a)"/>
      <path d="${linePath}" fill="none" stroke="#a78bfa" stroke-width="1.8" stroke-opacity=".75"/>
      <line x1="${padL}" y1="${allowY.toFixed(1)}" x2="${W - padR}" y2="${allowY.toFixed(1)}" stroke="#fb923c" stroke-width="1.4" stroke-dasharray="5 4" stroke-opacity=".85"/>
      ${bars}
    </svg>`;
}

function habitConsistencyWidget(habits) {
  const total = Math.max(1, habits.length);
  const counts = {};
  for (const h of habits) for (const d of (h.history || [])) counts[d] = (counts[d] || 0) + 1;
  const now = new Date();
  const days7 = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now); d.setDate(now.getDate() - i);
    const k = ymd(d), c = counts[k] || 0;
    days7.push({ k, lbl: 'SMTWTFS'[d.getDay()], c, pct: c / total });
  }
  const W = 240, H = 96, pT = 10, pB = 20, pH = H - pT - pB, step = W / 7, bw = 18;
  const uid = 'hc_' + Math.random().toString(36).slice(2, 6);
  const pts = days7.map((d, i) => [i * step + step / 2, pT + pH - d.pct * pH]);
  const spark = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
  const bars7 = days7.map((d, i) => {
    const cx = i * step + step / 2, bh = Math.max(3, d.pct * pH);
    const tipTxt = `<b>${d.k.slice(5)}</b><br>${d.c}/${habits.length} habits (${Math.round(d.pct * 100)}%)`;
    return `<rect x="${(cx - bw / 2).toFixed(1)}" y="${(pT + pH - bh).toFixed(1)}" width="${bw}" height="${bh.toFixed(1)}" rx="5" fill="url(#${uid})"/>
      <circle cx="${cx.toFixed(1)}" cy="${(pT + pH - d.pct * pH).toFixed(1)}" r="3" fill="#fb923c"/>
      <text x="${cx.toFixed(1)}" y="${H - 4}" text-anchor="middle" fill="#b4b9ce" font-size="10">${d.lbl}</text>
      <rect class="hit" x="${(i * step).toFixed(1)}" y="${pT}" width="${step.toFixed(1)}" height="${pH}" fill="transparent" data-tip="${esc(tipTxt)}"/>`;
  }).join('');
  let grid28 = '';
  for (let i = 27; i >= 0; i--) {
    const d = new Date(now); d.setDate(now.getDate() - i);
    const k = ymd(d), c = counts[k] || 0, ratio = c / total;
    const lvl = c === 0 ? '' : ratio >= 1 ? 'l4' : ratio >= 0.66 ? 'l3' : ratio >= 0.34 ? 'l2' : 'l1';
    grid28 += `<span class="${lvl} ${k === TODAY() ? 'today' : ''}" data-tip="<b>${k}</b><br>${c}/${habits.length} habits"></span>`;
  }
  return `<div class="consistency-grid">
    <div>
      <div class="muted" style="font-size:11.5px;margin-bottom:6px">7-Day Completion</div>
      <svg class="svg-chart" viewBox="0 0 ${W} ${H}">
        <defs><linearGradient id="${uid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#fb923c" stop-opacity=".88"/><stop offset="100%" stop-color="#a78bfa" stop-opacity=".32"/></linearGradient></defs>
        ${bars7}
        <path d="${spark}" fill="none" stroke="#fb923c" stroke-width="1.8" stroke-opacity=".85"/>
      </svg>
    </div>
    <div>
      <div class="muted" style="font-size:11.5px;margin-bottom:6px">28-Day Heatmap</div>
      <div class="heat28">${grid28}</div>
    </div>
  </div>`;
}

function focusTimerWidget(schedule, focus, stats = focusStatsCache) {
  const info = computeUpNext(schedule, focus);
  const pct = ((pomo.preset * 60 - pomo.left) / (pomo.preset * 60)) * 100;
  return `<div class="row between wrap" style="margin-bottom:6px">
      <div class="row" style="gap:6px">
        <button class="btn sm ${pomo.preset === 25 ? 'active-pill' : ''}" data-a="preset" data-m="25">25m</button>
        <button class="btn sm ${pomo.preset === 50 ? 'active-pill' : ''}" data-a="preset" data-m="50">50m</button>
      </div>
      <div class="row" style="gap:6px">
        <button class="btn sm primary" id="pomoStartBtn" data-a="pomoToggle">${pomo.running ? 'Pause' : 'Start'}</button>
        <button class="btn sm" data-a="pomoReset">Reset</button>
      </div>
    </div>
    <div class="pomo-display ${pomo.running ? 'running' : ''}" id="pomoDisplay">${fmtTimer(pomo.left)}</div>
    <div class="bar"><div id="pomoBar" style="width:${Math.max(0, Math.min(100, pct))}%"></div></div>
    <div class="study-stats">
      <span>Today <b>${fmtHrs(stats?.today_min || 0)}</b></span>
      <span>7d <b>${fmtHrs(stats?.week_min || 0)}</b></span>
    </div>
    <div class="upnext-box" id="upNextBox">
      <div style="min-width:0"><div class="lbl">${esc(info.label)}</div><div class="title">${esc(info.title)}</div></div>
      <span class="cd">${esc(info.badge)}</span>
    </div>`;
}

function heat(hist, weeks = 20) {
  const set = new Set(hist), t = new Date(); const start = new Date(t); start.setDate(t.getDate() - (weeks * 7 - 1)); start.setDate(start.getDate() - start.getDay());
  let h = ''; for (let d = new Date(start); d <= t; d.setDate(d.getDate() + 1)) { const k = ymd(d); h += `<span class="${set.has(k) ? 'on' : ''} ${k === TODAY() ? 'today' : ''}" data-tip="${k}${set.has(k) ? ' · Done' : ''}"></span>`; } return `<div class="heat">${h}</div>`;
}
function weekStrip(hist) { const set = new Set(hist), t = new Date(); let h = ''; for (let i = 6; i >= 0; i--) { const d = new Date(t); d.setDate(t.getDate() - i); h += `<span class="${set.has(ymd(d)) ? 'on' : ''}" data-tip="${ymd(d)}">${'SMTWTFS'[d.getDay()]}</span>`; } return `<div class="week">${h}</div>`; }
const habitCard = (h, big) => `<div class="glass habit"><div class="row between"><div class="row"><span style="font-size:22px">${esc(h.icon)}</span><b>${esc(h.name)}</b></div>
  <button class="btn sm ${h.doneToday ? 'primary' : ''}" data-a="checkin" data-id="${h.id}" data-done="${h.doneToday ? 0 : 1}">${h.doneToday ? '✓ Done' : 'Check in'}</button></div>
  <div class="streaks"><div><b class="streak-flame">🔥 ${h.current}</b>current</div><div><b>${h.longest}</b>longest</div><div><b>${h.total}</b>total</div></div>${big ? heat(h.history) : weekStrip(h.history)}</div>`;
const quickTask = (extra = '') => `<form class="inline" data-form="task"><input name="title" placeholder="Add a task…" required>${prioSelect()}${extra}<button class="btn primary">Add</button></form>`;
const schedTaskRow = (t, schedInfo) => {
  const isMatch = schedInfo && schedInfo.id && String(t.id) === schedInfo.id;
  const cls = isMatch ? (schedInfo.status === 'now' ? ' happening-now' : ' next-up') : '';
  return `<div class="item ${t.done ? 'done' : ''}${cls}" data-sched-id="${esc(t.id)}">
  <button class="chk ${t.done ? 'on' : ''}" data-a="toggle" data-id="${t.id}" aria-label="Complete">${t.done ? '✓' : ''}</button>
  <span class="t">${t.start ? `<span class="mono tnum" style="color:var(--orange);margin-right:6px">${fmt12(t.start)}</span>` : ''}${esc(t.title)}${gBadge(t)}</span>
  <span class="next-chip"${isMatch ? '' : ' hidden'}>${schedInfo?.status === 'now' ? 'Now' : 'Next'}</span>
  <button class="btn sm ghost" data-a="edit" data-id="${t.id}" aria-label="Edit">✎</button></div>`;
};
const txForm = (cats) => `<form class="inline" data-form="tx"><select name="type"><option value="expense">Expense</option><option value="income">Income</option></select>
  <input name="amount" type="number" step="0.01" min="0" placeholder="EGP" required style="width:110px"><select name="category">${cats.map(c => `<option>${c}</option>`).join('')}<option>Salary</option></select>
  <input name="note" type="text" placeholder="Note"><button class="btn primary">Log</button></form>`;
const txFormCompact = (cats) => `<form class="stack" data-form="tx">
  <div class="row-2"><select name="type"><option value="expense">Expense</option><option value="income">Income</option></select>
  <input name="amount" type="number" step="0.01" min="0" placeholder="EGP" required></div>
  <select name="category">${cats.map(c => `<option>${c}</option>`).join('')}<option>Salary</option></select>
  <input name="note" type="text" placeholder="Note (optional)">
  <button class="btn primary" style="margin-top:auto">Log Transaction</button></form>`;

// ---------- views ----------
const views = {
  async overview() {
    const o = await api('GET', '/api/overview'), f = o.finance, fit = o.fitness || { calories: 0, calorie_target: 2400, protein_g: 0, protein_target: 160, today_workouts: [] };
    todayScheduleCache = o.schedule; focusCache = o.focus; focusStatsCache = o.focus_stats || focusStatsCache;
    const done = o.habits.filter(h => h.doneToday).length, best = Math.max(0, ...o.habits.map(h => h.current));
    const schedInfo = computeNextScheduleEvent(o.schedule);
    const sortedSched = [...o.schedule].sort((a, b) => (a.done - b.done) || String(a.start || '99:99').localeCompare(String(b.start || '99:99')));
    const daysLeft = f.remainingDays || 1, safeDaily = Math.max(0, (f.budget - f.expense) / daysLeft);
    const calLeft = Math.max(0, Math.round(fit.calorie_target - fit.calories));
    const proLeft = Math.max(0, Math.round(fit.protein_target - fit.protein_g));
    const woCount = (fit.today_workouts || []).length;
    const brief = o.brief || {};
    const cds = o.countdowns || [];
    return `<div class="bento">
    <!-- Row 1: Focus Queue (7) + Today's Schedule (5) -->
    <div class="glass card span-7">
      <h2><span>Focus Queue <span class="muted" style="font-family:Inter;text-transform:none;font-weight:400;letter-spacing:0">· top 3</span></span><button class="btn sm" data-a="brief">📋 Paste Brief</button></h2>
      ${o.focus.length ? `<div class="focus">${o.focus.map((t, i) => `<div class="f ${t.priority}"><div><div class="n">0${i + 1} · ${t.priority.toUpperCase()}${gBadge(t)}</div><div style="font-weight:600;margin-bottom:10px">${esc(t.title)}</div></div><button class="btn sm" style="align-self:flex-start" data-a="toggle" data-id="${t.id}">Mark done</button></div>`).join('')}</div>` : '<div class="empty">Nothing pending — enjoy the free time 🎉</div>'}
      <div style="margin-top:auto;padding-top:14px">${quickTask()}</div>
    </div>
    <div class="glass card span-5">
      <h2>
        <span class="sched-head">
          <span>Today's Schedule</span>
          <span class="sched-cd tnum${schedInfo.status === 'now' ? ' now' : schedInfo.status === 'clear' ? ' clear' : ''}" id="schedCountdown">${esc(schedInfo.pill)}</span>
        </span>
        <button class="btn sm ghost" onclick="go('planner')">Open →</button>
      </h2>
      <div class="list" id="schedList">${sortedSched.length ? sortedSched.map(t => schedTaskRow(t, schedInfo)).join('') : '<div class="empty">No tasks scheduled today</div>'}</div>
    </div>

    <!-- Row 2: Study Focus Timer (4) + Habits & Consistency (8) -->
    <div class="glass card span-4">
      <h2>Study Focus Timer</h2>
      ${focusTimerWidget(o.schedule, o.focus, o.focus_stats)}
    </div>
    <div class="glass card span-8">
      <h2><span>Habits & Consistency</span><span class="row" style="gap:8px"><span class="streak-badge">🔥 Best ${best}d</span><button class="btn sm ghost" onclick="go('habits')">Open →</button></span></h2>
      <div class="habits-split">
        <div>
          <div class="row between" style="margin-bottom:10px"><div class="stat" style="font-size:22px">${done}/${o.habits.length} <small>completed today</small></div></div>
          ${habitConsistencyWidget(o.habits)}
        </div>
        <div class="list">${o.habits.map(h => `<div class="item"><button class="chk ${h.doneToday ? 'on' : ''}" data-a="checkin" data-id="${h.id}" data-done="${h.doneToday ? 0 : 1}">${h.doneToday ? '✓' : ''}</button><span class="t">${esc(h.icon)} ${esc(h.name)}</span><span class="streak-badge">🔥 ${h.current}</span></div>`).join('')}</div>
      </div>
    </div>

    <!-- Row 3: Finance & Quick Entry (4 + 5 + 3) -->
    <div class="glass card span-4">
      <h2>Safe-to-Spend <button class="btn sm ghost" data-a="goal">Budget</button></h2>
      ${safeToSpendWidget(f)}
      <div style="margin-top:auto;padding-top:14px;border-top:1px solid var(--border-soft)">${goalBar(f.savings)}</div>
    </div>
    <div class="glass card span-5">
      <h2>Cashflow & 14-Day Spend <button class="btn sm ghost" onclick="go('finance')">Open →</button></h2>
      ${cashflowChart(f, 165)}
    </div>
    <div class="glass card span-3">
      <h2>Quick Log (EGP)</h2>
      ${txFormCompact(o.categories.slice(0, 6))}
    </div>

    <!-- Row 4: Morning Brief Snapshot (7) + Exam / Deadline Countdowns (5) -->
    <div class="glass card span-7">
      <h2><span>Morning Brief Snapshot</span><button class="btn sm ghost" data-a="editBrief">✎ Edit Brief</button></h2>
      ${brief.note || brief.headline ? `<div class="brief-note">${brief.headline ? `<b>${esc(brief.headline)}</b> — ` : ''}${esc(brief.note)}</div>` : `<div class="muted" style="font-size:13px">No morning brief note set yet — update via <code>PATCH /api/brief</code> or click Edit Brief.</div>`}
      <div class="brief-strip">
        <div class="brief-pill"><div class="lbl">Top Tasks</div><div class="val">${o.focus.length} open</div></div>
        <div class="brief-pill"><div class="lbl">Safe / Day</div><div class="val">${egp(safeDaily)}</div></div>
        <div class="brief-pill"><div class="lbl">Nutrition Left</div><div class="val">${calLeft} kcal · ${proLeft}g P</div></div>
        <div class="brief-pill"><div class="lbl">Workout Today</div><div class="val">${woCount ? `${woCount} logged` : 'Pending'}</div></div>
      </div>
    </div>
    <div class="glass card span-5">
      <h2><span>Countdowns</span><button class="btn sm" data-a="addCd">+ Add</button></h2>
      ${cds.length ? `<div class="cd-grid">${cds.map(c => `<div class="cd-card" style="--cd-color:${esc(c.color)}">
        <button class="btn sm ghost cd-del" data-a="delCd" data-id="${c.id}" aria-label="Delete">✕</button>
        <div class="cat">${esc(c.category)}</div>
        <div class="days">${c.days_left === 0 ? 'TODAY' : c.days_left > 0 ? `${c.days_left}d` : `${Math.abs(c.days_left)}d ago`}</div>
        <div class="nm">${esc(c.title)}</div>
        <div class="dt">${c.target_date}</div>
      </div>`).join('')}</div>` : '<div class="empty">No exams or deadlines pinned yet</div>'}
    </div>
    </div>`;
  },

  async desk() {
    const o = await api('GET', '/api/overview');
    todayScheduleCache = o.schedule; focusCache = o.focus; focusStatsCache = o.focus_stats || focusStatsCache;
    const schedInfo = computeNextScheduleEvent(o.schedule);
    const fit = o.fitness || { calories: 0, calorie_target: 2400, protein_g: 0, protein_target: 160 };
    const now = new Date();
    const dateStr = now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    return `<div class="desk-wrap">
      <div class="desk-top">
        <div>
          <div class="desk-clock" id="deskClock">${fmtClock12(now)}</div>
          <div class="desk-date">${dateStr}</div>
        </div>
        <div class="row" style="gap:10px;flex-wrap:wrap">
          <span class="sched-cd tnum${schedInfo.status === 'now' ? ' now' : schedInfo.status === 'clear' ? ' clear' : ''}" id="schedCountdown" style="font-size:13.5px;padding:7px 14px">${esc(schedInfo.pill)}</span>
          <button class="btn sm" data-a="exitDesk">✕ Exit Desk Mode</button>
        </div>
      </div>
      <div class="desk-grid">
        <div class="glass card span-4">
          <h2>Study Focus Timer</h2>
          ${focusTimerWidget(o.schedule, o.focus, o.focus_stats)}
        </div>
        <div class="glass card span-4">
          <h2>Today's Top 3 Focus</h2>
          <div class="list">${o.focus.length ? o.focus.map(t => `<div class="item">
            <button class="chk" data-a="toggle" data-id="${t.id}" aria-label="Complete"></button>
            <span class="t">${esc(t.title)}</span>
            <span class="tag ${t.priority}">${t.priority}</span>
          </div>`).join('') : '<div class="empty">All clear 🎉</div>'}</div>
        </div>
        <div class="glass card span-4">
          <h2>Calories & Protein</h2>
          ${nutritionRing(fit)}
        </div>
      </div>
    </div>`;
  },

  async planner() {
    const [day, all, todayTasks] = await Promise.all([
      api('GET', '/api/tasks?date=' + plannerDate),
      api('GET', '/api/tasks?done=false'),
      plannerDate === TODAY() ? Promise.resolve(null) : api('GET', '/api/tasks?date=' + TODAY())
    ]);
    todayScheduleCache = todayTasks || day;
    const backlog = all.filter(t => !t.date || t.date !== plannerDate);
    const timed = day.filter(t => t.start);
    const nowH = new Date().getHours(), isToday = plannerDate === TODAY();
    let slots = ''; for (let h = 6; h <= 23; h++) {
      const bl = timed.filter(t => +t.start.split(':')[0] === h).sort((a, b) => a.start.localeCompare(b.start));
      slots += `<div class="slot ${isToday && h === nowH ? 'now' : ''}"><div class="h">${fmtHour12(h)}</div><div class="blocks">${bl.map(t => `<div class="block ${t.priority} ${t.done ? 'done' : ''}"><button class="chk ${t.done ? 'on' : ''}" data-a="toggle" data-id="${t.id}">${t.done ? '✓' : ''}</button><span class="t">${esc(t.title)}${gBadge(t)} <span class="muted mono">${fmt12(t.start)} · ${t.duration}m</span></span><button class="btn sm ghost" data-a="edit" data-id="${t.id}">✎</button></div>`).join('')}</div></div>`;
    }
    const pr = p => day.filter(t => t.priority === p);
    return `<div class="bento">
    <div class="glass card span-7"><h2><span class="row"><button class="btn sm" data-a="day" data-n="-1">‹</button><input type="date" id="pdate" value="${plannerDate}"><button class="btn sm" data-a="day" data-n="1">›</button><button class="btn sm" data-a="day" data-n="0">Today</button></span></h2>
      ${quickTask(`<input name="start" type="time" title="Start time"><input name="duration" type="number" min="5" step="5" value="30" style="width:80px" title="Minutes">`)}
      <div class="timeline" style="margin-top:14px">${slots}</div></div>
    <div class="span-5" style="display:flex;flex-direction:column;gap:16px">
      <div class="glass card"><h2>Study Focus & Up Next</h2>${focusTimerWidget(todayScheduleCache, focusCache, focusStatsCache)}</div>
      ${['high', 'medium', 'low'].map(p => `<div class="glass card"><h2><span class="tag ${p}">${p}</span><span>${pr(p).filter(t => t.done).length}/${pr(p).length}</span></h2><div class="list">${pr(p).length ? pr(p).map(taskRow).join('') : '<div class="empty">—</div>'}</div></div>`).join('')}
      <div class="glass card"><h2>Backlog / Other days</h2><div class="list">${backlog.length ? backlog.map(t => taskRow(t) + `<button class="btn sm" style="align-self:flex-end;margin-top:-4px" data-a="pull" data-id="${t.id}">→ Schedule on this day</button>`).join('') : '<div class="empty">Backlog clear</div>'}</div></div></div></div>`;
  },

  async finance() {
    const [s, tx] = await Promise.all([api('GET', '/api/finance/summary?month=' + finMonth), api('GET', '/api/transactions?month=' + finMonth)]);
    return `<div class="row" style="margin-bottom:16px"><button class="btn sm" data-a="month" data-n="-1">‹</button><input type="month" id="fmonth" value="${finMonth}"><button class="btn sm" data-a="month" data-n="1">›</button></div>
    <div class="bento">
    <div class="glass card span-4 half"><h2>Income</h2><div class="stat pos">${egp(s.income)}</div><div class="muted" style="margin-top:6px">Net ${egp(s.net)} · Balance ${egp(s.balance)}</div></div>
    <div class="glass card span-4 half"><h2>Spent</h2><div class="stat">${egp(s.expense)}</div><div class="bar ${s.expense > s.budget ? 'warn' : ''}" style="margin-top:10px"><div style="width:${Math.min(100, s.expense / (s.budget || 1) * 100)}%"></div></div><div class="muted" style="margin-top:6px">Budget ${egp(s.budget)}</div></div>
    <div class="glass card span-4"><h2>Safe-to-Spend <button class="btn sm ghost" data-a="goal">Edit</button></h2>${safeToSpendWidget(s)}</div>
    <div class="glass card span-7"><h2>Cashflow & 14-Day Spend vs Allowance</h2>${cashflowChart(s, 185)}</div>
    <div class="glass card span-5"><h2>Category Breakdown</h2>${donut(s.byCategory, 160)}</div>
    <div class="glass card span-5"><h2>Quick Log</h2>${txForm(CATS)}<div style="margin-top:20px;padding-top:16px;border-top:1px solid var(--border-soft)"><h2>Savings Goal <button class="btn sm ghost" data-a="goal">Edit</button></h2>${goalBar(s.savings)}</div></div>
    <div class="glass card span-7"><h2>Transactions</h2><div class="list">${tx.map(t => `<div class="item"><span class="mono muted">${t.date.slice(5)}</span><span class="t">${esc(t.category)} <span class="muted">${esc(t.note)}</span></span><b class="${t.type === 'income' ? 'pos' : ''}">${t.type === 'income' ? '+' : '−'}${egp(t.amount)}</b><button class="btn sm ghost" data-a="deltx" data-id="${t.id}">✕</button></div>`).join('') || '<div class="empty">No transactions this month</div>'}</div></div></div>`;
  },

  async habits() {
    const hs = await api('GET', '/api/habits');
    return `<form class="inline" data-form="habit" style="margin-bottom:16px"><input name="icon" value="✅" style="width:60px"><input name="name" type="text" placeholder="New habit…" required><button class="btn primary">Add habit</button></form>
    <div class="bento">
      <div class="glass card span-12"><h2>Consistency Overview</h2>${habitConsistencyWidget(hs)}</div>
      ${hs.map(h => `<div class="span-6" style="position:relative">${habitCard(h, true)}<button class="btn sm ghost" style="position:absolute;top:14px;right:104px" data-a="delhabit" data-id="${h.id}" title="Delete">🗑</button></div>`).join('')}
    </div>`;
  },

  async fitness() {
    const s = await api('GET', '/api/fitness/summary?date=' + fitDate);
    fitnessCache = s;
    const calPct = s.calorie_target ? Math.min(100, (s.calories / s.calorie_target) * 100) : 0;
    const proPct = s.protein_target ? Math.min(100, (s.protein_g / s.protein_target) * 100) : 0;
    const calOver = s.calorie_target && s.calories > s.calorie_target;
    const dayWorkouts = s.today_workouts || [];
    const workoutsToShow = dayWorkouts.length ? dayWorkouts : (fitDate === TODAY() ? (s.recent_workouts || []) : []);
    const workoutsTitle = dayWorkouts.length ? `Workouts (${fitDate})` : (fitDate === TODAY() && (s.recent_workouts || []).length ? 'Recent Workouts' : `Workouts (${fitDate})`);

    // Bodyweight trend points (oldest -> newest)
    const bwPts = [...(s.bodyweight || [])].reverse().map(b => ({ date: b.log_date, value: b.weight_kg }));
    // Exercise max-weight progression dropdown & points
    const exNames = [...new Set((s.all_workouts || []).filter(w => w.weight_kg > 0).map(w => w.exercise))].sort();
    if (!selectedExercise || !exNames.includes(selectedExercise)) selectedExercise = exNames[0] || '';
    const exMap = {};
    for (const w of (s.all_workouts || [])) {
      if (w.exercise === selectedExercise && w.weight_kg > 0) {
        exMap[w.log_date] = Math.max(exMap[w.log_date] || 0, w.weight_kg);
      }
    }
    const exPts = Object.entries(exMap).sort((a, b) => a[0].localeCompare(b[0])).map(([date, value]) => ({ date, value }));

    return `${s.schemaPending ? `<div class="schema-banner">Some new Fitness tables aren't in Supabase yet. Re-run <code>schema.sql</code> in your Supabase SQL Editor to activate presets, templates, bodyweight, meals, and workouts.</div>` : ''}
    <div class="row" style="margin-bottom:16px">
      <button class="btn sm" data-a="fitday" data-n="-1">‹</button>
      <input type="date" id="fitdate" value="${fitDate}">
      <button class="btn sm" data-a="fitday" data-n="1">›</button>
      <button class="btn sm" data-a="fitday" data-n="0">Today</button>
    </div>
    <div class="bento">
      <!-- Calories & Macros -->
      <div class="glass card span-6">
        <h2>Daily Calories & Macros <button class="btn sm ghost" data-a="fitTargets">Targets</button></h2>
        <div class="row between" style="align-items:baseline">
          <div class="stat ${calOver ? 'neg' : ''}">${Math.round(s.calories)} <small>/ ${s.calorie_target} kcal</small></div>
          <span class="muted mono tnum">${Math.max(0, Math.round(s.calorie_target - s.calories))} kcal left</span>
        </div>
        <div class="bar ${calOver ? 'warn' : ''}" style="margin:10px 0 4px"><div style="width:${calPct}%"></div></div>
        <div class="macro-grid">
          <div class="macro-box">
            <div class="lbl">Protein</div>
            <div class="val">${Math.round(s.protein_g)}g <small class="muted" style="font-size:11px;font-weight:500">/ ${s.protein_target}g</small></div>
            <div class="bar" style="height:6px;margin-top:6px"><div style="width:${proPct}%"></div></div>
          </div>
          <div class="macro-box"><div class="lbl">Carbs</div><div class="val">${Math.round(s.carbs_g)}g</div></div>
          <div class="macro-box"><div class="lbl">Fat</div><div class="val">${Math.round(s.fat_g)}g</div></div>
        </div>
      </div>

      <!-- Log Meal + Saved Meal Presets -->
      <div class="glass card span-6">
        <h2>Log Meal & Presets</h2>
        ${(s.presets || []).length ? `<div class="chip-row" style="margin-bottom:10px">${s.presets.map(p => `<span class="preset-chip" data-a="usePreset" data-id="${p.id}" title="Tap to log ${esc(p.name)}">${esc(p.name)} <span class="muted mono">${Math.round(p.calories)}</span><span class="x" data-a="delPreset" data-id="${p.id}" title="Delete preset">✕</span></span>`).join('')}</div>` : ''}
        <form class="stack" data-form="calorie">
          <div class="row-2">
            <input name="meal_name" type="text" placeholder="Meal (e.g. Chicken & Rice)" required>
            <input name="calories" type="number" min="0" step="1" placeholder="Calories (kcal)" required>
          </div>
          <div class="macro-grid" style="margin-top:0">
            <input name="protein_g" type="number" min="0" step="0.5" placeholder="Protein (g)">
            <input name="carbs_g" type="number" min="0" step="0.5" placeholder="Carbs (g)">
            <input name="fat_g" type="number" min="0" step="0.5" placeholder="Fat (g)">
          </div>
          <div class="row between wrap" style="gap:8px">
            <label class="row" style="gap:6px;font-size:12.5px;color:var(--muted);cursor:pointer"><input type="checkbox" name="save_preset" style="width:auto"> Save as Preset</label>
            <button class="btn primary sm" style="width:auto">Add Meal</button>
          </div>
        </form>
      </div>

      <!-- Trend Sparklines: Bodyweight & Strength -->
      <div class="glass card span-6">
        <h2>Bodyweight Trend</h2>
        ${sparklineSvg(bwPts, ' kg', '#4ECDC4')}
        <form class="inline" data-form="bodyweight" style="margin-top:12px">
          <input name="weight_kg" type="number" step="0.1" min="20" max="300" placeholder="Today's kg" required style="width:120px">
          <input name="notes" type="text" placeholder="Note (optional)">
          <button class="btn primary sm">Log kg</button>
        </form>
      </div>
      <div class="glass card span-6">
        <h2><span>Strength Progression</span>${exNames.length ? `<select id="exTrendSel" style="padding:4px 9px;font-size:12px;border-radius:999px">${exNames.map(n => `<option value="${esc(n)}" ${n === selectedExercise ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>` : ''}</h2>
        ${sparklineSvg(exPts, ' kg', '#F2A65A')}
      </div>

      <!-- Meal Logs -->
      <div class="glass card span-6">
        <h2>Meal Logs (${fitDate})</h2>
        <div class="list">${s.meals.length ? s.meals.map(m => `<div class="item">
          <span class="t"><b>${esc(m.meal_name)}</b> ${m.created_at ? `<span class="muted mono tnum" style="font-size:11px">${fmtIso12(m.created_at)}</span> ` : ''}<span class="muted mono tnum" style="font-size:12px">P:${Math.round(m.protein_g)}g C:${Math.round(m.carbs_g)}g F:${Math.round(m.fat_g)}g</span>${m.notes ? ` <span class="muted" style="font-size:12px">· ${esc(m.notes)}</span>` : ''}</span>
          <span class="streak-badge">${Math.round(m.calories)} kcal</span>
          <button class="btn sm ghost" data-a="editcal" data-id="${m.id}" aria-label="Edit meal">✎</button>
          <button class="btn sm ghost" data-a="delcal" data-id="${m.id}" aria-label="Delete meal">✕</button>
        </div>`).join('') : '<div class="empty">No meals logged for this day</div>'}</div>
      </div>

      <!-- Gym Workout Log + Reusable Templates -->
      <div class="glass card span-6">
        <h2><span>Gym Workouts & Templates</span><button class="btn sm ghost" data-a="addTpl">+ Template</button></h2>
        ${(s.templates || []).length ? `<div class="chip-row" style="margin-bottom:12px">${s.templates.map(t => `<span class="preset-chip" data-a="loadTpl" data-id="${t.id}" title="Load ${esc(t.name)} into ${fitDate}">⚡ ${esc(t.name)} <span class="muted">(${t.exercises.length})</span><span class="x" data-a="delTpl" data-id="${t.id}" title="Delete template">✕</span></span>`).join('')}</div>` : ''}
        <form class="stack" data-form="workout" style="margin-bottom:14px">
          <div class="row-2">
            <input name="exercise" type="text" placeholder="Exercise (e.g. Bench Press)" required>
            <input name="weight_kg" type="number" min="0" step="0.5" placeholder="Weight (kg)">
          </div>
          <div class="macro-grid" style="margin-top:0">
            <input name="sets" type="number" min="1" step="1" value="3" placeholder="Sets">
            <input name="reps" type="number" min="1" step="1" value="10" placeholder="Reps">
            <button class="btn primary">Log Set</button>
          </div>
          <input name="notes" type="text" placeholder="Notes (e.g. RPE 8, PR!)">
        </form>
        <h2 style="margin-top:4px">${workoutsTitle}</h2>
        <div class="list">${workoutsToShow.length ? workoutsToShow.map(w => `<div class="item">
          <span class="mono muted" style="font-size:11.5px">${w.log_date.slice(5)}</span>
          <span class="t"><b>${esc(w.exercise)}</b> <span class="muted mono tnum">${w.sets}×${w.reps}${w.weight_kg ? ` @ ${w.weight_kg}kg` : ''}</span>${w.notes ? ` <span class="muted" style="font-size:12px">· ${esc(w.notes)}</span>` : ''}</span>
          <button class="btn sm ghost" data-a="editwo" data-id="${w.id}" aria-label="Edit workout">✎</button>
          <button class="btn sm ghost" data-a="delwo" data-id="${w.id}" aria-label="Delete workout">✕</button>
        </div>`).join('') : '<div class="empty">No workouts logged yet</div>'}</div>
      </div>
    </div>`;
  }
};

// ---------- interactions ----------
function bind() {
  const v = $('#view');
  v.querySelectorAll('[data-form]').forEach(f => f.onsubmit = act(async e => {
    e.preventDefault(); const d = fd(f);
    if (f.dataset.form === 'task') { if (!d.start) delete d.start; if (view === 'planner') d.date = plannerDate; await api('POST', '/api/tasks', d); fb('log'); }
    if (f.dataset.form === 'tx') { await api('POST', '/api/transactions', { ...d, date: view === 'finance' && finMonth !== TODAY().slice(0, 7) ? finMonth + '-01' : undefined }); fb('log'); toast('Logged'); }
    if (f.dataset.form === 'habit') { await api('POST', '/api/habits', d); fb('log'); }
    if (f.dataset.form === 'calorie') {
      const savePreset = f.querySelector('input[name="save_preset"]')?.checked;
      await api('POST', '/api/calories', { ...d, log_date: fitDate });
      if (savePreset) {
        await api('POST', '/api/meal-presets', { name: d.meal_name, calories: d.calories, protein_g: d.protein_g, carbs_g: d.carbs_g, fat_g: d.fat_g });
        toast('Meal logged & saved as preset');
      } else toast('Meal logged');
      fb('log');
    }
    if (f.dataset.form === 'workout') { await api('POST', '/api/workouts', { ...d, log_date: fitDate }); fb('log'); toast('Workout logged'); }
    if (f.dataset.form === 'bodyweight') { await api('POST', '/api/bodyweight', { ...d, log_date: fitDate }); fb('log'); toast('Bodyweight logged'); }
    render();
  }));
  v.onclick = act(async e => {
    const b = e.target.closest('[data-a]'); if (!b) return; const id = b.dataset.id, a = b.dataset.a;
    if (a === 'delPreset' || a === 'delTpl') e.stopPropagation();
    if (a === 'toggle') { const t = (await api('GET', '/api/tasks')).find(x => String(x.id) === String(id)); if (!t) return; const nextDone = !t.done; fb(nextDone ? 'check' : 'tap'); await api('PATCH', '/api/tasks/' + encodeURIComponent(id), { done: nextDone }); if (nextDone && t.google_task_id) toast('Completed & synced to Google Tasks'); render(); }
    else if (a === 'checkin') { const done = b.dataset.done === '1'; fb(done ? 'check' : 'tap'); await api('POST', '/api/habits/checkin', { habit: id, done }); render(); }
    else if (a === 'edit') editTask(id);
    else if (a === 'brief') openBriefModal();
    else if (a === 'editBrief') editMorningBrief();
    else if (a === 'addCd') openAddCountdown();
    else if (a === 'delCd') { fb('tap'); await api('DELETE', '/api/countdowns/' + encodeURIComponent(id)); render(); }
    else if (a === 'exitDesk') { fb('tap'); go(prevView || 'overview'); }
    else if (a === 'day') { const d = new Date(plannerDate + 'T12:00'); plannerDate = b.dataset.n === '0' ? TODAY() : (d.setDate(d.getDate() + +b.dataset.n), ymd(d)); render(); }
    else if (a === 'pull') { await api('PATCH', '/api/tasks/' + encodeURIComponent(id), { date: plannerDate }); render(); }
    else if (a === 'month') { const [y, m] = finMonth.split('-'); const d = new Date(y, m - 1 + +b.dataset.n, 1); finMonth = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; render(); }
    else if (a === 'deltx') { await api('DELETE', '/api/transactions/' + encodeURIComponent(id)); render(); }
    else if (a === 'delhabit') { if (confirm('Delete this habit and its history?')) { await api('DELETE', '/api/habits/' + encodeURIComponent(id)); render(); } }
    else if (a === 'goal') editGoal();
    else if (a === 'fitTargets') editFitTargets();
    else if (a === 'fitday') { const d = new Date(fitDate + 'T12:00'); fitDate = b.dataset.n === '0' ? TODAY() : (d.setDate(d.getDate() + +b.dataset.n), ymd(d)); render(); }
    else if (a === 'editcal') editCalorie(id);
    else if (a === 'delcal') { await api('DELETE', '/api/calories/' + encodeURIComponent(id)); render(); }
    else if (a === 'usePreset') {
      const p = (fitnessCache?.presets || []).find(x => String(x.id) === String(id));
      if (!p) return;
      await api('POST', '/api/calories', { log_date: fitDate, meal_name: p.name, calories: p.calories, protein_g: p.protein_g, carbs_g: p.carbs_g, fat_g: p.fat_g });
      fb('log'); toast(`Logged ${p.name}`); render();
    }
    else if (a === 'delPreset') { fb('tap'); await api('DELETE', '/api/meal-presets/' + encodeURIComponent(id)); render(); }
    else if (a === 'loadTpl') {
      const t = (fitnessCache?.templates || []).find(x => String(x.id) === String(id));
      if (!t || !t.exercises.length) return;
      await api('POST', '/api/workouts/bulk', { workouts: t.exercises.map(ex => ({ ...ex, log_date: fitDate })) });
      fb('log'); toast(`Loaded ${t.name} (${t.exercises.length} exercises)`); render();
    }
    else if (a === 'delTpl') { await api('DELETE', '/api/workout-templates/' + encodeURIComponent(id)); render(); }
    else if (a === 'addTpl') openAddTemplate();
    else if (a === 'editwo') editWorkout(id);
    else if (a === 'delwo') { await api('DELETE', '/api/workouts/' + encodeURIComponent(id)); render(); }
    else if (a === 'preset') pomoSetPreset(+b.dataset.m);
    else if (a === 'pomoToggle') pomoToggle();
    else if (a === 'pomoReset') pomoReset();
  });
  const pd = $('#pdate'); if (pd) pd.onchange = () => { plannerDate = pd.value || TODAY(); render(); };
  const fm = $('#fmonth'); if (fm) fm.onchange = () => { finMonth = fm.value || finMonth; render(); };
  const fdEl = $('#fitdate'); if (fdEl) fdEl.onchange = () => { fitDate = fdEl.value || TODAY(); render(); };
  const exSel = $('#exTrendSel'); if (exSel) exSel.onchange = () => { selectedExercise = exSel.value; render(); };
}

// ---------- modals ----------
async function editTask(id) {
  const t = (await api('GET', '/api/tasks')).find(x => String(x.id) === String(id));
  if (!t) return;
  modal(`<h2>Edit Task</h2><form id="ef" style="display:contents"><label>Title<input name="title" value="${esc(t.title)}" required></label>
  <label>Priority${prioSelect(t.priority)}</label><label>Date (reschedule)<input name="date" type="date" value="${t.date || ''}"></label>
  <div class="row"><label style="flex:1">Start<input name="start" type="time" value="${t.start || ''}"></label><label style="flex:1">Minutes<input name="duration" type="number" value="${t.duration}"></label></div>
  <div class="row between"><button type="button" class="btn" id="del" style="color:var(--high)">Delete</button><span class="row"><button type="button" class="btn" id="cx">Cancel</button><button class="btn primary">Save</button></span></div></form>`);
  $('#cx').onclick = closeModal;
  $('#del').onclick = act(async () => { await api('DELETE', '/api/tasks/' + encodeURIComponent(id)); closeModal(); render(); });
  $('#ef').onsubmit = act(async e => { e.preventDefault(); const d = fd(e.target); d.date = d.date || null; d.start = d.start || null; await api('PATCH', '/api/tasks/' + encodeURIComponent(id), d); closeModal(); render(); });
}
async function editGoal() {
  const s = await api('GET', '/api/settings');
  modal(`<h2>Goals & Budget (EGP)</h2><form id="gf" style="display:contents"><label>Goal name<input name="savings_goal_name" value="${esc(s.savings_goal_name)}"></label>
  <label>Goal amount<input name="savings_goal" type="number" value="${s.savings_goal}"></label><label>Already saved (starting amount)<input name="savings_current" type="number" value="${s.savings_current || 0}"></label>
  <label>Monthly budget<input name="monthly_budget" type="number" value="${s.monthly_budget}"></label><div class="row between"><button type="button" class="btn" id="cx">Cancel</button><button class="btn primary">Save</button></div></form>`);
  $('#cx').onclick = closeModal;
  $('#gf').onsubmit = act(async e => { e.preventDefault(); await api('PUT', '/api/settings', fd(e.target)); closeModal(); render(); });
}
async function editFitTargets() {
  const s = await api('GET', '/api/settings');
  modal(`<h2>Daily Nutrition Targets</h2><form id="ftf" style="display:contents">
  <label>Daily Calorie Target (kcal)<input name="daily_calorie_target" type="number" min="500" value="${s.daily_calorie_target || 2400}" required></label>
  <label>Daily Protein Target (g)<input name="daily_protein_target" type="number" min="20" value="${s.daily_protein_target || 160}" required></label>
  <div class="row between"><button type="button" class="btn" id="cx">Cancel</button><button class="btn primary">Save</button></div></form>`);
  $('#cx').onclick = closeModal;
  $('#ftf').onsubmit = act(async e => { e.preventDefault(); await api('PUT', '/api/settings', fd(e.target)); closeModal(); render(); });
}
async function editCalorie(id) {
  const m = (await api('GET', '/api/calories?date=' + fitDate)).find(x => String(x.id) === String(id));
  if (!m) return;
  modal(`<h2>Edit Meal</h2><form id="ecf" style="display:contents">
  <label>Meal name<input name="meal_name" value="${esc(m.meal_name)}" required></label>
  <div class="row"><label style="flex:1">Calories<input name="calories" type="number" value="${m.calories}" required></label><label style="flex:1">Date<input name="log_date" type="date" value="${m.log_date}"></label></div>
  <div class="row"><label style="flex:1">Protein (g)<input name="protein_g" type="number" step="0.5" value="${m.protein_g}"></label><label style="flex:1">Carbs (g)<input name="carbs_g" type="number" step="0.5" value="${m.carbs_g}"></label><label style="flex:1">Fat (g)<input name="fat_g" type="number" step="0.5" value="${m.fat_g}"></label></div>
  <label>Notes<input name="notes" value="${esc(m.notes)}"></label>
  <div class="row between"><button type="button" class="btn" id="del" style="color:var(--high)">Delete</button><span class="row"><button type="button" class="btn" id="cx">Cancel</button><button class="btn primary">Save</button></span></div></form>`);
  $('#cx').onclick = closeModal;
  $('#del').onclick = act(async () => { await api('DELETE', '/api/calories/' + encodeURIComponent(id)); closeModal(); render(); });
  $('#ecf').onsubmit = act(async e => { e.preventDefault(); await api('PATCH', '/api/calories/' + encodeURIComponent(id), fd(e.target)); closeModal(); render(); });
}
async function editWorkout(id) {
  const w = (await api('GET', '/api/workouts')).find(x => String(x.id) === String(id));
  if (!w) return;
  modal(`<h2>Edit Workout</h2><form id="ewf" style="display:contents">
  <label>Exercise<input name="exercise" value="${esc(w.exercise)}" required></label>
  <div class="row"><label style="flex:1">Sets<input name="sets" type="number" min="1" value="${w.sets}" required></label><label style="flex:1">Reps<input name="reps" type="number" min="1" value="${w.reps}" required></label><label style="flex:1">Weight (kg)<input name="weight_kg" type="number" step="0.5" value="${w.weight_kg}"></label></div>
  <label>Date<input name="log_date" type="date" value="${w.log_date}"></label>
  <label>Notes<input name="notes" value="${esc(w.notes)}"></label>
  <div class="row between"><button type="button" class="btn" id="del" style="color:var(--high)">Delete</button><span class="row"><button type="button" class="btn" id="cx">Cancel</button><button class="btn primary">Save</button></span></div></form>`);
  $('#cx').onclick = closeModal;
  $('#del').onclick = act(async () => { await api('DELETE', '/api/workouts/' + encodeURIComponent(id)); closeModal(); render(); });
  $('#ewf').onsubmit = act(async e => { e.preventDefault(); await api('PATCH', '/api/workouts/' + encodeURIComponent(id), fd(e.target)); closeModal(); render(); });
}
function openAddCountdown() {
  modal(`<h2>Add Exam / Deadline Countdown</h2><form id="cdf" style="display:contents">
  <label>Title<input name="title" placeholder="Physics Midterm" required></label>
  <div class="row"><label style="flex:1">Target Date<input name="target_date" type="date" required></label>
  <label style="flex:1">Category<select name="category"><option>Exam</option><option>Deadline</option><option>Project</option><option>Goal</option></select></label></div>
  <label>Accent Color<select name="color"><option value="#FB923C">Warm Orange</option><option value="#A78BFA">Violet</option><option value="#4ECDC4">Teal</option><option value="#FF6B81">Rose</option></select></label>
  <div class="row between"><button type="button" class="btn" id="cx">Cancel</button><button class="btn primary">Add Countdown</button></div></form>`);
  $('#cx').onclick = closeModal;
  $('#cdf').onsubmit = act(async e => { e.preventDefault(); await api('POST', '/api/countdowns', fd(e.target)); closeModal(); toast('Countdown added'); render(); });
}
function openAddTemplate() {
  modal(`<h2>New Workout Template</h2><form id="tplf" style="display:contents">
  <label>Template Name<input name="name" placeholder="Upper Body" required></label>
  <label>Exercises (one per line: Name 4x10 40kg)<textarea name="lines" rows="5" placeholder="Incline DB Press 4x10 25kg&#10;Lat Pulldown 4x10 55kg&#10;Lateral Raises 4x15 10kg" required></textarea></label>
  <div class="row between"><button type="button" class="btn" id="cx">Cancel</button><button class="btn primary">Save Template</button></div></form>`);
  $('#cx').onclick = closeModal;
  $('#tplf').onsubmit = act(async e => {
    e.preventDefault();
    const d = fd(e.target);
    const exercises = String(d.lines || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(l => {
      const m = l.match(/^(.+?)\s+(\d+)\s*[x×]\s*(\d+)(?:\s+(\d+(?:\.\d+)?)\s*kg)?/i);
      return m ? { exercise: m[1].trim(), sets: +m[2], reps: +m[3], weight_kg: m[4] ? +m[4] : 0, notes: '' } : { exercise: l, sets: 3, reps: 10, weight_kg: 0, notes: '' };
    });
    if (!exercises.length) return toast('Add at least one exercise');
    await api('POST', '/api/workout-templates', { name: d.name, exercises });
    closeModal(); toast('Template saved'); render();
  });
}
async function editMorningBrief() {
  const s = await api('GET', '/api/settings');
  let cur = { headline: '', note: '' };
  try { cur = JSON.parse(s.daily_brief || '{}'); } catch { cur = { headline: '', note: s.daily_brief || '' }; }
  modal(`<h2>Morning Brief Snapshot</h2><form id="mbf" style="display:contents">
  <label>Headline<input name="headline" value="${esc(cur.headline || '')}" placeholder="Deep Focus Day"></label>
  <label>Brief Note<textarea name="note" rows="4" placeholder="Key priorities, reminders, or focus theme for today…">${esc(cur.note || '')}</textarea></label>
  <div class="row between"><button type="button" class="btn" id="cx">Cancel</button><button class="btn primary">Save Brief</button></div></form>`);
  $('#cx').onclick = closeModal;
  $('#mbf').onsubmit = act(async e => { e.preventDefault(); await api('PATCH', '/api/brief', fd(e.target)); closeModal(); toast('Morning brief updated'); render(); });
}

function parseBriefText(raw, defaultPri = 'medium') {
  const lines = String(raw || '').split(/\r?\n/);
  const items = [];
  let sectionPri = null;
  for (let line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (/^(#{1,4}\s+|.*:$)/.test(trimmed) && !/^([-*•◦▪]|\d+[.)]|\[[ xX]\])/.test(trimmed)) {
      if (/\b(high|urgent|top|must|critical)\b/i.test(trimmed)) sectionPri = 'high';
      else if (/\b(low|later|optional|nice)\b/i.test(trimmed)) sectionPri = 'low';
      else if (/\b(medium|normal|today|tasks)\b/i.test(trimmed)) sectionPri = 'medium';
      continue;
    }
    const isBullet = /^([-*•◦▪▸►–—]|\[[ xX]?\]|\d+[.)]|[🔴🟠🟡🟢⚡📌✅☐☑️🎯🔥])\s*/.test(trimmed);
    if (!isBullet && lines.length > 3) continue;
    let text = trimmed.replace(/^([-*•◦▪▸►–—]\s*)+/, '').replace(/^\[[ xX]?\]\s*/, '').replace(/^\d+[.)]\s*/, '');
    if (!text) continue;
    let priority = sectionPri || defaultPri;
    if (/^(🔴|🔥|⚡)|\b(high|urgent|asap)\b|\[high\]/i.test(text)) priority = 'high';
    else if (/^(🟢)|\b\[low\]\b|\blow\s*:/i.test(text)) priority = 'low';
    else if (/^(🟠|🟡)|\b\[med(ium)?\]\b|\bmed(ium)?\s*:/i.test(text)) priority = 'medium';
    text = text.replace(/^[🔴🟠🟡🟢⚡📌✅☐☑️🎯🔥]\s*/, '').replace(/\[(high|medium|med|low)\]/ig, '').replace(/^(high|medium|med|low)\s*:\s*/i, '').trim();
    let start = null;
    const tm = text.match(/^(\d{1,2}):(\d{2})\s*(am|pm)?(?:\s*[-–—]\s*\d{1,2}:\d{2}\s*(?:am|pm)?)?\s*[-–—:]?\s*(.+)$/i);
    if (tm) {
      let hh = +tm[1], mm = +tm[2];
      if (tm[3]) { const ap = tm[3].toLowerCase(); if (ap === 'pm' && hh < 12) hh += 12; if (ap === 'am' && hh === 12) hh = 0; }
      if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) { start = `${pad(hh)}:${pad(mm)}`; text = tm[4].trim(); }
    }
    if (text) items.push({ title: text, priority, date: TODAY(), ...(start ? { start } : {}) });
  }
  return items;
}
function openBriefModal() {
  modal(`<h2>📋 Paste 8:00 AM Daily Brief</h2>
  <form id="bf" style="display:contents">
    <label>Paste bullet points or your morning brief text
      <textarea name="brief" id="briefText" rows="7" placeholder="- 🔴 Finish physics problem set&#10;- 2:00 PM Math review&#10;- Pick up groceries" required></textarea>
    </label>
    <label>Default priority${prioSelect('medium')}</label>
    <div id="briefPreview" class="brief-preview"><div class="muted" style="font-size:12px;text-align:center">Detected tasks will appear here…</div></div>
    <div class="row between"><button type="button" class="btn" id="cx">Cancel</button><button class="btn primary" id="briefSubmit">Add tasks</button></div>
  </form>`);
  $('#cx').onclick = closeModal;
  const updatePreview = () => {
    const items = parseBriefText($('#briefText').value, $('#bf select[name="priority"]').value);
    const prev = $('#briefPreview'), btn = $('#briefSubmit');
    btn.textContent = items.length ? `Add ${items.length} task${items.length > 1 ? 's' : ''} to Today` : 'Add tasks';
    prev.innerHTML = items.length
      ? items.map(t => `<div class="bp-row"><span class="tag ${t.priority}">${t.priority}</span><span class="t">${esc(t.title)}</span>${t.start ? `<span class="muted mono">${fmt12(t.start)}</span>` : ''}</div>`).join('')
      : '<div class="muted" style="font-size:12px;text-align:center">Paste bullet lines (-, *, •, 1.) to extract tasks…</div>';
  };
  $('#briefText').oninput = updatePreview;
  $('#bf select[name="priority"]').onchange = updatePreview;
  $('#bf').onsubmit = act(async e => {
    e.preventDefault();
    const items = parseBriefText($('#briefText').value, $('#bf select[name="priority"]').value);
    if (!items.length) return toast('No bullet items detected');
    await api('POST', '/api/tasks/bulk', { tasks: items });
    closeModal();
    toast(`Added ${items.length} task${items.length > 1 ? 's' : ''} to Today`);
    render();
  });
}

window.go = go;
window.parseQuickAdd = parseQuickAdd;
if (location.search.includes('google_bridge_url')) history.replaceState(null, '', location.pathname + location.hash);
if (location.pathname === '/desk') view = 'desk';
else { const h = location.hash.slice(1); if (titles[h]) view = h; }
document.body.dataset.view = view === 'desk' ? 'overview' : view;
window.ParticleClouds?.setTheme(view === 'desk' ? 'overview' : view);
(async function boot() {
  try {
    const st = await fetch('/api/auth/status', { credentials: 'same-origin' }).then(r => r.json());
    if (st.authenticated || !st.required) unlockDashboard();
    else showLockScreen();
  } catch {
    showLockScreen();
  }
})();
