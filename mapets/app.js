'use strict';

const APP_VERSION = '1.1.0';

/* =========================================================
   Storage — a single state object kept in IndexedDB
   ========================================================= */
const DB = (() => {
  let dbp;
  const open = () => (dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('pawfile', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));
  const tx = async (mode, fn) => {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction('kv', mode);
      const req = fn(t.objectStore('kv'));
      t.oncomplete = () => resolve(req.result);
      t.onerror = () => reject(t.error);
    });
  };
  return {
    get: (key) => tx('readonly', (s) => s.get(key)),
    set: (key, value) => tx('readwrite', (s) => s.put(value, key)),
  };
})();

const defaults = () => ({ pets: [], records: [], settings: { unit: 'kg' } });
let state = defaults();

async function load() {
  const saved = await DB.get('state').catch(() => null);
  if (saved) state = { ...defaults(), ...saved, settings: { ...defaults().settings, ...saved.settings } };
}

// Saves locally and, when in a family, sends the changes to the cloud.
// Sync.api.push must run before any await so a cloud update can't slip in between.
async function persist() {
  Sync.api?.push(state);
  await DB.set('state', state);
  if (navigator.storage?.persist && !persist.asked) {
    persist.asked = true;
    navigator.storage.persist().catch(() => {});
  }
}

/* =========================================================
   Family sync (optional: active once firebase-config.js is filled in)
   ========================================================= */
const Sync = { available: false, api: null, status: null, pendingJoin: '' };
const inFamily = () => !!Sync.status?.familyId;
const formatCode = (id) => (id ? `${id.slice(0, 5)}-${id.slice(5)}` : '');

let renderQueued = false;
function queueRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => { renderQueued = false; render(); });
}

async function startSync() {
  let config = null;
  try { config = (await import('./firebase-config.js')).default; } catch { /* not set up */ }
  if (!config?.apiKey) return;
  Sync.available = true;
  try {
    const { createSync } = await import('./sync.js');
    Sync.api = createSync(config, {
      onData(kind, items) {
        state[kind] = items;
        DB.set('state', state);
        queueRender();
      },
      onStatus(s) {
        const wasReady = Sync.status?.ready;
        Sync.status = s;
        if (route()[0] === 'settings' || (!wasReady && s.ready)) queueRender();
        if (s.ready && !wasReady && Sync.pendingJoin && !s.familyId) joinForm(Sync.pendingJoin);
      },
    });
  } catch (e) {
    console.error('[sync] failed to start', e);
    Sync.status = { ready: true, error: 'Sync could not start. Check your connection.' };
    queueRender();
  }
}

/* =========================================================
   Constants & helpers
   ========================================================= */
const SPECIES = ['Dog', 'Cat', 'Bird', 'Rabbit', 'Hamster', 'Guinea pig', 'Fish', 'Reptile', 'Horse', 'Other'];

const TYPES = {
  vaccine:    { label: 'Vaccine',    icon: 'shield',      placeholder: 'e.g. Rabies booster' },
  vet:        { label: 'Vet visit',  icon: 'stethoscope', placeholder: 'e.g. Annual check-up' },
  medication: { label: 'Medication', icon: 'pill',        placeholder: 'e.g. Flea & tick treatment' },
  weight:     { label: 'Weight',     icon: 'scale' },
  grooming:   { label: 'Grooming',   icon: 'scissors',    placeholder: 'e.g. Bath and nail trim' },
  note:       { label: 'Note',       icon: 'note',        placeholder: 'e.g. Switched to new food' },
};

const ICONS = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  back: '<path d="m15 18-6-6 6-6"/>',
  chevron: '<path d="m9 18 6-6-6-6"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  paw: '<circle cx="11" cy="4" r="2"/><circle cx="18" cy="8" r="2"/><circle cx="20" cy="16" r="2"/><path d="M9 10a5 5 0 0 1 5 5v3.5a3.5 3.5 0 0 1-6.84 1.045Q6.52 17.48 4.46 16.84A3.5 3.5 0 0 1 5.5 10Z"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  sliders: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/><path d="m9 12 2 2 4-4"/>',
  stethoscope: '<path d="M4.8 2.3A.3.3 0 1 0 5 2H4a2 2 0 0 0-2 2v5a6 6 0 0 0 6 6 6 6 0 0 0 6-6V4a2 2 0 0 0-2-2h-1a.2.2 0 1 0 .3.3"/><path d="M8 15v1a6 6 0 0 0 6 6 6 6 0 0 0 6-6v-4"/><circle cx="20" cy="10" r="2"/>',
  pill: '<rect x="2.5" y="8.5" width="19" height="7" rx="3.5" transform="rotate(-45 12 12)"/><path d="m9.5 9.5 5 5"/>',
  scale: '<rect x="3" y="3" width="18" height="18" rx="5"/><path d="M7.5 10.5a5 5 0 0 1 9 0"/><path d="m12 10.5 1.5-2"/>',
  scissors: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4 8.12 15.88M14.47 14.48 20 20M8.12 8.12 12 12"/>',
  note: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6M8 13h8M8 17h5"/>',
  camera: '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3Z"/><circle cx="12" cy="13" r="3"/>',
  download: '<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>',
  upload: '<path d="M12 15V3M7 8l5-5 5 5M5 21h14"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>',
  phone: '<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M11 18h2"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
  key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6M15.5 7.5l3 3L22 7l-3-3"/>',
  cloud: '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>',
  share: '<path d="M12 3v13M7 8l5-5 5 5"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
};

const $ = (sel, root = document) => root.querySelector(sel);
const icon = (name) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ''}</svg>`;
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

const pad = (n) => String(n).padStart(2, '0');
const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const parseISO = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const dateFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const fmtDate = (s) => (s ? dateFmt.format(parseISO(s)) : '');
const daysUntil = (s) => Math.round((parseISO(s) - parseISO(todayISO())) / 864e5);

function ageParts(birthday) {
  if (!birthday) return null;
  const b = parseISO(birthday), now = new Date();
  let months = (now.getFullYear() - b.getFullYear()) * 12 + (now.getMonth() - b.getMonth());
  if (now.getDate() < b.getDate()) months--;
  if (months < 0) return null;
  return { y: Math.floor(months / 12), m: months % 12, weeks: Math.floor((now - b) / 6048e5) };
}
function ageCompact(birthday) {
  const a = ageParts(birthday);
  if (!a) return '';
  if (!a.y && !a.m) return a.weeks > 0 ? `${a.weeks}w` : 'Newborn';
  return [a.y && `${a.y}y`, a.m && `${a.m}m`].filter(Boolean).join(' ');
}
function age(birthday, short = false) {
  const a = ageParts(birthday);
  if (!a) return '';
  if (!a.y && !a.m) return a.weeks > 0 ? plural(a.weeks, 'wk') : 'Newborn';
  if (!a.y) return `${a.m} mo`;
  if (short || !a.m) return plural(a.y, 'yr');
  return `${plural(a.y, 'yr')} ${a.m} mo`;
}

const KG_PER_LB = 0.45359237;
const unit = () => state.settings.unit;
const toUnit = (kg) => (unit() === 'lb' ? kg / KG_PER_LB : kg);
const fromUnit = (v) => (unit() === 'lb' ? v * KG_PER_LB : v);
const round1 = (n) => Math.round(n * 10) / 10;
const fmtWeight = (kg) => (kg == null ? '' : `${round1(toUnit(kg))} ${unit()}`);

const getPet = (id) => state.pets.find((p) => p.id === id);
const getRecord = (id) => state.records.find((r) => r.id === id);
const byDateDesc = (a, b) => b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0);
const petRecords = (petId) => state.records.filter((r) => r.petId === petId).sort(byDateDesc);
const latestWeight = (petId) => petRecords(petId).find((r) => r.type === 'weight' && r.value > 0)?.value ?? null;
const speciesLine = (p) => [p.species, p.breed].filter(Boolean).join(' · ');
const recordTitle = (r) => (r.type === 'weight' ? fmtWeight(r.value) : r.title || TYPES[r.type].label);

function avatar(p, size = '') {
  const inner = p.photo ? `<img src="${p.photo}" alt="">` : esc((p.name || '?').trim().charAt(0).toUpperCase());
  return `<span class="avatar ${size}">${inner}</span>`;
}

function dueBadge(due) {
  const d = daysUntil(due);
  if (d < 0) return `<span class="badge danger">${-d === 1 ? '1 day' : `${-d} days`} overdue</span>`;
  if (d === 0) return '<span class="badge warn">Due today</span>';
  if (d === 1) return '<span class="badge warn">Tomorrow</span>';
  if (d <= 7) return `<span class="badge warn">In ${d} days</span>`;
  if (d <= 30) return `<span class="badge">In ${d} days</span>`;
  return `<span class="badge">${fmtDate(due)}</span>`;
}

const upcoming = () => state.records
  .filter((r) => r.dueDate && getPet(r.petId))
  .sort((a, b) => a.dueDate.localeCompare(b.dueDate));

/* =========================================================
   Views
   ========================================================= */
const view = $('#view');
let currentRoute = '';
let recFilter = 'all';

const route = () => (location.hash.slice(1) || '/').split('/').filter(Boolean);

function render() {
  const [page = 'home', id] = route();
  const key = `${page}/${id || ''}`;
  if (key !== currentRoute) {
    if (page === 'pet') recFilter = 'all';
    window.scrollTo(0, 0);
    currentRoute = key;
  }

  let html;
  let tab = page;
  if (page === 'pet' && getPet(id)) { html = viewPet(getPet(id)); tab = 'home'; }
  else if (page === 'upcoming') html = viewUpcoming();
  else if (page === 'settings') html = viewSettings();
  else { html = viewHome(); tab = 'home'; }

  view.innerHTML = html;
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === tab));

  const soon = upcoming().filter((r) => daysUntil(r.dueDate) <= 7).length;
  const count = $('#due-count');
  count.hidden = !soon;
  count.textContent = soon > 9 ? '9+' : soon;
}

function viewHome() {
  const head = `<header class="bar"><h1 class="title">Pets</h1>
    <button class="icon-btn primary" data-action="add-pet" aria-label="Add pet">${icon('plus')}</button></header>`;

  if (!state.pets.length) {
    return `${head}<div class="empty">
      <div class="tile">${icon('paw')}</div>
      <h2>No pets yet</h2>
      <p>Add your first pet to keep their profile, health records and reminders in one place.</p>
      <button class="btn" data-action="add-pet">${icon('plus')} Add a pet</button>
      ${Sync.available && !inFamily() ? `<p style="margin:20px 0 0"><button class="link-btn" data-action="join-family">Have a family code? Join your partner</button></p>` : ''}
    </div>`;
  }

  const pets = [...state.pets].sort((a, b) => a.name.localeCompare(b.name));
  const rows = pets.map((p) => `
    <a class="row" href="#/pet/${p.id}">
      ${avatar(p)}
      <span class="row-main"><span class="row-title">${esc(p.name)}</span><span class="row-sub">${esc(speciesLine(p) || 'Pet')}</span></span>
      <span class="row-meta">${esc(age(p.birthday, true))}</span>
      ${icon('chevron').replace('class="i"', 'class="i chev"')}
    </a>`).join('');

  const soon = upcoming().filter((r) => daysUntil(r.dueDate) <= 30).slice(0, 3);
  const soonHtml = soon.length ? `
    <div class="section-head"><h2>Coming up</h2><a class="link" href="#/upcoming">See all</a></div>
    <div class="list recs">${soon.map(upcomingRow).join('')}</div>` : '';

  return `${head}
    <div class="list pets">${rows}</div>
    ${soonHtml}`;
}

function viewPet(p) {
  const recs = petRecords(p.id);
  const w = latestWeight(p.id);

  const stats = [['Age', ageCompact(p.birthday) || '—'], ['Weight', w != null ? fmtWeight(w) : '—'], ['Sex', p.sex && p.sex !== 'Unknown' ? p.sex : '—']]
    .map(([k, v]) => `<div class="stat"><span>${k}</span><strong>${esc(v)}</strong></div>`).join('');

  const phone = p.vetPhone ? `<a href="tel:${esc(p.vetPhone.replace(/[^\d+]/g, ''))}">${esc(p.vetPhone)}</a>` : '';
  const details = [
    ['Birthday', esc(fmtDate(p.birthday))],
    ['Colour', esc(p.color)],
    ['Microchip', esc(p.microchip)],
    ['Allergies', esc(p.allergies)],
    ['Vet clinic', esc(p.vetName)],
    ['Vet phone', phone],
  ].filter(([, v]) => v)
    .map(([k, v]) => `<div class="row kv"><span class="k">${k}</span><span class="v">${v}</span></div>`).join('');

  const present = Object.keys(TYPES).filter((t) => recs.some((r) => r.type === t));
  if (recFilter !== 'all' && !present.includes(recFilter)) recFilter = 'all';
  const shown = recFilter === 'all' ? recs : recs.filter((r) => r.type === recFilter);
  const chips = present.length > 1 ? `<div class="chips">
      ${['all', ...present].map((t) => `<button class="chip ${recFilter === t ? 'active' : ''}" data-action="filter" data-type="${t}">${t === 'all' ? 'All' : TYPES[t].label}</button>`).join('')}
    </div>` : '';

  const recList = recs.length
    ? `${chips}<div class="list recs">${shown.map(recordRow).join('')}</div>`
    : `<div class="list"><div class="empty compact"><p>No records yet. Log vaccines, vet visits, medication, weight and more.</p></div></div>`;

  return `
    <nav class="nav">
      <a class="icon-btn" href="#/" aria-label="Back">${icon('back')}</a>
      <button class="icon-btn" data-action="edit-pet" data-id="${p.id}" aria-label="Edit ${esc(p.name)}">${icon('edit')}</button>
    </nav>
    <section class="hero">
      ${avatar(p, 'xl')}
      <h1>${esc(p.name)}</h1>
      <p>${esc(speciesLine(p) || 'Pet')}</p>
    </section>
    <div class="stats">${stats}</div>
    ${weightChart(p.id)}
    ${details ? `<div class="section-head"><h2>Details</h2></div><div class="list">${details}</div>` : ''}
    ${p.notes ? `<div class="section-head"><h2>Notes</h2></div><div class="list"><div class="notes">${esc(p.notes)}</div></div>` : ''}
    <div class="section-head"><h2>Records</h2>
      <button class="link" data-action="add-record" data-pet="${p.id}">${icon('plus')} Add</button></div>
    ${recList}`;
}

function weightChart(petId) {
  const pts = petRecords(petId).filter((r) => r.type === 'weight' && r.value > 0).reverse().slice(-12);
  if (pts.length < 2) return '';
  const vals = pts.map((r) => toUnit(r.value));
  const min = Math.min(...vals), max = Math.max(...vals), range = max - min || 1;
  const W = 300, H = 88, P = 6;
  const x = (i) => (i * W) / (pts.length - 1);
  const y = (v) => H - P - ((v - min) / range) * (H - P * 2);
  const line = vals.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const diff = round1(vals.at(-1) - vals[0]);
  return `<div class="section-head"><h2>Weight</h2></div>
    <div class="list chart">
      <div class="chart-head"><strong>${round1(vals.at(-1))} ${unit()}</strong>
        <span>${diff === 0 ? 'No change' : `${diff > 0 ? '+' : '−'}${Math.abs(diff)} ${unit()}`} since ${fmtDate(pts[0].date)}</span></div>
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
        <polygon class="area" points="0,${H} ${line} ${W},${H}"/>
        <polyline class="line" points="${line}"/>
      </svg>
      <div class="chart-foot"><span>${fmtDate(pts[0].date)}</span><span>${fmtDate(pts.at(-1).date)}</span></div>
    </div>`;
}

function recordRow(r) {
  const t = TYPES[r.type];
  return `<button class="row" data-action="edit-record" data-id="${r.id}">
    <span class="tile">${icon(t.icon)}</span>
    <span class="row-main"><span class="row-title">${esc(recordTitle(r))}</span>
      <span class="row-sub">${t.label} · ${fmtDate(r.date)}</span></span>
    ${r.dueDate ? dueBadge(r.dueDate) : ''}
  </button>`;
}

function upcomingRow(r) {
  const p = getPet(r.petId);
  return `<button class="row" data-action="edit-record" data-id="${r.id}">
    ${avatar(p, 'sm')}
    <span class="row-main"><span class="row-title">${esc(recordTitle(r))}</span>
      <span class="row-sub">${esc(p.name)} · ${TYPES[r.type].label}</span></span>
    ${dueBadge(r.dueDate)}
  </button>`;
}

function viewUpcoming() {
  const items = upcoming();
  const head = '<header class="bar"><h1 class="title">Upcoming</h1></header>';
  if (!items.length) {
    return `${head}<div class="empty">
      <div class="tile">${icon('bell')}</div>
      <h2>Nothing coming up</h2>
      <p>Give a vaccine, medication or vet visit a “next due” date and it will appear here.</p>
    </div>`;
  }
  const groups = [
    ['Overdue', items.filter((r) => daysUntil(r.dueDate) < 0)],
    ['Next 30 days', items.filter((r) => { const d = daysUntil(r.dueDate); return d >= 0 && d <= 30; })],
    ['Later', items.filter((r) => daysUntil(r.dueDate) > 30)],
  ].filter(([, list]) => list.length);
  return head + groups.map(([label, list], i) => `
    <div class="section-head" ${i === 0 ? 'style="margin-top:0"' : ''}><h2>${label}</h2></div>
    <div class="list recs" style="--inset:68px">${list.map(upcomingRow).join('')}</div>`).join('');
}

function viewSettings() {
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const install = standalone ? '' : `
    <div class="section-head"><h2>Install</h2></div>
    <div class="list">
      ${deferredInstall
        ? `<button class="row" data-action="install">${icon('phone')}<span class="row-main"><span class="row-title">Install MaPets</span><span class="row-sub">Add it to your home screen</span></span></button>`
        : `<div class="row">${icon('phone')}<span class="row-main"><span class="row-title">Add to home screen</span>
            <span class="row-sub" style="white-space:normal">${isIOS ? 'In Safari, tap Share, then “Add to Home Screen”.' : 'Open your browser menu, then choose “Install app” or “Add to Home screen”.'}</span></span></div>`}
    </div>`;

  return `<header class="bar"><h1 class="title">Settings</h1></header>
    <div class="section-head" style="margin-top:0"><h2>Preferences</h2></div>
    <div class="list">
      <div class="row"><span class="row-main"><span class="row-title" style="font-weight:500">Weight unit</span></span>
        <div class="seg" role="radiogroup" aria-label="Weight unit">
          ${['kg', 'lb'].map((u) => `<label><input type="radio" name="unit" value="${u}" ${unit() === u ? 'checked' : ''}><span>${u}</span></label>`).join('')}
        </div></div>
    </div>
    ${syncSection()}
    ${install}
    <div class="section-head"><h2>Your data</h2></div>
    <div class="list">
      <button class="row" data-action="export">${icon('download')}<span class="row-main"><span class="row-title" style="font-weight:500">Export backup</span><span class="row-sub">${state.settings.lastBackup ? `Last backup ${fmtDate(state.settings.lastBackup)}` : 'Not backed up yet — save a copy as a file'}</span></span></button>
      <button class="row" data-action="import">${icon('upload')}<span class="row-main"><span class="row-title" style="font-weight:500">Restore from backup</span><span class="row-sub">Replace current data with a backup file${inFamily() ? ' (for everyone)' : ''}</span></span></button>
      <button class="row danger-text" data-action="wipe">${icon('trash')}<span class="row-main"><span class="row-title" style="font-weight:500">Delete all data</span></span></button>
    </div>
    <p class="footnote">${icon('lock').replace('class="i"', 'class="i" style="width:14px;height:14px;vertical-align:-2px"')}
      ${plural(state.pets.length, 'pet')} · ${plural(state.records.length, 'record')} · ${inFamily() ? 'shared only with your family' : 'stored only on this device'}<br>MaPets ${APP_VERSION}</p>`;
}

function syncSection() {
  if (!Sync.available) return '';
  const s = Sync.status;
  const r = (ic, title, sub, attrs = '', cls = '') => `<${attrs ? 'button' : 'div'} class="row ${cls}" ${attrs}>${icon(ic)}
    <span class="row-main"><span class="row-title" style="font-weight:500">${title}</span>${sub ? `<span class="row-sub wrap">${sub}</span>` : ''}</span></${attrs ? 'button' : 'div'}>`;
  let body;
  if (!s?.ready) body = r('cloud', 'Family sync', 'Connecting…');
  else if (!s.familyId) {
    body = r('users', 'Share with your partner', 'Use the same pets and records on both phones. Changes show up on both in seconds.')
      + r('plus', 'Create a family', 'Get a code to invite your partner', 'data-action="create-family"')
      + r('key', 'Join with a code', 'Your partner already created a family', 'data-action="join-family"');
  } else {
    const online = s.online && !s.error;
    body = `<div class="row"><span class="row-main"><span class="row-sub">Family code</span><span class="code">${formatCode(s.familyId)}</span></span>
        <button class="btn small" data-action="share-code">${icon('share')} Invite</button></div>`
      + r('cloud', online ? 'Synced' : 'Offline', online
        ? `${plural(Math.max(s.members, 1), 'device')} connected · changes sync automatically`
        : 'Your changes are saved and will sync when you’re back online')
      + r('logout', 'Leave family', '', 'data-action="leave-family"', 'danger-text');
  }
  const err = s?.error && s.familyId ? `<p class="help" style="margin:8px 16px 0">${esc(s.error)}</p>` : '';
  return `<div class="section-head"><h2>Family sync</h2></div><div class="list">${body}</div>${err}`;
}

/* =========================================================
   Sheets (forms)
   ========================================================= */
const sheet = $('#sheet');

function openSheet({ title, body, submitLabel = 'Save', onSubmit, onMount }) {
  sheet.innerHTML = `<form class="sheet-form" novalidate>
    <div class="sheet-head">
      <button type="button" class="link" data-close>Cancel</button>
      <h2>${esc(title)}</h2>
      <button type="submit" class="link strong">${submitLabel}</button>
    </div>
    <div class="sheet-body">${body}</div>
  </form>`;
  const form = $('form', sheet);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const ok = await onSubmit(new FormData(form), form);
    if (ok !== false) closeSheet();
  });
  $('[data-close]', sheet).addEventListener('click', closeSheet);
  onMount?.(form);
  sheet.showModal();
  $('.sheet-body', sheet).scrollTop = 0;
}

function closeSheet() {
  if (!sheet.open || sheet.classList.contains('closing')) return;
  sheet.classList.add('closing');
  setTimeout(() => { sheet.close(); sheet.classList.remove('closing'); }, 170);
}
sheet.addEventListener('click', (e) => { if (e.target === sheet) closeSheet(); });
sheet.addEventListener('cancel', (e) => { e.preventDefault(); closeSheet(); });

const attrs = (o = {}) => Object.entries(o).map(([k, v]) => (v === true ? k : `${k}="${esc(v)}"`)).join(' ');
const field = (label, name, value, opts = {}) => {
  const { show, ...rest } = opts;
  return `<label class="field" ${show ? `data-show="${show}"` : ''}><span>${label}</span>
    <input name="${name}" value="${esc(value)}" ${attrs({ type: 'text', ...rest })}></label>`;
};
const area = (label, name, value, placeholder) =>
  `<label class="field"><span>${label}</span><textarea name="${name}" rows="3" placeholder="${esc(placeholder)}">${esc(value)}</textarea></label>`;
const select = (label, name, options, value) =>
  `<label class="field select"><span>${label}</span><select name="${name}">
    ${options.map((o) => `<option ${o === value ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></label>`;
const segmented = (label, name, options, value) =>
  `<div class="field"><span>${label}</span><div class="seg" role="radiogroup" aria-label="${label}">
    ${options.map((o) => `<label><input type="radio" name="${name}" value="${o}" ${o === value ? 'checked' : ''}><span>${o}</span></label>`).join('')}
  </div></div>`;

function invalid(form, name) {
  const f = form.elements[name].closest('.field');
  f.classList.remove('invalid'); void f.offsetWidth; f.classList.add('invalid');
  form.elements[name].focus();
  return false;
}

function petForm(p) {
  const isNew = !p;
  p = p || {};
  let photo = p.photo || '';
  const w = p.id ? latestWeight(p.id) : null;

  openSheet({
    title: isNew ? 'New pet' : 'Edit pet',
    submitLabel: isNew ? 'Add' : 'Save',
    body: `
      <div class="photo-pick">
        <button type="button" class="avatar xl" data-pick aria-label="Choose photo">${photo ? `<img src="${photo}" alt="">` : icon('camera')}</button>
        <div class="actions"><button type="button" data-pick>${photo ? 'Change photo' : 'Add photo'}</button>
          <button type="button" class="muted" data-unpick ${photo ? '' : 'hidden'}>Remove</button></div>
        <input type="file" accept="image/*" hidden>
      </div>
      <div class="group">
        ${field('Name', 'name', p.name, { placeholder: 'e.g. Milo', autocomplete: 'off', required: true })}
        ${select('Species', 'species', SPECIES, p.species || 'Dog')}
        ${field('Breed', 'breed', p.breed, { placeholder: 'Optional' })}
      </div>
      <div class="group">
        ${segmented('Sex', 'sex', ['Male', 'Female', 'Unknown'], p.sex || 'Unknown')}
        ${field('Birthday', 'birthday', p.birthday, { type: 'date', max: todayISO() })}
        ${field(`Current weight (${unit()})`, 'weight', w != null ? round1(toUnit(w)) : '', { type: 'number', step: '0.1', min: '0', inputmode: 'decimal', placeholder: 'Optional' })}
        ${field('Colour / markings', 'color', p.color, { placeholder: 'Optional' })}
      </div>
      <div class="group">
        ${field('Microchip ID', 'microchip', p.microchip, { placeholder: 'Optional', autocomplete: 'off' })}
        ${field('Allergies & conditions', 'allergies', p.allergies, { placeholder: 'Optional' })}
      </div>
      <div class="group">
        ${field('Vet clinic', 'vetName', p.vetName, { placeholder: 'Optional' })}
        ${field('Vet phone', 'vetPhone', p.vetPhone, { type: 'tel', placeholder: 'Optional' })}
      </div>
      <div class="group">${area('Notes', 'notes', p.notes, 'Diet, habits, insurance — anything worth remembering')}</div>
      ${isNew ? '' : `<button type="button" class="btn danger block" data-delete>${icon('trash')} Delete ${esc(p.name)}</button>`}`,

    onMount(form) {
      const input = $('input[type=file]', form);
      const pick = $('.avatar', form);
      const unpick = $('[data-unpick]', form);
      const label = $('.actions [data-pick]', form);
      const paint = () => {
        pick.innerHTML = photo ? `<img src="${photo}" alt="">` : icon('camera');
        label.textContent = photo ? 'Change photo' : 'Add photo';
        unpick.hidden = !photo;
      };
      form.querySelectorAll('[data-pick]').forEach((b) => b.addEventListener('click', () => input.click()));
      unpick.addEventListener('click', () => { photo = ''; paint(); });
      input.addEventListener('change', async () => {
        const file = input.files[0];
        if (!file) return;
        try { photo = await resizeImage(file); paint(); }
        catch { toast('Could not read that image'); }
        input.value = '';
      });
      $('[data-delete]', form)?.addEventListener('click', async () => {
        if (!confirm(`Delete ${p.name} and all of their records? This can't be undone.`)) return;
        state.pets = state.pets.filter((x) => x.id !== p.id);
        state.records = state.records.filter((r) => r.petId !== p.id);
        await persist();
        closeSheet();
        location.hash = '#/';
        toast(`${p.name} deleted`);
      });
      if (isNew) setTimeout(() => form.elements.name.focus({ preventScroll: true }), 320);
    },

    async onSubmit(fd, form) {
      const s = (k) => String(fd.get(k) ?? '').trim();
      const name = s('name');
      if (!name) return invalid(form, 'name');
      const data = {
        name, species: s('species'), breed: s('breed'), sex: s('sex'), birthday: s('birthday'),
        color: s('color'), microchip: s('microchip'), allergies: s('allergies'),
        vetName: s('vetName'), vetPhone: s('vetPhone'), notes: s('notes'), photo,
      };
      let pet = p;
      if (isNew) { pet = { id: uid(), createdAt: Date.now(), ...data }; state.pets.push(pet); }
      else Object.assign(pet, data, { updatedAt: Date.now() });

      const wv = parseFloat(s('weight'));
      if (wv > 0) {
        const cur = latestWeight(pet.id);
        if (cur == null || Math.abs(round1(toUnit(cur)) - wv) >= 0.05) {
          state.records.push({ id: uid(), petId: pet.id, type: 'weight', date: todayISO(), title: 'Weight', value: fromUnit(wv), createdAt: Date.now() });
        }
      }
      await persist();
      if (isNew) location.hash = `#/pet/${pet.id}`; else render();
      toast(isNew ? `${name} added` : 'Saved');
    },
  });
}

function recordForm({ petId, record }) {
  const isNew = !record;
  const r = record || { type: recFilter !== 'all' ? recFilter : 'vaccine', date: todayISO() };
  const pet = getPet(petId || r.petId);

  openSheet({
    title: isNew ? `New record` : TYPES[r.type].label,
    submitLabel: isNew ? 'Add' : 'Save',
    body: `
      <div class="type-grid" role="radiogroup" aria-label="Record type">
        ${Object.entries(TYPES).map(([k, t]) => `<label class="type-opt"><input type="radio" name="type" value="${k}" ${k === r.type ? 'checked' : ''}><span>${icon(t.icon)}${t.label}</span></label>`).join('')}
      </div>
      <div class="group">
        ${field('Title', 'title', r.type === 'weight' ? '' : r.title, { show: 'text', autocomplete: 'off' })}
        ${field(`Weight (${unit()})`, 'value', r.value ? round1(toUnit(r.value)) : '', { show: 'weight', type: 'number', step: '0.1', min: '0', inputmode: 'decimal', placeholder: '0.0' })}
        ${field('Date', 'date', r.date, { type: 'date' })}
        ${field('Next due', 'dueDate', r.dueDate, { show: 'text', type: 'date' })}
      </div>
      <p class="help" data-show="text">Add a next due date to see it in Upcoming.</p>
      <div class="group">${area('Notes', 'notes', r.notes, 'Clinic, dosage, batch number, cost…')}</div>
      ${!isNew && r.dueDate ? `<button type="button" class="btn block" data-done>${icon('check')} Mark as done today</button>` : ''}
      ${isNew ? '' : `<button type="button" class="btn danger block" data-delete>${icon('trash')} Delete record</button>`}
      <p class="footnote" style="margin-top:0">${esc(pet?.name || '')}</p>`,

    onMount(form) {
      const sync = () => {
        const t = form.elements.type.value;
        const isWeight = t === 'weight';
        form.querySelectorAll('[data-show]').forEach((el) => { el.hidden = el.dataset.show !== (isWeight ? 'weight' : 'text'); });
        form.elements.title.placeholder = TYPES[t].placeholder || '';
      };
      form.addEventListener('change', (e) => { if (e.target.name === 'type') sync(); });
      sync();

      $('[data-done]', form)?.addEventListener('click', async () => {
        state.records.push({ id: uid(), petId: r.petId, type: r.type, title: r.title, date: todayISO(), notes: '', createdAt: Date.now() });
        r.dueDate = '';
        await persist();
        closeSheet(); render();
        toast('Logged for today');
      });
      $('[data-delete]', form)?.addEventListener('click', async () => {
        if (!confirm('Delete this record?')) return;
        state.records = state.records.filter((x) => x.id !== r.id);
        await persist();
        closeSheet(); render();
        toast('Record deleted');
      });
    },

    async onSubmit(fd, form) {
      const s = (k) => String(fd.get(k) ?? '').trim();
      const type = s('type');
      const date = s('date') || todayISO();
      const data = { type, date, notes: s('notes') };
      if (type === 'weight') {
        const v = parseFloat(s('value'));
        if (!(v > 0)) return invalid(form, 'value');
        Object.assign(data, { title: 'Weight', value: fromUnit(v), dueDate: '' });
      } else {
        Object.assign(data, { title: s('title') || TYPES[type].label, dueDate: s('dueDate'), value: undefined });
      }
      if (isNew) state.records.push({ id: uid(), petId: pet.id, createdAt: Date.now(), ...data });
      else Object.assign(r, data, { updatedAt: Date.now() });
      await persist();
      render();
      toast(isNew ? 'Record added' : 'Saved');
    },
  });
}

function resizeImage(file, max = 600) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * scale);
      c.height = Math.round(img.naturalHeight * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.8));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('bad image')); };
    img.src = url;
  });
}

/* =========================================================
   Family actions
   ========================================================= */
async function createFamily(btn) {
  btn.disabled = true;
  toast('Creating your family…');
  try {
    await Sync.api.createFamily(state);
    render();
    toast('Family created. Tap Invite to share the code');
  } catch (e) {
    btn.disabled = false;
    toast(e.message || 'Could not create a family');
  }
}

function joinForm(prefill = '') {
  Sync.pendingJoin = '';
  if (!Sync.api || !Sync.status?.ready) { toast('Connecting… try again in a moment'); return; }
  const n = state.pets.length;
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  openSheet({
    title: 'Join a family',
    submitLabel: 'Join',
    body: `
      <p class="help" style="margin:0 4px">Ask your partner for the code in their MaPets → Settings → Family sync.</p>
      <div class="group">${field('Family code', 'code', prefill ? formatCode(prefill) : '', { placeholder: 'XXXXX-XXXXX', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', autocorrect: 'off', style: 'letter-spacing:.08em;font-weight:600' })}</div>
      ${n ? `<label class="group switch-row"><span>Also add the ${plural(n, 'pet')} already on this phone</span><input type="checkbox" name="keep" checked><i></i></label>` : ''}
      <p class="form-error" role="alert"></p>
      ${isIOS && !standalone ? '<p class="help" style="margin:0 4px">Tip: add MaPets to your Home Screen first, then join from the home-screen app.</p>' : ''}`,
    onMount(form) { if (!prefill) setTimeout(() => form.elements.code.focus({ preventScroll: true }), 320); },
    async onSubmit(fd, form) {
      const btn = $('[type=submit]', form);
      const errEl = $('.form-error', form);
      errEl.textContent = '';
      btn.disabled = true; btn.textContent = 'Joining…';
      try {
        await Sync.api.joinFamily(String(fd.get('code') || ''), state, !!fd.get('keep'));
        render();
        toast('You’re in! Your pets are now shared');
        return true;
      } catch (e) {
        errEl.textContent = e.message || 'Could not join. Try again.';
        btn.disabled = false; btn.textContent = 'Join';
        return false;
      }
    },
  });
}

async function shareCode() {
  const code = formatCode(Sync.status.familyId);
  const link = `${location.origin}${location.pathname}?join=${Sync.status.familyId}`;
  const text = `Join our pets on MaPets 🐾\n\n1. Open ${link}\n2. Add it to your home screen\n3. Open MaPets → Settings → Join with a code\n4. Enter: ${code}`;
  if (navigator.share) {
    try { await navigator.share({ title: 'MaPets family invite', text }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(text); toast('Invite copied. Paste it to your partner'); }
  catch { prompt('Copy this invite and send it to your partner:', text); }
}

async function leaveFamily() {
  if (!confirm('Leave this family? Your pets stay on this phone, but changes will no longer sync. You can rejoin with the code.')) return;
  await Sync.api.leaveFamily();
  render();
  toast('You left the family');
}

/* =========================================================
   Backup
   ========================================================= */
async function markBackedUp() {
  state.settings.lastBackup = todayISO();
  await persist();
  if (route()[0] === 'settings') render();
}

async function exportData() {
  const json = JSON.stringify({ app: 'mapets', version: 1, exportedAt: new Date().toISOString(), ...state });
  const name = `mapets-backup-${todayISO()}.json`;
  const file = new File([json], name, { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] }) && /iphone|ipad|android/i.test(navigator.userAgent)) {
    try { await navigator.share({ files: [file], title: 'MaPets backup' }); await markBackedUp(); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  await markBackedUp();
  toast('Backup saved');
}

function importData() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'application/json,.json';
  input.onchange = async () => {
    const file = input.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!Array.isArray(data.pets) || !Array.isArray(data.records)) throw new Error('invalid');
      if (!confirm(`Restore ${plural(data.pets.length, 'pet')} and ${plural(data.records.length, 'record')}? ${inFamily() ? 'This replaces the data for everyone in your family.' : 'Your current data will be replaced.'}`)) return;
      state = { ...defaults(), pets: data.pets, records: data.records, settings: { ...defaults().settings, ...data.settings } };
      await persist();
      render();
      toast('Backup restored');
    } catch {
      toast('That file is not a MaPets backup');
    }
  };
  input.click();
}

/* =========================================================
   Misc UI
   ========================================================= */
let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2000);
}

let deferredInstall = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstall = e;
  if (route()[0] === 'settings') render();
});

document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const { action, id } = el.dataset;
  switch (action) {
    case 'add-pet': petForm(); break;
    case 'edit-pet': petForm(getPet(id)); break;
    case 'add-record': recordForm({ petId: el.dataset.pet }); break;
    case 'edit-record': { const r = getRecord(id); if (r) recordForm({ record: r }); break; }
    case 'filter': recFilter = el.dataset.type; render(); break;
    case 'export': exportData(); break;
    case 'import': importData(); break;
    case 'install':
      if (deferredInstall) { deferredInstall.prompt(); await deferredInstall.userChoice; deferredInstall = null; render(); }
      break;
    case 'create-family': createFamily(el); break;
    case 'join-family': joinForm(); break;
    case 'share-code': shareCode(); break;
    case 'leave-family': leaveFamily(); break;
    case 'wipe':
      if (!confirm(inFamily()
        ? 'Delete all pets and records for everyone in your family? This can\'t be undone.'
        : 'Delete all pets and records from this device? This can\'t be undone.')) return;
      state = defaults();
      await persist();
      render();
      toast('All data deleted');
      break;
  }
});

view.addEventListener('change', async (e) => {
  if (e.target.name === 'unit') {
    state.settings.unit = e.target.value;
    await persist();
    render();
  }
});

/* =========================================================
   Boot
   ========================================================= */
document.querySelectorAll('[data-icon]').forEach((el) => { el.outerHTML = icon(el.dataset.icon); });
window.addEventListener('hashchange', render);

const joinParam = new URLSearchParams(location.search).get('join');
if (joinParam) {
  Sync.pendingJoin = joinParam.toUpperCase().replace(/[^A-Z0-9]/g, '');
  history.replaceState(null, '', location.pathname + location.hash);
}

load().then(() => { render(); startSync(); });

// Refresh relative dates ("in 3 days") when the app comes back after midnight.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !sheet.open) render();
});

if ('serviceWorker' in navigator) {
  // When a new version is deployed, reload once so it takes effect straight away.
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloaded || sheet.open) return;
    reloaded = true;
    location.reload();
  });
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}
