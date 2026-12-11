import { createStore, DEMO, toEmail } from './data.js?v=1797016970';
import { parseLine, parseLines, toLine, formatIngredient, formatQty, amountText, scaleQty, AISLES, guessAisle, itemKey } from './ingredients.js?v=1797016970';

// Capture auth links (invite / password reset) before Supabase consumes the URL.
const NEEDS_PASSWORD = /type=(invite|recovery)/.test(location.hash);

const app = document.getElementById('app');
let store, user, isAdmin = false;
const ui = { search: '', tag: '', sort: 'new' };
let selecting = false;
const selected = new Set();

// ---------- helpers ----------
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (sel, root = app) => root.querySelector(sel);
const $$ = (sel, root = app) => [...root.querySelectorAll(sel)];
const go = hash => { location.hash = hash; };
const stars = n => '★'.repeat(n || 0) + '☆'.repeat(5 - (n || 0));
const mins = r => { const t = (r.prep_minutes || 0) + (r.cook_minutes || 0); return t ? (t >= 60 ? `${Math.floor(t / 60)}h ${t % 60 ? (t % 60) + 'm' : ''}` : `${t} min`) : ''; };

function toast(msg) {
  const t = document.createElement('div');
  t.className = 'toast'; t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.classList.add('show'), 10);
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, 2200);
}

function header(title, back = '#/') {
  return `<header class="bar">
    <a class="back" href="${back}" aria-label="Back">‹</a>
    <h1>${esc(title)}</h1>
    <span class="bar-spacer"></span>
  </header>${DEMO ? '<div class="demo">Demo mode: data is saved in this browser only</div>' : ''}`;
}

// ---------- dates ----------
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const fromYmd = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const mondayOf = d => addDays(new Date(d.getFullYear(), d.getMonth(), d.getDate()), -((d.getDay() + 6) % 7));
const dayLabel = s => fromYmd(s).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const MEALS = ['breakfast', 'lunch', 'dinner', 'snack'];
const MEAL_ICON = { breakfast: '🍳', lunch: '🥪', dinner: '🍽️', snack: '🍎' };
const cap = s => s[0].toUpperCase() + s.slice(1);

// ---------- modal ----------
function modal(title, body) {
  const wrap = document.createElement('div');
  wrap.className = 'modal-bg';
  wrap.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <div class="modal-head"><h2>${esc(title)}</h2><button class="modal-x" aria-label="Close">✕</button></div>
    <div class="modal-body">${body}</div></div>`;
  document.body.appendChild(wrap);
  document.body.classList.add('noscroll');
  const close = () => { wrap.remove(); document.body.classList.remove('noscroll'); };
  wrap.onclick = e => { if (e.target === wrap) close(); };
  wrap.querySelector('.modal-x').onclick = close;
  return { el: wrap, close, $: sel => wrap.querySelector(sel), $$: sel => [...wrap.querySelectorAll(sel)] };
}

async function loadPhotos(root = app) {
  for (const img of $$('img[data-path]', root)) {
    const u = await store.photos.url(img.dataset.path);
    if (u) img.src = u;
  }
}

// ---------- routing ----------
const routes = [
  [/^#?\/?$/, viewHome],
  [/^#\/recipes$/, viewRecipes],
  [/^#\/recipe\/([\w-]+)$/, viewRecipe],
  [/^#\/new$/, () => viewEdit(null)],
  [/^#\/edit\/([\w-]+)$/, viewEdit],
  [/^#\/cook\/([\w-]+)$/, viewCook],
  [/^#\/grocery$/, viewGrocery],
  [/^#\/grocery\/add$/, viewGroceryAdd],
  [/^#\/brief$/, () => viewBrief(null)],
  [/^#\/brief\/(\d{4}-\d{2}-\d{2})$/, viewBrief],
];

async function route() {
  releaseWakeLock();
  document.body.classList.remove('cooking');
  if (!user) return viewLogin();
  const [path, query] = location.hash.split('?');
  const params = new URLSearchParams(query || '');
  for (const [re, fn] of routes) {
    const m = path.match(re);
    if (m) {
      try { await fn(m[1], params); } catch (e) { console.error(e); app.innerHTML = `${header('Something went wrong')}<main class="wrap"><p class="err">${esc(e.message || e)}</p></main>`; }
      window.scrollTo(0, 0);
      return;
    }
  }
  go('#/');
}

// ---------- auth ----------
function viewLogin(msg = '') {
  app.innerHTML = `<main class="wrap narrow login">
    <div class="logo">🏡</div>
    <h1>Family Dashboard</h1>
    <form id="login" class="card">
      <label>Username or email<input name="email" type="text" autocapitalize="none" autocorrect="off" spellcheck="false" autocomplete="username" required></label>
      <label>Password<input name="password" type="password" autocomplete="current-password" required></label>
      <button class="btn primary" type="submit">Sign in</button>
      <button class="link" type="button" id="forgot">Forgot password?</button>
      <p class="msg">${esc(msg)}</p>
    </form>
    <p class="muted small">Invite only. Ask Adi to add you.</p>
  </main>`;
  $('#login').onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    try { await store.auth.signIn(f.get('email'), f.get('password')); }
    catch (err) { $('.msg').textContent = /invalid/i.test(err.message) ? 'Wrong username or password.' : err.message; }
  };
  $('#forgot').onclick = async () => {
    const email = $('[name=email]').value.trim();
    if (!email) return ($('.msg').textContent = 'Type your email first.');
        try { await store.auth.sendReset(toEmail(email)); $('.msg').textContent = 'Check your email for a reset link.'; }
    catch (err) { $('.msg').textContent = err.message; }
  };
}

function viewSetPassword() {
  app.innerHTML = `<main class="wrap narrow login">
    <div class="logo">🔑</div>
    <h1>Choose a password</h1>
    <form id="pw" class="card">
      <label>New password<input name="pw" type="password" minlength="8" autocomplete="new-password" required></label>
      <button class="btn primary" type="submit">Save and continue</button>
      <p class="msg"></p>
    </form>
  </main>`;
  $('#pw').onsubmit = async e => {
    e.preventDefault();
    try {
      await store.auth.setPassword(new FormData(e.target).get('pw'));
      history.replaceState(null, '', location.pathname + '#/');
      route();
    } catch (err) { $('.msg').textContent = err.message; }
  };
}

function viewNotFamily() {
  app.innerHTML = `<main class="wrap narrow login">
    <div class="logo">🚪</div>
    <h1>Not on the family list</h1>
    <p class="muted">${esc(user.email)} can sign in but isn't on the family list yet. Ask Adi to add you.</p>
    <button class="btn" id="out">Sign out</button>
  </main>`;
  $('#out').onclick = () => store.auth.signOut();
}

// ---------- home: calendar + tiles ----------
let calWeek = mondayOf(new Date());

async function viewHome() {
  const from = ymd(calWeek), to = ymd(addDays(calWeek, 6));
  const [recipes, grocery, plans, admin] = await Promise.all([
    store.recipes.list(), store.grocery.list(), store.plan.list(from, to),
    isAdmin ? adminHomeData() : null,
  ]);
  const rems = admin?.reminders || [];
  const win = admin?.status;
  const rmap = new Map(recipes.map(r => [r.id, r]));
  const toBuy = groupGrocery(grocery).filter(g => !g.checked).length;
  const today = ymd(new Date());
  const hour = new Date().getHours();
  const hello = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const range = `${fromYmd(from).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} – ${fromYmd(to).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
  const isThisWeek = from === ymd(mondayOf(new Date()));

  const days = [...Array(7)].map((_, i) => ymd(addDays(calWeek, i)));
  const dayHtml = d => {
    const list = plans.filter(p => p.day === d).sort((a, b) => MEALS.indexOf(a.meal) - MEALS.indexOf(b.meal));
    const dayRems = rems.filter(r => r.due_date === d);
    const dt = fromYmd(d);
    return `<div class="cday ${d === today ? 'today' : ''} ${d < today ? 'past' : ''}">
      <div class="cday-head"><span class="cdow">${dt.toLocaleDateString(undefined, { weekday: 'short' })}</span><span class="cnum">${dt.getDate()}</span></div>
      <div class="cday-meals">
        ${dayRems.map(r => `<button class="crem ${admin.pending.has(r.reminder_id) ? 'pending' : ''}" data-rid="${esc(r.reminder_id || '')}" title="${esc(r.list_name)}"><span class="cmeal-k">${admin.pending.has(r.reminder_id) ? '⏳' : '🔔'}</span><span class="cmeal-t">${r.due_time ? `<b>${esc(remTime(r))}</b> ` : ''}${esc(r.title)}</span></button>`).join('')}
        ${list.map(p => { const r = rmap.get(p.recipe_id); return `<button class="cmeal m-${p.meal}" data-id="${p.id}"><span class="cmeal-k">${MEAL_ICON[p.meal]}</span><span class="cmeal-t">${esc(r ? r.title : p.title || 'Meal')}</span></button>`; }).join('')}
        <button class="cadd" data-day="${d}" aria-label="Add a meal on ${dt.toDateString()}">＋</button>
      </div>
    </div>`;
  };

  const signOut = DEMO ? '' : '<button class="link" id="out">Sign out</button>';
  const top = isAdmin ? `
    <div class="home-top admin-top">
      <div>
        <p class="hdate">${esc(new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }))}</p>
        <h1 class="big">${hello}${admin.name ? `, ${esc(admin.name)}` : ''}</h1>
      </div>
      ${signOut}
    </div>
    ${agendaHtml(admin, today)}` : `
    <div class="home-top">
      <div><p class="muted">${hello}</p><h1 class="big">Family Dashboard</h1></div>
      ${signOut}
    </div>`;
  const outsideSync = isAdmin && win && (to < win.window_from || from > win.window_to);

  app.innerHTML = `${DEMO ? '<div class="demo">Demo mode: data is saved in this browser only</div>' : ''}
  <main class="wrap">
    ${top}
    <section class="cal card">
      <div class="cal-head">
        <div><h2>${isAdmin ? 'Calendar' : 'Meal calendar'}</h2><p class="muted small">${range}${isAdmin ? ' · meals and reminders' : ''}</p></div>
        <div class="cal-nav">
          <button class="btn sm" id="wprev" aria-label="Previous week">‹</button>
          <button class="btn sm" id="wtoday" ${isThisWeek ? 'disabled' : ''}>This week</button>
          <button class="btn sm" id="wnext" aria-label="Next week">›</button>
        </div>
      </div>
      ${outsideSync ? '<p class="muted small calnote">Reminders sync for this week and next only, so this week shows meals only.</p>' : ''}
      <div class="cal-grid">${days.map(dayHtml).join('')}</div>
    </section>
    <div class="tiles">
      <section class="tile t-food" aria-label="Food">
        <span class="tile-name"><span class="food-icon">🍽️</span> Food</span>
        <div class="food-parts">
          <a class="food-part t-grocery" href="#/grocery"><span class="tile-icon">🛒</span><span class="tile-name">Groceries</span><span class="tile-sub">${toBuy ? `${toBuy} to buy` : grocery.length ? 'All done' : 'Empty'}</span></a>
          <a class="food-part t-recipes" href="#/recipes"><span class="tile-icon">🍲</span><span class="tile-name">Recipes list</span><span class="tile-sub">${recipes.length} saved</span></a>
        </div>
      </section>
      <div class="tile t-soon"><span class="tile-icon">＋</span><span class="tile-name">More soon</span><span class="tile-sub">Ask Claude to add a page</span></div>
    </div>
  </main>`;

  const out = $('#out'); if (out) out.onclick = () => store.auth.signOut();
  $('#wprev').onclick = () => { calWeek = addDays(calWeek, -7); viewHome(); };
  $('#wnext').onclick = () => { calWeek = addDays(calWeek, 7); viewHome(); };
  $('#wtoday').onclick = () => { calWeek = mondayOf(new Date()); viewHome(); };
  $$('.cadd').forEach(b => b.onclick = () => addMealModal(b.dataset.day, recipes));
  $$('.cmeal').forEach(b => b.onclick = () => { const p = plans.find(x => x.id === b.dataset.id); mealModal(p, rmap.get(p.recipe_id)); });
  if (isAdmin) {
    $$('[data-rid]').forEach(b => b.onclick = () => { const r = rems.find(x => x.reminder_id === b.dataset.rid); if (r) reminderModal(r, admin); });
    $$('[data-need]').forEach(b => b.onclick = () => briefItemModal(admin.needs[Number(b.dataset.need)], admin));
  }
}

// ---------- admin home: greeting name, agenda ----------
const remTime = r => r.due_time ? new Date(`${r.due_date}T${r.due_time.slice(0, 5)}`).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : '';

// Each part loads on its own, so one failing (say, no brief yet) doesn't hide the rest.
async function adminHomeData() {
  const today = ymd(new Date());
  const [me, reminders, status, brief, actions] = await Promise.all([
    store.auth.me().catch(() => null),
    store.reminders.list().catch(e => { console.error(e); return null; }),
    store.reminders.status().catch(() => null),
    store.briefs.get(today).catch(() => null),
    store.actions.list(today).catch(e => { console.error(e); return []; }),
  ]);
  const pending = new Map(actions.filter(a => a.status === 'pending' && a.reminder_id).map(a => [a.reminder_id, a]));
  const dismissed = new Set(actions.filter(a => a.kind === 'dismiss').map(a => a.item_key));
  const problems = actions.filter(a => a.status === 'failed' || a.status === 'not_found');
  const created = actions.filter(a => a.status === 'pending' && a.kind === 'create');
  const allNeeds = Array.isArray(brief?.content?.needs_you_first) ? brief.content.needs_you_first : [];
  const needs = allNeeds.map(n => typeof n === 'string' ? { title: n } : n || {}).filter(n => !dismissed.has(needKey(n)));
  return { name: me?.greeting_name || me?.name || '', reminders: reminders || [], remindersFailed: !reminders, status, brief, needs, pending, problems, created, today };
}
const needKey = n => txt(n.title).trim().slice(0, 500);

const ACTION_TEXT = {
  complete: () => 'Marking done…',
  delete: () => 'Deleting…',
  reschedule: a => `Moving to ${dayLabel(a.due_date)}${a.due_time ? ` ${remTime(a)}` : ''}…`,
};

function agendaHtml(admin, today) {
  const byTime = (a, b) => a.due_date.localeCompare(b.due_date) || (a.due_time || '').localeCompare(b.due_time || '');
  const overdue = admin.reminders.filter(r => r.due_date < today).sort(byTime);
  const dueToday = admin.reminders.filter(r => r.due_date === today).sort((a, b) => (a.due_time ? 0 : 1) - (b.due_time ? 0 : 1) || byTime(a, b));
  const remLi = (r, late) => {
    const p = admin.pending.get(r.reminder_id);
    return `<li class="ag-item ${late ? 'late' : ''} ${p ? 'pending' : ''} ${p && p.kind !== 'reschedule' ? 'gone' : ''}">
      <span class="ag-when">${late ? `<span class="badge late">Overdue</span><span class="ag-sub">${esc(dayLabel(r.due_date))}</span>` : r.due_time ? esc(remTime(r)) : '<span class="ag-sub">Today</span>'}</span>
      <span class="ag-what"><b>${esc(r.title)}</b><span class="ag-src">${p ? `⏳ ${esc(ACTION_TEXT[p.kind](p))}` : `🔔 ${esc(r.list_name)}`}</span></span>
      ${r.reminder_id ? `<button class="ag-act" data-rid="${esc(r.reminder_id)}" aria-label="Options for ${esc(r.title)}">⋯</button>` : ''}</li>`;
  };
  const needLi = (o, i) => {
    const link = safeLink(o.link);
    return `<li class="ag-item">
      <span class="ag-when"><span class="ag-sub">☀️ Brief</span></span>
      <span class="ag-what"><b>${esc(txt(o.title))}</b>${o.detail ? `<span class="bdetail">${esc(txt(o.detail))}</span>` : ''}<span class="ag-src">${o.project ? `${esc(txt(o.project))} · ` : ''}Morning brief${link ? ` · <a class="blink" href="${esc(link)}" target="_blank" rel="noopener noreferrer">Open ↗</a>` : ''}</span></span>
      <button class="ag-act" data-need="${i}" aria-label="Options for ${esc(txt(o.title))}">⋯</button></li>`;
  };
  const items = [...overdue.map(r => remLi(r, true)), ...dueToday.map(r => remLi(r, false)), ...admin.needs.map(needLi)];
  const syncedAt = admin.status?.synced_at ? new Date(admin.status.synced_at) : null;
  const stale = !syncedAt || Date.now() - syncedAt > 30 * 60e3;
  const when = syncedAt && syncedAt.toLocaleString(undefined, syncedAt.toDateString() === new Date().toDateString() ? { hour: 'numeric', minute: '2-digit' } : { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const syncText = admin.remindersFailed ? 'Couldn’t load reminders.'
    : syncedAt ? `Reminders synced ${when}${stale ? '. The Mac hasn’t synced lately; it needs to be on and awake.' : ''}`
    : 'Reminders haven’t synced from the Mac yet.';
  const waiting = admin.pending.size + admin.created.length;
  const problems = admin.problems.map(a => `<li>${esc(a.title || 'A reminder')}: ${esc(a.status === 'not_found' ? 'not found in Apple Reminders (already done or deleted?)' : a.error || 'couldn’t be changed')}</li>`).join('');
  return `<section class="card agenda">
    <div class="sec-head"><h2>Agenda</h2><a class="btn sm" href="#/brief">☀️ Full brief</a></div>
    ${items.length ? `<ul class="ag-list">${items.join('')}</ul>` : '<p class="muted">Nothing due today.</p>'}
    ${waiting ? `<p class="small ag-wait">⏳ ${waiting} change${waiting === 1 ? '' : 's'} waiting for the Mac. They reach Apple Reminders within 5 minutes while it’s awake.</p>` : ''}
    ${problems ? `<div class="small ag-problems"><b>Couldn’t apply:</b><ul>${problems}</ul></div>` : ''}
    <p class="small ag-foot ${stale || admin.remindersFailed ? 'warn' : 'muted'}">${esc(syncText)}${admin.brief ? '' : ' No morning brief yet today.'}</p>
  </section>`;
}

// Date + optional time picker with quick picks, shared by "move" and "remind me another day".
function laterFields(r) {
  const tomorrow = ymd(addDays(new Date(), 1));
  const nextMon = ymd(addDays(mondayOf(new Date()), 7));
  const time = r?.due_time ? r.due_time.slice(0, 5) : '09:00';
  return `<div class="later">
    <div class="chips"><button type="button" class="chip" data-d="${tomorrow}">Tomorrow</button><button type="button" class="chip" data-d="${nextMon}">Next Monday</button></div>
    <div class="row2"><label>Day<input type="date" name="day" value="${tomorrow}" min="${ymd(new Date())}" required></label>
    <label>Time <span class="hint">(empty = all day)</span><input type="time" name="time" value="${time}"></label></div></div>`;
}
function wireLater(m) {
  m.$$('.later .chip').forEach(c => c.onclick = () => { m.$('[name=day]').value = c.dataset.d; m.$$('.later .chip').forEach(x => x.classList.toggle('on', x === c)); });
}
async function queue(rows, msg) {
  try { await store.actions.add(rows); toast(msg); viewHome(); }
  catch (e) { console.error(e); toast('Couldn’t save that. Try again.'); }
}

function reminderModal(r, admin) {
  const p = admin.pending.get(r.reminder_id);
  const when = `${r.due_date < admin.today ? 'Overdue · ' : ''}${dayLabel(r.due_date)}${r.due_time ? ` · ${remTime(r)}` : ''}`;
  const m = modal(r.title, `
    <p class="muted">🔔 ${esc(r.list_name)} · ${esc(when)}</p>
    ${p ? `<p class="ag-wait small">⏳ ${esc(ACTION_TEXT[p.kind](p))} The Mac applies it within 5 minutes.</p>` : `
    <button class="btn primary" id="rdone">✓ Mark done</button>
    <form class="mform" id="rmove"><b>Remind me another day</b>${laterFields(r)}
      <div class="actions end"><button class="btn" type="submit">📅 Move</button></div></form>
    <button class="btn danger" id="rdel">🗑 Delete</button>
    <p class="muted small">Changes go to Apple Reminders within 5 minutes.</p>`}`);
  if (p) return;
  wireLater(m);
  const base = { reminder_id: r.reminder_id, title: r.title };
  m.$('#rdone').onclick = () => { m.close(); queue([{ ...base, kind: 'complete' }], 'Marked done. Updating Apple Reminders…'); };
  m.$('#rdel').onclick = () => { if (confirm(`Delete “${r.title}” from Apple Reminders? This can’t be undone.`)) { m.close(); queue([{ ...base, kind: 'delete' }], 'Deleting from Apple Reminders…'); } };
  m.$('#rmove').onsubmit = e => {
    e.preventDefault();
    const f = new FormData(e.target);
    m.close();
    queue([{ ...base, kind: 'reschedule', due_date: f.get('day'), due_time: f.get('time') || null }], `Moving to ${dayLabel(f.get('day'))}…`);
  };
}

// Brief items aren't in Apple Reminders: done/delete hide them here; "another day" makes a real reminder.
function briefItemModal(n, admin) {
  if (!n) return;
  const title = txt(n.title);
  const dismiss = { kind: 'dismiss', brief_date: admin.today, item_key: needKey(n), title };
  const m = modal(title, `
    <p class="muted">☀️ From today’s morning brief${n.project ? ` · ${esc(txt(n.project))}` : ''}</p>
    ${n.detail ? `<p>${esc(txt(n.detail))}</p>` : ''}
    <button class="btn primary" id="bdone">✓ Done</button>
    <form class="mform" id="blater"><b>Remind me another day</b> <span class="hint">Adds it to Apple Reminders</span>${laterFields(null)}
      <div class="actions end"><button class="btn" type="submit">📅 Add reminder</button></div></form>
    <button class="btn danger" id="bdel">🗑 Remove from today</button>`);
  wireLater(m);
  m.$('#bdone').onclick = () => { m.close(); queue([dismiss], 'Done'); };
  m.$('#bdel').onclick = () => { if (confirm(`Remove “${title}” from today’s agenda?`)) { m.close(); queue([dismiss], 'Removed'); } };
  m.$('#blater').onsubmit = e => {
    e.preventDefault();
    const f = new FormData(e.target);
    m.close();
    queue([{ kind: 'create', title, due_date: f.get('day'), due_time: f.get('time') || null }, dismiss], `Adding a reminder for ${dayLabel(f.get('day'))}…`);
  };
}

function addMealModal(day, recipes) {
  const sorted = [...recipes].sort((a, b) => a.title.localeCompare(b.title));
  let picked = null;
  const m = modal(`Add a meal · ${dayLabel(day)}`, `
    <input type="search" class="msearch" placeholder="Search recipes">
    <div class="mpick">${sorted.map(r => `<button type="button" class="mrec" data-id="${r.id}">${esc(r.title)}</button>`).join('') || '<p class="muted">No recipes yet.</p>'}</div>
    <label>Or something else<input name="other" placeholder="e.g. Leftovers, Eating out"></label>
    <form class="mform">${planFields({ day, servings: '' })}
      <div class="actions end"><button class="btn primary" type="submit">Add to calendar</button></div></form>`);
  const srv = m.$('[name=servings]');
  m.$('.msearch').oninput = e => { const q = e.target.value.toLowerCase(); m.$$('.mrec').forEach(b => b.hidden = !b.textContent.toLowerCase().includes(q)); };
  m.$$('.mrec').forEach(b => b.onclick = () => {
    picked = recipes.find(r => r.id === b.dataset.id);
    m.$$('.mrec').forEach(x => x.classList.toggle('on', x === b));
    m.$('[name=other]').value = '';
    srv.value = picked.servings;
  });
  m.$('[name=other]').oninput = () => { picked = null; m.$$('.mrec').forEach(x => x.classList.remove('on')); };
  m.$('.mform').onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    const other = m.$('[name=other]').value.trim();
    if (!picked && !other) return toast('Pick a recipe or type something');
    const res = await planMeals([picked
      ? { recipe: picked, day: f.get('day'), meal: f.get('meal'), servings: Number(f.get('servings')) || picked.servings, groceries: !!f.get('groceries') }
      : { title: other, day: f.get('day'), meal: f.get('meal') }]);
    m.close();
    toast(res.items ? `Added to the calendar and ${res.items} items to the grocery list` : 'Added to the calendar');
    viewHome();
  };
}

async function mealModal(p, r) {
  const linked = (await store.grocery.list()).filter(g => g.plan_id === p.id).length;
  const m = modal(r ? r.title : p.title || 'Meal', `
    <p class="muted">${MEAL_ICON[p.meal]} ${cap(p.meal)} · ${dayLabel(p.day)}${r ? ` · ${formatQty(p.servings || r.servings)} servings` : ''}</p>
    ${r ? `<div class="actions">
      <a class="btn" href="#/recipe/${r.id}?s=${p.servings || r.servings}">Open recipe</a>
      <a class="btn primary" href="#/cook/${r.id}?s=${p.servings || r.servings}">👩‍🍳 Cook</a></div>` : ''}
    <form class="mform">
      <label>Day<input type="date" name="day" value="${p.day}" required></label>
      <label>Meal<select name="meal">${MEALS.map(x => `<option value="${x}" ${x === p.meal ? 'selected' : ''}>${MEAL_ICON[x]} ${cap(x)}</option>`).join('')}</select></label>
      ${r ? `<label>Servings<input type="number" name="servings" min="0.5" step="0.5" value="${esc(p.servings || r.servings)}"></label>` : ''}
      <p class="muted small">${linked ? `${linked} grocery item${linked === 1 ? '' : 's'} linked to this meal.` : r ? 'No grocery items linked to this meal.' : ''}</p>
      ${r && !linked ? '<label class="check"><input type="checkbox" name="groceries"> Add ingredients to the grocery list</label>' : ''}
      <div class="actions end">
        <button class="btn danger" type="button" id="mremove">Remove</button>
        <button class="btn primary" type="submit">Save</button>
      </div>
    </form>`);
  m.$$('a.btn').forEach(a => a.addEventListener('click', () => m.close()));
  m.$('#mremove').onclick = async () => {
    if (!confirm(linked ? `Remove this meal and its ${linked} grocery items?` : 'Remove this meal?')) return;
    await removePlanned(p); m.close(); toast('Removed'); viewHome();
  };
  m.$('.mform').onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    const patch = { day: f.get('day'), meal: f.get('meal') };
    if (r) patch.servings = Number(f.get('servings')) || r.servings;
    await store.plan.update(p.id, patch);
    const np = { ...p, ...patch };
    if (r && linked && (patch.servings !== p.servings || patch.day !== p.day)) await refreshPlanGroceries(np, r);
    if (r && !linked && f.get('groceries')) {
      const fct = (Number(np.servings) || 1) / (Number(r.servings) || 1);
      await store.grocery.add(ingredientRows(r, fct, { plan_id: p.id, recipe_title: `${r.title} (${dayLabel(np.day)})` }));
    }
    m.close(); toast('Saved'); viewHome();
  };
}

// ---------- recipes list ----------
async function viewRecipes() {
  const recipes = await store.recipes.list();
  const tags = [...new Set(recipes.flatMap(r => r.tags || []))].sort();
  app.innerHTML = `${header('Recipes')}
  <main class="wrap">
    <div class="toolbar">
      <input id="q" type="search" placeholder="Search recipes or ingredients" value="${esc(ui.search)}">
      <select id="sort" aria-label="Sort">
        <option value="new">Newest</option><option value="az">A to Z</option><option value="rating">Top rated</option><option value="quick">Quickest</option>
      </select>
    </div>
    <div class="chips">${['', ...tags].map(t => `<button class="chip ${ui.tag === t ? 'on' : ''}" data-tag="${esc(t)}">${t ? esc(t) : 'All'}</button>`).join('')}</div>
    <div class="actions"><button class="btn sm" id="selmode">${selecting ? 'Cancel' : '☑︎ Select to plan'}</button></div>
    <div id="grid" class="grid ${selecting ? 'selecting' : ''}"></div>
    ${selecting ? '<div class="selbar"><span id="selcount"></span><button class="btn primary" id="selplan">📅 Add to calendar</button></div>' : '<a class="fab" href="#/new" aria-label="Add recipe">＋</a>'}
  </main>`;
  $('#sort').value = ui.sort;

  const draw = () => {
    const q = ui.search.toLowerCase().trim();
    let list = recipes.filter(r => (!ui.tag || (r.tags || []).includes(ui.tag)) &&
      (!q || [r.title, r.description, r.notes, ...(r.tags || []), ...(r.ingredients || []).map(i => i.item)].join(' ').toLowerCase().includes(q)));
    const total = r => (r.prep_minutes || 0) + (r.cook_minutes || 0) || 9999;
    if (ui.sort === 'az') list.sort((a, b) => a.title.localeCompare(b.title));
    if (ui.sort === 'rating') list.sort((a, b) => (b.rating || 0) - (a.rating || 0));
    if (ui.sort === 'quick') list.sort((a, b) => total(a) - total(b));
    $('#grid').innerHTML = list.length ? list.map(r => `
      <a class="rcard ${selected.has(r.id) ? 'sel' : ''}" href="#/recipe/${r.id}" data-id="${r.id}">
        ${selecting ? `<span class="rcheck">${selected.has(r.id) ? '✓' : ''}</span>` : ''}
        <div class="rphoto">${r.photo_path ? `<img data-path="${esc(r.photo_path)}" alt="">` : '<span>🍽️</span>'}</div>
        <div class="rbody">
          <h3>${esc(r.title)}</h3>
          <p class="meta">${r.rating ? `<span class="stars">${stars(r.rating)}</span>` : ''} ${mins(r) ? `<span>⏱ ${mins(r)}</span>` : ''}</p>
          <p class="tags">${(r.tags || []).slice(0, 3).map(t => `<span>${esc(t)}</span>`).join('')}</p>
        </div>
      </a>`).join('') : `<p class="empty">${recipes.length ? 'No recipes match.' : 'No recipes yet. Tap ＋ to add one, or ask Claude.'}</p>`;
    loadPhotos($('#grid'));
    if (selecting) {
      $$('.rcard').forEach(c => c.onclick = e => {
        e.preventDefault();
        const id = c.dataset.id;
        selected.has(id) ? selected.delete(id) : selected.add(id);
        draw();
      });
      $('#selcount').textContent = selected.size ? `${selected.size} selected` : 'Tap recipes to select';
      $('#selplan').disabled = !selected.size;
    }
  };
  draw();
  $('#selmode').onclick = () => { selecting = !selecting; selected.clear(); viewRecipes(); };
  const sp = $('#selplan'); if (sp) sp.onclick = () => planModal(recipes.filter(r => selected.has(r.id)));
  $('#q').oninput = e => { ui.search = e.target.value; draw(); };
  $('#sort').onchange = e => { ui.sort = e.target.value; draw(); };
  $$('.chip').forEach(c => c.onclick = () => { ui.tag = c.dataset.tag; $$('.chip').forEach(x => x.classList.toggle('on', x === c)); draw(); });
}

// ---------- recipe detail ----------
async function viewRecipe(id, params) {
  const r = await store.recipes.get(id);
  if (!r) return go('#/recipes');
  let servings = Number(params.get('s')) || Number(r.servings) || 1;
  const factor = () => servings / (Number(r.servings) || 1);

  app.innerHTML = `${header(r.title, '#/recipes')}
  <main class="wrap recipe">
    ${r.photo_path ? `<div class="hero"><img data-path="${esc(r.photo_path)}" alt=""></div>` : ''}
    <h1 class="big">${esc(r.title)}</h1>
    ${r.description ? `<p class="lead">${esc(r.description)}</p>` : ''}
    <p class="meta">
      ${r.rating ? `<span class="stars">${stars(r.rating)}</span>` : ''}
      ${r.prep_minutes ? `<span>Prep ${r.prep_minutes} min</span>` : ''}
      ${r.cook_minutes ? `<span>Cook ${r.cook_minutes} min</span>` : ''}
    </p>
    <p class="tags">${(r.tags || []).map(t => `<span>${esc(t)}</span>`).join('')}</p>
    <div class="actions">
      <button class="btn primary" id="plan">📅 Add to calendar</button>
      <button class="btn" id="cook">👩‍🍳 Cook mode</button>
      <button class="btn" id="shop">🛒 Groceries only</button>
    </div>
    <section class="card">
      <div class="sec-head">
        <h2>Ingredients</h2>
        <div class="scaler"><button id="minus" aria-label="Fewer servings">−</button><span id="serv"></span><button id="plus" aria-label="More servings">＋</button></div>
      </div>
      <ul id="ings" class="ings"></ul>
    </section>
    <section class="card">
      <h2>Steps</h2>
      <ol class="steps">${(r.steps || []).map(s => `<li>${esc(s)}</li>`).join('')}</ol>
    </section>
    ${r.notes ? `<section class="card"><h2>Notes</h2><p class="pre">${esc(r.notes)}</p></section>` : ''}
    ${r.source_url ? `<p><a class="src" href="${esc(r.source_url)}" target="_blank" rel="noopener">Original recipe ↗</a></p>` : ''}
    <div class="actions end">
      <a class="btn" href="#/edit/${r.id}">Edit</a>
      <button class="btn danger" id="del">Delete</button>
    </div>
  </main>`;

  const drawIngs = () => {
    $('#serv').textContent = `${formatQty(servings)} serving${servings === 1 ? '' : 's'}`;
    $('#ings').innerHTML = (r.ingredients || []).map(i => {
      const f = formatIngredient(i, factor());
      return `<li><label><input type="checkbox"><span><b>${esc(f.amount)}</b> ${esc(f.item)}${f.note ? `<em>, ${esc(f.note)}</em>` : ''}</span></label></li>`;
    }).join('');
  };
  drawIngs();
  loadPhotos();
  const step = servings >= 4 || Number(r.servings) >= 4 ? 1 : 0.5;
  $('#minus').onclick = () => { if (servings > step) { servings -= step; drawIngs(); } };
  $('#plus').onclick = () => { servings += step; drawIngs(); };
  $('#cook').onclick = () => go(`#/cook/${r.id}?s=${servings}`);
  $('#plan').onclick = () => planModal([r], () => servings);
  $('#shop').onclick = async () => { const n = await addRecipeToGrocery(r, factor()); toast(`Added ${n} item${n === 1 ? '' : 's'} to the grocery list`); };
  $('#del').onclick = async () => {
    if (!confirm(`Delete "${r.title}"? This can't be undone.`)) return;
    await store.recipes.remove(r.id);
    await store.photos.remove(r.photo_path);
    toast('Recipe deleted');
    go('#/recipes');
  };
}

// Plan one or more recipes on the calendar. Days default to today, tomorrow, ...
function planModal(list, servingsFor = null) {
  const today = new Date();
  const m = modal(list.length === 1 ? 'Add to calendar' : `Plan ${list.length} recipes`, `
    <form class="mform">
      ${list.map((r, i) => `<fieldset class="pentry" data-id="${r.id}">
        ${list.length > 1 ? `<legend>${esc(r.title)}</legend>` : `<p class="muted">${esc(r.title)}</p>`}
        <div class="row3">
          <label>Day<input type="date" name="day" value="${ymd(addDays(today, i))}" required></label>
          <label>Meal<select name="meal">${MEALS.map(x => `<option value="${x}" ${x === 'dinner' ? 'selected' : ''}>${MEAL_ICON[x]} ${cap(x)}</option>`).join('')}</select></label>
          <label>Servings<input type="number" name="servings" min="0.5" step="0.5" value="${esc(servingsFor ? servingsFor() : r.servings)}"></label>
        </div>
      </fieldset>`).join('')}
      <label class="check"><input type="checkbox" name="groceries" checked> Add ingredients to the grocery list</label>
      <div class="actions end"><button class="btn primary" type="submit">Add to calendar</button></div>
    </form>`);
  m.$('.mform').onsubmit = async e => {
    e.preventDefault();
    const groceries = m.$('[name=groceries]').checked;
    const entries = m.$$('.pentry').map(fs => {
      const r = list.find(x => x.id === fs.dataset.id);
      return { recipe: r, day: fs.querySelector('[name=day]').value, meal: fs.querySelector('[name=meal]').value,
        servings: Number(fs.querySelector('[name=servings]').value) || r.servings, groceries };
    });
    const res = await planMeals(entries);
    m.close();
    calWeek = mondayOf(fromYmd(entries[0].day));
    toast(`Planned ${res.meals} meal${res.meals === 1 ? '' : 's'}${res.items ? ` and added ${res.items} grocery items` : ''}`);
    if (location.hash.startsWith('#/recipes')) { selecting = false; selected.clear(); viewRecipes(); }
  };
}

// ---------- edit / new ----------
async function viewEdit(id) {
  const r = id ? await store.recipes.get(id) : { title: '', servings: 4, ingredients: [], steps: [], tags: [], rating: 0 };
  if (id && !r) return go('#/recipes');
  let photoFile = null;
  app.innerHTML = `${header(id ? 'Edit recipe' : 'New recipe', id ? `#/recipe/${id}` : '#/recipes')}
  <main class="wrap">
    <form id="f" class="form">
      <label>Title<input name="title" required value="${esc(r.title)}"></label>
      <label>Short description<input name="description" value="${esc(r.description)}"></label>
      <div class="row3">
        <label>Servings<input name="servings" type="number" min="0.5" step="0.5" value="${esc(r.servings)}"></label>
        <label>Prep (min)<input name="prep_minutes" type="number" min="0" value="${esc(r.prep_minutes)}"></label>
        <label>Cook (min)<input name="cook_minutes" type="number" min="0" value="${esc(r.cook_minutes)}"></label>
      </div>
      <label>Ingredients <span class="hint">one per line, like "2 cups flour, sifted"</span>
        <textarea name="ingredients" rows="10">${esc((r.ingredients || []).map(toLine).join('\n'))}</textarea></label>
      <label>Steps <span class="hint">one per line</span>
        <textarea name="steps" rows="10">${esc((r.steps || []).join('\n'))}</textarea></label>
      <label>Tags <span class="hint">comma separated</span><input name="tags" value="${esc((r.tags || []).join(', '))}"></label>
      <fieldset class="rating"><legend>Rating</legend>
        ${[1, 2, 3, 4, 5].map(n => `<button type="button" data-r="${n}" class="${n <= (r.rating || 0) ? 'on' : ''}" aria-label="${n} stars">★</button>`).join('')}
        <button type="button" data-r="0" class="clear">clear</button>
      </fieldset>
      <label>Photo
        <div class="photo-pick">${r.photo_path ? `<img id="prev" data-path="${esc(r.photo_path)}" alt="">` : '<img id="prev" alt="" hidden>'}
        <input name="photo" type="file" accept="image/*"></div></label>
      <label>Source link<input name="source_url" type="url" placeholder="https://" value="${esc(r.source_url)}"></label>
      <label>Notes<textarea name="notes" rows="4">${esc(r.notes)}</textarea></label>
      <div class="actions end"><button class="btn primary" type="submit">Save recipe</button></div>
    </form>
  </main>`;
  loadPhotos();
  let rating = r.rating || 0;
  $$('.rating button').forEach(b => b.onclick = () => {
    rating = Number(b.dataset.r);
    $$('.rating button[data-r]').forEach(x => x.classList.toggle('on', Number(x.dataset.r) > 0 && Number(x.dataset.r) <= rating));
  });
  $('[name=photo]').onchange = e => {
    photoFile = e.target.files[0] || null;
    if (photoFile) { const p = $('#prev'); p.hidden = false; p.src = URL.createObjectURL(photoFile); }
  };
  $('#f').onsubmit = async e => {
    e.preventDefault();
    const btn = $('[type=submit]'); btn.disabled = true; btn.textContent = 'Saving…';
    try {
      const f = new FormData(e.target);
      const num = k => (f.get(k) === '' ? null : Number(f.get(k)));
      const rec = {
        id: r.id,
        title: f.get('title').trim(),
        description: f.get('description').trim(),
        servings: num('servings') || 1,
        prep_minutes: num('prep_minutes'),
        cook_minutes: num('cook_minutes'),
        ingredients: keepAisles(parseLines(f.get('ingredients')), r.ingredients || []),
        steps: f.get('steps').split('\n').map(s => s.trim()).filter(Boolean),
        tags: f.get('tags').split(',').map(t => t.trim().toLowerCase()).filter(Boolean),
        rating,
        source_url: f.get('source_url').trim(),
        notes: f.get('notes').trim(),
        photo_path: r.photo_path || null,
      };
      if (photoFile) {
        const old = r.photo_path;
        rec.photo_path = await store.photos.upload(await shrinkImage(photoFile));
        if (old) await store.photos.remove(old);
      }
      const saved = await store.recipes.save(rec);
      toast('Saved');
      go(`#/recipe/${saved.id}`);
    } catch (err) {
      btn.disabled = false; btn.textContent = 'Save recipe';
      alert('Could not save: ' + (err.message || err));
    }
  };
}

// Keep aisle choices made earlier for ingredients that are still present.
function keepAisles(fresh, old) {
  const map = new Map(old.map(i => [itemKey(i.item), i.aisle]));
  return fresh.map(i => ({ ...i, aisle: map.get(itemKey(i.item)) || i.aisle }));
}

async function shrinkImage(file, max = 1600) {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise(res => c.toBlob(res, 'image/jpeg', 0.85));
    return new File([blob], 'photo.jpg', { type: 'image/jpeg' });
  } catch { return file; }
}

// ---------- cook mode ----------
let wakeLock = null;
async function keepAwake() { try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* not supported */ } }
function releaseWakeLock() { wakeLock?.release?.(); wakeLock = null; }

async function viewCook(id, params) {
  const r = await store.recipes.get(id);
  if (!r) return go('#/recipes');
  const servings = Number(params.get('s')) || Number(r.servings) || 1;
  const factor = servings / (Number(r.servings) || 1);
  const steps = r.steps || [];
  let i = 0;
  document.body.classList.add('cooking');
  keepAwake();
  app.innerHTML = `<main class="cook">
    <div class="cook-top">
      <a class="btn" href="#/recipe/${r.id}?s=${servings}">✕ Exit</a>
      <span class="cook-title">${esc(r.title)}</span>
      <button class="btn" id="ingbtn">Ingredients</button>
    </div>
    <div class="cook-ings" id="ingpanel" hidden>
      <p class="muted">${formatQty(servings)} servings</p>
      <ul class="ings">${(r.ingredients || []).map(x => { const f = formatIngredient(x, factor); return `<li><label><input type="checkbox"><span><b>${esc(f.amount)}</b> ${esc(f.item)}${f.note ? `<em>, ${esc(f.note)}</em>` : ''}</span></label></li>`; }).join('')}</ul>
    </div>
    <div class="cook-step">
      <p class="cook-count" id="count"></p>
      <p class="cook-text" id="text"></p>
    </div>
    <div class="cook-nav">
      <button class="btn big" id="prev">‹ Back</button>
      <button class="btn big primary" id="next">Next ›</button>
    </div>
  </main>`;
  const draw = () => {
    $('#count').textContent = steps.length ? `Step ${i + 1} of ${steps.length}` : 'No steps yet';
    $('#text').textContent = steps[i] || '';
    $('#prev').disabled = i === 0;
    $('#next').textContent = i >= steps.length - 1 ? 'Done ✓' : 'Next ›';
  };
  draw();
  $('#prev').onclick = () => { if (i > 0) { i--; draw(); } };
  $('#next').onclick = () => { if (i < steps.length - 1) { i++; draw(); } else go(`#/recipe/${r.id}?s=${servings}`); };
  $('#ingbtn').onclick = () => { const p = $('#ingpanel'); p.hidden = !p.hidden; };
  const onKey = e => {
    if (!document.body.classList.contains('cooking')) return document.removeEventListener('keydown', onKey);
    if (e.key === 'ArrowRight') $('#next').click();
    if (e.key === 'ArrowLeft') $('#prev').click();
  };
  document.addEventListener('keydown', onKey);
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && document.body.classList.contains('cooking')) keepAwake(); });

// ---------- grocery ----------
// Grocery rows are stored one per ingredient per meal, so removing a meal can remove exactly its items.
// The list view combines rows for the same item.
function ingredientRows(r, factor, extra = {}) {
  return (r.ingredients || []).map(ing => ({
    name: ing.item, qty: scaleQty(ing.qty, factor), unit: ing.unit || null,
    aisle: ing.aisle || guessAisle(ing.item), recipe_id: r.id, recipe_title: r.title, ...extra,
  }));
}
async function addRecipeToGrocery(r, factor) {
  const rows = ingredientRows(r, factor);
  await store.grocery.add(rows);
  return rows.length;
}

// entries: [{ recipe, day, meal, servings, groceries: bool }] or { title, day, meal } for non-recipe entries
async function planMeals(entries) {
  const made = await store.plan.add(entries.map(e => ({
    day: e.day, meal: e.meal || 'dinner', recipe_id: e.recipe?.id || null,
    title: e.recipe ? null : e.title, servings: e.recipe ? e.servings : null,
  })));
  const rows = [];
  made.forEach((p, i) => {
    const e = entries[i];
    if (e.recipe && e.groceries !== false) {
      const f = (Number(e.servings) || Number(e.recipe.servings) || 1) / (Number(e.recipe.servings) || 1);
      rows.push(...ingredientRows(e.recipe, f, { plan_id: p.id, recipe_title: `${e.recipe.title} (${dayLabel(e.day)})` }));
    }
  });
  await store.grocery.add(rows);
  return { meals: made.length, items: rows.length };
}

async function removePlanned(p) {
  await store.grocery.removeForPlan(p.id);
  await store.plan.remove(p.id);
}

// Re-create a planned meal's grocery rows after a servings or date change (keeps "in cart" state if all were checked).
async function refreshPlanGroceries(p, recipe) {
  const old = (await store.grocery.list()).filter(g => g.plan_id === p.id);
  if (!old.length) return;
  await store.grocery.removeForPlan(p.id);
  const f = (Number(p.servings) || Number(recipe.servings) || 1) / (Number(recipe.servings) || 1);
  const allChecked = old.every(g => g.checked);
  await store.grocery.add(ingredientRows(recipe, f, { plan_id: p.id, recipe_title: `${recipe.title} (${dayLabel(p.day)})`, checked: allChecked }));
}

// Shared form for choosing day, meal and servings.
function planFields({ day, meal = 'dinner', servings, showServings = true, groceries = true }) {
  return `<label>Day<input type="date" name="day" value="${day}" required></label>
    <label>Meal<select name="meal">${MEALS.map(m => `<option value="${m}" ${m === meal ? 'selected' : ''}>${MEAL_ICON[m]} ${cap(m)}</option>`).join('')}</select></label>
    ${showServings ? `<label>Servings<input type="number" name="servings" min="0.5" step="0.5" value="${esc(servings)}"></label>` : ''}
    <label class="check"><input type="checkbox" name="groceries" ${groceries ? 'checked' : ''}> Add ingredients to the grocery list</label>`;
}

let groceryEdit = false;

// Combine rows for the same item and unit into one line.
function groupGrocery(items) {
  const map = new Map();
  for (const g of items) {
    const k = itemKey(g.name, g.unit);
    let grp = map.get(k);
    if (!grp) { grp = { key: k, name: g.name, unit: g.unit, aisle: g.aisle || 'Other', ids: [], qty: 0, hasQty: false, noQty: false, sources: new Set(), checked: true }; map.set(k, grp); }
    grp.ids.push(g.id);
    if (g.qty !== null && g.qty !== undefined && g.qty !== '') { grp.qty += Number(g.qty); grp.hasQty = true; } else grp.noQty = true;
    if (g.recipe_title) grp.sources.add(g.recipe_title);
    if (!g.checked) grp.checked = false;
  }
  return [...map.values()];
}

// "Tikka (Wed, Dec 9)" + "Tikka (Thu, Dec 10)" -> "Tikka (Wed, Dec 9 · Thu, Dec 10)"
function sourceText(sources) {
  const byTitle = new Map();
  for (const src of sources) {
    const m = src.match(/^(.*) \((.+)\)$/);
    const [t, d] = m ? [m[1], m[2]] : [src, ''];
    if (!byTitle.has(t)) byTitle.set(t, []);
    if (d) byTitle.get(t).push(d);
  }
  return [...byTitle].map(([t, ds]) => ds.length ? `${t} (${ds.sort((a, b) => new Date(a + ' 2000') - new Date(b + ' 2000')).join(' · ')})` : t).join(' · ');
}

async function viewGrocery() {
  const items = await store.grocery.list();
  const groups = groupGrocery(items);
  const open = groups.filter(g => !g.checked), done = groups.filter(g => g.checked);
  const byAisle = AISLES.map(a => [a, open.filter(g => g.aisle === a)]).filter(([, l]) => l.length);
  const row = g => `<li class="gitem ${g.checked ? 'done' : ''}" data-ids="${g.ids.join(',')}">
      <label><input type="checkbox" ${g.checked ? 'checked' : ''}><span class="gname"><b>${esc(g.hasQty ? amountText(g.qty, g.unit) : '')}</b>${g.hasQty && g.noQty ? ' +' : ''} ${esc(g.name)}</span></label>
      ${g.sources.size ? `<span class="gfrom">${esc(sourceText(g.sources))}</span>` : ''}
      ${groceryEdit ? `<select class="gaisle" aria-label="Aisle">${AISLES.map(a => `<option ${a === g.aisle ? 'selected' : ''}>${a}</option>`).join('')}</select><button class="gdel" aria-label="Remove">✕</button>` : ''}
    </li>`;
  app.innerHTML = `${header('Grocery list')}
  <main class="wrap narrow">
    <form id="addf" class="addrow">
      <input name="item" placeholder="Add an item, like 2 lb apples" autocomplete="off">
      <button class="btn primary" type="submit">Add</button>
    </form>
    <div class="actions">
      <a class="btn" href="#/grocery/add">🍲 Add from recipes</a>
      <button class="btn" id="edit">${groceryEdit ? 'Done editing' : 'Edit list'}</button>
    </div>
    ${byAisle.length ? byAisle.map(([a, l]) => `<section class="aisle"><h3>${a}</h3><ul>${l.map(row).join('')}</ul></section>`).join('') : `<p class="empty">${done.length ? 'Everything is in the cart 🎉' : 'Your list is empty. Plan a meal on the calendar or add items above.'}</p>`}
    ${done.length ? `<section class="aisle incart"><h3>In the cart (${done.length})</h3><ul>${done.map(row).join('')}</ul></section>` : ''}
    ${items.length ? `<div class="actions end">
      ${done.length ? '<button class="btn" id="clrdone">Clear checked</button>' : ''}
      <button class="btn danger" id="clrall">Clear all</button></div>` : ''}
  </main>`;

  $('#addf').onsubmit = async e => {
    e.preventDefault();
    const v = e.target.item.value.trim(); if (!v) return;
    const p = parseLine(v);
    await store.grocery.add([{ name: p.item || v, qty: p.qty, unit: p.unit || null, aisle: p.aisle }]);
    viewGrocery().then(() => $('[name=item]').focus());
  };
  $('#edit').onclick = () => { groceryEdit = !groceryEdit; viewGrocery(); };
  const each = async (ids, fn) => { for (const id of ids) await fn(id); };
  $$('.gitem').forEach(li => {
    const ids = li.dataset.ids.split(',');
    $('input[type=checkbox]', li).onchange = async e => { await each(ids, id => store.grocery.update(id, { checked: e.target.checked })); viewGrocery(); };
    const sel = $('.gaisle', li); if (sel) sel.onchange = async e => { await each(ids, id => store.grocery.update(id, { aisle: e.target.value })); viewGrocery(); };
    const del = $('.gdel', li); if (del) del.onclick = async () => { await each(ids, id => store.grocery.remove(id)); viewGrocery(); };
  });
  const cd = $('#clrdone'); if (cd) cd.onclick = async () => { await store.grocery.clearChecked(); viewGrocery(); };
  const ca = $('#clrall'); if (ca) ca.onclick = async () => { if (confirm('Clear the whole list? Planned meals stay on the calendar.')) { await store.grocery.clearAll(); viewGrocery(); } };
}

async function viewGroceryAdd() {
  const recipes = (await store.recipes.list()).sort((a, b) => a.title.localeCompare(b.title));
  app.innerHTML = `${header('Add from recipes', '#/grocery')}
  <main class="wrap narrow">
    <p class="muted">Adds ingredients without putting the meal on the calendar. To plan a meal, use the calendar or "Add to calendar" on a recipe.</p>
    <ul class="pick">${recipes.map(r => `<li data-id="${r.id}">
      <label><input type="checkbox"><span>${esc(r.title)}</span></label>
      <input class="srv" type="number" min="0.5" step="0.5" value="${esc(r.servings)}" aria-label="Servings"><span class="muted small">servings</span>
    </li>`).join('')}</ul>
    <div class="actions end"><button class="btn primary" id="go">Add to grocery list</button></div>
  </main>`;
  $('#go').onclick = async () => {
    const picked = $$('.pick li').filter(li => $('input[type=checkbox]', li).checked);
    if (!picked.length) return toast('Pick at least one recipe');
    $('#go').disabled = true;
    for (const li of picked) {
      const r = recipes.find(x => x.id === li.dataset.id);
      const s = Number($('.srv', li).value) || Number(r.servings) || 1;
      await addRecipeToGrocery(r, s / (Number(r.servings) || 1));
    }
    toast(`Added ${picked.length} recipe${picked.length === 1 ? '' : 's'}`);
    go('#/grocery');
  };
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && location.hash === '#/grocery' && user) viewGrocery(); });

// ---------- morning brief (admin only; the database enforces it) ----------
const safeLink = u => /^https?:\/\//i.test(String(u || '').trim()) ? String(u).trim() : '';
const txt = v => typeof v === 'string' ? v : v == null ? '' : String(v);

async function viewBrief(date) {
  if (!isAdmin) return go('#/');
  const [dates, b] = await Promise.all([store.briefs.dates(), store.briefs.get(date)]);
  const today = ymd(new Date());
  const shown = b?.brief_date || date;
  const i = dates.indexOf(shown);
  const older = i >= 0 ? dates[i + 1] : dates.find(d => shown && d < shown);
  const newer = i > 0 ? dates[i - 1] : i < 0 && shown ? [...dates].reverse().find(d => d > shown) : null;
  const longDate = d => fromYmd(d).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const c = b?.content || {};
  const needs = Array.isArray(c.needs_you_first) ? c.needs_you_first : [];
  // Most important first: the routine's priority (1 = top), and anything with no update at the bottom.
  const rank = p => (p?.no_update === true ? 1e6 : 0) + (Number.isFinite(Number(p?.priority)) && p?.priority !== null && p?.priority !== '' ? Number(p.priority) : 1e3);
  const projects = (Array.isArray(c.projects) ? c.projects : []).map((p, i) => [p, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(x => x[0]);
  const linkHtml = u => safeLink(u) ? ` <a class="blink" href="${esc(safeLink(u))}" target="_blank" rel="noopener noreferrer">Open ↗</a>` : '';

  const needHtml = n => {
    const o = typeof n === 'string' ? { title: n } : n || {};
    return `<li>${o.project ? `<span class="bproj">${esc(txt(o.project))}</span>` : ''}<b>${esc(txt(o.title))}</b>${o.detail ? `<span class="bdetail">${esc(txt(o.detail))}</span>` : ''}${linkHtml(o.link)}</li>`;
  };
  const projHtml = p => {
    const quiet = p?.no_update === true;
    return `<section class="card bproject ${quiet ? 'quiet' : ''}">
      ${p?.group ? `<span class="bproj">${esc(txt(p.group))}</span>` : ''}<div class="sec-head"><h2>${esc(txt(p?.name) || 'Project')}</h2>${quiet ? '<span class="badge none">No update</span>' : '<span class="badge new">Updated</span>'}</div>
      ${p?.status ? `<p><span class="blabel">Where it stands</span>${esc(txt(p.status))}</p>` : ''}
      ${p?.next_step ? `<p><span class="blabel">Next step</span>${esc(txt(p.next_step))}</p>` : ''}
      ${quiet && !p?.status && !p?.next_step ? '<p class="muted small">Nothing new since the last brief.</p>' : ''}
      ${linkHtml(p?.link)}
    </section>`;
  };

  app.innerHTML = `${header('Morning brief')}
  <main class="wrap narrow brief">
    <div class="bnav">
      <button class="btn sm" id="bolder" ${older ? '' : 'disabled'} aria-label="Older brief">‹ Older</button>
      <select id="bpick" aria-label="Pick a day">${dates.map(d => `<option value="${d}" ${d === shown ? 'selected' : ''}>${esc(dayLabel(d))}${d === today ? ' (today)' : ''}</option>`).join('') || '<option>No briefs yet</option>'}</select>
      <button class="btn sm" id="bnewer" ${newer ? '' : 'disabled'} aria-label="Newer brief">Newer ›</button>
    </div>
    ${b ? `
      <p class="muted small">${shown === today ? 'Today' : 'Past day'}${b.updated_at ? ` · written ${new Date(b.updated_at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : ''}</p>
      <h1 class="big">${esc(longDate(shown))}</h1>
      ${!date && shown !== today ? `<p class="bwarn">No brief for today yet. Showing the latest one.</p>` : ''}
      ${c.headline ? `<p class="lead">${esc(txt(c.headline))}</p>` : ''}
      <section class="card bneeds">
        <h2>Needs you first</h2>
        ${needs.length ? `<ul>${needs.map(needHtml).join('')}</ul>` : '<p class="muted">Nothing needs you first.</p>'}
      </section>
      ${projects.map(projHtml).join('')}`
    : `<p class="empty">${date ? `No brief for ${esc(dayLabel(date))}.` : 'No briefs yet. The morning routine will add one each day.'}</p>`}
  </main>`;

  const open = d => go(d === dates[0] ? '#/brief' : `#/brief/${d}`);
  $('#bolder').onclick = () => older && open(older);
  $('#bnewer').onclick = () => newer && open(newer);
  $('#bpick').onchange = e => dates.includes(e.target.value) && open(e.target.value);
}

// ---------- boot ----------
async function boot() {
  store = await createStore();
  user = await store.auth.user();
  store.auth.onChange(async (event, u) => {
    const was = user?.email; user = u;
    if (event === 'PASSWORD_RECOVERY') return viewSetPassword();
    if (event === 'SIGNED_OUT') { isAdmin = false; return viewLogin(); }
    if (event === 'SIGNED_IN' && was !== u?.email) return afterSignIn();
  });
  if (user) await afterSignIn(); else viewLogin();
  window.addEventListener('hashchange', route);
}

async function afterSignIn() {
  if (!user) return viewLogin();
  if (NEEDS_PASSWORD && !sessionStorage.getItem('pwset')) { sessionStorage.setItem('pwset', '1'); return viewSetPassword(); }
  if (!(await store.auth.isFamily())) return viewNotFamily();
  isAdmin = !!(await store.auth.isAdmin().catch(() => false));
  route();
}

boot();
