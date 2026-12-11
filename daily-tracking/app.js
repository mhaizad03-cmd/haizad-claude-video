'use strict';

const CUSTOMERS = ['C', 'D', 'New', 'MNP', 'TR', 'PC', 'DS', 'PMJ', 'CD One Pro', 'CD One Ultra'];
const PLANS = ['60SE', '80', '100', 'Supp', 'New', 'FWA', 'Convergence', 'Fibre'];
const CD = ['C', 'D']; // customer C / D always come first on a sale
// Only sales with one of these customer types count toward the sales totals.
const COUNTED = ['New', 'MNP', 'TR'];
// Case progress; cases saved before this existed count as In progress.
const PROGRESS = ['In progress', 'Resolved', 'Rejected'];
const progressOf = (c) => (PROGRESS.includes(c.progress) ? c.progress : 'In progress');
const progressClass = (p) => ' progress-' + p.toLowerCase().replace(/\s+/g, '-');
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const $ = (s, root = document) => root.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Customer/plan hold several choices (older sales saved a single one as text).
// C and D used to be plans; sales saved that way show them as customers.
const raw = (s, key) => (Array.isArray(s[key]) ? s[key] : s[key] ? [s[key]] : []);
const cdFirst = (list) => [...list.filter((v) => CD.includes(v)), ...list.filter((v) => !CD.includes(v))];
const vals = (s, key) => {
  if (key === 'plan') return raw(s, 'plan').filter((v) => !CD.includes(v));
  if (key === 'customer') {
    const c = raw(s, 'customer');
    return cdFirst([...raw(s, 'plan').filter((v) => CD.includes(v) && !c.includes(v)), ...c]);
  }
  return raw(s, key);
};
const has = (s, key, v) => vals(s, key).includes(v);
const counted = (s) => vals(s, 'customer').some((v) => COUNTED.includes(v));
const countSales = (list) => list.filter(counted).length;
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
// Customer C shows blue and customer D yellow.
const planClass = (p) => (p === 'C' ? ' plan-c' : p === 'D' ? ' plan-d' : '');

// Local calendar date as YYYY-MM-DD (not UTC, so late-night records land on the right day).
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseYmd = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = parseYmd(s); d.setDate(d.getDate() + n); return ymd(d); };
const fmtDate = (s) => parseYmd(s).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const fmtTime = (iso) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

/* ---------- IndexedDB: 'sales' and 'cases', both indexed by date ---------- */

const db = (() => {
  let p;
  const open = () => p ||= new Promise((resolve, reject) => {
    const req = indexedDB.open('daily-tracking', 2);
    req.onupgradeneeded = () => {
      const d = req.result;
      for (const name of ['sales', 'cases']) {
        if (!d.objectStoreNames.contains(name)) d.createObjectStore(name, { keyPath: 'id' }).createIndex('date', 'date');
      }
    };
    // An older copy of the app still open would block an upgrade; ask it to let go.
    req.onblocked = () => toast('Close other open copies of Daily Tracking to finish updating.');
    req.onsuccess = () => {
      req.result.onversionchange = () => { req.result.close(); location.reload(); };
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
  });
  const run = async (store, mode, fn) => {
    const d = await open();
    return new Promise((resolve, reject) => {
      const tx = d.transaction(store, mode);
      const r = fn(tx.objectStore(store));
      tx.oncomplete = () => resolve(r?.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  };
  return {
    byDate: (store, date) => run(store, 'readonly', (s) => s.index('date').getAll(date)),
    range: (store, from, to) => run(store, 'readonly', (s) => s.index('date').getAll(IDBKeyRange.bound(from, to))),
    all: (store) => run(store, 'readonly', (s) => s.getAll()),
    get: (store, id) => run(store, 'readonly', (s) => s.get(id)),
    put: (store, rec) => run(store, 'readwrite', (s) => s.put(rec)),
    del: (store, id) => run(store, 'readwrite', (s) => s.delete(id)),
  };
})();

/* ---------- Settings kept on the device ---------- */

const load = (key, ok, fallback) => {
  try { const v = JSON.parse(localStorage.getItem(key)); if (ok(v)) return v; } catch {}
  return structuredClone(fallback);
};

// Which customer types / plans appear in the sales summary (the Add sale form always shows them all).
const SHOW_KEY = 'daily-tracking:summary-show';
let show = load(SHOW_KEY, (s) => s && Array.isArray(s.customer) && Array.isArray(s.plan), {
  customer: ['New', 'MNP', 'TR', 'PC'],
  plan: ['80', '100', 'New', 'FWA', 'Convergence', 'Fibre'],
});

// Submission types for cases; the user can add their own.
const TYPES_KEY = 'daily-tracking:case-types';
let caseTypes = load(TYPES_KEY, (t) => Array.isArray(t) && t.length, ['Request', 'Complain']);
const saveTypes = () => { localStorage.setItem(TYPES_KEY, JSON.stringify(caseTypes)); syncSettings(); };
const syncSettings = () => cloud?.saveSettings({ caseTypes, show });

const state = {
  tab: ['sales', 'cases', 'report'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'sales',
  date: ymd(),
  year: new Date().getFullYear(),
  filter: null, // { kind: 'customer'|'plan'|'type', value }
  urls: [],     // object URLs to revoke on re-render
};

const toast = (msg) => {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('show'), 2200);
};

const tel = (n) => `<a href="tel:${esc(n.replace(/[^\d+]/g, ''))}">${esc(n)}</a>`;
const thumbs = (photos) => (photos || []).map((p) => {
  const u = URL.createObjectURL(p.blob);
  state.urls.push(u);
  return `<button class="thumb" data-view="${u}"><img src="${u}" alt="Attachment"></button>`;
}).join('');
const countBtn = (kind, o, n) => {
  const on = state.filter?.kind === kind && state.filter.value === o;
  return `<button class="count${n ? '' : ' zero'}${on ? ' on' : ''}" data-kind="${kind}" data-value="${esc(o)}">${esc(o)} <b>${n}</b></button>`;
};

/* ---------- Rendering ---------- */

async function render() {
  state.urls.forEach(URL.revokeObjectURL);
  state.urls = [];

  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.dataset.tab === state.tab));
  const report = state.tab === 'report';
  $('#datebar').hidden = report;
  $('#day-view').hidden = report;
  $('#report-view').hidden = !report;
  $('#add-btn').hidden = report;
  $('#add-label').textContent = state.tab === 'cases' ? 'Add case' : 'Add sale';
  renderCloud();

  if (report) return renderReport();

  const today = ymd();
  $('#date-input').value = state.date;
  $('#date-label').textContent = fmtDate(state.date);
  const diff = Math.round((parseYmd(state.date) - parseYmd(today)) / 864e5);
  $('#date-sub').textContent = diff === 0 ? 'Today' : diff === -1 ? 'Yesterday' : diff === 1 ? 'Tomorrow' : 'Tap to pick a date';
  $('#today-btn').hidden = diff === 0;

  return state.tab === 'cases' ? renderCases() : renderSales();
}

async function renderSales() {
  const sales = (await db.byDate('sales', state.date)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const n = countSales(sales);
  $('#total').textContent = n;
  $('#total-word').innerHTML = `${n === 1 ? 'sale' : 'sales'} <small class="total-note">(${COUNTED.join(', ')})</small>`;
  $('#sales-breakdown').hidden = false;
  $('#case-breakdown').hidden = true;

  if (state.filter && !show[state.filter.kind]?.includes(state.filter.value)) state.filter = null;
  const row = (kind, options) => options.filter((o) => show[kind].includes(o))
    .map((o) => countBtn(kind, o, sales.filter((s) => has(s, kind, o)).length)).join('');
  $('#cust-counts').innerHTML = row('customer', CUSTOMERS);
  $('#plan-counts').innerHTML = row('plan', PLANS);
  $('#cust-counts').previousElementSibling.hidden = !show.customer.length;
  $('#plan-counts').previousElementSibling.hidden = !show.plan.length;

  const shown = state.filter ? sales.filter((s) => has(s, state.filter.kind, state.filter.value)) : sales;
  renderFilterNote(shown.length);

  const list = $('#list');
  if (!shown.length) {
    list.innerHTML = `<div class="empty">${sales.length ? 'No sales match this filter.' : 'No sales recorded on this date.<br>Tap <b>Add sale</b> to record one.'}</div>`;
    return;
  }
  list.innerHTML = shown.map((s) => {
    const photos = thumbs(s.photos);
    return `<article class="card item" data-store="sales" data-id="${s.id}">
      <div class="item-top">${vals(s, 'customer').map((v) => `<span class="tag${planClass(v)}">${esc(v)}</span>`).join('')}${vals(s, 'plan').map((v) => `<span class="tag plan">${esc(v)}</span>`).join('')}<span class="time">${fmtTime(s.createdAt)}</span></div>
      ${s.number || s.altNumber ? `<div class="nums">${s.number ? `<span>${tel(s.number)}</span>` : ''}${s.altNumber ? `<span><small>Alt</small> ${tel(s.altNumber)}</span>` : ''}</div>` : ''}
      ${s.remarks ? `<div class="remarks">${esc(s.remarks)}</div>` : ''}
      ${photos ? `<div class="thumbs">${photos}</div>` : ''}
    </article>`;
  }).join('');
}

async function renderCases() {
  const cases = (await db.byDate('cases', state.date)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  $('#total').textContent = cases.length;
  $('#total-word').textContent = cases.length === 1 ? 'case' : 'cases';
  $('#sales-breakdown').hidden = true;
  $('#case-breakdown').hidden = false;

  // Types in use that were later removed from the list still get counted.
  const types = [...caseTypes, ...new Set(cases.map((c) => c.type).filter((t) => t && !caseTypes.includes(t)))];
  if (state.filter && !(state.filter.kind === 'type' && types.includes(state.filter.value))
    && !(state.filter.kind === 'progress' && PROGRESS.includes(state.filter.value))) state.filter = null;
  $('#type-counts').innerHTML = types.map((t) => countBtn('type', t, cases.filter((c) => c.type === t).length)).join('');
  $('#progress-counts').innerHTML = PROGRESS.map((p) => countBtn('progress', p, cases.filter((c) => progressOf(c) === p).length)
    .replace('class="count', `class="count${progressClass(p)}`)).join('');

  const match = (c) => (state.filter.kind === 'progress' ? progressOf(c) === state.filter.value : c.type === state.filter.value);
  const shown = state.filter ? cases.filter(match) : cases;
  renderFilterNote(shown.length);

  const list = $('#list');
  if (!shown.length) {
    list.innerHTML = `<div class="empty">${cases.length ? 'No cases match this filter.' : 'No cases recorded on this date.<br>Tap <b>Add case</b> to record one.'}</div>`;
    return;
  }
  list.innerHTML = shown.map((c) => {
    const photos = thumbs(c.photos);
    return `<article class="card item" data-store="cases" data-id="${c.id}">
      <div class="item-top"><span class="tag">${esc(c.type)}</span><span class="tag status${progressClass(progressOf(c))}">${esc(progressOf(c))}</span><span class="time">${fmtTime(c.createdAt)}</span></div>
      ${c.caseId ? `<div class="case-id"><small>Case ID</small>${esc(c.caseId)}</div>` : ''}
      ${c.phone ? `<div class="nums"><span>${tel(c.phone)}</span></div>` : ''}
      ${c.remarks ? `<div class="remarks">${esc(c.remarks)}</div>` : ''}
      ${photos ? `<div class="thumbs">${photos}</div>` : ''}
    </article>`;
  }).join('');
}

function renderFilterNote(n) {
  const note = $('#filter-note');
  note.hidden = !state.filter;
  if (state.filter) {
    const kind = state.filter.kind === 'type' ? 'type' : state.filter.kind;
    note.innerHTML = `<span>Showing ${n} with ${kind} <b>${esc(state.filter.value)}</b></span><button id="clear-filter">Show all</button>`;
  }
}

/* ---------- Monthly report ---------- */

const countsFor = (sales, key, options) => {
  const extra = [...new Set(sales.flatMap((s) => vals(s, key)))].filter((v) => !options.includes(v));
  return [...options, ...extra].map((o) => [o, sales.filter((s) => has(s, key, o)).length]).filter(([, n]) => n);
};
const caseCounts = (cases) => {
  const types = [...caseTypes, ...new Set(cases.map((c) => c.type).filter((t) => t && !caseTypes.includes(t)))];
  return types.map((t) => [t, cases.filter((c) => c.type === t).length]).filter(([, n]) => n);
};

async function yearData(year) {
  const sales = await db.range('sales', `${year}-01-01`, `${year}-12-31`);
  return MONTHS.map((name, i) => {
    const prefix = `${year}-${pad(i + 1)}-`;
    return { name, i, sales: sales.filter((s) => s.date.startsWith(prefix)) };
  });
}

async function renderReport() {
  const year = state.year;
  $('#year-label').textContent = year;
  const months = await yearData(year);
  const now = new Date();
  for (const m of months) m.total = countSales(m.sales);
  const totalSales = months.reduce((a, m) => a + m.total, 0);
  const best = months.reduce((b, m) => (m.total > (b?.total || 0) ? m : b), null);

  $('#year-total').innerHTML = `
    <div class="yt-row">
      <div><b>${totalSales}</b><span>${totalSales === 1 ? 'sale' : 'sales'} in ${year}</span></div>
    </div>
    ${best ? `<p class="hint">Best month: <b>${best.name}</b> with ${best.total} ${best.total === 1 ? 'sale' : 'sales'}</p>` : ''}
    <p class="hint">Totals count sales with customer ${COUNTED.join(', ')}.</p>`;

  const max = Math.max(1, ...months.map((m) => m.total));
  const chips = (rows, colour) => rows.map(([o, n]) => `<span class="count${colour ? planClass(o).replace(' plan-', ' count-') : ''}">${esc(o)} <b>${n}</b></span>`).join('');
  $('#months').innerHTML = months.map((m) => {
    const current = year === now.getFullYear() && m.i === now.getMonth();
    const future = year > now.getFullYear() || (year === now.getFullYear() && m.i > now.getMonth());
    const cust = countsFor(m.sales, 'customer', CUSTOMERS);
    const plan = countsFor(m.sales, 'plan', PLANS);
    const empty = !m.sales.length;
    return `<article class="card month${current ? ' current' : ''}${future ? ' future' : ''}" id="month-${m.i}">
      <div class="month-head">
        <h3>${m.name}${current ? ' <small>This month</small>' : ''}</h3>
        ${empty ? '' : `<button class="pill small" data-share-month="${m.i}">Share</button>`}
      </div>
      <div class="month-nums">
        <div><b>${m.total}</b> ${m.total === 1 ? 'sale' : 'sales'}</div>
      </div>
      <div class="bar"><i style="width:${(m.total / max) * 100}%"></i></div>
      ${cust.length ? `<div class="mrow"><span class="mlbl">Customer</span><div class="counts">${chips(cust, true)}</div></div>` : ''}
      ${plan.length ? `<div class="mrow"><span class="mlbl">Plan</span><div class="counts">${chips(plan)}</div></div>` : ''}
      ${empty ? `<p class="hint">${future ? 'Not started yet.' : 'Nothing recorded.'}</p>` : ''}
    </article>`;
  }).join('');
}

async function monthText(year, i) {
  const m = (await yearData(year))[i];
  const lines = [`Monthly report – ${m.name} ${year}`, `Sales (${COUNTED.join(', ')}): ${countSales(m.sales)}`, ''];
  const block = (title, rows) => { if (!rows.length) return; lines.push(title + ':'); rows.forEach(([o, n]) => lines.push(`• ${o}: ${n}`)); lines.push(''); };
  block('Customer', countsFor(m.sales, 'customer', CUSTOMERS));
  block('Plan', countsFor(m.sales, 'plan', PLANS));
  return lines.join('\n').trim();
}

/* ---------- Shared form helpers (photos) ---------- */

// Shrink photos so the phone's storage doesn't fill up: longest side 1600px, JPEG.
async function compress(file) {
  try {
    const url = URL.createObjectURL(file);
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    URL.revokeObjectURL(url);
    const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * scale);
    c.height = Math.round(img.naturalHeight * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.82));
    return blob && blob.size < file.size ? blob : file;
  } catch {
    return file;
  }
}

function photoPicker(input, box) {
  const api = {
    list: [], // [{ id, blob, url }]
    render() {
      box.innerHTML = api.list.map((p) =>
        `<div class="thumb"><img src="${p.url}" alt="Attachment" data-view="${p.url}"><button type="button" class="rm" data-rm="${p.id}" aria-label="Remove photo">✕</button></div>`).join('');
    },
    set(photos) {
      api.clear();
      api.list = (photos || []).map((p) => ({ ...p, url: URL.createObjectURL(p.blob) }));
      api.render();
    },
    clear() { api.list.forEach((p) => URL.revokeObjectURL(p.url)); api.list = []; api.render(); },
    value: () => api.list.map(({ id, blob }) => ({ id, blob })),
  };
  input.addEventListener('change', async (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    for (const f of files) {
      if (!f.type.startsWith('image/')) continue;
      const blob = await compress(f);
      api.list.push({ id: uid(), blob, url: URL.createObjectURL(blob) });
    }
    api.render();
  });
  box.addEventListener('click', (e) => {
    const rm = e.target.closest('[data-rm]');
    if (rm) {
      const i = api.list.findIndex((p) => p.id === rm.dataset.rm);
      if (i > -1) { URL.revokeObjectURL(api.list[i].url); api.list.splice(i, 1); api.render(); }
      return;
    }
    const v = e.target.closest('[data-view]');
    if (v) openViewer(v.dataset.view);
  });
  return api;
}

function showError(el, msg) {
  el.textContent = msg;
  el.hidden = false;
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

async function afterSave(date, msg) {
  state.date = date;
  state.filter = null;
  await render();
  toast(msg);
}

/* ---------- Sale form ---------- */

const form = $('#form');
const sheet = $('#sheet');
const salePhotos = photoPicker($('#photo-input'), $('#form-photos'));
let editing = null; // sale being edited, or null for new

const chipHtml = (name, options, type = 'checkbox') => options.map((o) =>
  `<label class="chip${name === 'customer' ? planClass(o) : ''}"><input type="${type}" name="${name}" value="${esc(o)}"><span>${esc(o)}</span></label>`).join('');
$('#cust-chips').innerHTML = chipHtml('customer', CUSTOMERS);
$('#plan-chips').innerHTML = chipHtml('plan', PLANS);

// Remember the order options are ticked in, so the sale shows them in that order.
const picked = { customer: [], plan: [] };
for (const box of [$('#cust-chips'), $('#plan-chips')]) {
  box.addEventListener('change', (e) => {
    const { name, value, checked } = e.target;
    if (!picked[name]) return;
    picked[name] = picked[name].filter((v) => v !== value);
    if (checked) picked[name].push(value);
  });
}

function openForm(rec = null) {
  editing = rec;
  form.reset();
  $('#form-error').hidden = true;
  $('#form-title').textContent = rec ? 'Edit sale' : 'New sale';
  picked.customer = [];
  picked.plan = [];
  $('#delete-btn').hidden = !rec;
  form.date.value = rec ? rec.date : ymd(); // new sales get today's date automatically
  if (rec) {
    for (const key of ['customer', 'plan']) {
      for (const v of vals(rec, key)) { const el = form.querySelector(`input[name=${key}][value="${CSS.escape(v)}"]`); if (el) el.checked = true; }
      picked[key] = vals(rec, key);
    }
    form.number.value = rec.number || '';
    form.altNumber.value = rec.altNumber || '';
    form.remarks.value = rec.remarks || '';
  }
  salePhotos.set(rec?.photos);
  sheet.showModal();
  $('.sheet-body', sheet).scrollTop = 0;
}

function closeForm() { sheet.close(); salePhotos.clear(); editing = null; }

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(form);
  const inOrder = (key) => { const on = fd.getAll(key); return [...picked[key].filter((v) => on.includes(v)), ...on.filter((v) => !picked[key].includes(v))]; };
  const customer = cdFirst(inOrder('customer'));
  const plan = inOrder('plan');
  const err = $('#form-error');
  if (!customer.length) {
    return showError(err, 'Please choose a customer type.');
  }
  const now = new Date().toISOString();
  const date = fd.get('date') || ymd();
  const rec = {
    id: editing?.id || uid(),
    date,
    createdAt: editing?.createdAt || now,
    updatedAt: now,
    customer,
    plan,
    number: fd.get('number').trim(),
    altNumber: fd.get('altNumber').trim(),
    remarks: fd.get('remarks').trim(),
    photos: salePhotos.value(),
  };
  try { await db.put('sales', rec); } catch (ex) { return showError(err, 'Could not save: ' + (ex?.message || ex)); }
  cloud?.saveRecord('sales', rec);
  const wasNew = !editing;
  closeForm();
  afterSave(date, wasNew ? 'Sale added' : 'Sale updated');
});

$('#delete-btn').addEventListener('click', async () => {
  if (!editing || !confirm('Delete this sale? This cannot be undone.')) return;
  await db.del('sales', editing.id);
  cloud?.deleteRecord(editing.id);
  closeForm();
  render();
  toast('Sale deleted');
});

/* ---------- Case form ---------- */

const caseForm = $('#case-form');
const caseSheet = $('#case-sheet');
const casePhotos = photoPicker($('#case-photo-input'), $('#case-photos'));
let editingCase = null;

function renderTypeChips(selected) {
  const types = selected && !caseTypes.includes(selected) ? [...caseTypes, selected] : caseTypes;
  $('#type-chips').innerHTML = chipHtml('type', types, 'radio') +
    '<button type="button" class="chip-add" id="add-type">+ New type</button>';
  if (selected) { const el = caseForm.querySelector(`input[name=type][value="${CSS.escape(selected)}"]`); if (el) el.checked = true; }
}

function addType() {
  const name = (prompt('Name of the new submission type:') || '').trim();
  if (!name) return null;
  const found = caseTypes.find((t) => t.toLowerCase() === name.toLowerCase());
  if (found) return found;
  caseTypes.push(name);
  saveTypes();
  toast(`Added “${name}”`);
  return name;
}

function openCaseForm(rec = null) {
  editingCase = rec;
  caseForm.reset();
  $('#case-form-error').hidden = true;
  $('#case-form-title').textContent = rec ? 'Edit case' : 'New case';
  $('#case-delete-btn').hidden = !rec;
  caseForm.date.value = rec ? rec.date : ymd(); // new cases get today's date automatically
  renderTypeChips(rec?.type);
  caseForm.querySelector(`input[name=progress][value="${CSS.escape(rec ? progressOf(rec) : 'In progress')}"]`).checked = true;
  if (rec) {
    caseForm.phone.value = rec.phone || '';
    caseForm.caseId.value = rec.caseId || '';
    caseForm.remarks.value = rec.remarks || '';
  }
  casePhotos.set(rec?.photos);
  caseSheet.showModal();
  $('.sheet-body', caseSheet).scrollTop = 0;
}

function closeCaseForm() { caseSheet.close(); casePhotos.clear(); editingCase = null; }

$('#progress-chips').innerHTML = PROGRESS.map((p) =>
  `<label class="chip${progressClass(p)}"><input type="radio" name="progress" value="${esc(p)}"><span>${esc(p)}</span></label>`).join('');

$('#type-chips').addEventListener('click', (e) => {
  if (!e.target.closest('#add-type')) return;
  const name = addType();
  if (name) renderTypeChips(name);
});

caseForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(caseForm);
  const type = fd.get('type');
  const err = $('#case-form-error');
  if (!type) return showError(err, 'Please choose a submission type.');
  const now = new Date().toISOString();
  const date = fd.get('date') || ymd();
  const rec = {
    id: editingCase?.id || uid(),
    date,
    createdAt: editingCase?.createdAt || now,
    updatedAt: now,
    type,
    progress: fd.get('progress') || 'In progress',
    phone: fd.get('phone').trim(),
    caseId: fd.get('caseId').trim(),
    remarks: fd.get('remarks').trim(),
    photos: casePhotos.value(),
  };
  try { await db.put('cases', rec); } catch (ex) { return showError(err, 'Could not save: ' + (ex?.message || ex)); }
  cloud?.saveRecord('cases', rec);
  const wasNew = !editingCase;
  closeCaseForm();
  afterSave(date, wasNew ? 'Case added' : 'Case updated');
});

$('#case-delete-btn').addEventListener('click', async () => {
  if (!editingCase || !confirm('Delete this case? This cannot be undone.')) return;
  await db.del('cases', editingCase.id);
  cloud?.deleteRecord(editingCase.id);
  closeCaseForm();
  render();
  toast('Case deleted');
});

/* ---------- Photo viewer ---------- */

const viewer = $('#viewer');
function openViewer(url) {
  $('#viewer-img').src = url;
  viewer.showModal();
}
viewer.addEventListener('click', () => viewer.close());

/* ---------- Sharing + exports ---------- */

async function summaryText() {
  const block = (lines, title, rows) => { if (!rows.length) return; lines.push(title + ':'); rows.forEach(([o, n]) => lines.push(`• ${o}: ${n}`)); lines.push(''); };
  if (state.tab === 'cases') {
    const cases = await db.byDate('cases', state.date);
    const lines = [`Submission cases – ${fmtDate(state.date)}`, `Total: ${cases.length}`, ''];
    block(lines, 'Type', caseCounts(cases));
    block(lines, 'Progress', PROGRESS.map((p) => [p, cases.filter((c) => progressOf(c) === p).length]).filter(([, n]) => n));
    return lines.join('\n').trim();
  }
  const sales = await db.byDate('sales', state.date);
  const lines = [`Daily sales – ${fmtDate(state.date)}`, `Total sales (${COUNTED.join(', ')}): ${countSales(sales)}`, ''];
  block(lines, 'Customer', countsFor(sales, 'customer', CUSTOMERS));
  block(lines, 'Plan', countsFor(sales, 'plan', PLANS));
  return lines.join('\n').trim();
}

async function share(text) {
  if (navigator.share) {
    try { await navigator.share({ text }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(text); toast('Copied'); }
  catch { prompt('Copy this:', text); }
}

$('#share-btn').addEventListener('click', async () => share(await summaryText()));
$('#months').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-share-month]');
  if (b) share(await monthText(state.year, Number(b.dataset.shareMonth)));
});

function download(name, blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

function csv(head, rows) {
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  // BOM so Excel opens it as UTF-8.
  return new Blob(['﻿' + [head, ...rows].map((r) => r.map(q).join(',')).join('\r\n')], { type: 'text/csv' });
}
const byTime = (a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt);
const salesCsv = (sales) => csv(['Date', 'Time', 'Customer', 'Plan', 'Number', 'Alternate number', 'Remarks', 'Photos'],
  sales.sort(byTime).map((s) => [s.date, fmtTime(s.createdAt), vals(s, 'customer').join(' + '), vals(s, 'plan').join(' + '), s.number, s.altNumber, s.remarks, (s.photos || []).length]));
const casesCsv = (cases) => csv(['Date', 'Time', 'Submission type', 'Progress', 'Case ID', 'Phone number', 'Remarks', 'Photos'],
  cases.sort(byTime).map((c) => [c.date, fmtTime(c.createdAt), c.type, progressOf(c), c.caseId, c.phone, c.remarks, (c.photos || []).length]));

$('#export-csv').addEventListener('click', async () => download(`sales-${state.date}.csv`, salesCsv(await db.byDate('sales', state.date))));
$('#export-all-csv').addEventListener('click', async () => download(`sales-all-${ymd()}.csv`, salesCsv(await db.all('sales'))));
$('#export-cases-csv').addEventListener('click', async () => download(`cases-${state.date}.csv`, casesCsv(await db.byDate('cases', state.date))));
$('#export-all-cases-csv').addEventListener('click', async () => download(`cases-all-${ymd()}.csv`, casesCsv(await db.all('cases'))));

const blobToDataUrl = (b) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(b); });
const dataUrlToBlob = async (u) => (await fetch(u)).blob();
const packPhotos = async (recs) => {
  const out = [];
  for (const r of recs) out.push({ ...r, photos: await Promise.all((r.photos || []).map(async (p) => ({ id: p.id, data: await blobToDataUrl(p.blob) }))) });
  return out;
};

$('#backup').addEventListener('click', async () => {
  const sales = await packPhotos(await db.all('sales'));
  const cases = await packPhotos(await db.all('cases'));
  download(`daily-tracking-backup-${ymd()}.json`, new Blob([JSON.stringify({
    app: 'daily-tracking', version: 2, exportedAt: new Date().toISOString(), sales, cases, caseTypes, show,
  })], { type: 'application/json' }));
  toast(`Backed up ${sales.length} sales and ${cases.length} cases`);
});

$('#restore').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== 'daily-tracking' || !Array.isArray(data.sales)) throw new Error('This is not a Daily Tracking backup.');
    const put = async (store, list) => {
      let n = 0;
      for (const r of list || []) {
        if (!r.id || !r.date) continue;
        const photos = await Promise.all((r.photos || []).map(async (p) => ({ id: p.id || uid(), blob: await dataUrlToBlob(p.data) })));
        await db.put(store, { ...r, photos });
        await cloud?.saveRecord(store, { ...r, photos });
        n++;
      }
      return n;
    };
    const ns = await put('sales', data.sales);
    const nc = await put('cases', data.cases);
    if (Array.isArray(data.caseTypes)) {
      for (const t of data.caseTypes) if (!caseTypes.includes(t)) caseTypes.push(t);
      saveTypes();
    }
    $('#menu').close();
    render();
    toast(`Restored ${ns} sales and ${nc} cases`);
  } catch (ex) {
    alert('Restore failed: ' + (ex?.message || ex));
  }
});

/* ---------- Menu settings ---------- */

function renderMenu() {
  const html = (kind, options) => options.map((o) =>
    `<label class="chip"><input type="checkbox" data-show="${kind}" value="${esc(o)}"${show[kind].includes(o) ? ' checked' : ''}><span>${esc(o)}</span></label>`).join('');
  $('#show-cust').innerHTML = html('customer', CUSTOMERS);
  $('#show-plan').innerHTML = html('plan', PLANS);
  $('#type-list').innerHTML = caseTypes.map((t, i) =>
    `<div class="type-row"><span>${esc(t)}</span>${caseTypes.length > 1 ? `<button type="button" data-rm-type="${i}" aria-label="Remove ${esc(t)}">Remove</button>` : ''}</div>`).join('');
}

$('#menu').addEventListener('change', (e) => {
  const kind = e.target.dataset?.show;
  if (!kind) return;
  const opts = kind === 'customer' ? CUSTOMERS : PLANS;
  const ticked = [...$('#menu').querySelectorAll(`input[data-show="${kind}"]:checked`)].map((i) => i.value);
  show[kind] = opts.filter((o) => ticked.includes(o));
  localStorage.setItem(SHOW_KEY, JSON.stringify(show));
  syncSettings();
  render();
});

$('#menu').addEventListener('click', (e) => {
  const rm = e.target.closest('[data-rm-type]');
  if (rm) {
    const t = caseTypes[Number(rm.dataset.rmType)];
    if (!confirm(`Remove “${t}” from the list? Cases already saved as “${t}” keep it.`)) return;
    caseTypes.splice(Number(rm.dataset.rmType), 1);
    saveTypes();
    renderMenu();
    render();
    return;
  }
  if (e.target.closest('#add-type-menu') && addType()) { renderMenu(); render(); }
});

/* ---------- Wiring ---------- */

function setDate(d) {
  if (!d) return;
  state.date = d;
  state.filter = null;
  render();
}

function setTab(tab) {
  if (tab === state.tab) return;
  state.tab = tab;
  state.filter = null;
  history.replaceState(null, '', tab === 'sales' ? location.pathname : `#${tab}`);
  window.scrollTo(0, 0);
  render().then(() => {
    // Open the report at the current month.
    if (tab === 'report' && state.year === new Date().getFullYear()) {
      $(`#month-${new Date().getMonth()}`)?.scrollIntoView({ block: 'center' });
    }
  });
}

document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => setTab(t.dataset.tab)));
$('#prev-day').addEventListener('click', () => setDate(addDays(state.date, -1)));
$('#next-day').addEventListener('click', () => setDate(addDays(state.date, 1)));
$('#date-input').addEventListener('change', (e) => setDate(e.target.value));
$('#today-btn').addEventListener('click', () => setDate(ymd()));
$('#prev-year').addEventListener('click', () => { state.year--; render(); });
$('#next-year').addEventListener('click', () => { state.year++; render(); });
$('#add-btn').addEventListener('click', () => (state.tab === 'cases' ? openCaseForm() : openForm()));
$('#menu-btn').addEventListener('click', () => { renderMenu(); renderCloud(); $('#menu').showModal(); });
$('#cloud-banner').addEventListener('click', () => { renderMenu(); renderCloud(); $('#menu').showModal(); });

const closers = new Map([[sheet, closeForm], [caseSheet, closeCaseForm]]);
const closeDialog = (dlg) => (closers.get(dlg) || (() => dlg.close()))();
document.addEventListener('click', (e) => {
  const close = e.target.closest('[data-close]');
  if (close) { const dlg = close.closest('dialog'); if (dlg) closeDialog(dlg); }
});
// Tapping the dark area outside a sheet closes it.
for (const dlg of [sheet, caseSheet, $('#menu')]) {
  dlg.addEventListener('click', (e) => { if (e.target === dlg) closeDialog(dlg); });
}
sheet.addEventListener('cancel', () => { salePhotos.clear(); editing = null; });
caseSheet.addEventListener('cancel', () => { casePhotos.clear(); editingCase = null; });

document.querySelector('.summary').addEventListener('click', (e) => {
  const c = e.target.closest('.count');
  if (!c) return;
  const f = { kind: c.dataset.kind, value: c.dataset.value };
  state.filter = state.filter?.kind === f.kind && state.filter.value === f.value ? null : f;
  render();
});

$('#filter-note').addEventListener('click', (e) => {
  if (e.target.closest('#clear-filter')) { state.filter = null; render(); }
});

$('#list').addEventListener('click', async (e) => {
  if (e.target.closest('a')) return; // tapping a number dials it
  const v = e.target.closest('[data-view]');
  if (v) { openViewer(v.dataset.view); return; }
  const item = e.target.closest('.item');
  if (!item) return;
  const rec = await db.get(item.dataset.store, item.dataset.id);
  if (rec) (item.dataset.store === 'cases' ? openCaseForm(rec) : openForm(rec));
});

// If the app stays open past midnight, jump to the new day when it comes back into view.
let lastToday = ymd();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  const t = ymd();
  if (t !== lastToday) { if (state.date === lastToday) state.date = t; lastToday = t; render(); }
});

if ('storage' in navigator && navigator.storage.persist) navigator.storage.persist().catch(() => {});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

/* ---------- Cloud backup (Firebase, same project as MaPets) ---------- */

const CLOUD_CODE_KEY = 'daily-tracking:cloud-code';
let cloud = null;
let cloudStatus = { code: localStorage.getItem(CLOUD_CODE_KEY) };
let cloudStarting = null;
let cloudBusy = '';
let cloudError = '';
const fmtCode = (c) => (c ? `${c.slice(0, 5)}-${c.slice(5)}` : '');

const dataUrlToBlobSync = (u) => {
  const [head, b64] = u.split(',');
  const bin = atob(b64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: head.slice(5).split(';')[0] || 'image/jpeg' });
};

let remoteRender = null;
async function applyRemote({ upserts, deletes, settings }) {
  for (const { store, rec } of upserts) {
    const local = await db.get(store, rec.id);
    if (local && (local.updatedAt || '') >= (rec.updatedAt || '')) continue; // already have this or newer
    await db.put(store, { ...rec, photos: rec.photos.map((p) => ({ id: p.id, blob: dataUrlToBlobSync(p.data) })) });
  }
  for (const { store, id } of deletes) await db.del(store, id);
  if (settings) {
    if (Array.isArray(settings.caseTypes) && settings.caseTypes.length) {
      caseTypes = settings.caseTypes;
      localStorage.setItem(TYPES_KEY, JSON.stringify(caseTypes));
    }
    if (settings.show && Array.isArray(settings.show.customer) && Array.isArray(settings.show.plan)) {
      show = settings.show;
      localStorage.setItem(SHOW_KEY, JSON.stringify(show));
    }
  }
  // Don't redraw under an open form; refresh shortly after changes stop arriving.
  clearTimeout(remoteRender);
  remoteRender = setTimeout(() => { if (!sheet.open && !caseSheet.open) render(); }, 250);
}

function startCloud() {
  return cloudStarting ||= (async () => {
    const config = (await import('./firebase-config.js')).default;
    const { createCloud } = await import('./cloud.js');
    cloud = createCloud(config, {
      onStatus(s) { cloudStatus = s; renderCloud(); },
      onRemote: (changes) => applyRemote(changes),
      localAll: async () => ({ sales: await db.all('sales'), cases: await db.all('cases') }),
      localSettings: () => ({ caseTypes, show }),
    });
    return cloud;
  })().catch((e) => { cloudStarting = null; throw e; });
}

function renderCloud() {
  const s = cloudStatus;
  $('#cloud-banner').hidden = !!s.code || state.tab === 'report';
  const box = $('#cloud-box');
  if (!box) return;
  const err = cloudError || s.error;
  if (!s.code) {
    box.innerHTML = `
      <h3><span class="dot"></span>Cloud backup is off</h3>
      <p class="hint">Right now your sales, cases and photos are only on this phone. Turn this on to keep a copy in the cloud, so updates, a new phone or clearing the browser never lose them.</p>
      <button type="button" class="primary" id="cloud-on"${cloudBusy ? ' disabled' : ''}>${cloudBusy === 'on' ? 'Turning on…' : 'Turn on cloud backup'}</button>
      <button type="button" id="cloud-join"${cloudBusy ? ' disabled' : ''}>${cloudBusy === 'join' ? 'Getting your data…' : 'I already have a code'}</button>
      ${err ? `<p class="err">${esc(err)}</p>` : ''}`;
    return;
  }
  const waiting = !s.online || !s.synced;
  box.innerHTML = `
    <h3><span class="dot ${waiting ? 'wait' : 'on'}"></span>Cloud backup is on</h3>
    <p class="hint">${!s.online ? 'Offline. Changes will upload when you’re back online.' : s.synced ? 'Everything is saved in the cloud.' : 'Saving to the cloud…'}</p>
    <span class="lbl">Your backup code</span>
    <div class="code">${fmtCode(s.code)}</div>
    <p class="hint">Keep this code safe (screenshot it or send it to yourself). On a new phone, or if the app is ever reinstalled, tap <b>I already have a code</b> and enter it to get everything back.</p>
    <div class="row"><button type="button" id="cloud-share">Share code</button><button type="button" id="cloud-copy">Copy code</button></div>
    <button type="button" class="quiet" id="cloud-off">Turn off on this phone</button>
    ${err ? `<p class="err">${esc(err)}</p>` : ''}`;
}

$('#menu').addEventListener('click', async (e) => {
  const id = e.target.closest('button')?.id;
  if (!['cloud-on', 'cloud-join', 'cloud-share', 'cloud-copy', 'cloud-off'].includes(id)) return;
  const code = fmtCode(cloudStatus.code);
  if (id === 'cloud-copy') { try { await navigator.clipboard.writeText(code); toast('Code copied'); } catch { prompt('Your backup code:', code); } return; }
  if (id === 'cloud-share') { share(`My Daily Tracking backup code: ${code}\n${location.origin}${location.pathname}`); return; }
  if (id === 'cloud-off') {
    if (!confirm('Turn off cloud backup on this phone? Your data stays on this phone and in the cloud, and you can turn it back on with your code.')) return;
    await cloud?.turnOff();
    renderCloud();
    return;
  }
  let input = null;
  if (id === 'cloud-join') {
    input = prompt('Enter your backup code (10 letters and numbers):');
    if (!input) return;
  }
  cloudBusy = id === 'cloud-on' ? 'on' : 'join';
  cloudError = '';
  renderCloud();
  try {
    const c = await startCloud();
    if (id === 'cloud-on') { await c.turnOn(); toast('Cloud backup is on'); }
    else { await c.join(input); toast('Your data is back'); render(); }
  } catch (ex) {
    cloudError = ex?.message || String(ex);
  } finally {
    cloudBusy = '';
    renderCloud();
  }
});

if (cloudStatus.code) startCloud().catch((e) => { cloudError = 'Cloud backup could not start. Check your connection.'; console.error(e); renderCloud(); });

render();
renderCloud();
