'use strict';

/* =========================================================
   Gym Tracker
   All data lives on this device in IndexedDB. The whole `db`
   object is saved as one record after every interaction; it is
   small (years of workouts are well under a megabyte).
   ========================================================= */

// ---------- Helpers ----------
const $ = sel => document.querySelector(sel);
const pad = n => String(n).padStart(2, '0');
const isoDate = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const todayIso = () => isoDate(new Date());
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MON = MONTHS.map(m => m.slice(0, 3));
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const fmtShort = s => { const d = parseDate(s); return `${d.getDate()} ${MON[d.getMonth()]}`; };
const fmtLong = s => {
  const d = parseDate(s);
  const yr = d.getFullYear() !== new Date().getFullYear() ? ` ${d.getFullYear()}` : '';
  return `${DOW[d.getDay()]}, ${d.getDate()} ${MON[d.getMonth()]}${yr}`;
};
const fmtKg = n => String(Math.round(n * 100) / 100);
const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cleanName = s => s.trim().replace(/\s+/g, ' ');

const ICON = {
  back: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
  prev: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
  next: '<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>',
  more: '<svg viewBox="0 0 24 24"><circle cx="12" cy="5" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="12" cy="19" r="1.2"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  gear: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
};

// ---------- Data ----------
const DATA_VERSION = 1;
const emptyData = () => ({
  exercises: [],   // { id, name }
  sessions: [],    // { id, date: 'YYYY-MM-DD', entries: [{ id, exerciseId, sets: [{ w, r }] }] }
  bodyweights: [], // { id, date, kg }
  settings: { theme: 'system', lastBackup: null },
});
const db = emptyData();

// ---------- Storage (IndexedDB) ----------
const idb = {
  conn: null,
  open() {
    return this.conn ||= new Promise((resolve, reject) => {
      const req = indexedDB.open('gym-tracker', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('kv');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  },
  async run(mode, fn) {
    const conn = await this.open();
    return new Promise((resolve, reject) => {
      const tx = conn.transaction('kv', mode);
      const req = fn(tx.objectStore('kv'));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  },
  get: key => idb.run('readonly', s => s.get(key)),
  set: (key, val) => idb.run('readwrite', s => s.put(val, key)),
};

const snapshot = () => ({
  version: DATA_VERSION,
  exercises: db.exercises, sessions: db.sessions, bodyweights: db.bodyweights, settings: db.settings,
});
let lastSaved = '';
let saveTimer = null;
// Stays false until saved data has loaded, so an early tap (or a failed
// load) can never overwrite real data with an empty app.
let storageReady = false;
// Writes only when something actually changed since the last save.
async function saveNow() {
  clearTimeout(saveTimer); saveTimer = null;
  if (!storageReady) return;
  const json = JSON.stringify(snapshot());
  if (json === lastSaved) return;
  try {
    await idb.set('data', JSON.parse(json));
    lastSaved = json;
  } catch (err) {
    console.error(err);
    toast('Could not save — storage error');
  }
}
const scheduleSave = () => { clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 250); };

// Every change in the app happens in response to a tap, key press or field
// change, so saving after each of those catches all of them.
['click', 'keydown', 'change'].forEach(ev => document.addEventListener(ev, scheduleSave, true));
// Android may kill a backgrounded app without warning: flush immediately.
document.addEventListener('visibilitychange', () => { if (document.hidden) saveNow(); });
window.addEventListener('pagehide', saveNow);

// Checks a loaded or imported object and returns clean data, or throws.
function validateData(raw) {
  const fail = msg => { throw new Error(msg); };
  if (!raw || typeof raw !== 'object') fail('Not a backup file');
  const isDate = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
  const num = v => (v === null || (typeof v === 'number' && Number.isFinite(v)) ? v : fail('Bad number'));
  const str = v => (typeof v === 'string' && v ? v : fail('Missing id or name'));
  const arr = v => (Array.isArray(v) ? v : fail('Missing data'));
  const exercises = arr(raw.exercises).map(e => ({ id: str(e.id), name: str(e.name) }));
  const ids = new Set(exercises.map(e => e.id));
  const sessions = arr(raw.sessions).map(s => ({
    id: str(s.id),
    date: isDate(s.date) ? s.date : fail('Bad date'),
    entries: arr(s.entries).map(en => ({
      id: str(en.id),
      exerciseId: ids.has(en.exerciseId) ? en.exerciseId : fail('Unknown exercise'),
      sets: arr(en.sets).map(st => ({ w: num(st.w), r: num(st.r) })),
    })),
  }));
  const bodyweights = arr(raw.bodyweights).map(b => ({
    id: str(b.id), date: isDate(b.date) ? b.date : fail('Bad date'), kg: num(b.kg) ?? fail('Bad weight'),
  }));
  const s = raw.settings || {};
  const settings = {
    theme: ['system', 'light', 'dark'].includes(s.theme) ? s.theme : 'system',
    lastBackup: isDate(s.lastBackup) ? s.lastBackup : null,
  };
  return { exercises, sessions, bodyweights, settings };
}
function replaceData(data) {
  Object.assign(db, data);
}

const exById = id => db.exercises.find(e => e.id === id);
const getSession = date => db.sessions.find(s => s.date === date);
function ensureSession(date) {
  let s = getSession(date);
  if (!s) { s = { id: uid(), date, entries: [] }; db.sessions.push(s); }
  return s;
}
const workoutDates = () => new Set(db.sessions.filter(s => s.entries.length).map(s => s.date));
function usageCounts() {
  const c = Object.fromEntries(db.exercises.map(e => [e.id, 0]));
  db.sessions.forEach(s => new Set(s.entries.map(en => en.exerciseId)).forEach(id => { c[id] = (c[id] || 0) + 1; }));
  return c;
}
// Heaviest set of this exercise in the most recent earlier session.
function lastTime(exerciseId, beforeDate) {
  const past = db.sessions.filter(s => s.date < beforeDate).sort((a, b) => b.date.localeCompare(a.date));
  for (const s of past) {
    const sets = s.entries.filter(e => e.exerciseId === exerciseId).flatMap(e => e.sets).filter(st => st.w != null && st.r != null);
    if (sets.length) {
      const top = sets.reduce((a, b) => (b.w > a.w || (b.w === a.w && b.r > a.r) ? b : a));
      return { ...top, date: s.date };
    }
  }
  return null;
}
function mergeExercise(fromId, toId) {
  db.sessions.forEach(s => {
    s.entries.filter(e => e.exerciseId === fromId).forEach(e => {
      const target = s.entries.find(t => t.exerciseId === toId);
      if (target) { target.sets.push(...e.sets); s.entries.splice(s.entries.indexOf(e), 1); }
      else e.exerciseId = toId;
    });
  });
  db.exercises = db.exercises.filter(e => e.id !== fromId);
}
// Drop workouts that were opened but never got an exercise.
function dropEmptySessions(keepDate) {
  db.sessions = db.sessions.filter(s => s.entries.length || s.date === keepDate);
}

// ---------- Theme ----------
const darkMq = matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  const t = db.settings.theme === 'system' ? (darkMq.matches ? 'dark' : 'light') : db.settings.theme;
  document.documentElement.dataset.theme = t;
  // Mirrored so index.html can set the theme before first paint (no flash).
  try { localStorage.setItem('gt-theme', db.settings.theme); } catch { /* private mode */ }
  document.querySelector('meta[name="theme-color"]').content = t === 'dark' ? '#0e0e10' : '#f5f5f3';
}
darkMq.addEventListener('change', applyTheme);

// ---------- Chrome (top bar + tabs) ----------
const view = $('#view');
const gearBtn = `<button class="icon-btn" data-act="settings" aria-label="Settings">${ICON.gear}</button>`;
function setChrome({ title, back = false, action = '', tab = null }) {
  const bar = $('#topbar');
  bar.className = 'topbar' + (back ? ' has-back' : '');
  bar.innerHTML = `${back ? `<button class="icon-btn" data-act="back" aria-label="Back">${ICON.back}</button>` : ''}<h1>${esc(title)}</h1>${action}`;
  const tabbar = $('#tabbar');
  tabbar.hidden = !tab;
  $('.app').classList.toggle('no-tabs', !tab);
  tabbar.querySelectorAll('a').forEach(a => a.classList.toggle('active', a.dataset.tab === tab));
  window.scrollTo(0, 0);
}

// ---------- Toast ----------
let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.style.bottom = $('#tabbar').hidden ? 'calc(var(--safe-b) + 24px)' : '';
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2000);
}

// ---------- Bottom sheet ----------
let sheetCancel = null;
function openSheet(html, mount) {
  closeSheet();
  const root = $('#sheet-root');
  root.innerHTML = `<div class="sheet-backdrop" data-act="close-sheet"></div><div class="sheet" role="dialog" aria-modal="true"><div class="sheet-grip"></div>${html}</div>`;
  root.classList.add('open');
  if (mount) mount(root.querySelector('.sheet'));
}
function closeSheet() {
  const root = $('#sheet-root');
  if (!root.classList.contains('open')) return;
  root.classList.remove('open');
  root.innerHTML = '';
  const c = sheetCancel; sheetCancel = null;
  if (c) c();
}
function confirmSheet({ title, message = '', ok = 'OK', danger = false }) {
  return new Promise(resolve => {
    openSheet(`
      <h2 class="sheet-title">${esc(title)}</h2>
      ${message ? `<p class="sheet-text">${esc(message)}</p>` : ''}
      <div class="sheet-actions">
        <button class="btn ghost" data-r="0">Cancel</button>
        <button class="btn ${danger ? 'danger' : 'primary'}" data-r="1">${esc(ok)}</button>
      </div>`, sheet => {
      sheet.addEventListener('click', e => {
        const b = e.target.closest('[data-r]');
        if (!b) return;
        sheetCancel = null;
        closeSheet();
        resolve(b.dataset.r === '1');
      });
    });
    sheetCancel = () => resolve(false);
  });
}
function menuSheet(title, items) {
  openSheet(`<h2 class="sheet-title">${esc(title)}</h2><div class="group">${items.map((it, i) =>
    `<button class="list-row ${it.danger ? 'danger' : ''}" data-i="${i}">${esc(it.label)}</button>`).join('')}</div>`, sheet => {
    sheet.addEventListener('click', e => {
      const b = e.target.closest('[data-i]');
      if (b) { closeSheet(); items[b.dataset.i].run(); }
    });
  });
}

// ---------- Routing ----------
let navigatedInApp = false;
const go = path => { location.hash = '#/' + path; };
function goBack() {
  if (navigatedInApp) history.back();
  else location.replace('#/calendar');
}
let currentDate = null;
function route() {
  const [name, arg] = (location.hash.replace(/^#\/?/, '') || 'calendar').split('/');
  closeSheet();
  dropEmptySessions(name === 'session' ? arg : null);
  if (name === 'session' && /^\d{4}-\d{2}-\d{2}$/.test(arg || '')) return renderSession(arg);
  if (name === 'exercises') return renderExercises();
  if (name === 'body') return renderBody();
  if (name === 'settings') return renderSettings();
  renderCalendar();
}
window.addEventListener('hashchange', () => { navigatedInApp = true; route(); });

// ---------- Screen: Calendar ----------
const cal = { y: new Date().getFullYear(), m: new Date().getMonth() };
function renderCalendar() {
  setChrome({ title: 'Gym Tracker', action: gearBtn, tab: 'calendar' });
  const { y, m } = cal;
  const today = todayIso();
  const now = new Date();
  const offset = (new Date(y, m, 1).getDay() + 6) % 7; // Monday first
  const days = new Date(y, m + 1, 0).getDate();
  const gym = workoutDates();

  let cells = ['M', 'T', 'W', 'T', 'F', 'S', 'S'].map(d => `<div class="dow">${d}</div>`).join('');
  cells += '<div></div>'.repeat(offset);
  for (let day = 1; day <= days; day++) {
    const iso = `${y}-${pad(m + 1)}-${pad(day)}`;
    const went = gym.has(iso);
    const cls = ['day', went && 'gym', iso === today && 'today'].filter(Boolean).join(' ');
    cells += `<button class="${cls}" data-act="day" data-date="${iso}" ${iso > today ? 'disabled' : ''}
      aria-label="${fmtLong(iso)}${went ? ', workout logged' : ''}">${day}</button>`;
  }
  const isCurrentMonth = y === now.getFullYear() && m === now.getMonth();
  const started = getSession(today)?.entries.length;

  view.innerHTML = `
    <section class="calendar">
      <div class="month-nav">
        <button class="icon-btn" data-act="month" data-dir="-1" aria-label="Previous month">${ICON.prev}</button>
        <h2>${MONTHS[m]} ${y}</h2>
        <button class="icon-btn" data-act="month" data-dir="1" aria-label="Next month" ${isCurrentMonth ? 'disabled' : ''}>${ICON.next}</button>
      </div>
      <div class="cal-grid">${cells}</div>
    </section>
    <button class="primary-btn" data-act="start-today">${started ? 'Continue workout' : 'Start today’s workout'}</button>`;
}

// ---------- Screen: Session ----------
function renderSession(date) {
  currentDate = date;
  const s = ensureSession(date);
  const title = date === todayIso() ? 'Today' : fmtLong(date);
  setChrome({ title, back: true, action: `<button class="icon-btn" data-act="session-menu" aria-label="Workout options">${ICON.more}</button>` });
  view.innerHTML = `
    <section class="session">
      ${date === todayIso() ? `<p class="hint">${fmtLong(date)}</p>` : ''}
      ${s.entries.map(en => entryCard(s, en)).join('') || '<p class="empty">No exercises yet.<br>Add your first one below.</p>'}
      <button class="add-ex" data-act="add-exercise">+ Add exercise</button>
    </section>`;
}
function entryCard(s, en) {
  const ex = exById(en.exerciseId);
  const last = lastTime(en.exerciseId, s.date);
  const val = (v, ph) => v != null ? v : `<span class="ph">${ph}</span>`;
  const rows = en.sets.map((st, i) => `
    <div class="set-row">
      <span class="set-no">${i + 1}</span>
      <button class="num" data-act="pick-set" data-entry="${en.id}" data-set="${i}" aria-label="Set ${i + 1} weight, kg">${val(st.w != null ? fmtKg(st.w) : null, last ? fmtKg(last.w) : '–')}</button>
      <span class="x">×</span>
      <button class="num" data-act="pick-set" data-entry="${en.id}" data-set="${i}" aria-label="Set ${i + 1} reps">${val(st.r, last ? last.r : '–')}</button>
      <button class="icon-btn sm" data-act="del-set" data-entry="${en.id}" data-set="${i}" aria-label="Delete set ${i + 1}">${ICON.x}</button>
    </div>`).join('');
  return `
    <article class="ex-card" data-entry="${en.id}">
      <div class="ex-head">
        <h3>${esc(ex.name)}</h3>
        <button class="icon-btn sm" data-act="entry-menu" data-entry="${en.id}" aria-label="${esc(ex.name)} options">${ICON.more}</button>
      </div>
      <p class="last">${last ? `Last: <b>${fmtKg(last.w)} kg × ${last.r}</b> · ${fmtShort(last.date)}` : 'First time logging this'}</p>
      <div class="set-head"><span>Set</span><span>kg</span><span></span><span>Reps</span><span></span></div>
      ${rows}
      <button class="text-btn" data-act="add-set" data-entry="${en.id}">+ Add set</button>
    </article>`;
}
const findEntry = id => getSession(currentDate)?.entries.find(e => e.id === id);

// ---------- Scroll-wheel picker ----------
const ITEM_H = 44;
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const wheelHtml = (vals, cls = '') =>
  `<div class="wheel ${cls}">${vals.map((v, i) => `<div class="wheel-item" data-i="${i}">${v}</div>`).join('')}</div>`;
// Scrolls a wheel to idx, tracks the centred item, and returns a getter for it.
function mountWheel(el, idx) {
  const items = el.children;
  let cur = -1;
  const mark = () => {
    const i = Math.max(0, Math.min(items.length - 1, Math.round(el.scrollTop / ITEM_H)));
    if (i === cur) return;
    items[cur]?.classList.remove('sel');
    items[i].classList.add('sel');
    cur = i;
  };
  el.scrollTop = idx * ITEM_H;
  mark();
  el.addEventListener('scroll', mark, { passive: true });
  el.addEventListener('click', e => {
    const it = e.target.closest('.wheel-item');
    if (it) el.scrollTo({ top: it.dataset.i * ITEM_H, behavior: 'smooth' });
  });
  return () => cur;
}

const KG_WHOLE = range(0, 300);
const KG_FRAC = [0, 0.25, 0.5, 0.75];
const REPS = range(1, 50);
function openSetPicker(entryId, i) {
  const en = findEntry(entryId);
  const st = en.sets[i];
  const ex = exById(en.exerciseId);
  const last = lastTime(en.exerciseId, currentDate);
  const prev = en.sets[i - 1];
  const w = st.w ?? prev?.w ?? last?.w ?? 20;
  const r = st.r ?? prev?.r ?? last?.r ?? 10;
  let whole = Math.min(300, Math.floor(w));
  let frac = Math.round((w - whole) / 0.25);
  if (frac === 4) { whole++; frac = 0; }
  openSheet(`
    <h2 class="sheet-title">${esc(ex.name)}</h2>
    <p class="sheet-text">Set ${i + 1}${last ? ` · Last: ${fmtKg(last.w)} kg × ${last.r}` : ''}</p>
    <div class="picker">
      <div class="picker-labels"><span class="kg">kg</span><span></span><span>Reps</span></div>
      <div class="picker-wheels">
        ${wheelHtml(KG_WHOLE, 'whole')}
        ${wheelHtml(['.00', '.25', '.50', '.75'], 'frac')}
        <span class="picker-x">×</span>
        ${wheelHtml(REPS)}
      </div>
    </div>
    <div class="sheet-actions">
      <button class="btn ghost" data-do="cancel">Cancel</button>
      <button class="btn primary" data-do="done">Done</button>
    </div>`, sheet => {
    const [wW, wF, wR] = sheet.querySelectorAll('.wheel');
    const getW = mountWheel(wW, whole);
    const getF = mountWheel(wF, frac);
    const getR = mountWheel(wR, Math.max(0, REPS.indexOf(Math.min(50, Math.max(1, r)))));
    sheet.addEventListener('click', e => {
      const act = e.target.closest('[data-do]')?.dataset.do;
      if (act === 'cancel') closeSheet();
      if (act === 'done') {
        st.w = KG_WHOLE[getW()] + KG_FRAC[getF()];
        st.r = REPS[getR()];
        closeSheet();
        renderSession(currentDate);
      }
    });
  });
}

function openAddExercise() {
  const s = getSession(currentDate);
  const used = new Set(s.entries.map(e => e.exerciseId));
  const counts = usageCounts();
  openSheet(`
    <h2 class="sheet-title">Add exercise</h2>
    <input id="ex-search" class="field" type="text" placeholder="Search or type a new name" autocomplete="off" autocapitalize="words" enterkeyhint="done">
    <div id="ex-suggest"></div>`, sheet => {
    const input = sheet.querySelector('#ex-search');
    const box = sheet.querySelector('#ex-suggest');
    const draw = () => {
      const q = cleanName(input.value);
      const ql = q.toLowerCase();
      const exact = db.exercises.find(e => e.name.toLowerCase() === ql);
      const opts = db.exercises
        .filter(e => !used.has(e.id) && e.name.toLowerCase().includes(ql))
        .sort((a, b) => counts[b.id] - counts[a.id] || a.name.localeCompare(b.name));
      let html = '';
      if (q && !exact) html += `<button class="list-row create" data-new="1">+ Add “${esc(q)}”</button>`;
      html += opts.map(e => `<button class="list-row" data-pick="${e.id}"><span>${esc(e.name)}</span></button>`).join('');
      if (exact && used.has(exact.id)) html += `<p class="hint">“${esc(exact.name)}” is already in this workout.</p>`;
      box.innerHTML = html ? `<div class="group">${html}</div>` : '<p class="empty">Type a name to add your first exercise.</p>';
    };
    const pick = btn => {
      let id = btn.dataset.pick;
      if (btn.dataset.new) {
        const ex = { id: uid(), name: cleanName(input.value) };
        db.exercises.push(ex);
        id = ex.id;
      }
      addEntry(id);
    };
    input.addEventListener('input', draw);
    input.addEventListener('keydown', e => {
      if (e.key !== 'Enter' || !cleanName(input.value)) return;
      const first = box.querySelector('[data-pick],[data-new]');
      if (first) pick(first);
    });
    box.addEventListener('click', e => { const b = e.target.closest('[data-pick],[data-new]'); if (b) pick(b); });
    draw();
    setTimeout(() => input.focus(), 60);
  });
}
function addEntry(exerciseId) {
  const s = getSession(currentDate);
  const en = { id: uid(), exerciseId, sets: [{ w: null, r: null }] };
  s.entries.push(en);
  closeSheet();
  renderSession(currentDate);
  view.querySelector(`.ex-card[data-entry="${en.id}"]`)?.scrollIntoView({ block: 'center' });
  openSetPicker(en.id, 0);
}

// ---------- Screen: Exercises ----------
function renderExercises() {
  setChrome({ title: 'Exercises', action: gearBtn, tab: 'exercises' });
  const counts = usageCounts();
  const list = [...db.exercises].sort((a, b) => counts[b.id] - counts[a.id] || a.name.localeCompare(b.name));
  view.innerHTML = `
    <button class="add-ex top" data-act="new-exercise">+ New exercise</button>
    ${list.length ? `
    <p class="hint">Tap an exercise to rename it. Rename to an existing name to merge.</p>
    <div class="group">${list.map(e => {
      const n = counts[e.id];
      return `<button class="list-row" data-act="exercise" data-id="${e.id}"><span>${esc(e.name)}</span><span class="muted">${n} session${n === 1 ? '' : 's'}</span></button>`;
    }).join('')}</div>`
    : '<p class="empty">No exercises yet. Add one above, or while logging a workout.</p>'}`;
}
function openNewExercise() {
  openSheet(`
    <h2 class="sheet-title">New exercise</h2>
    <input id="nx" class="field" type="text" placeholder="e.g. Incline Dumbbell Press" autocomplete="off" autocapitalize="words" enterkeyhint="done">
    <div class="sheet-actions">
      <button class="btn ghost" data-do="cancel">Cancel</button>
      <button class="btn primary" data-do="add">Add</button>
    </div>`, sheet => {
    const input = sheet.querySelector('#nx');
    const add = () => {
      const name = cleanName(input.value);
      if (!name) return toast('Type a name');
      const dup = db.exercises.find(e => e.name.toLowerCase() === name.toLowerCase());
      if (dup) return toast(`“${dup.name}” already exists`);
      db.exercises.push({ id: uid(), name });
      closeSheet(); renderExercises(); toast('Exercise added');
    };
    sheet.addEventListener('click', e => {
      const act = e.target.closest('[data-do]')?.dataset.do;
      if (act === 'cancel') closeSheet();
      if (act === 'add') add();
    });
    input.addEventListener('keydown', e => { if (e.key === 'Enter') add(); });
    setTimeout(() => input.focus(), 60);
  });
}
function openRename(id) {
  const ex = exById(id);
  const unused = usageCounts()[id] === 0;
  openSheet(`
    <h2 class="sheet-title">Rename exercise</h2>
    <input id="rn" class="field" type="text" value="${esc(ex.name)}" autocomplete="off" autocapitalize="words" enterkeyhint="done">
    <div class="sheet-actions">
      ${unused ? '<button class="btn ghost" data-do="delete">Delete</button>' : '<button class="btn ghost" data-do="cancel">Cancel</button>'}
      <button class="btn primary" data-do="save">Save</button>
    </div>`, sheet => {
    const input = sheet.querySelector('#rn');
    const save = async () => {
      const name = cleanName(input.value);
      if (!name || name === ex.name) return closeSheet();
      const other = db.exercises.find(e => e.id !== id && e.name.toLowerCase() === name.toLowerCase());
      if (other) {
        const ok = await confirmSheet({
          title: `Merge into “${other.name}”?`,
          message: `All history from “${ex.name}” will be combined into “${other.name}”. This can’t be undone.`,
          ok: 'Merge',
        });
        if (!ok) return;
        mergeExercise(id, other.id);
        toast('Exercises merged');
      } else {
        ex.name = name;
        toast('Renamed');
      }
      closeSheet();
      renderExercises();
    };
    sheet.addEventListener('click', async e => {
      const act = e.target.closest('[data-do]')?.dataset.do;
      if (act === 'save') save();
      if (act === 'cancel') closeSheet();
      if (act === 'delete') {
        db.exercises = db.exercises.filter(x => x.id !== id);
        closeSheet(); renderExercises(); toast('Deleted');
      }
    });
    input.addEventListener('keydown', e => { if (e.key === 'Enter') save(); });
    setTimeout(() => { input.focus(); input.select(); }, 60);
  });
}

// ---------- Screen: Body weight ----------
function renderBody() {
  setChrome({ title: 'Body weight', action: gearBtn, tab: 'body' });
  const list = [...db.bodyweights].sort((a, b) => b.date.localeCompare(a.date));
  const rows = list.map((b, i) => {
    const prev = list[i + 1];
    let delta = '';
    if (prev) {
      const d = Math.round((b.kg - prev.kg) * 10) / 10;
      delta = d > 0 ? `▲ ${d}` : d < 0 ? `▼ ${-d}` : '—';
    }
    return `<button class="list-row bw-row" data-act="bw-row" data-id="${b.id}">
      <span class="date">${fmtShort(b.date)}</span><span class="kg">${fmtKg(b.kg)} kg</span><span class="delta">${delta}</span></button>`;
  }).join('');
  view.innerHTML = `
    <div class="body-top"><button class="primary-btn" data-act="log-weight">Log weight</button></div>
    ${rows ? `<div class="group">${rows}</div>` : '<p class="empty">Log your weight whenever you measure it.</p>'}`;
}
// One sheet for both new entries (no id) and editing an existing one.
const BW_WHOLE = range(30, 250);
const BW_DEC = range(0, 9);
function openWeightSheet(id) {
  const b = id && db.bodyweights.find(x => x.id === id);
  const latest = [...db.bodyweights].sort((x, y) => y.date.localeCompare(x.date))[0];
  const kg = b ? b.kg : latest ? latest.kg : 75;
  const tenths = Math.round(kg * 10);
  const whole = Math.min(250, Math.max(30, Math.floor(tenths / 10)));
  openSheet(`
    <h2 class="sheet-title">${b ? 'Edit entry' : 'Log weight'}</h2>
    <div class="picker bw">
      <div class="picker-labels"><span class="kg">kg</span></div>
      <div class="picker-wheels">
        ${wheelHtml(BW_WHOLE, 'whole')}
        ${wheelHtml(BW_DEC.map(d => '.' + d), 'frac')}
      </div>
    </div>
    <label class="field-label" for="ew-date">Date</label>
    <input id="ew-date" class="field" type="date" value="${b ? b.date : todayIso()}" max="${todayIso()}">
    <div class="sheet-actions">
      <button class="btn ghost" data-do="${b ? 'delete' : 'cancel'}">${b ? 'Delete' : 'Cancel'}</button>
      <button class="btn primary" data-do="save">Save</button>
    </div>`, sheet => {
    const [wW, wD] = sheet.querySelectorAll('.wheel');
    const getW = mountWheel(wW, whole - 30);
    const getD = mountWheel(wD, tenths % 10);
    sheet.addEventListener('click', async e => {
      const act = e.target.closest('[data-do]')?.dataset.do;
      if (act === 'cancel') closeSheet();
      if (act === 'save') {
        const kgNew = BW_WHOLE[getW()] + BW_DEC[getD()] / 10;
        const date = sheet.querySelector('#ew-date').value;
        if (!date || date > todayIso()) return toast('Pick a date up to today');
        if (b) Object.assign(b, { kg: kgNew, date });
        else db.bodyweights.push({ id: uid(), date, kg: kgNew });
        closeSheet(); renderBody(); toast('Weight saved');
      }
      if (act === 'delete') {
        const ok = await confirmSheet({ title: 'Delete this entry?', message: `${fmtKg(b.kg)} kg on ${fmtShort(b.date)}`, ok: 'Delete', danger: true });
        if (!ok) return;
        db.bodyweights = db.bodyweights.filter(x => x.id !== id);
        renderBody(); toast('Deleted');
      }
    });
  });
}

// ---------- Screen: Settings ----------
function renderSettings() {
  setChrome({ title: 'Settings', back: true });
  const t = db.settings.theme;
  view.innerHTML = `
    <h2 class="section-label">Appearance</h2>
    <div class="segmented" role="radiogroup" aria-label="Theme">
      ${['system', 'light', 'dark'].map(x => `<button role="radio" aria-checked="${t === x}" data-act="theme" data-theme="${x}">${x[0].toUpperCase() + x.slice(1)}</button>`).join('')}
    </div>
    <h2 class="section-label">Backup</h2>
    <div class="group">
      <button class="list-row" data-act="export"><span class="stack">Export data<span class="muted">Save a backup file to your phone</span></span></button>
      <button class="list-row" data-act="import"><span class="stack">Import data<span class="muted">Restore from a backup file</span></span></button>
    </div>
    <p class="hint" style="margin-top:12px">Last backup: ${db.settings.lastBackup ? fmtLong(db.settings.lastBackup) : 'never'}.<br>
      Your data is stored only on this phone. Export a backup now and then and keep the file somewhere safe, like Google Drive.</p>`;
}

// ---------- Click actions ----------
const actions = {
  back: goBack,
  settings: () => go('settings'),
  'close-sheet': closeSheet,
  month: el => {
    const d = new Date(cal.y, cal.m + Number(el.dataset.dir), 1);
    cal.y = d.getFullYear(); cal.m = d.getMonth();
    renderCalendar();
  },
  day: async el => {
    const date = el.dataset.date;
    if (workoutDates().has(date) || date === todayIso()) return go('session/' + date);
    const ok = await confirmSheet({ title: `Log a workout for ${fmtLong(date)}?`, ok: 'Log workout' });
    if (ok) go('session/' + date);
  },
  'start-today': () => go('session/' + todayIso()),
  'add-exercise': openAddExercise,
  'add-set': el => {
    const en = findEntry(el.dataset.entry);
    const prev = en.sets[en.sets.length - 1];
    en.sets.push(prev ? { ...prev } : { w: null, r: null });
    renderSession(currentDate);
  },
  'del-set': async el => {
    const en = findEntry(el.dataset.entry);
    const i = Number(el.dataset.set);
    const st = en.sets[i];
    if (st.w != null || st.r != null) {
      const ok = await confirmSheet({ title: `Delete set ${i + 1}?`, message: `${st.w ?? '–'} kg × ${st.r ?? '–'}`, ok: 'Delete', danger: true });
      if (!ok) return;
    }
    en.sets.splice(i, 1);
    renderSession(currentDate);
  },
  'entry-menu': el => {
    const en = findEntry(el.dataset.entry);
    const name = exById(en.exerciseId).name;
    menuSheet(name, [{
      label: 'Remove from this workout', danger: true,
      run: async () => {
        const ok = await confirmSheet({ title: `Remove ${name}?`, message: 'Its sets in this workout will be deleted.', ok: 'Remove', danger: true });
        if (!ok) return;
        const s = getSession(currentDate);
        s.entries = s.entries.filter(e => e.id !== en.id);
        renderSession(currentDate);
      },
    }]);
  },
  'session-menu': () => menuSheet(fmtLong(currentDate), [{
    label: 'Delete this workout', danger: true,
    run: async () => {
      const ok = await confirmSheet({ title: 'Delete this workout?', message: 'All exercises and sets from this day will be deleted.', ok: 'Delete', danger: true });
      if (!ok) return;
      db.sessions = db.sessions.filter(s => s.date !== currentDate);
      toast('Workout deleted');
      location.replace('#/calendar');
    },
  }]),
  'pick-set': el => openSetPicker(el.dataset.entry, Number(el.dataset.set)),
  exercise: el => openRename(el.dataset.id),
  'new-exercise': openNewExercise,
  'log-weight': () => openWeightSheet(null),
  'bw-row': el => openWeightSheet(el.dataset.id),
  theme: el => { db.settings.theme = el.dataset.theme; applyTheme(); renderSettings(); },
  export: exportBackup,
  import: async () => {
    const ok = await confirmSheet({ title: 'Import a backup?', message: 'This replaces all data on this phone with the backup file.', ok: 'Choose file' });
    if (ok) importBackup();
  },
};

// ---------- Backup ----------
function exportBackup() {
  dropEmptySessions(null);
  db.settings.lastBackup = todayIso();
  const file = { app: 'gym-tracker', exportedAt: new Date().toISOString(), data: snapshot() };
  const blob = new Blob([JSON.stringify(file, null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `gym-backup-${todayIso()}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  saveNow();
  renderSettings();
  toast('Backup saved to Downloads');
}
function importBackup() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json,application/json';
  input.addEventListener('change', async () => {
    const f = input.files[0];
    if (!f) return;
    try {
      const parsed = JSON.parse(await f.text());
      const data = validateData(parsed.app === 'gym-tracker' ? parsed.data : parsed);
      replaceData(data);
      storageReady = true; // restoring a backup is an explicit choice to overwrite
      await saveNow();
      applyTheme();
      location.replace('#/calendar');
      route();
      toast('Backup restored');
    } catch (err) {
      console.error(err);
      toast('That file isn’t a valid backup');
    }
  });
  input.click();
}
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (el && !el.disabled && actions[el.dataset.act]) actions[el.dataset.act](el, e);
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });

// ---------- Start ----------
async function start() {
  try {
    const saved = await idb.get('data');
    if (saved) replaceData(validateData(saved));
    lastSaved = JSON.stringify(snapshot());
    storageReady = true;
  } catch (err) {
    // Never overwrite data we failed to read: saving stays off.
    console.error(err);
  }
  applyTheme();
  route();
  if (!storageReady) toast('Saved data couldn’t be loaded. Changes won’t be saved.');
  // Ask Android not to clear this app's storage when space runs low.
  navigator.storage?.persist?.().catch(() => {});
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(err => console.error('Offline support unavailable', err));
  }
}
start();
