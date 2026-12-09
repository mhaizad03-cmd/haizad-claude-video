// Family sync for MaPets, built on Firebase (anonymous auth + Firestore).
//
// Layout in Firestore:
//   users/{uid}                    { familyId }
//   families/{familyId}            { members: [uid, ...], createdAt }
//   families/{familyId}/pets/{id}
//   families/{familyId}/records/{id}
//
// The family code doubles as the family's document id. Only people who
// know it can join (see firestore.rules).

const V = '13.4.0';
const { initializeApp } = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-app.js`);
const { getAuth, onAuthStateChanged, signInAnonymously, connectAuthEmulator } = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-auth.js`);
const {
  initializeFirestore, connectFirestoreEmulator, persistentLocalCache, persistentMultipleTabManager,
  doc, collection, getDoc, setDoc, updateDoc, deleteDoc, onSnapshot, arrayUnion, arrayRemove, serverTimestamp,
} = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-firestore.js`);

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const COLLECTIONS = ['pets', 'records'];

export const formatCode = (id) => (id ? `${id.slice(0, 5)}-${id.slice(5)}` : '');
export const normalizeCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

function newCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('');
}

const clean = (o) => JSON.parse(JSON.stringify(o)); // Firestore rejects undefined values
const withTimeout = (p, ms, msg) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]);

/**
 * @param {object} config  Firebase web config
 * @param {object} hooks   { onData(kind, items), onStatus(status) }
 */
export function createSync(config, hooks) {
  const app = initializeApp(config);
  const auth = getAuth(app);
  const db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
  if (config.emulatorHost) { // local testing only
    connectAuthEmulator(auth, `http://${config.emulatorHost}:9099`, { disableWarnings: true });
    connectFirestoreEmulator(db, config.emulatorHost, 8080);
  }

  const status = { ready: false, familyId: null, members: 0, online: navigator.onLine, error: '' };
  const known = { pets: new Map(), records: new Map() }; // id -> JSON last seen in the cloud
  let unsubs = [];
  let uid = null;

  const emit = () => hooks.onStatus({ ...status });
  const fail = (e) => { console.error('[sync]', e); status.error = e?.message || String(e); emit(); };

  addEventListener('online', () => { status.online = true; emit(); });
  addEventListener('offline', () => { status.online = false; emit(); });

  function stop() {
    unsubs.forEach((u) => u());
    unsubs = [];
    COLLECTIONS.forEach((c) => known[c].clear());
  }

  function subscribe(familyId) {
    stop();
    status.familyId = familyId;
    emit();
    unsubs.push(onSnapshot(doc(db, 'families', familyId), (snap) => {
      status.members = snap.data()?.members?.length || 0;
      status.error = '';
      emit();
    }, fail));
    for (const c of COLLECTIONS) {
      unsubs.push(onSnapshot(collection(db, 'families', familyId, c), (snap) => {
        known[c].clear();
        const items = snap.docs.map((d) => {
          const data = { ...d.data(), id: d.id };
          known[c].set(d.id, JSON.stringify(clean(data)));
          return data;
        });
        hooks.onData(c, items);
      }, fail));
    }
  }

  /** Write whatever changed locally since the last cloud snapshot. */
  function push(state) {
    if (!status.familyId) return;
    for (const c of COLLECTIONS) {
      const local = new Map(state[c].map((item) => [item.id, clean(item)]));
      for (const [id, item] of local) {
        const json = JSON.stringify(item);
        if (known[c].get(id) === json) continue;
        known[c].set(id, json);
        setDoc(doc(db, 'families', status.familyId, c, id), item).catch(fail);
      }
      for (const id of [...known[c].keys()]) {
        if (local.has(id)) continue;
        known[c].delete(id);
        deleteDoc(doc(db, 'families', status.familyId, c, id)).catch(fail);
      }
    }
  }

  async function createFamily(state) {
    const id = newCode();
    await withTimeout(setDoc(doc(db, 'families', id), { members: [uid], createdAt: serverTimestamp() }), 15000, 'No connection. Try again when you are online.');
    await setDoc(doc(db, 'users', uid), { familyId: id });
    subscribe(id);
    push(state);
    return id;
  }

  async function joinFamily(code, state, keepLocal) {
    const id = normalizeCode(code);
    if (id.length !== 10) throw new Error('Codes have 10 letters and numbers.');
    try {
      await withTimeout(updateDoc(doc(db, 'families', id), { members: arrayUnion(uid) }), 15000, 'No connection. Try again when you are online.');
    } catch (e) {
      if (/permission|not.?found|no document/i.test(e.code || e.message)) throw new Error('That code doesn’t match a family. Check it and try again.');
      throw e;
    }
    await setDoc(doc(db, 'users', uid), { familyId: id });
    subscribe(id);
    if (keepLocal) push(state);
    return id;
  }

  async function leaveFamily() {
    const id = status.familyId;
    stop();
    status.familyId = null;
    status.members = 0;
    emit();
    if (!id) return;
    await setDoc(doc(db, 'users', uid), { familyId: null }).catch(fail);
    await updateDoc(doc(db, 'families', id), { members: arrayRemove(uid) }).catch(fail);
  }

  onAuthStateChanged(auth, async (user) => {
    if (!user) { signInAnonymously(auth).catch(fail); return; }
    uid = user.uid;
    try {
      const me = await getDoc(doc(db, 'users', uid));
      const familyId = me.data()?.familyId;
      if (familyId) subscribe(familyId);
    } catch (e) { fail(e); }
    status.ready = true;
    emit();
  });

  return { push, createFamily, joinFamily, leaveFamily, status: () => ({ ...status }) };
}
