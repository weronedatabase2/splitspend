# SplitSpend — Google Apps Script & Google Sheets Setup

This file walks through linking this project to Google Apps Script, deploying the backend, and preparing the frontend for hosting on AI Studio.

---

## 1. Google Apps Script Project

### 1.1 Install the clasp tool
```bash
npm install -g @google/clasp
```

### 1.2 Log in
```bash
clasp login
```
A browser window opens — sign in with the Google account that **will own the Apps Script project** and the Google Sheet database. The credential file (`~/.clasprc.json`) is saved locally.

### 1.3 Create and link the Apps Script project
```bash
# From the repo root
cd backend
clasp create --type webapp --title "SplitSpend API"
```
This creates the Apps Script project and writes a `.clasp.json` file in `backend/`.

### 1.4 Push the initial backend code
```bash
clasp push --force
```

### 1.5 Open the script editor
```bash
clasp open
```
This opens the script editor in a browser tab.

---

## 2. Deploy the web app

1. In the script editor, click **Deploy** → **New deployment**.
2. **Kind:** Web app
3. **Execute as:** `Me`
4. **Who has access:** `Anyone` (or `Only you` if you will be the only user)
5. Click **Deploy**.
6. When prompted, **authorize the script** (click the warning, choose your account, allow).

**After deployment**, copy the **Web app URL** — it ends in `/exec`, e.g.:

```
https://script.google.com/macros/s/AKfycbXYZ123abc456defGHI789/jcrx/exec
```

---

## 3. Wire the URL into the frontend

Edit `frontend/config.js` and set the `API_URL`:

```js
window.APP_CONFIG = {
  API_URL: 'https://script.google.com/macros/s/AKfycbXYZ123abc456defGHI789/jcrx/exec',
  ...
};
```

> **Tip:** You can also set this via **Script properties** in Apps Script editor → Project Settings → Script properties, then read it with `PropertiesService.getScriptProperties().getProperty('FRONTEND_URL')`. The code checks `APP_CONFIG.API_URL` first, then falls back to the script property.

---

## 4. Initialize the backend spreadsheet

The first time the web app receives a request that needs a database, it creates a spreadsheet named **SplitSpend DB** and stores its ID in script properties. You can also pre-create it:

1. Open **Apps Script editor** → **File** → **New** → **Spreadsheet**.
2. Name it **SplitSpend DB**.
3. Share it with the script's service account (if you use domain-wide delegation) or leave it unshared (the app creates rows anonymously).
4. Run `setupDatabase` once from the editor (or visit the app URL; the first `/exec?action=setupDatabase` call will auto-create the sheets and default categories).

The spreadsheet contains 15 worksheets matching the SCHEMA in `backend/Code.gs`:
- Users, Sessions, ResetTokens, Groups, GroupMembers, Expenses, ExpenseSplits, Payments, Comments, Activity, Categories, Wallets, Budgets, Recurring, Meta

---

## 5. Start the auto-sync watcher (git + clasp push)

Whenever you edit files in `backend/`, the watcher auto-commits to GitHub **and** pushes to the Google Apps Script project.

```bash
# Start in background
scripts/watch.sh
```

To stop:
```bash
scripts/stop-watch.sh
```

The watcher also runs `clasp push --force` (if clasp is logged in) so your changes appear in the live web app immediately.

---

## 6. Host the frontend on AI Studio

1. Open **Google AI Studio** (or any static‑hosting platform).
2. Upload the `frontend/` folder contents (or point the repo at your GitHub).
3. The site will be served over HTTPS. Paste that URL into `frontend/config.js` → `APP_CONFIG.API_URL` if you used a custom domain, or keep the Apps Script URL if AI Studio gives you a static-site URL and you want to keep the GAS backend.

---

## 7. First‑time user flow

1. Visit the frontend URL → **Sign up** (name + email + password).
2. The app auto‑creates a `SplitSpend DB` spreadsheet if it does not exist yet.
3. Log in → **Create a group** (family, trip, friends) → get an invite code.
4. Share the invite code with other people; they join → start adding expenses.

---

## 8. Common troubleshooting

| Symptom | Fix |
|---|---|
| `UNAUTHORIZED` on every request | Ensure `clasp push --force` ran after the last backend edit. Run `scripts/watch.sh` to sync. |
| `NOT CONFIGURED` (API_URL missing) | Set `APP_CONFIG.API_URL` in `frontend/config.js` to the web‑app `/exec` URL. |
| `BUSY` errors on concurrent expense saves | The backend uses script locks — retry in a few seconds. |
| Email reset not arriving | Check the Google Workspace / Gmail quota for `MailApp`. Free consumer accounts have a ~100‑recipient daily limit. |
| Real‑time updates feel slow | The polling fallback runs every 30 s (`config.POLL_MS`). WebSocket (MQTT) is instant when the broker is reachable. |

---

## Next steps after setup

- Run `scripts/setup-gas.sh` again anytime you need to re‑link `backend/` to a different Apps Script project.
- Edit expenses, create budgets, add recurring templates — everything persists in the Google Sheet.
- Use the **Reports** tab to view charts, export CSV, and track 6‑month trends.
- Invite more members via the group's invite code; their changes appear in real time.
