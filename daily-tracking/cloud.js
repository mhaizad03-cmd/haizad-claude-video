// Cloud backup + sync for Daily Tracking, in the same Firebase project as MaPets
// (anonymous sign-in + Firestore), so it works with MaPets' existing security rules.
//
// Layout in Firestore:
//   families/{code}                 { members: [uid, ...], app: 'daily-tracking', createdAt }
//   families/{code}/records/{id}    { kind: 'sale' | 'case', ...fields, photoIds: [..] }
//   families/{code}/records/p_{id}  { kind: 'photo', data: 'data:image/jpeg;base64,...' }
//   families/{code}/records/settings{ kind: 'settings', caseTypes, show }
//
// The code is the only way back to the data on a new phone, so the app shows it to the user.
// Photos are stored as their own documents because Firestore allows at most 1 MB per document.

const V = '13.4.0';
const { initializeApp } = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-app.js`);
const { getAuth, onAuthStateChanged, signInAnonymously, connectAuthEmulator } = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-auth.js`);
const {
  initializeFirestore, connectFirestoreEmulator, persistentLocalCache, persistentMultipleTabManager,
  doc, collection, getDoc, setDoc, updateDoc, deleteDoc, onSnapshot, arrayUnion, arrayRemove, serverTimestamp,
} = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-firestore.js`);

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const KIND = { sales: 'sale', cases: 'case' };
const STORE = { sale: 'sales', case: 'cases' };
const OFFLINE = 'No connection. Try again when you are online.';

export const formatCode = (id) => (id ? `${id.slice(0, 5)}-${id.slice(5)}` : '');
export const normalizeCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => ALPHABET[b % ALPHABET.length]).join('');
const clean = (o) => JSON.parse(JSON.stringify(o)); // Firestore rejects undefined values
const withTimeout = (p, ms, msg) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]);

// Shrink a photo until it fits comfortably in one Firestore document.
async function toCloudImage(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    for (const [max, q] of [[1280, 0.72], [1024, 0.65], [800, 0.6], [640, 0.55]]) {
      const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * scale);
      c.height = Math.round(img.naturalHeight * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      const data = c.toDataURL('image/jpeg', q);
      if (data.length < 700_000) return data;
    }
  } finally {
    URL.revokeObjectURL(url);
  }
  return null;
}

/**
 * @param {object} config  Firebase web config
 * @param {object} hooks   {
 *   onStatus(status),
 *   onRemote({ upserts: [{ store, rec }], deletes: [{ store, id }], settings }),  // changes made elsewhere
 *   localAll(): Promise<{ sales: [], cases: [] }>,                               // everything on this phone
 *   localSettings(): { caseTypes, show },
 * }
 */
export function createCloud(config, hooks) {
  const app = initializeApp(config, 'daily-tracking');
  const auth = getAuth(app);
  const db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
  if (config.emulatorHost) { // local testing only
    connectAuthEmulator(auth, `http://${config.emulatorHost}:9099`, { disableWarnings: true });
    connectFirestoreEmulator(db, config.emulatorHost, 8080);
  }

  const CODE_KEY = 'daily-tracking:cloud-code';
  const status = { ready: false, code: localStorage.getItem(CODE_KEY) || null, online: navigator.onLine, synced: false, error: '' };
  const recs = new Map();   // record id -> cloud data
  const photos = new Map(); // 'p_' + photo id -> data URL
  let unsub = null;
  let uid = null;
  let firstServerSnap = null; // resolves once the cloud has answered after subscribing

  const emit = () => hooks.onStatus({ ...status });
  const fail = (e) => { console.error('[cloud]', e); status.error = e?.message || String(e); emit(); };
  const ref = (id) => doc(db, 'families', status.code, 'records', id);

  addEventListener('online', () => { status.online = true; emit(); });
  addEventListener('offline', () => { status.online = false; emit(); });

  function stop() {
    if (unsub) unsub();
    unsub = null;
    recs.clear();
    photos.clear();
    status.synced = false;
  }

  function build(id) {
    const data = recs.get(id);
    const ids = data.photoIds || [];
    if (ids.some((p) => !photos.has('p_' + p))) return null; // photos still on their way
    const { kind, photoIds, ...rec } = data;
    return { store: STORE[kind], rec: { ...rec, id, photos: ids.map((p) => ({ id: p, data: photos.get('p_' + p) })) } };
  }

  function subscribe() {
    stop();
    let resolveFirst;
    firstServerSnap = new Promise((r) => { resolveFirst = r; });
    unsub = onSnapshot(collection(db, 'families', status.code, 'records'), { includeMetadataChanges: true }, (snap) => {
      const touched = new Set();
      const photoTouched = new Set();
      const deletes = [];
      let settings = null;
      for (const ch of snap.docChanges()) {
        const d = ch.doc;
        const data = d.data();
        const local = d.metadata.hasPendingWrites; // our own change coming back
        if (data.kind === 'photo') {
          if (ch.type === 'removed') photos.delete(d.id);
          else { photos.set(d.id, data.data); if (!local) photoTouched.add(d.id.slice(2)); }
        } else if (data.kind === 'settings') {
          if (ch.type !== 'removed' && !local) settings = data;
        } else if (STORE[data.kind]) {
          if (ch.type === 'removed') { recs.delete(d.id); deletes.push({ store: STORE[data.kind], id: d.id }); }
          else { recs.set(d.id, data); if (!local) touched.add(d.id); }
        }
      }
      // A record whose photo just arrived gets rebuilt too.
      if (photoTouched.size) for (const [id, r] of recs) if ((r.photoIds || []).some((p) => photoTouched.has(p))) touched.add(id);
      const upserts = [...touched].map(build).filter(Boolean);
      if (upserts.length || deletes.length || settings) hooks.onRemote({ upserts, deletes, settings });
      if (!snap.metadata.fromCache) {
        status.synced = !snap.metadata.hasPendingWrites;
        status.error = '';
        resolveFirst();
        emit();
      }
    }, fail);
  }

  /** Upload one record (and any of its photos the cloud doesn't have yet). */
  async function saveRecord(store, rec) {
    if (!status.code) return;
    const prev = recs.get(rec.id);
    const ids = [];
    for (const p of rec.photos || []) {
      if (!photos.has('p_' + p.id)) {
        const data = await toCloudImage(p.blob);
        if (!data) continue;
        photos.set('p_' + p.id, data);
        setDoc(ref('p_' + p.id), { kind: 'photo', data, owner: rec.id }).catch(fail);
      }
      ids.push(p.id);
    }
    const { photos: _, ...fields } = rec;
    const data = clean({ ...fields, kind: KIND[store], photoIds: ids });
    recs.set(rec.id, data);
    setDoc(ref(rec.id), data).catch(fail); // photos first, so other phones never see a record without them
    for (const old of prev?.photoIds || []) {
      if (!ids.includes(old)) { photos.delete('p_' + old); deleteDoc(ref('p_' + old)).catch(fail); }
    }
    status.synced = false;
    emit();
  }

  function deleteRecord(id) {
    if (!status.code) return;
    const prev = recs.get(id);
    recs.delete(id);
    deleteDoc(ref(id)).catch(fail);
    for (const p of prev?.photoIds || []) { photos.delete('p_' + p); deleteDoc(ref('p_' + p)).catch(fail); }
  }

  function saveSettings(settings) {
    if (!status.code) return;
    setDoc(ref('settings'), clean({ kind: 'settings', ...settings, updatedAt: Date.now() })).catch(fail);
  }

  /** Upload everything on this phone that the cloud doesn't already have. */
  async function uploadLocal() {
    const { sales, cases } = await hooks.localAll();
    for (const [store, list] of [['sales', sales], ['cases', cases]]) {
      for (const rec of list) {
        const c = recs.get(rec.id);
        if (!c || (c.updatedAt || '') < (rec.updatedAt || '')) await saveRecord(store, rec);
      }
    }
  }

  function remember(code) {
    status.code = code;
    localStorage.setItem(CODE_KEY, code);
  }

  async function signedIn() {
    if (uid) return uid;
    await withTimeout(new Promise((res) => { const t = setInterval(() => { if (uid) { clearInterval(t); res(); } }, 100); }), 15000, OFFLINE);
    return uid;
  }

  async function turnOn() {
    await signedIn();
    const code = newCode();
    await withTimeout(setDoc(doc(db, 'families', code), { members: [uid], app: 'daily-tracking', createdAt: serverTimestamp() }), 15000, OFFLINE);
    remember(code);
    subscribe();
    saveSettings(hooks.localSettings());
    await uploadLocal();
    emit();
    return code;
  }

  async function join(input) {
    await signedIn();
    const code = normalizeCode(input);
    if (code.length !== 10) throw new Error('Codes have 10 letters and numbers.');
    try {
      await withTimeout(updateDoc(doc(db, 'families', code), { members: arrayUnion(uid) }), 15000, OFFLINE);
    } catch (e) {
      if (/permission|not.?found|no document/i.test(e.code || e.message)) throw new Error('That code doesn’t match a Daily Tracking backup. Check it and try again.');
      throw e;
    }
    const fam = await getDoc(doc(db, 'families', code));
    if (fam.data()?.app !== 'daily-tracking') {
      await updateDoc(doc(db, 'families', code), { members: arrayRemove(uid) }).catch(() => {});
      throw new Error('That code belongs to a different app (MaPets?). Use your Daily Tracking code.');
    }
    remember(code);
    subscribe();
    await withTimeout(firstServerSnap, 30000, OFFLINE);
    await uploadLocal(); // anything recorded on this phone before joining is kept too
    emit();
    return code;
  }

  async function turnOff() {
    const code = status.code;
    stop();
    status.code = null;
    localStorage.removeItem(CODE_KEY);
    emit();
    if (code && uid) await updateDoc(doc(db, 'families', code), { members: arrayRemove(uid) }).catch(() => {});
  }

  onAuthStateChanged(auth, (user) => {
    if (!user) { signInAnonymously(auth).catch(fail); return; }
    uid = user.uid;
    status.ready = true;
    if (status.code) {
      // Re-joining is harmless if already a member, and needed after the phone lost its sign-in.
      const code = status.code;
      updateDoc(doc(db, 'families', code), { members: arrayUnion(uid) })
        .then(() => {
          if (status.code !== code) return;
          subscribe();
          return firstServerSnap.then(uploadLocal); // anything saved while offline or before an update
        })
        .catch(fail);
    }
    emit();
  });

  return { saveRecord, deleteRecord, saveSettings, turnOn, join, turnOff, status: () => ({ ...status }) };
}
