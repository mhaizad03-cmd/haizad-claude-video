# Pawfile

A minimalist, installable app for keeping your pets' info in one place:

- **Pet profiles**: photo, species, breed, sex, birthday (age is worked out for you), weight, colour, microchip, allergies, vet contact, notes
- **Records**: vaccines, vet visits, medication, weight, grooming, notes
- **Reminders**: give a record a "next due" date and it shows up under **Upcoming**, with overdue and due-soon badges
- **Weight trend** chart
- **Backup**: export to a JSON file and restore it later
- Light and dark mode, kg/lb, works offline

Your data is stored only on your device (IndexedDB). Nothing is sent anywhere.

## Run locally

```sh
cd pawfile && python3 -m http.server 8000
# open http://localhost:8000
```

## Install on your phone

A PWA has to be served over HTTPS (GitHub Pages, Netlify, Vercel, Cloudflare Pages…). Once it's hosted:

- **iPhone**: open it in Safari, tap **Share**, then **Add to Home Screen**
- **Android**: open it in Chrome, tap the menu, then **Install app**

No build step. It's plain HTML, CSS and JS.
