# ClearLog — Craving & Smoke Tracker (Android PWA)

An installable, **100% offline** Android web app for recording smoking cravings and smoked events, backfilling past history, and seeing how both are distributed across the day and trending over time.

## Features
- **Two quick one-tap buttons** (`Craving` & `Smoked`) for instant logging with haptic feedback, live timers, and an Undo / Details snackbar.
- **Full history & backfill**: add past events with date/time pickers or quick offsets (`15m ago`, `30m ago`, `1h ago`, `3h ago`, `Yesterday`), plus optional intensity (1–5), trigger tags, and notes. Edit or delete any entry anytime.
- **Interactive offline charts**:
  - **Distribution over the day**: 24-hour grouped bar chart (Total or Avg/day) and Time Blocks view (`Morning`, `Midday`, `Afternoon`, `Evening`, `Night`) with automatic peak-hour callouts.
  - **Trend over time**: daily bars + smooth moving-average curve across `7D`, `14D`, `30D`, `90D`, or `All`, with period-over-period change badges.
  - **Weekday & Trigger breakdowns**: spot workday vs weekend patterns and top triggers.
- **Private & offline-first**: all data is stored locally on your device (IndexedDB with `localStorage` fallback). Export/import JSON or export CSV anytime from Settings.
- **Android shortcuts**: long-press the installed home screen icon for quick `Log Craving` and `Log Smoked` shortcuts.

## Run Locally on Your PC
Since no build step is required, serve the folder over HTTP using any static server (note: `serviceWorker` and ES modules require HTTP/HTTPS, not `file://`).

For example, with PowerShell or VS Code **Live Server**, or deploy the folder directly to a free HTTPS host like GitHub Pages / Netlify / Cloudflare Pages.

## Install on Android Chrome
1. Host this folder on any **HTTPS** URL (recommended so Android Chrome enables full offline PWA installation and home-screen shortcuts — e.g. drag-and-drop the folder to Netlify Drop, or push to GitHub Pages).
2. Open the URL in **Chrome on Android**.
3. Tap the **Install** icon in ClearLog's header (or Chrome menu `⋮` → **Install app** / **Add to Home screen**).
4. Launch ClearLog from your home screen — it opens full-screen without a browser bar and works offline.
