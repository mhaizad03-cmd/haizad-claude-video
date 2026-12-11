'use strict';

const APP_VERSION = '2.0.0';

// Public key for reminder notifications (the private half is a GitHub Actions secret).
const VAPID_PUBLIC_KEY = 'BNDb_h9N_aYuHgYZACdg1mf3WrSnbVo3SGG3XqPcoW9cg3jYTjh1WtpMtT_YDU5sMjiko0QP_xcN-uR-WNzmbWk';
const DEFAULT_NOTIFY_TIME = '09:00';
const notifyTime = () => state.settings.notifyTime || Sync.status?.pushTime || DEFAULT_NOTIFY_TIME;
function fmtTime(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date(2000, 0, 1, h, m));
}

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

function guessCurrency() {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  const byTz = {
    'Asia/Kuala_Lumpur': 'MYR', 'Asia/Kuching': 'MYR', 'Asia/Singapore': 'SGD', 'Asia/Jakarta': 'IDR',
    'Asia/Manila': 'PHP', 'Asia/Bangkok': 'THB', 'Asia/Brunei': 'BND', 'Europe/London': 'GBP',
    'Australia/Sydney': 'AUD', 'Australia/Melbourne': 'AUD', 'Asia/Tokyo': 'JPY', 'Asia/Kolkata': 'INR',
  };
  if (byTz[tz]) return byTz[tz];
  const region = (navigator.language.split('-')[1] || '').toUpperCase();
  return { US: 'USD', GB: 'GBP', AU: 'AUD', CA: 'CAD', NZ: 'NZD', MY: 'MYR', SG: 'SGD', IN: 'INR' }[region]
    || (tz.startsWith('Europe/') ? 'EUR' : 'USD');
}

const defaults = () => ({ pets: [], records: [], files: [], settings: { unit: 'kg', currency: guessCurrency(), name: '' } });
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
  requestAnimationFrame(() => {
    renderQueued = false;
    // Don't redraw the search page under the user's typing; only its results.
    if (route()[0] === 'search') renderSearchResults(); else render();
  });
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
  supplies:   { label: 'Supplies',   icon: 'bag',         placeholder: 'e.g. Dry food 10 kg' },
  other:      { label: 'Other cost', icon: 'wallet',      placeholder: 'e.g. Pet insurance' },
  note:       { label: 'Note',       icon: 'note',        placeholder: 'e.g. Switched to new food' },
};
const typeOf = (r) => TYPES[r.type] || TYPES.note;

const REPEATS = {
  '': 'Doesn’t repeat', '1d': 'Every day', '1w': 'Every week', '2w': 'Every 2 weeks', '1m': 'Every month', '2m': 'Every 2 months',
  '3m': 'Every 3 months', '6m': 'Every 6 months', '1y': 'Every year',
};

const CURRENCIES = ['MYR', 'SGD', 'IDR', 'PHP', 'THB', 'BND', 'USD', 'EUR', 'GBP', 'AUD', 'NZD', 'CAD', 'JPY', 'INR'];

const ICONS = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  back: '<path d="m15 18-6-6 6-6"/>',
  chevron: '<path d="m9 18 6-6-6-6"/>',
  close: '<path d="M18 6 6 18M6 6l12 12"/>',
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
  bag: '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18M16 10a4 4 0 0 1-8 0"/>',
  wallet: '<path d="M19 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0 0 4h14a2 2 0 0 1 2 2v3h-4a2 2 0 0 0 0 4h4v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5"/>',
  camera: '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3Z"/><circle cx="12" cy="13" r="3"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/>',
  clip: '<path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/>',
  download: '<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>',
  upload: '<path d="M12 15V3M7 8l5-5 5 5M5 21h14"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>',
  phone: '<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M11 18h2"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  repeat: '<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14M7 22l-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M20 21a8 8 0 0 0-16 0"/>',
  key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6M15.5 7.5l3 3L22 7l-3-3"/>',
  cloud: '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>',
  share: '<path d="M12 3v13M7 8l5-5 5 5"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/>',
  print: '<path d="M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  bowl: '<path d="M2 12h20a10 10 0 0 1-20 0Z"/><path d="M7 21h10M12 3v5M8 5l1 3M16 5l-1 3"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
};

const $ = (sel, root = document) => root.querySelector(sel);
const icon = (name, cls = '') => `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ''}</svg>`;
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone;

const pad = (n) => String(n).padStart(2, '0');
const toISO = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayISO = () => toISO(new Date());
const parseISO = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const dateFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const fmtDate = (s) => (s ? dateFmt.format(parseISO(s)) : '');
const daysUntil = (s) => Math.round((parseISO(s) - parseISO(todayISO())) / 864e5);

function addInterval(iso, rep) {
  const d = parseISO(iso);
  const n = parseInt(rep, 10);
  if (rep.endsWith('d')) d.setDate(d.getDate() + n);
  else if (rep.endsWith('w')) d.setDate(d.getDate() + n * 7);
  else {
    const months = rep.endsWith('y') ? n * 12 : n;
    const day = d.getDate();
    d.setDate(1);
    d.setMonth(d.getMonth() + months);
    d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  }
  return toISO(d);
}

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

const currency = () => state.settings.currency || 'USD';
function fmtMoney(n, exact = false) {
  const whole = !exact && Math.abs(n) >= 1000;
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency', currency: currency(), currencyDisplay: 'narrowSymbol',
      minimumFractionDigits: whole || Number.isInteger(n) ? 0 : 2, maximumFractionDigits: whole ? 0 : 2,
    }).format(n);
  } catch { return `${currency()} ${n.toFixed(2)}`; }
}
const currencySymbol = () => fmtMoney(0).replace(/[\d.,\s]/g, '') || currency();

const me = () => state.settings.name?.trim() || '';
const stamp = (isNew) => (isNew ? { createdAt: Date.now(), createdBy: me() } : { updatedAt: Date.now(), updatedBy: me() });

const getPet = (id) => state.pets.find((p) => p.id === id);
const getRecord = (id) => state.records.find((r) => r.id === id);
const getFile = (id) => state.files.find((f) => f.id === id);
const byDateDesc = (a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || 0) - (a.createdAt || 0);
const liveRecords = () => state.records.filter((r) => getPet(r.petId));
const petRecords = (petId) => state.records.filter((r) => r.petId === petId).sort(byDateDesc);
const recordFiles = (recordId) => state.files.filter((f) => f.recordId === recordId);
const petPhotos = (petId) => state.files.filter((f) => f.petId === petId && f.kind === 'photo').sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
const latestWeight = (petId) => petRecords(petId).find((r) => r.type === 'weight' && r.value > 0)?.value ?? null;
const speciesLine = (p) => [p.species, p.breed].filter(Boolean).join(' · ');
const recordTitle = (r) => (r.type === 'weight' ? fmtWeight(r.value) : r.title || typeOf(r).label);
const hasCost = (r) => r.cost > 0;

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

const upcoming = () => liveRecords()
  .filter((r) => r.dueDate)
  .sort((a, b) => a.dueDate.localeCompare(b.dueDate));

/* =========================================================
   Views
   ========================================================= */
const view = $('#view');
let currentRoute = '';
let recFilter = 'all';
let expensePeriod = 'year';
let searchQuery = '';

const route = () => (location.hash.slice(1) || '/').split('/').filter(Boolean);

function render() {
  const [page = 'home', id, sub] = route();
  const key = `${page}/${id || ''}/${sub || ''}`;
  const changed = key !== currentRoute;
  if (changed) {
    if (page === 'pet' && !currentRoute.startsWith(`pet/${id}/`)) recFilter = 'all';
    window.scrollTo(0, 0);
    currentRoute = key;
  }

  let html;
  let tab = page;
  const pet = page === 'pet' && getPet(id);
  if (pet && sub === 'summary') { html = viewSummary(pet); tab = 'home'; }
  else if (pet) { html = viewPet(pet); tab = 'home'; }
  else if (page === 'upcoming') html = viewUpcoming();
  else if (page === 'expenses') html = viewExpenses();
  else if (page === 'settings') html = viewSettings();
  else if (page === 'search') { html = viewSearch(); tab = 'home'; }
  else { html = viewHome(); tab = 'home'; }

  view.innerHTML = html;
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === tab));
  document.body.classList.toggle('summary-page', !!(pet && sub === 'summary'));

  if (page === 'search') {
    const input = $('#search-input');
    renderSearchResults();
    if (changed) setTimeout(() => input.focus(), 50);
  }

  const soon = upcoming().filter((r) => daysUntil(r.dueDate) <= 7).length;
  const count = $('#due-count');
  count.hidden = !soon;
  count.textContent = soon > 9 ? '9+' : soon;
}

/* ---------- Home ---------- */
function viewHome() {
  const head = `<header class="bar"><h1 class="title">Pets</h1>
    <div class="bar-actions">
      ${state.pets.length ? `<a class="icon-btn" href="#/search" aria-label="Search">${icon('search')}</a>` : ''}
      <button class="icon-btn primary" data-action="add-pet" aria-label="Add pet">${icon('plus')}</button>
    </div></header>`;

  if (!state.pets.length) {
    return `${head}<div class="empty">
      <div class="tile">${icon('paw')}</div>
      <h2>No pets yet</h2>
      <p>Add your first pet to keep their profile, health records and reminders in one place.</p>
      <button class="btn" data-action="add-pet">${icon('plus')} Add a pet</button>
      ${Sync.available && !inFamily() ? `<p style="margin:20px 0 0"><button class="link-btn" data-action="join-family">Have a family code? Join your partner</button></p>` : ''}
    </div>`;
  }

  const pets = [...state.pets].sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  const rows = pets.map((p) => `
    <a class="row" href="#/pet/${p.id}">
      ${avatar(p)}
      <span class="row-main"><span class="row-title">${esc(p.name)}</span><span class="row-sub">${esc(speciesLine(p) || 'Pet')}</span></span>
      <span class="row-meta">${esc(age(p.birthday, true))}</span>
      ${icon('chevron', 'chev')}
    </a>`).join('');

  const soon = upcoming().filter((r) => daysUntil(r.dueDate) <= 30).slice(0, 3);
  const soonHtml = soon.length ? `
    <div class="section-head"><h2>Coming up</h2><a class="link" href="#/upcoming">See all</a></div>
    <div class="list recs" style="--inset:68px">${soon.map(upcomingRow).join('')}</div>` : '';

  return `${head}
    <div class="list pets">${rows}</div>
    ${soonHtml}`;
}

/* ---------- Pet profile ---------- */
function viewPet(p) {
  const recs = petRecords(p.id);
  const w = latestWeight(p.id);

  const stats = [['Age', ageCompact(p.birthday) || '—'], ['Weight', w != null ? fmtWeight(w) : '—'], ['Sex', p.sex && p.sex !== 'Unknown' ? p.sex : '—']]
    .map(([k, v]) => `<div class="stat"><span>${k}</span><strong>${esc(v)}</strong></div>`).join('');

  const kvList = (rows) => rows.filter(([, v]) => v)
    .map(([k, v]) => `<div class="row kv"><span class="k">${k}</span><span class="v">${v}</span></div>`).join('');

  const phone = p.vetPhone ? `<a href="tel:${esc(p.vetPhone.replace(/[^\d+]/g, ''))}">${esc(p.vetPhone)}</a>` : '';
  const details = kvList([
    ['Birthday', esc(fmtDate(p.birthday))],
    ['Colour', esc(p.color)],
    ['Microchip', esc(p.microchip)],
    ['Allergies', esc(p.allergies)],
    ['Vet clinic', esc(p.vetName)],
    ['Vet phone', phone],
  ]);
  const feeding = kvList([
    ['Food', esc(p.food)],
    ['Amount', esc(p.foodAmount)],
    ['Times', esc(p.feedTimes)],
  ]);

  const year = String(new Date().getFullYear());
  const spentYear = recs.filter((r) => hasCost(r) && (r.date || '').startsWith(year)).reduce((s, r) => s + r.cost, 0);
  const spentAll = recs.filter(hasCost).reduce((s, r) => s + r.cost, 0);

  const photos = petPhotos(p.id);
  const gallery = `<div class="section-head"><h2>Photos</h2>
      <button class="link" data-action="add-photos" data-pet="${p.id}">${icon('plus')} Add</button></div>
    ${photos.length
      ? `<div class="gallery">${photos.map((f) => `<button class="thumb" data-action="view-file" data-id="${f.id}"><img src="${f.data}" alt="" loading="lazy"></button>`).join('')}</div>`
      : `<button class="list empty-photos" data-action="add-photos" data-pet="${p.id}">${icon('image')}<span>Add photos of ${esc(p.name)}</span></button>`}`;

  const present = Object.keys(TYPES).filter((t) => recs.some((r) => r.type === t));
  if (recFilter !== 'all' && !present.includes(recFilter)) recFilter = 'all';
  const shown = recFilter === 'all' ? recs : recs.filter((r) => r.type === recFilter);
  const chips = present.length > 1 ? `<div class="chips">
      ${['all', ...present].map((t) => `<button class="chip ${recFilter === t ? 'active' : ''}" data-action="filter" data-type="${t}">${t === 'all' ? 'All' : TYPES[t].label}</button>`).join('')}
    </div>` : '';

  const recList = recs.length
    ? `${chips}<div class="list recs">${shown.map((r) => recordRow(r)).join('')}</div>`
    : `<div class="list"><div class="empty compact"><p>No records yet. Log vaccines, vet visits, medication, weight, costs and more.</p></div></div>`;

  return `
    <nav class="nav">
      <a class="icon-btn" href="#/" aria-label="Back">${icon('back')}</a>
      <div class="bar-actions">
        <a class="icon-btn" href="#/pet/${p.id}/summary" aria-label="Share profile">${icon('share')}</a>
        <button class="icon-btn" data-action="edit-pet" data-id="${p.id}" aria-label="Edit ${esc(p.name)}">${icon('edit')}</button>
      </div>
    </nav>
    <section class="hero">
      ${avatar(p, 'xl')}
      <h1>${esc(p.name)}</h1>
      <p>${esc(speciesLine(p) || 'Pet')}</p>
    </section>
    <div class="stats">${stats}</div>
    ${weightChart(p.id)}
    ${details ? `<div class="section-head"><h2>Details</h2></div><div class="list">${details}</div>` : ''}
    ${feeding ? `<div class="section-head"><h2>Feeding</h2></div><div class="list">${feeding}</div>` : ''}
    ${p.notes ? `<div class="section-head"><h2>Notes</h2></div><div class="list"><div class="notes">${esc(p.notes)}</div></div>` : ''}
    ${gallery}
    ${spentAll ? `<div class="section-head"><h2>Expenses</h2><a class="link" href="#/expenses">See all</a></div>
      <div class="list"><div class="row kv"><span class="k">This year</span><span class="v strong">${fmtMoney(spentYear)}</span></div>
      <div class="row kv"><span class="k">All time</span><span class="v">${fmtMoney(spentAll)}</span></div></div>` : ''}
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

function recordSub(r, { withPet = false } = {}) {
  const parts = [];
  if (withPet) parts.push(esc(getPet(r.petId)?.name || ''));
  parts.push(typeOf(r).label, fmtDate(r.date));
  if (hasCost(r)) parts.push(fmtMoney(r.cost));
  if (inFamily() && r.createdBy) parts.push(`by ${esc(r.createdBy)}`);
  const marks = (r.repeat ? icon('repeat', 'mini') : '') + (recordFiles(r.id).length ? icon('clip', 'mini') : '');
  return `${marks}${parts.filter(Boolean).join(' · ')}`;
}

function recordRow(r, opts = {}) {
  return `<button class="row" data-action="edit-record" data-id="${r.id}">
    <span class="tile">${icon(typeOf(r).icon)}</span>
    <span class="row-main"><span class="row-title">${esc(recordTitle(r))}</span>
      <span class="row-sub">${recordSub(r, opts)}</span></span>
    ${r.dueDate ? dueBadge(r.dueDate) : ''}
  </button>`;
}

function upcomingRow(r) {
  const p = getPet(r.petId);
  return `<button class="row" data-action="edit-record" data-id="${r.id}">
    ${avatar(p, 'sm')}
    <span class="row-main"><span class="row-title">${esc(recordTitle(r))}</span>
      <span class="row-sub">${r.repeat ? icon('repeat', 'mini') : ''}${esc(p.name)} · ${typeOf(r).label}</span></span>
    ${dueBadge(r.dueDate)}
  </button>`;
}

/* ---------- Upcoming ---------- */
function viewUpcoming() {
  const items = upcoming();
  const head = '<header class="bar"><h1 class="title">Upcoming</h1></header>';
  const banner = notifyBanner();
  if (!items.length) {
    return `${head}${banner}<div class="empty">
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
  return head + banner + groups.map(([label, list], i) => `
    <div class="section-head" ${i === 0 && !banner ? 'style="margin-top:0"' : ''}><h2>${label}</h2></div>
    <div class="list recs" style="--inset:68px">${list.map(upcomingRow).join('')}</div>`).join('');
}

function notifyBanner() {
  if (Sync.status?.pushOn || state.settings.hideNotifyBanner || !Sync.available) return '';
  return `<div class="list banner">
    <div class="row">${icon('bell')}<span class="row-main"><span class="row-title">Get reminded</span>
      <span class="row-sub wrap">Turn on notifications and MaPets will tell you when something is due.</span></span></div>
    <div class="banner-actions"><button class="link muted" data-action="hide-banner">Not now</button>
      <a class="btn small" href="#/settings">Set up</a></div>
  </div>`;
}

/* ---------- Expenses ---------- */
function viewExpenses() {
  const now = new Date();
  const y = now.getFullYear();
  const ym = `${y}-${pad(now.getMonth() + 1)}`;
  const periods = {
    month: { label: 'This month', test: (d) => d.startsWith(ym) },
    year: { label: String(y), test: (d) => d.startsWith(String(y)) },
    last: { label: String(y - 1), test: (d) => d.startsWith(String(y - 1)) },
    all: { label: 'All time', test: () => true },
  };
  const period = periods[expensePeriod] || periods.year;
  const costs = liveRecords().filter(hasCost);
  const items = costs.filter((r) => period.test(r.date || '')).sort(byDateDesc);
  const total = items.reduce((s, r) => s + r.cost, 0);

  const head = `<header class="bar"><h1 class="title">Expenses</h1>
    ${state.pets.length ? `<button class="icon-btn primary" data-action="add-expense" aria-label="Add expense">${icon('plus')}</button>` : ''}</header>`;

  if (!costs.length) {
    return `${head}<div class="empty">
      <div class="tile">${icon('wallet')}</div>
      <h2>No expenses yet</h2>
      <p>Add a cost to a vet visit, medication, grooming or supplies and your totals will show up here.</p>
      ${state.pets.length ? `<button class="btn" data-action="add-expense">${icon('plus')} Add an expense</button>` : ''}
    </div>`;
  }

  const chips = `<div class="chips">${Object.entries(periods).map(([k, p]) =>
    `<button class="chip ${expensePeriod === k ? 'active' : ''}" data-action="period" data-period="${k}">${p.label}</button>`).join('')}</div>`;

  // Monthly bars for a single year.
  let bars = '';
  if (expensePeriod === 'year' || expensePeriod === 'last') {
    const yr = expensePeriod === 'year' ? y : y - 1;
    const months = Array.from({ length: 12 }, (_, m) => items
      .filter((r) => r.date.startsWith(`${yr}-${pad(m + 1)}`)).reduce((s, r) => s + r.cost, 0));
    const max = Math.max(...months, 1);
    const names = Array.from({ length: 12 }, (_, m) => new Intl.DateTimeFormat(undefined, { month: 'narrow' }).format(new Date(yr, m, 1)));
    bars = `<div class="bars">${months.map((v, m) => `<div class="bar-col ${yr === y && m === now.getMonth() ? 'current' : ''}" title="${fmtMoney(v)}">
      <i style="height:${Math.max(v ? 4 : 0, (v / max) * 100)}%"></i><span>${names[m]}</span></div>`).join('')}</div>`;
  }

  const breakdown = (groups) => {
    const rows = [...groups.entries()].sort((a, b) => b[1].sum - a[1].sum);
    return rows.map(([, g]) => `<div class="row split">
      ${g.lead}<span class="row-main"><span class="row-title" style="font-weight:500">${esc(g.label)}</span>
      <span class="meter"><i style="width:${total ? (g.sum / total) * 100 : 0}%"></i></span></span>
      <span class="row-meta strong">${fmtMoney(g.sum)}</span></div>`).join('');
  };
  const byPet = new Map(), byType = new Map();
  for (const r of items) {
    const p = getPet(r.petId);
    const a = byPet.get(p.id) || { label: p.name, lead: avatar(p, 'sm'), sum: 0 }; a.sum += r.cost; byPet.set(p.id, a);
    const t = typeOf(r);
    const b = byType.get(r.type) || { label: t.label, lead: `<span class="tile sm">${icon(t.icon)}</span>`, sum: 0 }; b.sum += r.cost; byType.set(r.type, b);
  }

  return `${head}${chips}
    <div class="list total-card">
      <span class="k">${expensePeriod === 'all' ? 'Total spent' : `Spent · ${period.label}`}</span>
      <strong>${fmtMoney(total, true)}</strong>
      <span class="k">${plural(items.length, 'expense')}</span>
      ${bars}
    </div>
    ${items.length ? `
      ${state.pets.length > 1 ? `<div class="section-head"><h2>By pet</h2></div><div class="list" style="--inset:68px">${breakdown(byPet)}</div>` : ''}
      <div class="section-head"><h2>By category</h2></div><div class="list" style="--inset:70px">${breakdown(byType)}</div>
      <div class="section-head"><h2>Expenses</h2></div>
      <div class="list recs">${items.map((r) => recordRow(r, { withPet: state.pets.length > 1 })).join('')}</div>`
    : `<div class="list"><div class="empty compact"><p>No expenses in this period.</p></div></div>`}`;
}

/* ---------- Search ---------- */
function viewSearch() {
  return `<nav class="nav search-nav">
      <a class="icon-btn" href="#/" aria-label="Back">${icon('back')}</a>
      <label class="search-box">${icon('search')}
        <input id="search-input" type="search" placeholder="Search pets and records" value="${esc(searchQuery)}" autocomplete="off" enterkeyhint="search"></label>
    </nav>
    <div id="search-results"></div>`;
}

function renderSearchResults() {
  const box = $('#search-results');
  if (!box) return;
  const q = searchQuery.trim().toLowerCase();
  if (!q) {
    box.innerHTML = `<div class="empty compact"><p>Search by pet name, breed, microchip, food, record title, notes, clinic or type — e.g. “rabies”, “groom”, “vet”.</p></div>`;
    return;
  }
  const words = q.split(/\s+/);
  const match = (text) => { const t = text.toLowerCase(); return words.every((w) => t.includes(w)); };
  const pets = state.pets.filter((p) => match([p.name, p.species, p.breed, p.microchip, p.color, p.allergies, p.food, p.vetName, p.notes].join(' ')));
  const recs = liveRecords().filter((r) => match([recordTitle(r), r.notes, typeOf(r).label, getPet(r.petId)?.name, r.createdBy].join(' '))).sort(byDateDesc).slice(0, 60);
  if (!pets.length && !recs.length) {
    box.innerHTML = `<div class="empty compact"><p>No results for “${esc(searchQuery.trim())}”.</p></div>`;
    return;
  }
  box.innerHTML = `
    ${pets.length ? `<div class="section-head"><h2>Pets</h2></div><div class="list pets">${pets.map((p) => `
      <a class="row" href="#/pet/${p.id}">${avatar(p)}
        <span class="row-main"><span class="row-title">${esc(p.name)}</span><span class="row-sub">${esc(speciesLine(p) || 'Pet')}</span></span>
        ${icon('chevron', 'chev')}</a>`).join('')}</div>` : ''}
    ${recs.length ? `<div class="section-head"><h2>Records</h2></div><div class="list recs">${recs.map((r) => recordRow(r, { withPet: true })).join('')}</div>` : ''}`;
}

/* ---------- Share summary ---------- */
function summaryData(p) {
  const recs = petRecords(p.id);
  const w = latestWeight(p.id);
  const vaccines = [];
  const seen = new Set();
  for (const r of recs.filter((x) => x.type === 'vaccine')) {
    const k = (r.title || '').toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    vaccines.push(r);
  }
  const cutoff = toISO(new Date(Date.now() - 90 * 864e5));
  const meds = recs.filter((r) => r.type === 'medication' && (r.dueDate || r.date >= cutoff));
  const lastVet = recs.find((r) => r.type === 'vet');
  return { w, vaccines, meds, lastVet };
}

function viewSummary(p) {
  const { w, vaccines, meds, lastVet } = summaryData(p);
  const row = (k, v) => (v ? `<div class="s-row"><span>${k}</span><strong>${v}</strong></div>` : '');
  const phone = p.vetPhone ? `<a href="tel:${esc(p.vetPhone.replace(/[^\d+]/g, ''))}">${esc(p.vetPhone)}</a>` : '';
  const block = (title, html) => (html.trim() ? `<section class="s-block"><h3>${title}</h3>${html}</section>` : '');

  return `
    <nav class="nav no-print">
      <a class="icon-btn" href="#/pet/${p.id}" aria-label="Back">${icon('back')}</a>
      <div class="bar-actions">
        <button class="btn small secondary" data-action="print-summary">${icon('print')} PDF</button>
        <button class="btn small" data-action="share-summary" data-id="${p.id}">${icon('share')} Share</button>
      </div>
    </nav>
    <p class="help no-print" style="margin:4px 4px 14px">A one-page summary for your vet, groomer or pet sitter. Share it as a message, or tap PDF to print or save it.</p>
    <article class="summary">
      <header class="s-head">
        ${avatar(p, 'lg')}
        <div><h2>${esc(p.name)}</h2><p>${esc([p.species, p.breed].filter(Boolean).join(' · '))}</p></div>
      </header>
      ${block('Profile', row('Sex', esc(p.sex && p.sex !== 'Unknown' ? p.sex : '')) + row('Birthday', p.birthday ? `${esc(fmtDate(p.birthday))} (${esc(age(p.birthday))})` : '')
        + row('Weight', w != null ? esc(fmtWeight(w)) : '') + row('Colour', esc(p.color)) + row('Microchip', esc(p.microchip)))}
      ${block('Health', row('Allergies & conditions', esc(p.allergies) || 'None noted')
        + meds.map((r) => row('Medication', `${esc(r.title)}${r.dueDate ? ` · next ${esc(fmtDate(r.dueDate))}` : ''}`)).join('')
        + (lastVet ? row('Last vet visit', `${esc(lastVet.title)} · ${esc(fmtDate(lastVet.date))}`) : ''))}
      ${block('Vaccinations', vaccines.map((r) => row(esc(r.title || 'Vaccine'), `${esc(fmtDate(r.date))}${r.dueDate ? ` · due ${esc(fmtDate(r.dueDate))}` : ''}`)).join(''))}
      ${block('Feeding', row('Food', esc(p.food)) + row('Amount', esc(p.foodAmount)) + row('Times', esc(p.feedTimes)))}
      ${block('Vet', row('Clinic', esc(p.vetName)) + row('Phone', phone))}
      ${p.notes ? `<section class="s-block"><h3>Notes</h3><p class="s-notes">${esc(p.notes)}</p></section>` : ''}
      <footer class="s-foot">Made with MaPets · ${esc(fmtDate(todayISO()))}</footer>
    </article>`;
}

function summaryText(p) {
  const { w, vaccines, meds, lastVet } = summaryData(p);
  const lines = [`🐾 ${p.name}`, [p.species, p.breed].filter(Boolean).join(' · ')];
  const add = (k, v) => { if (v) lines.push(`${k}: ${v}`); };
  lines.push('');
  add('Sex', p.sex && p.sex !== 'Unknown' ? p.sex : '');
  add('Birthday', p.birthday ? `${fmtDate(p.birthday)} (${age(p.birthday)})` : '');
  add('Weight', w != null ? fmtWeight(w) : '');
  add('Colour', p.color);
  add('Microchip', p.microchip);
  lines.push('', '— Health —');
  add('Allergies & conditions', p.allergies || 'None noted');
  meds.forEach((r) => add('Medication', `${r.title}${r.dueDate ? ` (next ${fmtDate(r.dueDate)})` : ''}`));
  if (lastVet) add('Last vet visit', `${lastVet.title}, ${fmtDate(lastVet.date)}`);
  if (vaccines.length) {
    lines.push('', '— Vaccinations —');
    vaccines.forEach((r) => lines.push(`• ${r.title || 'Vaccine'}: ${fmtDate(r.date)}${r.dueDate ? ` (due ${fmtDate(r.dueDate)})` : ''}`));
  }
  if (p.food || p.foodAmount || p.feedTimes) {
    lines.push('', '— Feeding —');
    add('Food', p.food); add('Amount', p.foodAmount); add('Times', p.feedTimes);
  }
  if (p.vetName || p.vetPhone) {
    lines.push('', '— Vet —');
    add('Clinic', p.vetName); add('Phone', p.vetPhone);
  }
  if (p.notes) lines.push('', '— Notes —', p.notes);
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

async function shareSummary(p) {
  const text = summaryText(p);
  if (navigator.share) {
    try { await navigator.share({ title: `${p.name} – pet profile`, text }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(text); toast('Profile copied. Paste it in a message'); }
  catch { prompt('Copy this profile:', text); }
}

/* ---------- Settings ---------- */
function viewSettings() {
  const install = isStandalone() ? '' : `
    <div class="section-head"><h2>Install</h2></div>
    <div class="list">
      ${deferredInstall
        ? `<button class="row" data-action="install">${icon('phone')}<span class="row-main"><span class="row-title">Install MaPets</span><span class="row-sub">Add it to your home screen</span></span></button>`
        : `<div class="row">${icon('phone')}<span class="row-main"><span class="row-title">Add to home screen</span>
            <span class="row-sub wrap">${isIOS ? 'In Safari, tap Share, then “Add to Home Screen”.' : 'Open your browser menu, then choose “Install app” or “Add to Home screen”.'}</span></span></div>`}
    </div>`;

  return `<header class="bar"><h1 class="title">Settings</h1></header>
    <div class="section-head" style="margin-top:0"><h2>You</h2></div>
    <div class="list">
      <button class="row" data-action="edit-name">${icon('user')}<span class="row-main"><span class="row-title" style="font-weight:500">Your name</span>
        <span class="row-sub">${me() ? esc(me()) : 'Shown on records you add'}</span></span>${icon('chevron', 'chev')}</button>
    </div>
    ${notifySection()}
    ${syncSection()}
    <div class="section-head"><h2>Preferences</h2></div>
    <div class="list">
      <div class="row"><span class="row-main"><span class="row-title" style="font-weight:500">Weight unit</span></span>
        <div class="seg" role="radiogroup" aria-label="Weight unit">
          ${['kg', 'lb'].map((u) => `<label><input type="radio" name="unit" value="${u}" ${unit() === u ? 'checked' : ''}><span>${u}</span></label>`).join('')}
        </div></div>
      <label class="row field-row"><span class="row-main"><span class="row-title" style="font-weight:500">Currency</span></span>
        <select name="currency" class="inline-select">${[...new Set([currency(), ...CURRENCIES])].map((c) => `<option ${c === currency() ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
    </div>
    ${install}
    <div class="section-head"><h2>Your data</h2></div>
    <div class="list">
      <button class="row" data-action="export">${icon('download')}<span class="row-main"><span class="row-title" style="font-weight:500">Export backup</span><span class="row-sub">${state.settings.lastBackup ? `Last backup ${fmtDate(state.settings.lastBackup)}` : 'Not backed up yet — save a copy as a file'}</span></span></button>
      <button class="row" data-action="import">${icon('upload')}<span class="row-main"><span class="row-title" style="font-weight:500">Restore from backup</span><span class="row-sub">Replace current data with a backup file${inFamily() ? ' (for everyone)' : ''}</span></span></button>
      <button class="row danger-text" data-action="wipe">${icon('trash')}<span class="row-main"><span class="row-title" style="font-weight:500">Delete all data</span></span></button>
    </div>
    <p class="footnote">${icon('lock', 'tiny')}
      ${plural(state.pets.length, 'pet')} · ${plural(state.records.length, 'record')} · ${state.files.length} photos & files · ${inFamily() ? 'shared only with your family' : 'stored only on this device'}<br>MaPets ${APP_VERSION}</p>`;
}

const settingRow = (ic, title, sub, attrs = '', cls = '') => `<${attrs ? 'button' : 'div'} class="row ${cls}" ${attrs}>${icon(ic)}
  <span class="row-main"><span class="row-title" style="font-weight:500">${title}</span>${sub ? `<span class="row-sub wrap">${sub}</span>` : ''}</span></${attrs ? 'button' : 'div'}>`;

const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

function notifySection() {
  if (!Sync.available) return '';
  const s = Sync.status;
  let body;
  if (!pushSupported()) {
    body = settingRow('bell', 'Notifications', isIOS && !isStandalone()
      ? 'Add MaPets to your Home Screen first (Share → Add to Home Screen), then open it from there to turn on notifications.'
      : isIOS ? 'Needs iOS 16.4 or newer. Update your iPhone in Settings → General → Software Update.'
        : 'This browser can’t show notifications. Try Chrome or Safari.');
  } else if (!s?.ready) {
    body = settingRow('bell', 'Notifications', 'Connecting…');
  } else if (!s.familyId) {
    body = settingRow('bell', 'Notifications', 'Reminders are sent through Family sync. Create a family below first — you can be the only member.');
  } else if (Notification.permission === 'denied') {
    body = settingRow('bell', 'Notifications are blocked', isIOS
      ? 'Open iPhone Settings → Notifications → MaPets and allow notifications, then come back.'
      : 'Allow notifications for this site in your browser settings, then come back.');
  } else {
    body = `<label class="row switch-row" style="padding-left:16px">${icon('bell')}<span class="row-main"><span class="row-title" style="font-weight:500">Due-date reminders</span>
        <span class="row-sub wrap">${s.pushOn ? 'On · when something is due, the day before, and if it’s overdue' : 'Get a notification when a vaccine, medication or visit is due'}</span></span>
        <input type="checkbox" data-action="toggle-push" ${s.pushOn ? 'checked' : ''}><i></i></label>
      <label class="row field-row"><span class="row-main"><span class="row-title" style="font-weight:500">Reminder time</span>
        <span class="row-sub">Every day at ${esc(fmtTime(notifyTime()))}</span></span>
        <input type="time" name="notifyTime" class="inline-select" value="${esc(notifyTime())}" step="300"></label>`;
  }
  return `<div class="section-head"><h2>Notifications</h2></div><div class="list">${body}</div>`;
}

function syncSection() {
  if (!Sync.available) return '';
  const s = Sync.status;
  let body;
  if (!s?.ready) body = settingRow('cloud', 'Family sync', 'Connecting…');
  else if (!s.familyId) {
    body = settingRow('users', 'Share with your partner', 'Use the same pets and records on both phones. Changes show up on both in seconds.')
      + settingRow('plus', 'Create a family', 'Get a code to invite your partner', 'data-action="create-family"')
      + settingRow('key', 'Join with a code', 'Your partner already created a family', 'data-action="join-family"');
  } else {
    const online = s.online && !s.error;
    body = `<div class="row"><span class="row-main"><span class="row-sub">Family code</span><span class="code">${formatCode(s.familyId)}</span></span>
        <button class="btn small" data-action="share-code">${icon('share')} Invite</button></div>`
      + settingRow('cloud', online ? 'Synced' : 'Offline', online
        ? `${plural(Math.max(s.members, 1), 'device')} connected · changes sync automatically`
        : 'Your changes are saved and will sync when you’re back online')
      + settingRow('logout', 'Leave family', '', 'data-action="leave-family"', 'danger-text');
  }
  const err = s?.error && s.familyId ? `<p class="help" style="margin:8px 16px 0">${esc(s.error)}</p>` : '';
  return `<div class="section-head"><h2>Family sync</h2></div><div class="list">${body}</div>${err}`;
}

/* =========================================================
   Sheets (forms)
   ========================================================= */
const sheet = $('#sheet');

function openSheet({ title, body, submitLabel = 'Save', onSubmit, onMount, onCancel }) {
  sheet.innerHTML = `<form class="sheet-form" novalidate>
    <div class="sheet-head">
      <button type="button" class="link" data-close>Cancel</button>
      <h2>${esc(title)}</h2>
      <button type="submit" class="link strong">${submitLabel}</button>
    </div>
    <div class="sheet-body">${body}</div>
  </form>`;
  const form = $('form', sheet);
  sheet.onCancel = onCancel;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const ok = await onSubmit(new FormData(form), form);
    if (ok !== false) { sheet.onCancel = null; closeSheet(); }
  });
  $('[data-close]', sheet).addEventListener('click', () => closeSheet());
  onMount?.(form);
  sheet.showModal();
  $('.sheet-body', sheet).scrollTop = 0;
}

function closeSheet() {
  if (!sheet.open || sheet.classList.contains('closing')) return;
  sheet.onCancel?.();
  sheet.onCancel = null;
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
const select = (label, name, options, value, { show } = {}) =>
  `<label class="field select" ${show ? `data-show="${show}"` : ''}><span>${label}</span><select name="${name}">
    ${options.map((o) => { const [v, l] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}" ${v === value ? 'selected' : ''}>${esc(l)}</option>`; }).join('')}</select></label>`;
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
      <p class="group-label">Feeding</p>
      <div class="group">
        ${field('Food', 'food', p.food, { placeholder: 'e.g. Royal Canin Adult, chicken' })}
        ${field('Amount per day', 'foodAmount', p.foodAmount, { placeholder: 'e.g. 2 cups (250 g)' })}
        ${field('Feeding times', 'feedTimes', p.feedTimes, { placeholder: 'e.g. 8am and 7pm' })}
      </div>
      <p class="group-label">Health & vet</p>
      <div class="group">
        ${field('Microchip ID', 'microchip', p.microchip, { placeholder: 'Optional', autocomplete: 'off' })}
        ${field('Allergies & conditions', 'allergies', p.allergies, { placeholder: 'Optional' })}
        ${field('Vet clinic', 'vetName', p.vetName, { placeholder: 'Optional' })}
        ${field('Vet phone', 'vetPhone', p.vetPhone, { type: 'tel', placeholder: 'Optional' })}
      </div>
      <div class="group">${area('Notes', 'notes', p.notes, 'Habits, insurance, anything worth remembering')}</div>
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
        try { photo = await resizeImage(file, 600, 0.8); paint(); }
        catch { toast('Could not read that image'); }
        input.value = '';
      });
      $('[data-delete]', form)?.addEventListener('click', async () => {
        if (!confirm(`Delete ${p.name} and all of their records and photos? This can't be undone.`)) return;
        state.pets = state.pets.filter((x) => x.id !== p.id);
        state.records = state.records.filter((r) => r.petId !== p.id);
        state.files = state.files.filter((f) => f.petId !== p.id);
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
        food: s('food'), foodAmount: s('foodAmount'), feedTimes: s('feedTimes'),
      };
      let pet = p;
      if (isNew) { pet = { id: uid(), ...stamp(true), ...data }; state.pets.push(pet); }
      else Object.assign(pet, data, stamp(false));

      const wv = parseFloat(s('weight'));
      if (wv > 0) {
        const cur = latestWeight(pet.id);
        if (cur == null || Math.abs(round1(toUnit(cur)) - wv) >= 0.05) {
          state.records.push({ id: uid(), petId: pet.id, type: 'weight', date: todayISO(), title: 'Weight', value: fromUnit(wv), ...stamp(true) });
        }
      }
      await persist();
      if (isNew) location.hash = `#/pet/${pet.id}`; else render();
      toast(isNew ? `${name} added` : 'Saved');
    },
  });
}

function attachmentsHtml(list) {
  return list.map((f) => `<div class="att" data-file="${f.id}">
      ${f.mime === 'application/pdf'
        ? `<button type="button" class="att-pdf" data-open-file="${f.id}">${icon('file')}<span>${esc(f.name || 'PDF')}</span></button>`
        : `<button type="button" class="att-img" data-open-file="${f.id}"><img src="${f.data}" alt=""></button>`}
      <button type="button" class="att-x" data-remove-file="${f.id}" aria-label="Remove">${icon('close')}</button>
    </div>`).join('');
}

function recordForm({ petId, record, type }) {
  const isNew = !record;
  const r = record || { id: uid(), type: type || (recFilter !== 'all' ? recFilter : 'vaccine'), date: todayISO() };
  const pickPet = isNew && !petId && state.pets.length > 1;
  const pet = getPet(petId || r.petId) || state.pets[0];
  // Attachments are only committed on Save.
  let atts = recordFiles(r.id).map((f) => ({ ...f }));
  const original = new Set(atts.map((f) => f.id));

  const meta = !isNew && (r.createdBy || r.updatedBy)
    ? `Added${r.createdBy ? ` by ${esc(r.createdBy)}` : ''}${r.createdAt ? ` · ${esc(fmtDate(toISO(new Date(r.createdAt))))}` : ''}${r.updatedBy && r.updatedBy !== r.createdBy ? `<br>Last edited by ${esc(r.updatedBy)}` : ''}`
    : '';

  openSheet({
    title: isNew ? 'New record' : typeOf(r).label,
    submitLabel: isNew ? 'Add' : 'Save',
    body: `
      ${pickPet ? `<div class="group">${select('Pet', 'petId', state.pets.map((x) => [x.id, x.name]), pet.id)}</div>` : ''}
      <div class="type-grid" role="radiogroup" aria-label="Record type">
        ${Object.entries(TYPES).map(([k, t]) => `<label class="type-opt"><input type="radio" name="type" value="${k}" ${k === r.type ? 'checked' : ''}><span>${icon(t.icon)}${t.label}</span></label>`).join('')}
      </div>
      <div class="group">
        ${field('Title', 'title', r.type === 'weight' ? '' : r.title, { show: 'text', autocomplete: 'off' })}
        ${field(`Weight (${unit()})`, 'value', r.value ? round1(toUnit(r.value)) : '', { show: 'weight', type: 'number', step: '0.1', min: '0', inputmode: 'decimal', placeholder: '0.0' })}
        ${field('Date', 'date', r.date, { type: 'date' })}
        ${field(`Cost (${currencySymbol()})`, 'cost', hasCost(r) ? r.cost : '', { show: 'text', type: 'number', step: '0.01', min: '0', inputmode: 'decimal', placeholder: 'Optional' })}
      </div>
      <div class="group" data-show="text">
        ${field('Next due', 'dueDate', r.dueDate, { type: 'date' })}
        ${select('Repeats', 'repeat', Object.entries(REPEATS), r.repeat || '')}
      </div>
      <p class="help" data-show="text">With a due date it shows in Upcoming. If it repeats, the next date is set for you when you mark it done.</p>
      <div class="group" data-show="text">
        <div class="field"><span>Attachments</span>
          <div class="atts">${attachmentsHtml(atts)}
            <button type="button" class="att-add" data-add-file>${icon('clip')}<span>Add photo or PDF</span></button>
          </div>
          <input type="file" accept="image/*,application/pdf" multiple hidden>
        </div>
      </div>
      <div class="group">${area('Notes', 'notes', r.notes, 'Clinic, dosage, batch number…')}</div>
      ${!isNew && r.dueDate ? `<button type="button" class="btn block" data-done>${icon('check')} Mark as done today</button>` : ''}
      ${isNew ? '' : `<button type="button" class="btn danger block" data-delete>${icon('trash')} Delete record</button>`}
      <p class="footnote" style="margin-top:0">${pickPet ? '' : esc(pet?.name || '')}${meta ? `<br>${meta}` : ''}</p>`,

    onMount(form) {
      const sync = () => {
        const t = form.elements.type.value;
        const isWeight = t === 'weight';
        form.querySelectorAll('[data-show]').forEach((el) => { el.hidden = el.dataset.show !== (isWeight ? 'weight' : 'text'); });
        form.elements.title.placeholder = TYPES[t].placeholder || '';
      };
      form.addEventListener('change', (e) => { if (e.target.name === 'type') sync(); });
      sync();

      // Attachments
      const box = $('.atts', form);
      const fileInput = $('input[type=file]', form);
      const paint = () => {
        box.querySelectorAll('.att').forEach((el) => el.remove());
        box.insertAdjacentHTML('afterbegin', attachmentsHtml(atts));
      };
      $('[data-add-file]', form).addEventListener('click', () => fileInput.click());
      fileInput.addEventListener('change', async () => {
        const files = [...fileInput.files];
        fileInput.value = '';
        for (const file of files) {
          try { atts.push({ id: uid(), recordId: r.id, kind: 'doc', ...(await readAttachment(file)) }); }
          catch (e) { toast(e.message || 'Could not add that file'); }
        }
        paint();
      });
      box.addEventListener('click', (e) => {
        const rm = e.target.closest('[data-remove-file]');
        if (rm) { atts = atts.filter((f) => f.id !== rm.dataset.removeFile); paint(); return; }
        const open = e.target.closest('[data-open-file]');
        if (open) openFileViewer(atts.find((f) => f.id === open.dataset.openFile), { readOnly: true });
      });

      $('[data-done]', form)?.addEventListener('click', async () => {
        const today = todayISO();
        const next = r.repeat ? addInterval(today, r.repeat) : '';
        state.records.push({
          id: uid(), petId: r.petId, type: r.type, title: r.title, date: today, notes: '',
          dueDate: next, repeat: r.repeat || '', ...stamp(true),
        });
        Object.assign(r, { dueDate: '', repeat: '' }, stamp(false));
        await persist();
        closeSheet(); render();
        toast(next ? `Done. Next one due ${fmtDate(next)}` : 'Logged for today');
      });
      $('[data-delete]', form)?.addEventListener('click', async () => {
        if (!confirm('Delete this record?')) return;
        state.records = state.records.filter((x) => x.id !== r.id);
        state.files = state.files.filter((f) => f.recordId !== r.id);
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
        Object.assign(data, { title: 'Weight', value: fromUnit(v), dueDate: '', repeat: '', cost: undefined });
        atts = [];
      } else {
        const cost = parseFloat(s('cost'));
        const repeat = s('repeat');
        let dueDate = s('dueDate');
        if (repeat && !dueDate) dueDate = addInterval(date, repeat);
        Object.assign(data, { title: s('title') || TYPES[type].label, dueDate, repeat, value: undefined, cost: cost > 0 ? Math.round(cost * 100) / 100 : undefined });
      }
      const owner = pickPet ? getPet(s('petId')) : pet;
      if (isNew) state.records.push({ id: r.id, petId: owner.id, ...stamp(true), ...data });
      else Object.assign(r, data, stamp(false));

      const keep = new Set(atts.map((f) => f.id));
      state.files = state.files.filter((f) => f.recordId !== r.id || keep.has(f.id));
      for (const f of atts) if (!original.has(f.id)) state.files.push({ ...f, petId: owner.id || r.petId, ...stamp(true) });

      await persist();
      render();
      toast(isNew ? 'Record added' : 'Saved');
    },
  });
}

function nameForm({ title = 'Your name', note = '', submitLabel = 'Save', onDone } = {}) {
  openSheet({
    title,
    submitLabel,
    body: `<p class="help" style="margin:0 4px">${note || 'Your name is shown on records you add, so your family knows who added what.'}</p>
      <div class="group">${field('Name', 'name', me(), { placeholder: 'e.g. Haizad', autocomplete: 'given-name', required: true })}</div>`,
    onMount(form) { setTimeout(() => form.elements.name.focus({ preventScroll: true }), 320); },
    async onSubmit(fd, form) {
      const name = String(fd.get('name') || '').trim();
      if (!name) return invalid(form, 'name');
      state.settings.name = name;
      await persist();
      render();
      onDone?.();
    },
  });
}

/* =========================================================
   Images & files
   ========================================================= */
function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not read that image'));
    img.src = src;
  });
}

async function resizeImage(source, max = 600, quality = 0.8) {
  const url = typeof source === 'string' ? source : URL.createObjectURL(source);
  try {
    const img = await loadImage(url);
    const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * scale);
    c.height = Math.round(img.naturalHeight * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', quality);
  } finally {
    if (typeof source !== 'string') URL.revokeObjectURL(url);
  }
}

const readAsDataURL = (file) => new Promise((resolve, reject) => {
  const fr = new FileReader();
  fr.onload = () => resolve(fr.result);
  fr.onerror = () => reject(fr.error);
  fr.readAsDataURL(file);
});

// Documents are kept sharp enough to read; everything stays well under the cloud's 1 MB per item.
async function readAttachment(file) {
  if (file.type === 'application/pdf') {
    if (file.size > 600 * 1024) throw new Error('That PDF is too big (max 600 KB). Take a photo of it instead.');
    return { mime: 'application/pdf', name: file.name, data: await readAsDataURL(file) };
  }
  if (!file.type.startsWith('image/')) throw new Error('Only photos and PDFs can be attached');
  return { mime: 'image/jpeg', name: file.name, data: await resizeImage(file, 1600, 0.72) };
}

function pickFiles(accept, multiple = true) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.onchange = () => resolve([...input.files]);
    input.click();
  });
}

async function addPhotos(petId) {
  const files = await pickFiles('image/*');
  if (!files.length) return;
  toast(files.length > 1 ? `Adding ${files.length} photos…` : 'Adding photo…');
  let added = 0;
  for (const file of files) {
    try {
      const data = await resizeImage(file, 1280, 0.78);
      state.files.push({ id: uid(), petId, kind: 'photo', mime: 'image/jpeg', data, ...stamp(true) });
      added++;
    } catch { /* skip unreadable */ }
  }
  const pet = getPet(petId);
  if (pet && !pet.photo && added) pet.photo = await resizeImage(state.files.at(-1).data, 600, 0.8);
  await persist();
  render();
  toast(added ? `${plural(added, 'photo')} added` : 'Could not read those photos');
}

const viewer = $('#viewer');
function openFileViewer(f, { readOnly = false } = {}) {
  if (!f) return;
  if (f.mime === 'application/pdf') { openPdf(f); return; }
  const isPhoto = f.kind === 'photo' && !readOnly;
  const by = f.createdBy && inFamily() ? ` · by ${esc(f.createdBy)}` : '';
  viewer.innerHTML = `
    <div class="viewer-top">
      <button class="icon-btn ghost" data-vclose aria-label="Close">${icon('close')}</button>
      <span>${f.createdAt ? esc(fmtDate(toISO(new Date(f.createdAt)))) : ''}${by}</span>
      <button class="icon-btn ghost" data-vshare aria-label="Share">${icon('share')}</button>
    </div>
    <img src="${f.data}" alt="">
    ${isPhoto ? `<div class="viewer-bottom">
      <button class="btn small secondary" data-vprofile>Set as profile photo</button>
      <button class="btn small danger" data-vdelete>${icon('trash')} Delete</button></div>` : ''}`;
  $('[data-vclose]', viewer).onclick = () => viewer.close();
  $('[data-vshare]', viewer).onclick = () => shareFile(f);
  if (isPhoto) {
    $('[data-vprofile]', viewer).onclick = async () => {
      const pet = getPet(f.petId);
      pet.photo = await resizeImage(f.data, 600, 0.8);
      Object.assign(pet, stamp(false));
      await persist(); viewer.close(); render(); toast('Profile photo updated');
    };
    $('[data-vdelete]', viewer).onclick = async () => {
      if (!confirm('Delete this photo?')) return;
      state.files = state.files.filter((x) => x.id !== f.id);
      await persist(); viewer.close(); render(); toast('Photo deleted');
    };
  }
  viewer.showModal();
}
viewer.addEventListener('click', (e) => { if (e.target === viewer || e.target.tagName === 'IMG') viewer.close(); });

function dataURLtoBlob(dataURL) {
  const [head, b64] = dataURL.split(',');
  const mime = head.match(/:(.*?);/)[1];
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

function openPdf(f) {
  const url = URL.createObjectURL(dataURLtoBlob(f.data));
  const a = document.createElement('a');
  a.href = url; a.target = '_blank'; a.rel = 'noopener';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

async function shareFile(f) {
  const ext = f.mime === 'application/pdf' ? 'pdf' : 'jpg';
  const file = new File([dataURLtoBlob(f.data)], f.name && f.name.includes('.') ? f.name : `mapets-${f.id.slice(0, 6)}.${ext}`, { type: f.mime });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = file.name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/* =========================================================
   Notifications
   ========================================================= */
function b64ToBytes(b64) {
  const s = atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

async function enablePush(toggle) {
  // Ask straight away: browsers only allow it right after a tap.
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') {
    toggle.checked = false;
    render();
    toast('Notifications weren’t allowed');
    return;
  }
  try {
    toggle.disabled = true;
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(VAPID_PUBLIC_KEY) });
    await Sync.api.setPush(sub.toJSON(), Intl.DateTimeFormat().resolvedOptions().timeZone, me(), notifyTime());
    reg.showNotification('Notifications are on', {
      body: `MaPets will remind you around ${fmtTime(notifyTime())} when something is due.`,
      icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', tag: 'mapets-welcome',
    }).catch(() => {});
    toast('Notifications are on');
  } catch (e) {
    console.error(e);
    toggle.checked = false;
    toast(e.message || 'Could not turn on notifications');
  } finally {
    toggle.disabled = false;
  }
}

async function disablePush(toggle) {
  try {
    toggle.disabled = true;
    await Sync.api.removePush();
    const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
    await sub?.unsubscribe();
    toast('Notifications are off');
  } catch (e) {
    toggle.checked = true;
    toast(e.message || 'Could not turn off notifications');
  } finally {
    toggle.disabled = false;
  }
}

/* =========================================================
   Family actions
   ========================================================= */
// Everything added before sharing was added by this person.
function claimUnsigned() {
  for (const list of [state.pets, state.records, state.files]) for (const x of list) if (!x.createdBy) x.createdBy = me();
}

async function createFamily(btn) {
  if (!me()) { nameForm({ title: 'Your name', note: 'Before you create a family: what should your partner see as your name?', submitLabel: 'Next', onDone: () => createFamily(btn) }); return; }
  btn.disabled = true;
  toast('Creating your family…');
  claimUnsigned();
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
  openSheet({
    title: 'Join a family',
    submitLabel: 'Join',
    body: `
      <p class="help" style="margin:0 4px">Ask your partner for the code in their MaPets → Settings → Family sync.</p>
      <div class="group">
        ${field('Family code', 'code', prefill ? formatCode(prefill) : '', { placeholder: 'XXXXX-XXXXX', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', autocorrect: 'off', style: 'letter-spacing:.08em;font-weight:600' })}
        ${field('Your name', 'name', me(), { placeholder: 'e.g. Aisyah', autocomplete: 'given-name' })}
      </div>
      ${n ? `<label class="group switch-row"><span>Also add the ${plural(n, 'pet')} already on this phone</span><input type="checkbox" name="keep" checked><i></i></label>` : ''}
      <p class="form-error" role="alert"></p>
      ${isIOS && !isStandalone() ? '<p class="help" style="margin:0 4px">Tip: add MaPets to your Home Screen first, then join from the home-screen app.</p>' : ''}`,
    onMount(form) { if (!prefill) setTimeout(() => form.elements.code.focus({ preventScroll: true }), 320); },
    async onSubmit(fd, form) {
      const btn = $('[type=submit]', form);
      const errEl = $('.form-error', form);
      errEl.textContent = '';
      const name = String(fd.get('name') || '').trim();
      if (name) state.settings.name = name;
      btn.disabled = true; btn.textContent = 'Joining…';
      if (fd.get('keep') && me()) claimUnsigned();
      try {
        await Sync.api.joinFamily(String(fd.get('code') || ''), state, !!fd.get('keep'));
        await DB.set('state', state);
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
  if (!confirm('Leave this family? Your pets stay on this phone, but changes will no longer sync and reminders stop. You can rejoin with the code.')) return;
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
  const json = JSON.stringify({ app: 'mapets', version: 2, exportedAt: new Date().toISOString(), ...state });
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
      state = { ...defaults(), pets: data.pets, records: data.records, files: data.files || [], settings: { ...defaults().settings, ...data.settings, name: me() } };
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
  toastTimer = setTimeout(() => t.classList.remove('show'), 2400);
}

let deferredInstall = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstall = e;
  if (route()[0] === 'settings') render();
});

document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-action]');
  if (!el || el.dataset.action === 'toggle-push') return;
  const { action, id } = el.dataset;
  switch (action) {
    case 'add-pet': petForm(); break;
    case 'edit-pet': petForm(getPet(id)); break;
    case 'add-record': recordForm({ petId: el.dataset.pet }); break;
    case 'add-expense': recordForm({ petId: route()[0] === 'pet' ? route()[1] : null, type: 'supplies' }); break;
    case 'edit-record': { const r = getRecord(id); if (r) recordForm({ record: r }); break; }
    case 'filter': recFilter = el.dataset.type; render(); break;
    case 'period': expensePeriod = el.dataset.period; render(); break;
    case 'add-photos': addPhotos(el.dataset.pet); break;
    case 'view-file': openFileViewer(getFile(id)); break;
    case 'share-summary': shareSummary(getPet(id)); break;
    case 'print-summary': window.print(); break;
    case 'edit-name': nameForm(); break;
    case 'hide-banner': state.settings.hideNotifyBanner = true; await persist(); render(); break;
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
        ? 'Delete all pets, records and photos for everyone in your family? This can\'t be undone.'
        : 'Delete all pets, records and photos from this device? This can\'t be undone.')) return;
      state = { ...defaults(), settings: state.settings };
      await persist();
      render();
      toast('All data deleted');
      break;
  }
});

view.addEventListener('change', async (e) => {
  const t = e.target;
  if (t.name === 'notifyTime') {
    if (!/^\d{2}:\d{2}$/.test(t.value)) return;
    state.settings.notifyTime = t.value;
    await DB.set('state', state);
    if (Sync.status?.pushOn) {
      try { await Sync.api.setPushTime(t.value); toast(`Reminders will come at ${fmtTime(t.value)}`); }
      catch (err) { toast(err.message || 'Could not change the time'); }
    }
    render();
  } else if (t.name === 'unit' || t.name === 'currency') {
    state.settings[t.name] = t.value;
    await persist();
    render();
  } else if (t.dataset.action === 'toggle-push') {
    if (t.checked) enablePush(t); else disablePush(t);
  }
});

view.addEventListener('input', (e) => {
  if (e.target.id === 'search-input') { searchQuery = e.target.value; renderSearchResults(); }
});

/* =========================================================
   Boot
   ========================================================= */
document.querySelectorAll('[data-icon]').forEach((el) => { el.outerHTML = icon(el.dataset.icon); });
window.addEventListener('hashchange', render);

const params = new URLSearchParams(location.search);
if (params.get('join')) {
  Sync.pendingJoin = params.get('join').toUpperCase().replace(/[^A-Z0-9]/g, '');
  history.replaceState(null, '', location.pathname + location.hash);
}

load().then(() => { render(); startSync(); });

// Refresh relative dates ("in 3 days") when the app comes back after midnight.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !sheet.open && route()[0] !== 'search') render();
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
