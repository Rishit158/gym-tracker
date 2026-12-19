# Gym Tracker

An offline-only app for logging gym sessions (exercises, weight × reps) and body weight. It's a Progressive Web App: plain HTML/CSS/JS with no dependencies and no build step.

## Files
- `index.html`: page shell
- `css/styles.css`: light and dark theme, layout
- `js/app.js`: screens, storage (IndexedDB) and backup
- `sw.js`: service worker that caches the app so it runs with no connection
- `manifest.webmanifest` and `icons/`: what Android needs to install it as an app

## Run locally
```
python -m http.server 5173 --bind 127.0.0.1
```
Then open http://localhost:5173.

## Install on Android
1. Host this folder on any HTTPS static host (for example GitHub Pages). Chrome only installs apps served over HTTPS.
2. On the phone, open the URL in Chrome, then use the ⋮ menu and tap **Add to Home screen** (or **Install app**).
3. From then on it opens from the home screen and works fully offline. Your data never leaves the phone; the host only serves the app's files.

## Updating the app
After changing any file, bump `VERSION` in `sw.js`, then redeploy. The phone picks up the new version the next time the app is opened online, and it takes effect on the following launch.

## Data and backup
- Everything is stored in the browser's IndexedDB on the phone.
- Uninstalling the app or clearing Chrome's site data deletes it. Use **Settings → Export data** regularly and keep the file somewhere safe.
- **Import data** replaces everything with the contents of a backup file.
