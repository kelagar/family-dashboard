import { createStore, DEMO } from './data.js';
import { parseLine, parseLines, toLine, formatIngredient, formatQty, amountText, scaleQty, AISLES, guessAisle, itemKey } from './ingredients.js';

// Capture auth links (invite / password reset) before Supabase consumes the URL.
const NEEDS_PASSWORD = /type=(invite|recovery)/.test(location.hash);

const app = document.getElementById('app');
let store, user;
const ui = { search: '', tag: '', sort: 'new' };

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
    if (!email.includes('@')) return ($('.msg').textContent = 'Usernames reset their password in Supabase. Ask Adi.');
    try { await store.auth.sendReset(email); $('.msg').textContent = 'Check your email for a reset link.'; }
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
    <p class="muted">${esc(user.email.replace('@example.com', ''))} can sign in but isn't on the family list yet. Ask Adi to add you.</p>
    <button class="btn" id="out">Sign out</button>
  </main>`;
  $('#out').onclick = () => store.auth.signOut();
}

// ---------- home ----------
async function viewHome() {
  const [recipes, grocery] = await Promise.all([store.recipes.list(), store.grocery.list()]);
  const toBuy = grocery.filter(g => !g.checked).length;
  const hour = new Date().getHours();
  const hello = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  app.innerHTML = `${DEMO ? '<div class="demo">Demo mode: data is saved in this browser only</div>' : ''}
  <main class="wrap">
    <div class="home-top">
      <div><p class="muted">${hello}</p><h1 class="big">Family Dashboard</h1></div>
      ${DEMO ? '' : '<button class="link" id="out">Sign out</button>'}
    </div>
    <div class="tiles">
      <a class="tile t-recipes" href="#/recipes"><span class="tile-icon">🍲</span><span class="tile-name">Recipes</span><span class="tile-sub">${recipes.length} saved</span></a>
      <a class="tile t-grocery" href="#/grocery"><span class="tile-icon">🛒</span><span class="tile-name">Grocery list</span><span class="tile-sub">${toBuy ? `${toBuy} to buy` : grocery.length ? 'All done' : 'Empty'}</span></a>
      <div class="tile t-soon"><span class="tile-icon">＋</span><span class="tile-name">More soon</span><span class="tile-sub">Ask Claude to add a page</span></div>
    </div>
  </main>`;
  const out = $('#out'); if (out) out.onclick = () => store.auth.signOut();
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
    <div id="grid" class="grid"></div>
    <a class="fab" href="#/new" aria-label="Add recipe">＋</a>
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
      <a class="rcard" href="#/recipe/${r.id}">
        <div class="rphoto">${r.photo_path ? `<img data-path="${esc(r.photo_path)}" alt="">` : '<span>🍽️</span>'}</div>
        <div class="rbody">
          <h3>${esc(r.title)}</h3>
          <p class="meta">${r.rating ? `<span class="stars">${stars(r.rating)}</span>` : ''} ${mins(r) ? `<span>⏱ ${mins(r)}</span>` : ''}</p>
          <p class="tags">${(r.tags || []).slice(0, 3).map(t => `<span>${esc(t)}</span>`).join('')}</p>
        </div>
      </a>`).join('') : `<p class="empty">${recipes.length ? 'No recipes match.' : 'No recipes yet. Tap ＋ to add one, or ask Claude.'}</p>`;
    loadPhotos($('#grid'));
  };
  draw();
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
      <button class="btn primary" id="cook">👩‍🍳 Cook mode</button>
      <button class="btn" id="shop">🛒 Add to grocery list</button>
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
  $('#shop').onclick = async () => { const n = await addRecipeToGrocery(r, factor()); toast(`Added ${n} item${n === 1 ? '' : 's'} to the grocery list`); };
  $('#del').onclick = async () => {
    if (!confirm(`Delete "${r.title}"? This can't be undone.`)) return;
    await store.recipes.remove(r.id);
    await store.photos.remove(r.photo_path);
    toast('Recipe deleted');
    go('#/recipes');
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
async function addRecipeToGrocery(r, factor) {
  const existing = (await store.grocery.list()).filter(g => !g.checked);
  const byKey = new Map(existing.map(g => [itemKey(g.name, g.unit), g]));
  const fresh = [];
  for (const ing of r.ingredients || []) {
    const qty = scaleQty(ing.qty, factor);
    const key = itemKey(ing.item, ing.unit);
    const hit = byKey.get(key);
    if (hit && hit.qty !== null && qty !== null) {
      hit.qty = Number(hit.qty) + qty;
      if (hit.id) await store.grocery.update(hit.id, { qty: hit.qty, recipe_title: mergeTitles(hit.recipe_title, r.title) });
    } else if (hit && hit.qty === null && qty === null) {
      // already on the list with no amount; nothing to add
    } else {
      const item = { name: ing.item, qty, unit: ing.unit || null, aisle: ing.aisle || guessAisle(ing.item), recipe_id: r.id, recipe_title: r.title };
      fresh.push(item); byKey.set(key, item);
    }
  }
  await store.grocery.add(fresh);
  return (r.ingredients || []).length;
}
const mergeTitles = (a, b) => { const s = new Set((a || '').split(' · ').filter(Boolean)); s.add(b); return [...s].join(' · '); };

let groceryEdit = false;
async function viewGrocery() {
  const items = await store.grocery.list();
  const open = items.filter(g => !g.checked), done = items.filter(g => g.checked);
  const groups = AISLES.map(a => [a, open.filter(g => (g.aisle || 'Other') === a)]).filter(([, l]) => l.length);
  const row = g => `<li class="gitem ${g.checked ? 'done' : ''}" data-id="${g.id}">
      <label><input type="checkbox" ${g.checked ? 'checked' : ''}><span class="gname"><b>${esc(amountText(g.qty, g.unit))}</b> ${esc(g.name)}</span></label>
      ${g.recipe_title ? `<span class="gfrom">${esc(g.recipe_title)}</span>` : ''}
      ${groceryEdit ? `<select class="gaisle" aria-label="Aisle">${AISLES.map(a => `<option ${a === (g.aisle || 'Other') ? 'selected' : ''}>${a}</option>`).join('')}</select><button class="gdel" aria-label="Remove">✕</button>` : ''}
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
    ${groups.length ? groups.map(([a, l]) => `<section class="aisle"><h3>${a}</h3><ul>${l.map(row).join('')}</ul></section>`).join('') : `<p class="empty">${done.length ? 'Everything is in the cart 🎉' : 'Your list is empty.'}</p>`}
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
  $$('.gitem').forEach(li => {
    const id = li.dataset.id;
    $('input[type=checkbox]', li).onchange = async e => { await store.grocery.update(id, { checked: e.target.checked }); viewGrocery(); };
    const sel = $('.gaisle', li); if (sel) sel.onchange = async e => { await store.grocery.update(id, { aisle: e.target.value }); viewGrocery(); };
    const del = $('.gdel', li); if (del) del.onclick = async () => { await store.grocery.remove(id); viewGrocery(); };
  });
  const cd = $('#clrdone'); if (cd) cd.onclick = async () => { await store.grocery.clearChecked(); viewGrocery(); };
  const ca = $('#clrall'); if (ca) ca.onclick = async () => { if (confirm('Clear the whole list?')) { await store.grocery.clearAll(); viewGrocery(); } };
}

async function viewGroceryAdd() {
  const recipes = (await store.recipes.list()).sort((a, b) => a.title.localeCompare(b.title));
  app.innerHTML = `${header('Add from recipes', '#/grocery')}
  <main class="wrap narrow">
    <p class="muted">Pick recipes and servings. Matching ingredients are combined.</p>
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

// ---------- boot ----------
async function boot() {
  store = await createStore();
  user = await store.auth.user();
  store.auth.onChange(async (event, u) => {
    const was = user?.email; user = u;
    if (event === 'PASSWORD_RECOVERY') return viewSetPassword();
    if (event === 'SIGNED_OUT') return viewLogin();
    if (event === 'SIGNED_IN' && was !== u?.email) return afterSignIn();
  });
  if (user) await afterSignIn(); else viewLogin();
  window.addEventListener('hashchange', route);
}

async function afterSignIn() {
  if (!user) return viewLogin();
  if (NEEDS_PASSWORD && !sessionStorage.getItem('pwset')) { sessionStorage.setItem('pwset', '1'); return viewSetPassword(); }
  if (!(await store.auth.isFamily())) return viewNotFamily();
  route();
}

boot();
