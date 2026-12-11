# MaPets

A minimalist, installable app for keeping your pets' info in one place:

- **Pet profiles**: photo, species, breed, sex, birthday, weight, colour, microchip, allergies, vet contact, notes
- **Records**: vaccines, vet visits, medication, weight, grooming, notes
- **Upcoming**: records with a "next due" date, with overdue and due-soon badges
- **Weight trend** chart, light and dark mode, kg/lb, works offline
- **Backup**: export to a JSON file and restore it
- **Family sync** (optional): share the same pets with your partner, live, via Firebase
- **Repeating reminders**, **photo gallery**, **attachments** (photos/PDFs) on records
- **Expenses** with monthly/yearly totals by pet and category
- **Who added it**, **feeding info**, **search**, and a **shareable pet summary** (text or PDF)
- **Reminder notifications** (see below)

Live: https://mhaizad03-cmd.github.io/haizad-claude-video/

## Family sync setup (one time)

1. Create a Firebase project at https://console.firebase.google.com
2. **Authentication** → Sign-in method → enable **Anonymous**
3. **Firestore Database** → Create database (production mode)
4. Firestore → **Rules** → paste the contents of `firestore.rules` → Publish
5. Project settings → Your apps → add a **Web** app, copy its `firebaseConfig`
   into `firebase-config.js` (replace `export default null;` with `export default { ... };`)

With `firebase-config.js` left as `null`, MaPets works as a single-device app.

Each device signs in anonymously. A family's id is its invite code: one person
taps **Create a family**, the other taps **Join with a code**.

## Reminder notifications (one time)

A GitHub Actions job (`.github/workflows/reminders.yml`, code in `reminders/`) runs every 15 minutes
and sends each device that turned notifications on one push notification per day,
after its chosen reminder time (default 9:00, in its own time zone), for anything due today, tomorrow, or overdue.

It needs two repository secrets (Settings → Secrets and variables → Actions):

- `FIREBASE_SERVICE_ACCOUNT`: Firebase → Project settings → Service accounts → Generate new private key (paste the whole JSON)
- `VAPID_PRIVATE_KEY`: the private half of the key whose public half is in `mapets/app.js`

Until both are set, the job does nothing.

## Run locally

```sh
cd mapets && python3 -m http.server 8000
```
