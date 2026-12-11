# Daily Tracking

An installable app (PWA) for recording daily sales and submission cases.

**Sales tab**
- Add a sale: one or more customer types (C, D, New, MNP, TR, PC, DS, PMJ, CD One Pro, CD One Ultra),
  optionally one or more plans (60SE, 80, 100, Supp, New, FWA, Convergence, Fibre), number, alternate number,
  remarks and photo attachments. The date is filled in with today's date automatically.
- A sale shows its choices in the order they were ticked, with customer C or D always first (C in blue, D in yellow).
  Sales saved when C and D were plans show them as customers.
- The sales total counts only sales with customer New, MNP or TR (other sales are still recorded and listed).
- Filter by date, see the day's total and counts by customer type and plan; tap a count to filter.
  Choose which types and plans appear in the summary in the ⋯ menu (Show on sales summary).

**Cases tab** (submission report cases)
- Add a case: submission type (Request, Complain, or your own types), case progress (In progress,
  Resolved, Rejected), phone number, case ID, remarks and photo attachments, dated today automatically.
- The day's summary counts cases by type and by progress; tap a count to filter.
- Add your own submission types with "+ New type" in the form, or manage them in the ⋯ menu.

**Report tab**
- Monthly sales report for January to December of any year: sales per month, with counts
  by customer type and plan, and a Share button for each month.

**Cloud backup** (⋯ menu)
- Turn it on to keep a copy of all sales, cases, photos and settings in the cloud. You get a 10-character
  backup code; enter it on a new phone (or after a reinstall) with "I already have a code" to get everything back.
  Phones using the same code stay in sync.
- Uses the same Firebase project as MaPets (`firebase-config.js`) and works with MaPets' existing
  `firestore.rules`: each backup is a `families/{code}` document with `app: 'daily-tracking'`, and its sales,
  cases, photos and settings are documents in its `records` collection (see `cloud.js`). No Firebase console
  changes are needed.

Also: share a day's summary, export CSV (sales or cases, one day or all), and backup/restore files including photos.
Works offline; changes upload when back online.

Live: https://mhaizad03-cmd.github.io/haizad-claude-video/daily-tracking/
