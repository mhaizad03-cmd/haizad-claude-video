'use strict';

const CUSTOMERS = ['New', 'MNP', 'TR', 'PC', 'DS', 'PMJ', 'CD One Pro', 'CD One Ultra'];
const PLANS = ['C', 'D', '60SE', '80', '100', 'Supp', 'New', 'FWA', 'Convergence', 'Fibre'];

const $ = (s, root = document) => root.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Customer/plan hold several choices (older sales saved a single one as text).
const vals = (s, key) => (Array.isArray(s[key]) ? s[key] : s[key] ? [s[key]] : []);
const has = (s, key, v) => vals(s, key).includes(v);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// Local calendar date as YYYY-MM-DD (not UTC, so late-night sales land on the right day).
const ymd = (d = new Date()) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const parseYmd = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = parseYmd(s); d.setDate(d.getDate() + n); return ymd(d); };
const fmtDate = (s) => parseYmd(s).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const fmtTime = (iso) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

/* ---------- IndexedDB ---------- */

const db = (() => {
  let p;
  const open = () => p ||= new Promise((resolve, reject) => {
    const req = indexedDB.open('daily-tracking', 1);
    req.onupgradeneeded = () => {
      const s = req.result.createObjectStore('sales', { keyPath: 'id' });
      s.createIndex('date', 'date');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const run = async (mode, fn) => {
    const d = await open();
    return new Promise((resolve, reject) => {
      const tx = d.transaction('sales', mode);
      const r = fn(tx.objectStore('sales'));
      tx.oncomplete = () => resolve(r?.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  };
  return {
    byDate: (date) => run('readonly', (s) => s.index('date').getAll(date)),
    all: () => run('readonly', (s) => s.getAll()),
    get: (id) => run('readonly', (s) => s.get(id)),
    put: (rec) => run('readwrite', (s) => s.put(rec)),
    del: (id) => run('readwrite', (s) => s.delete(id)),
  };
})();

/* ---------- State ---------- */

// Which customer types / plans appear in the summary (the Add sale form always shows them all).
const SHOW_KEY = 'daily-tracking:summary-show';
const DEFAULT_SHOW = {
  customer: ['New', 'MNP', 'TR', 'PC'],
  plan: ['80', '100', 'New', 'FWA', 'Convergence', 'Fibre'],
};
let show = (() => {
  try {
    const s = JSON.parse(localStorage.getItem(SHOW_KEY));
    if (s && Array.isArray(s.customer) && Array.isArray(s.plan)) return s;
  } catch {}
  return structuredClone(DEFAULT_SHOW);
})();

const state = {
  date: ymd(),
  filter: null, // { kind: 'customer'|'plan', value }
  urls: [],     // object URLs to revoke on re-render
};

const toast = (msg) => {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('show'), 2200);
};

/* ---------- Main view ---------- */

async function render() {
  state.urls.forEach(URL.revokeObjectURL);
  state.urls = [];

  const today = ymd();
  $('#date-input').value = state.date;
  $('#date-label').textContent = fmtDate(state.date);
  const diff = Math.round((parseYmd(state.date) - parseYmd(today)) / 864e5);
  $('#date-sub').textContent = diff === 0 ? 'Today' : diff === -1 ? 'Yesterday' : diff === 1 ? 'Tomorrow' : 'Tap to pick a date';
  $('#today-btn').hidden = diff === 0;

  const sales = (await db.byDate(state.date)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  $('#total').textContent = sales.length;
  $('#total-word').textContent = sales.length === 1 ? 'sale' : 'sales';

  const countRow = (el, kind, options, key) => {
    el.innerHTML = options.map((o) => {
      const n = sales.filter((s) => has(s, key, o)).length;
      const on = state.filter?.kind === kind && state.filter.value === o;
      return `<button class="count${n ? '' : ' zero'}${on ? ' on' : ''}" data-kind="${kind}" data-value="${esc(o)}">${esc(o)} <b>${n}</b></button>`;
    }).join('');
  };
  if (state.filter && !show[state.filter.kind].includes(state.filter.value)) state.filter = null;
  countRow($('#cust-counts'), 'customer', CUSTOMERS.filter((o) => show.customer.includes(o)), 'customer');
  countRow($('#plan-counts'), 'plan', PLANS.filter((o) => show.plan.includes(o)), 'plan');
  $('#cust-counts').previousElementSibling.hidden = !show.customer.length;
  $('#plan-counts').previousElementSibling.hidden = !show.plan.length;

  const shown = state.filter ? sales.filter((s) => has(s, state.filter.kind, state.filter.value)) : sales;
  const note = $('#filter-note');
  note.hidden = !state.filter;
  if (state.filter) {
    note.innerHTML = `<span>Showing ${shown.length} with ${state.filter.kind} <b>${esc(state.filter.value)}</b></span><button id="clear-filter">Show all</button>`;
  }

  const list = $('#list');
  if (!shown.length) {
    list.innerHTML = `<div class="empty">${sales.length ? 'No sales match this filter.' : 'No sales recorded on this date.<br>Tap <b>Add sale</b> to record one.'}</div>`;
    return;
  }
  list.innerHTML = shown.map((s) => {
    const photos = (s.photos || []).map((p) => {
      const u = URL.createObjectURL(p.blob);
      state.urls.push(u);
      return `<button class="thumb" data-view="${u}"><img src="${u}" alt="Attachment"></button>`;
    }).join('');
    const tel = (n) => `<a href="tel:${esc(n.replace(/[^\d+]/g, ''))}">${esc(n)}</a>`;
    return `<article class="card item" data-id="${s.id}">
      <div class="item-top">${vals(s, 'customer').map((v) => `<span class="tag">${esc(v)}</span>`).join('')}${vals(s, 'plan').map((v) => `<span class="tag plan">${esc(v)}</span>`).join('')}<span class="time">${fmtTime(s.createdAt)}</span></div>
      ${s.number || s.altNumber ? `<div class="nums">${s.number ? `<span>${tel(s.number)}</span>` : ''}${s.altNumber ? `<span><small>Alt</small> ${tel(s.altNumber)}</span>` : ''}</div>` : ''}
      ${s.remarks ? `<div class="remarks">${esc(s.remarks)}</div>` : ''}
      ${photos ? `<div class="thumbs">${photos}</div>` : ''}
    </article>`;
  }).join('');
}

function setDate(d) {
  if (!d) return;
  state.date = d;
  state.filter = null;
  render();
}

/* ---------- Add / edit form ---------- */

const form = $('#form');
const sheet = $('#sheet');
let editing = null;   // record being edited, or null for new
let formPhotos = [];  // [{ id, blob, url }]

const chipHtml = (name, options) => options.map((o) =>
  `<label class="chip"><input type="checkbox" name="${name}" value="${esc(o)}"><span>${esc(o)}</span></label>`).join('');
$('#cust-chips').innerHTML = chipHtml('customer', CUSTOMERS);
$('#plan-chips').innerHTML = chipHtml('plan', PLANS);

function renderFormPhotos() {
  $('#form-photos').innerHTML = formPhotos.map((p) =>
    `<div class="thumb"><img src="${p.url}" alt="Attachment" data-view="${p.url}"><button type="button" class="rm" data-rm="${p.id}" aria-label="Remove photo">✕</button></div>`).join('');
}

function clearFormPhotos() {
  formPhotos.forEach((p) => URL.revokeObjectURL(p.url));
  formPhotos = [];
}

function openForm(rec = null) {
  editing = rec;
  form.reset();
  clearFormPhotos();
  $('#form-error').hidden = true;
  $('#form-title').textContent = rec ? 'Edit sale' : 'New sale';
  $('#delete-btn').hidden = !rec;
  // New sales get today's date automatically.
  form.date.value = rec ? rec.date : ymd();
  if (rec) {
    for (const key of ['customer', 'plan']) {
      for (const v of vals(rec, key)) { const el = form.querySelector(`input[name=${key}][value="${CSS.escape(v)}"]`); if (el) el.checked = true; }
    }
    form.number.value = rec.number || '';
    form.altNumber.value = rec.altNumber || '';
    form.remarks.value = rec.remarks || '';
    formPhotos = (rec.photos || []).map((p) => ({ ...p, url: URL.createObjectURL(p.blob) }));
  }
  renderFormPhotos();
  sheet.showModal();
  $('.sheet-body', sheet).scrollTop = 0;
}

function closeForm() {
  sheet.close();
  clearFormPhotos();
  renderFormPhotos();
  editing = null;
}

// Shrink photos so the phone's storage doesn't fill up: longest side 1600px, JPEG.
async function compress(file) {
  try {
    const url = URL.createObjectURL(file);
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    URL.revokeObjectURL(url);
    const max = 1600;
    const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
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

$('#photo-input').addEventListener('change', async (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  for (const f of files) {
    if (!f.type.startsWith('image/')) continue;
    const blob = await compress(f);
    formPhotos.push({ id: uid(), blob, url: URL.createObjectURL(blob) });
  }
  renderFormPhotos();
});

$('#form-photos').addEventListener('click', (e) => {
  const rm = e.target.closest('[data-rm]');
  if (rm) {
    const i = formPhotos.findIndex((p) => p.id === rm.dataset.rm);
    if (i > -1) { URL.revokeObjectURL(formPhotos[i].url); formPhotos.splice(i, 1); renderFormPhotos(); }
    return;
  }
  const v = e.target.closest('[data-view]');
  if (v) openViewer(v.dataset.view);
});

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(form);
  const customer = fd.getAll('customer');
  const plan = fd.getAll('plan');
  const err = $('#form-error');
  if (!customer.length || !plan.length) {
    err.textContent = !customer.length && !plan.length ? 'Please choose a customer type and a plan.' : !customer.length ? 'Please choose a customer type.' : 'Please choose a plan.';
    err.hidden = false;
    err.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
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
    photos: formPhotos.map(({ id, blob }) => ({ id, blob })),
  };
  try {
    await db.put(rec);
  } catch (ex) {
    err.textContent = 'Could not save: ' + (ex?.message || ex);
    err.hidden = false;
    return;
  }
  const wasNew = !editing;
  closeForm();
  if (date !== state.date) state.date = date;
  state.filter = null;
  await render();
  toast(wasNew ? 'Sale added' : 'Sale updated');
});

$('#delete-btn').addEventListener('click', async () => {
  if (!editing || !confirm('Delete this sale? This cannot be undone.')) return;
  await db.del(editing.id);
  closeForm();
  render();
  toast('Sale deleted');
});

/* ---------- Photo viewer ---------- */

const viewer = $('#viewer');
function openViewer(url) {
  $('#viewer-img').src = url;
  viewer.showModal();
}
viewer.addEventListener('click', () => viewer.close());

/* ---------- Summary sharing + exports ---------- */

async function summaryText() {
  const sales = await db.byDate(state.date);
  const lines = [`Daily sales – ${fmtDate(state.date)}`, `Total: ${sales.length}`, ''];
  const block = (title, options, key) => {
    const rows = options.map((o) => [o, sales.filter((s) => has(s, key, o)).length]).filter(([, n]) => n);
    if (!rows.length) return;
    lines.push(title + ':');
    rows.forEach(([o, n]) => lines.push(`• ${o}: ${n}`));
    lines.push('');
  };
  block('Customer', CUSTOMERS, 'customer');
  block('Plan', PLANS, 'plan');
  return lines.join('\n').trim();
}

$('#share-btn').addEventListener('click', async () => {
  const text = await summaryText();
  if (navigator.share) {
    try { await navigator.share({ text }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(text); toast('Summary copied'); }
  catch { prompt('Copy this summary:', text); }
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

function toCsv(sales) {
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const head = ['Date', 'Time', 'Customer', 'Plan', 'Number', 'Alternate number', 'Remarks', 'Photos'];
  const rows = sales
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt))
    .map((s) => [s.date, fmtTime(s.createdAt), vals(s, 'customer').join(' + '), vals(s, 'plan').join(' + '), s.number, s.altNumber, s.remarks, (s.photos || []).length]);
  // BOM so Excel opens it as UTF-8.
  return new Blob(['﻿' + [head, ...rows].map((r) => r.map(q).join(',')).join('\r\n')], { type: 'text/csv' });
}

function renderShowOptions() {
  const html = (kind, options) => options.map((o) =>
    `<label class="chip"><input type="checkbox" data-show="${kind}" value="${esc(o)}"${show[kind].includes(o) ? ' checked' : ''}><span>${esc(o)}</span></label>`).join('');
  $('#show-cust').innerHTML = html('customer', CUSTOMERS);
  $('#show-plan').innerHTML = html('plan', PLANS);
}
$('#menu').addEventListener('change', (e) => {
  const kind = e.target.dataset?.show;
  if (!kind) return;
  const opts = kind === 'customer' ? CUSTOMERS : PLANS;
  const ticked = [...$('#menu').querySelectorAll(`input[data-show="${kind}"]:checked`)].map((i) => i.value);
  show[kind] = opts.filter((o) => ticked.includes(o));
  localStorage.setItem(SHOW_KEY, JSON.stringify(show));
  render();
});

$('#export-csv').addEventListener('click', async () => {
  download(`sales-${state.date}.csv`, toCsv(await db.byDate(state.date)));
});
$('#export-all-csv').addEventListener('click', async () => {
  download(`sales-all-${ymd()}.csv`, toCsv(await db.all()));
});

const blobToDataUrl = (b) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(b); });
const dataUrlToBlob = async (u) => (await fetch(u)).blob();

$('#backup').addEventListener('click', async () => {
  const sales = await db.all();
  const out = [];
  for (const s of sales) {
    out.push({ ...s, photos: await Promise.all((s.photos || []).map(async (p) => ({ id: p.id, data: await blobToDataUrl(p.blob) }))) });
  }
  download(`daily-tracking-backup-${ymd()}.json`, new Blob([JSON.stringify({ app: 'daily-tracking', version: 1, exportedAt: new Date().toISOString(), sales: out })], { type: 'application/json' }));
  toast(`Backed up ${out.length} sales`);
});

$('#restore').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== 'daily-tracking' || !Array.isArray(data.sales)) throw new Error('This is not a Daily Tracking backup.');
    let n = 0;
    for (const s of data.sales) {
      if (!s.id || !s.date) continue;
      const photos = await Promise.all((s.photos || []).map(async (p) => ({ id: p.id || uid(), blob: await dataUrlToBlob(p.data) })));
      await db.put({ ...s, photos });
      n++;
    }
    $('#menu').close();
    render();
    toast(`Restored ${n} sales`);
  } catch (ex) {
    alert('Restore failed: ' + (ex?.message || ex));
  }
});

/* ---------- Wiring ---------- */

$('#prev-day').addEventListener('click', () => setDate(addDays(state.date, -1)));
$('#next-day').addEventListener('click', () => setDate(addDays(state.date, 1)));
$('#date-input').addEventListener('change', (e) => setDate(e.target.value));
$('#today-btn').addEventListener('click', () => setDate(ymd()));
$('#add-btn').addEventListener('click', () => openForm());
$('#menu-btn').addEventListener('click', () => { renderShowOptions(); $('#menu').showModal(); });

document.addEventListener('click', (e) => {
  const close = e.target.closest('[data-close]');
  if (close) {
    const dlg = close.closest('dialog');
    if (dlg === sheet) closeForm(); else dlg?.close();
  }
});
// Tapping the dark area outside a sheet closes it.
for (const dlg of [sheet, $('#menu')]) {
  dlg.addEventListener('click', (e) => { if (e.target === dlg) (dlg === sheet ? closeForm() : dlg.close()); });
}
sheet.addEventListener('cancel', () => { clearFormPhotos(); editing = null; });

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
  if (item) openForm(await db.get(item.dataset.id));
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

render();
