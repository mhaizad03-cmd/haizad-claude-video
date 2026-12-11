// Family sync for MaPets, built on Firebase (anonymous auth + Firestore).
//
// Layout in Firestore:
//   users/{uid}                    { familyId }
//   families/{familyId}            { members: [uid, ...], createdAt,
//                                    push: { uid: { sub, tz, name } },   // reminder notifications
//                                    pushSent: { uid: 'YYYY-MM-DD' } }   // written by the reminder job
//   families/{familyId}/pets/{id}
//   families/{familyId}/records/{id}   records, plus photos/documents marked { _file: true }
//
// Photos and documents live in the records collection (flagged with _file) so the
// existing security rules cover them without any change in the Firebase console.
//
// The family code doubles as the family's document id. Only people who
// know it can join (see firestore.rules).

const V = '13.4.0';
const { initializeApp } = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-app.js`);
const { getAuth, onAuthStateChanged, signInAnonymously, connectAuthEmulator } = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-auth.js`);
const {
  initializeFirestore, connectFirestoreEmulator, persistentLocalCache, persistentMultipleTabManager,
  doc, collection, getDoc, setDoc, updateDoc, deleteDoc, onSnapshot, arrayUnion, arrayRemove, serverTimestamp, deleteField,
} = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-firestore.js`);

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
// Local list -> Firestore collection it is stored in.
const KINDS = { pets: 'pets', records: 'records', files: 'records' };

export const formatCode = (id) => (id ? `${id.slice(0, 5)}-${id.slice(5)}` : '');
export const normalizeCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

function newCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('');
}

const clean = (o) => JSON.parse(JSON.stringify(o)); // Firestore rejects undefined values
const withTimeout = (p, ms, msg) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]);
const OFFLINE = 'No connection. Try again when you are online.';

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

  const status = { ready: false, familyId: null, members: 0, online: navigator.onLine, error: '', pushOn: false };
  const known = { pets: new Map(), records: new Map(), files: new Map() }; // id -> JSON last seen in the cloud
  let unsubs = [];
  let uid = null;

  const emit = () => hooks.onStatus({ ...status });
  const fail = (e) => { console.error('[sync]', e); status.error = e?.message || String(e); emit(); };

  addEventListener('online', () => { status.online = true; emit(); });
  addEventListener('offline', () => { status.online = false; emit(); });

  function stop() {
    unsubs.forEach((u) => u());
    unsubs = [];
    Object.values(known).forEach((m) => m.clear());
  }

  function take(kind, docs) {
    known[kind].clear();
    const items = docs.map((d) => {
      const data = { ...d.data(), id: d.id };
      known[kind].set(d.id, JSON.stringify(clean(data)));
      return data;
    });
    hooks.onData(kind, items);
  }

  function subscribe(familyId) {
    stop();
    status.familyId = familyId;
    emit();
    unsubs.push(onSnapshot(doc(db, 'families', familyId), (snap) => {
      const data = snap.data() || {};
      status.members = data.members?.length || 0;
      status.pushOn = !!data.push?.[uid];
      status.pushTime = data.push?.[uid]?.time || '';
      status.error = '';
      emit();
    }, fail));
    unsubs.push(onSnapshot(collection(db, 'families', familyId, 'pets'), (snap) => take('pets', snap.docs), fail));
    unsubs.push(onSnapshot(collection(db, 'families', familyId, 'records'), (snap) => {
      take('records', snap.docs.filter((d) => !d.data()._file));
      take('files', snap.docs.filter((d) => d.data()._file));
    }, fail));
  }

  /** Write whatever changed locally since the last cloud snapshot. */
  function push(state) {
    if (!status.familyId) return;
    for (const [kind, coll] of Object.entries(KINDS)) {
      const local = new Map((state[kind] || []).map((item) => [item.id, clean(kind === 'files' ? { ...item, _file: true } : item)]));
      for (const [id, item] of local) {
        const json = JSON.stringify(item);
        if (known[kind].get(id) === json) continue;
        known[kind].set(id, json);
        setDoc(doc(db, 'families', status.familyId, coll, id), item).catch(fail);
      }
      for (const id of [...known[kind].keys()]) {
        if (local.has(id)) continue;
        known[kind].delete(id);
        deleteDoc(doc(db, 'families', status.familyId, coll, id)).catch(fail);
      }
    }
  }

  async function createFamily(state) {
    const id = newCode();
    await withTimeout(setDoc(doc(db, 'families', id), { members: [uid], createdAt: serverTimestamp() }), 15000, OFFLINE);
    await setDoc(doc(db, 'users', uid), { familyId: id });
    subscribe(id);
    push(state);
    return id;
  }

  async function joinFamily(code, state, keepLocal) {
    const id = normalizeCode(code);
    if (id.length !== 10) throw new Error('Codes have 10 letters and numbers.');
    try {
      await withTimeout(updateDoc(doc(db, 'families', id), { members: arrayUnion(uid) }), 15000, OFFLINE);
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
    if (id && status.pushOn) await removePush().catch(() => {});
    stop();
    status.familyId = null;
    status.members = 0;
    status.pushOn = false;
    emit();
    if (!id) return;
    await setDoc(doc(db, 'users', uid), { familyId: null }).catch(fail);
    await updateDoc(doc(db, 'families', id), { members: arrayRemove(uid) }).catch(fail);
  }

  /** Register this device for reminder notifications. */
  async function setPush(sub, tz, name, time) {
    if (!status.familyId) throw new Error('Join or create a family first.');
    await withTimeout(updateDoc(doc(db, 'families', status.familyId), {
      [`push.${uid}`]: { sub: clean(sub), tz, name: name || '', time: time || '09:00', updatedAt: Date.now() },
    }), 15000, OFFLINE);
  }

  /** Change the time of day this device gets its reminders ("HH:MM", its own time zone). */
  async function setPushTime(time) {
    if (!status.familyId || !status.pushOn) return;
    await withTimeout(updateDoc(doc(db, 'families', status.familyId), {
      [`push.${uid}.time`]: time,
      [`push.${uid}.tz`]: Intl.DateTimeFormat().resolvedOptions().timeZone,
    }), 15000, OFFLINE);
  }

  async function removePush() {
    if (!status.familyId) return;
    await withTimeout(updateDoc(doc(db, 'families', status.familyId), {
      [`push.${uid}`]: deleteField(), [`pushSent.${uid}`]: deleteField(),
    }), 15000, OFFLINE);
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

  return { push, createFamily, joinFamily, leaveFamily, setPush, setPushTime, removePush, status: () => ({ ...status }) };
}
