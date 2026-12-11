// Sends MaPets reminder notifications.
//
// Runs every 15 minutes (see .github/workflows/reminders.yml). For every device that turned
// notifications on, once it is past that device's chosen reminder time (default 09:00, in its
// own time zone), it sends one notification listing what is due that day, tomorrow, or overdue,
// then remembers that it has done so for that date.
//
// Secrets (GitHub → Settings → Secrets and variables → Actions):
//   FIREBASE_SERVICE_ACCOUNT  the JSON key from Firebase → Project settings → Service accounts
//   VAPID_PRIVATE_KEY         private half of the key whose public half is in mapets/app.js
//
// DRY_RUN=1 prints the notifications instead of sending them.

import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import * as webpushModule from 'web-push';

const webpush = webpushModule.default ?? webpushModule;

const VAPID_PUBLIC_KEY = 'BNDb_h9N_aYuHgYZACdg1mf3WrSnbVo3SGG3XqPcoW9cg3jYTjh1WtpMtT_YDU5sMjiko0QP_xcN-uR-WNzmbWk';
const SITE = 'https://mhaizad03-cmd.github.io/haizad-claude-video/mapets/';
const DEFAULT_TIME = '09:00';
const OVERDUE_DAYS = [1, 3, 7, 14, 30];
const DRY = process.env.DRY_RUN === '1';
const emulator = !!process.env.FIRESTORE_EMULATOR_HOST;

const sa = process.env.FIREBASE_SERVICE_ACCOUNT;
const vapidPrivate = process.env.VAPID_PRIVATE_KEY;
if (!emulator && (!sa || !vapidPrivate)) {
  console.log('Reminder secrets are not set up yet (FIREBASE_SERVICE_ACCOUNT, VAPID_PRIVATE_KEY). Nothing to do.');
  process.exit(0);
}

initializeApp(sa ? { credential: cert(JSON.parse(sa)) } : { projectId: process.env.GCLOUD_PROJECT || 'demo-mapets' });
const db = getFirestore();
if (vapidPrivate) webpush.setVapidDetails(SITE, VAPID_PUBLIC_KEY, vapidPrivate);

const now = process.env.NOW ? new Date(process.env.NOW) : new Date();

function localNow(tz) {
  let f;
  const opts = { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
  try { f = new Intl.DateTimeFormat('en-CA', { ...opts, timeZone: tz }); }
  catch { f = new Intl.DateTimeFormat('en-CA', { ...opts, timeZone: 'UTC' }); }
  const p = Object.fromEntries(f.formatToParts(now).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
}

const toMinutes = (hhmm) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm || '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : toMinutes(DEFAULT_TIME);
};

const dayNum = (iso) => { const [y, m, d] = iso.split('-').map(Number); return Date.UTC(y, m - 1, d) / 864e5; };

function describe(days, repeat) {
  if (days === 0) return 'due today';
  if (days === 1) return repeat === '1d' ? null : 'due tomorrow'; // daily items: no heads-up the day before
  if (days < 0 && OVERDUE_DAYS.includes(-days)) return -days === 1 ? '1 day overdue' : `${-days} days overdue`;
  return null;
}

function buildMessage(items) {
  if (items.length === 1) {
    const [it] = items;
    return { title: `${it.pet}: ${it.title}`, body: it.when[0].toUpperCase() + it.when.slice(1), tag: 'mapets-due' };
  }
  const lines = items.slice(0, 4).map((it) => `${it.pet} · ${it.title} — ${it.when}`);
  if (items.length > 4) lines.push(`and ${items.length - 4} more`);
  return { title: `${items.length} pet reminders`, body: lines.join('\n'), tag: 'mapets-due' };
}

async function send(sub, payload) {
  if (DRY || !vapidPrivate) {
    console.log(`[dry run] → ${sub.endpoint.slice(0, 48)}…`, JSON.stringify(payload));
    if (vapidPrivate || process.env.CHECK_ENCRYPTION) {
      // Prove the payload can be encrypted for this subscription.
      webpush.generateRequestDetails(sub, JSON.stringify(payload), {
        vapidDetails: { subject: SITE, publicKey: VAPID_PUBLIC_KEY, privateKey: vapidPrivate || process.env.CHECK_ENCRYPTION },
      });
    }
    return;
  }
  await webpush.sendNotification(sub, JSON.stringify(payload), { TTL: 6 * 3600, urgency: 'normal' });
}

let sent = 0, checked = 0;
const families = await db.collection('families').get();
for (const fam of families.docs) {
  const data = fam.data();
  const devices = Object.entries(data.push || {});
  if (!devices.length) continue;

  // Only read the family's records if some device is due for its daily check.
  const due = devices
    .map(([uid, dev]) => ({ uid, dev, local: localNow(dev.tz || 'UTC') }))
    .filter(({ uid, dev, local }) => local.minutes >= toMinutes(dev.time) && data.pushSent?.[uid] !== local.date);
  if (!due.length) continue;

  const [petsSnap, recSnap] = await Promise.all([
    fam.ref.collection('pets').select('name').get(),
    fam.ref.collection('records').where('dueDate', '>', '').select('dueDate', 'title', 'type', 'petId', 'repeat').get(),
  ]);
  const pets = new Map(petsSnap.docs.map((d) => [d.id, d.get('name') || 'Your pet']));
  const records = recSnap.docs.map((d) => d.data()).filter((r) => pets.has(r.petId));

  const updates = {};
  for (const { uid, dev, local } of due) {
    checked++;
    updates[`pushSent.${uid}`] = local.date;
    const items = records
      .map((r) => ({ r, when: describe(dayNum(r.dueDate) - dayNum(local.date), r.repeat) }))
      .filter((x) => x.when)
      .sort((a, b) => a.r.dueDate.localeCompare(b.r.dueDate))
      .map(({ r, when }) => ({ pet: pets.get(r.petId), title: r.title || 'Reminder', when }));
    if (!items.length) continue;
    try {
      await send(dev.sub, { ...buildMessage(items), url: './#/upcoming' });
      sent++;
    } catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) {
        console.log(`Subscription for ${uid} in ${fam.id} expired; removing it.`);
        updates[`push.${uid}`] = FieldValue.delete();
      } else {
        console.error(`Failed to notify ${uid} in ${fam.id}:`, e.statusCode || '', e.body || e.message);
        delete updates[`pushSent.${uid}`]; // try again next hour
      }
    }
  }
  if (Object.keys(updates).length) await fam.ref.update(updates);
}

console.log(`Checked ${checked} device(s), sent ${sent} notification(s).`);
