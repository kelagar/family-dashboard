// Data layer: Supabase when configured, otherwise a browser-only demo store.
import { SUPABASE_URL, SUPABASE_KEY, USERNAME_DOMAIN } from './config.js?v=1797016970';

export const toEmail = v => (v = v.trim().toLowerCase()).includes('@') ? v : `${v}@${USERNAME_DOMAIN}`;
import { SAMPLES } from './samples.js?v=1797016970';

export const DEMO = !SUPABASE_URL || !SUPABASE_KEY;

const RECIPE_FIELDS = ['title', 'description', 'servings', 'prep_minutes', 'cook_minutes', 'ingredients', 'steps', 'tags', 'photo_path', 'source_url', 'notes', 'rating'];
const pick = (o, keys) => Object.fromEntries(keys.filter(k => k in o).map(k => [k, o[k]]));

export async function createStore() {
  return DEMO ? demoStore() : supabaseStore();
}

// ---------------- Supabase ----------------
async function supabaseStore() {
  const { createClient } = await import('https://esm.sh/@supabase/supabase-js@2');
  const sb = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, detectSessionInUrl: true } });
  const ok = ({ data, error }) => { if (error) throw error; return data; };
  const urlCache = new Map();

  return {
    demo: false,
    auth: {
      async user() { const { data } = await sb.auth.getSession(); return data.session?.user ?? null; },
      onChange(cb) { sb.auth.onAuthStateChange((event, session) => cb(event, session?.user ?? null)); },
      async signIn(login, password) { ok(await sb.auth.signInWithPassword({ email: toEmail(login), password })); },
      async signOut() { await sb.auth.signOut(); },
      async sendReset(email) { ok(await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname })); },
      async setPassword(password) { ok(await sb.auth.updateUser({ password })); },
      async isFamily() { return ok(await sb.rpc('is_family')); },
      async isAdmin() { return ok(await sb.rpc('is_admin')); },
      // The signed-in person's row on the family list (name, greeting_name).
      async me() {
        const { data } = await sb.auth.getSession();
        const email = (data.session?.user?.email || '').toLowerCase();
        const rows = ok(await sb.from('family_members').select('*'));
        return rows.find(r => (r.email || '').toLowerCase() === email) ?? null;
      },
    },
    // Admin only: copied from Apple Reminders by the Mac job. Everyone else gets no rows.
    reminders: {
      async list() { return ok(await sb.from('reminders').select('reminder_id, title, list_name, due_date, due_time').order('due_date').order('due_time', { nullsFirst: true })); },
      async status() { return ok(await sb.from('reminders_sync').select('*').maybeSingle()); },
    },
    // Admin only: done / delete / move / new reminder, applied by the Mac job; 'dismiss' hides a brief item.
    actions: {
      // Pending ones, today's brief dismissals, and problems from the last day.
      async list(today) {
        const since = new Date(Date.now() - 864e5).toISOString();
        return ok(await sb.from('reminder_actions').select('*')
          .or(`status.eq.pending,and(kind.eq.dismiss,brief_date.eq.${today}),and(status.in.(failed,not_found),applied_at.gte.${since})`)
          .order('id'));
      },
      async add(rows) {
        rows = rows.map(r => ({ ...r, status: r.kind === 'dismiss' ? 'applied' : 'pending' }));
        ok(await sb.from('reminder_actions').insert(rows));
      },
    },
    // Admin only: the database returns no rows to anyone else.
    briefs: {
      async dates() { return ok(await sb.from('morning_briefs').select('brief_date').order('brief_date', { ascending: false }).limit(366)).map(r => r.brief_date); },
      async get(date) {
        let q = sb.from('morning_briefs').select('*');
        q = date ? q.eq('brief_date', date) : q.order('brief_date', { ascending: false }).limit(1);
        return ok(await q.maybeSingle());
      },
    },
    recipes: {
      async list() { return ok(await sb.from('recipes').select('*').order('created_at', { ascending: false })); },
      async get(id) { return ok(await sb.from('recipes').select('*').eq('id', id).maybeSingle()); },
      async save(r) {
        const row = pick(r, RECIPE_FIELDS);
        if (r.id) return ok(await sb.from('recipes').update(row).eq('id', r.id).select().single());
        return ok(await sb.from('recipes').insert(row).select().single());
      },
      async remove(id) { ok(await sb.from('recipes').delete().eq('id', id)); },
    },
    photos: {
      async upload(file) {
        const ext = (file.name.split('.').pop() || 'jpg').toLowerCase();
        const path = `${crypto.randomUUID()}.${ext}`;
        ok(await sb.storage.from('recipe-photos').upload(path, file, { contentType: file.type }));
        return path;
      },
      async url(path) {
        if (!path) return '';
        if (urlCache.has(path)) return urlCache.get(path);
        const { data } = await sb.storage.from('recipe-photos').createSignedUrl(path, 60 * 60 * 24);
        const u = data?.signedUrl || '';
        urlCache.set(path, u);
        return u;
      },
      async remove(path) { if (path) await sb.storage.from('recipe-photos').remove([path]); },
    },
    grocery: {
      async list() { return ok(await sb.from('grocery_items').select('*').order('created_at')); },
      async add(items) { if (items.length) ok(await sb.from('grocery_items').insert(items)); },
      async update(id, patch) { ok(await sb.from('grocery_items').update(patch).eq('id', id)); },
      async remove(id) { ok(await sb.from('grocery_items').delete().eq('id', id)); },
      async clearChecked() { ok(await sb.from('grocery_items').delete().eq('checked', true)); },
      async clearAll() { ok(await sb.from('grocery_items').delete().not('id', 'is', null)); },
      async removeForPlan(planId) { ok(await sb.from('grocery_items').delete().eq('plan_id', planId)); },
    },
    plan: {
      async list(from, to) { return ok(await sb.from('meal_plan').select('*').gte('day', from).lte('day', to).order('day')); },
      async add(rows) { return rows.length ? ok(await sb.from('meal_plan').insert(rows).select()) : []; },
      async update(id, patch) { ok(await sb.from('meal_plan').update(patch).eq('id', id)); },
      async remove(id) { ok(await sb.from('meal_plan').delete().eq('id', id)); },
    },
  };
}

// ---------------- Demo (localStorage) ----------------
function demoStore() {
  const KEY = 'family-dashboard-demo';
  const load = () => {
    const raw = localStorage.getItem(KEY);
    if (raw) { const d = JSON.parse(raw); d.plan ||= []; return d; }
    const now = Date.now();
    const db = {
      recipes: SAMPLES.map((s, i) => ({ ...s, id: crypto.randomUUID(), photo_path: null, created_at: new Date(now - i * 1000).toISOString(), updated_at: new Date(now).toISOString() })),
      grocery: [],
      plan: [],
    };
    localStorage.setItem(KEY, JSON.stringify(db));
    return db;
  };
  const save = db => localStorage.setItem(KEY, JSON.stringify(db));
  const clone = x => JSON.parse(JSON.stringify(x));
  let listeners = [];

  return {
    demo: true,
    auth: {
      async user() { return { email: 'demo@local' }; },
      onChange(cb) { listeners.push(cb); },
      async signIn() {}, async signOut() {}, async sendReset() {}, async setPassword() {},
      async isFamily() { return true; },
      async isAdmin() { return true; },
      async me() { return { name: 'Demo', greeting_name: 'Alex' }; },
    },
    reminders: {
      async list() { return clone(DEMO_REMINDERS()); },
      async status() { return { synced_at: new Date(Date.now() - 3 * 60000).toISOString(), window_from: demoDay(365), window_to: demoDay(-13) }; },
    },
    // Demo: actions stay pending (there's no Mac to apply them).
    actions: {
      async list(today) { const d = load(); return clone((d.actions || []).filter(a => a.status === 'pending' || (a.kind === 'dismiss' && a.brief_date === today))); },
      async add(rows) {
        const db = load(); db.actions ||= [];
        for (const r of rows) db.actions.push({ ...r, id: db.actions.length + 1, status: r.kind === 'dismiss' ? 'applied' : 'pending', created_at: new Date().toISOString() });
        save(db);
      },
    },
    briefs: {
      async dates() { return DEMO_BRIEFS.map(b => b.brief_date); },
      async get(date) { return clone((date ? DEMO_BRIEFS.find(b => b.brief_date === date) : DEMO_BRIEFS[0]) ?? null); },
    },
    recipes: {
      async list() { return clone(load().recipes).sort((a, b) => b.created_at.localeCompare(a.created_at)); },
      async get(id) { return clone(load().recipes.find(r => r.id === id) ?? null); },
      async save(r) {
        const db = load();
        const row = pick(r, RECIPE_FIELDS);
        const now = new Date().toISOString();
        if (r.id) {
          const i = db.recipes.findIndex(x => x.id === r.id);
          db.recipes[i] = { ...db.recipes[i], ...row, updated_at: now };
          save(db); return clone(db.recipes[i]);
        }
        const rec = { ...row, id: crypto.randomUUID(), created_at: now, updated_at: now };
        db.recipes.push(rec); save(db); return clone(rec);
      },
      async remove(id) { const db = load(); db.recipes = db.recipes.filter(r => r.id !== id); const gone = db.plan.filter(p => p.recipe_id === id).map(p => p.id); db.plan = db.plan.filter(p => p.recipe_id !== id); db.grocery = db.grocery.filter(g => !gone.includes(g.plan_id)); save(db); },
    },
    photos: {
      async upload(file) {
        return await new Promise((res, rej) => {
          const fr = new FileReader();
          fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(file);
        });
      },
      async url(path) { return path || ''; },
      async remove() {},
    },
    grocery: {
      async list() { return clone(load().grocery); },
      async add(items) {
        const db = load();
        for (const it of items) db.grocery.push({ checked: false, aisle: 'Other', ...it, id: crypto.randomUUID(), created_at: new Date().toISOString() });
        save(db);
      },
      async update(id, patch) { const db = load(); const it = db.grocery.find(g => g.id === id); Object.assign(it, patch); save(db); },
      async remove(id) { const db = load(); db.grocery = db.grocery.filter(g => g.id !== id); save(db); },
      async clearChecked() { const db = load(); db.grocery = db.grocery.filter(g => !g.checked); save(db); },
      async clearAll() { const db = load(); db.grocery = []; save(db); },
      async removeForPlan(planId) { const db = load(); db.grocery = db.grocery.filter(g => g.plan_id !== planId); save(db); },
    },
    plan: {
      async list(from, to) { return clone(load().plan.filter(p => p.day >= from && p.day <= to)).sort((a, b) => a.day.localeCompare(b.day)); },
      async add(rows) {
        const db = load();
        const made = rows.map(r => ({ meal: 'dinner', ...r, id: crypto.randomUUID(), created_at: new Date().toISOString() }));
        db.plan.push(...made); save(db); return clone(made);
      },
      async update(id, patch) { const db = load(); Object.assign(db.plan.find(p => p.id === id), patch); save(db); },
      async remove(id) { const db = load(); db.plan = db.plan.filter(p => p.id !== id); db.grocery = db.grocery.filter(g => g.plan_id !== id); save(db); },
    },
  };
}

// Sample briefs for demo mode, newest first.
const demoDay = n => { const d = new Date(); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const DEMO_BRIEFS = [0, 1].map(n => ({
  brief_date: demoDay(n),
  updated_at: new Date().toISOString(),
  content: {
    headline: n ? 'Quiet day.' : 'Two things need you before noon.',
    needs_you_first: n ? [] : [
      { title: 'Approve the invoice', detail: 'Due today.', project: 'Business' },
      { title: 'Reply about the shoot date', project: 'Kravn' },
    ],
    projects: [
      { name: "Kravn'", no_update: true, priority: 4 },
      { name: 'LubeVan', status: 'Two bookings this week.', next_step: 'Confirm Saturday slot.', priority: 2 },
      { name: 'Star Cakes', group: 'KNGX Studios client', status: 'Menu draft sent.', next_step: 'Reply to feedback by noon.', priority: 1 },
      { name: 'Personal', status: 'Car registration is overdue.', next_step: 'Renew online.', priority: 3 },
    ],
  },
}));

// Sample reminders for demo mode, relative to today.
const DEMO_REMINDERS = () => [
  { reminder_id: 'demo-1', title: 'Renew car registration', list_name: 'Errands', due_date: demoDay(2), due_time: null },
  { reminder_id: 'demo-2', title: 'Call the vet about Maple', list_name: 'Personal', due_date: demoDay(0), due_time: '09:30:00' },
  { reminder_id: 'demo-3', title: 'Send the Star Cakes invoice', list_name: 'Work', due_date: demoDay(0), due_time: '14:00:00' },
  { reminder_id: 'demo-4', title: 'Take out recycling', list_name: 'Home', due_date: demoDay(0), due_time: null },
  { reminder_id: 'demo-5', title: 'Pick up dry cleaning', list_name: 'Errands', due_date: demoDay(-1), due_time: '17:00:00' },
  { reminder_id: 'demo-6', title: 'Book oil change', list_name: 'Errands', due_date: demoDay(-3), due_time: null },
  { reminder_id: 'demo-7', title: 'Dentist', list_name: 'Personal', due_date: demoDay(-6), due_time: '08:00:00' },
];
