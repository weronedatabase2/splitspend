# SplitSpend 💸

**Live demo:** https://weronedatabase2.github.io/splitspend/ (GitHub Pages, served from `main`)

A hybrid of **Spendee** and **Splitwise** in one self-hosted app:

- **Spendee side:** wallets (shared + personal), categories with icons/colors,
  monthly budgets with progress, multi-currency, transfers, recurring expenses,
  reports & charts, CSV export.
- **Splitwise side:** groups (family / trip / friends), expenses with payer +
  four split modes (equal / exact amounts / percentages / shares), per-member
  balances, **debt simplification** ("who should pay whom"), settlements,
  comments on expenses, activity feed, CSV export.

## Stack (no paid services, no external database)

| Layer | Technology |
|---|---|
| Frontend | Static SPA (vanilla JS) — hostable on Google AI Studio or any static host |
| Backend | Google Apps Script (V8 runtime) |
| Database | Google Sheets (one spreadsheet, 15 tables) |
| Auth | Sheets-backed accounts, salted+hashed passwords, session tokens |
| Password reset | Email via `MailApp` (from the script owner's Google account) |
| Real-time | **MQTT over WebSocket** (free public EMQX broker) + polling fallback |
| Auto-deploy | `scripts/sync-backend.js` watcher → git auto-push to GitHub + `clasp push` to Apps Script |

## Repository layout

```
backend/    Google Apps Script code (.gs files) — pushed to GAS via clasp
frontend/   Static SPA (index.html + js/ + css/ + config.js)
scripts/    setup-gas.sh, watch.sh, stop-watch.sh, sync-backend.js
docs/       SETUP.md (step-by-step), ARCHITECTURE.md (data model + API)
```

## Quick start

Follow **docs/SETUP.md** — it covers:

1. Linking this repo to a Google Apps Script project (`scripts/setup-gas.sh`)
2. Deploying the web app and pasting the `/exec` URL into `frontend/config.js`
3. Starting the auto-push watcher (`scripts/watch.sh`)
4. Hosting the frontend (Google AI Studio or any static host)
5. Registering users, creating groups, inviting members

## Feature checklist

- [x] User registration / login / password reset via email
- [x] Accounts stored in Google Sheets (no external DB)
- [x] Groups: family / trip / friends, invite codes, member management
- [x] Expenses: payer, category, wallet, note, date, multi-currency + FX rates
- [x] Split modes: equal, exact amounts, percentages, shares
- [x] Income and wallet-transfer entry types
- [x] Balances + debt simplification + recorded settlements
- [x] Comments on expenses, activity feed
- [x] Wallets with computed balances (opening balance + income − expenses ± transfers)
- [x] Monthly budgets (overall + per category) with progress bars
- [x] Recurring expenses (daily time-driven trigger materialises them)
- [x] Reports: category doughnut, 6-month trend, per-member totals
- [x] CSV export (expenses + splits + settlements)
- [x] Real-time updates via WebSocket (MQTT) with polling fallback
- [x] Auto git-push to GitHub + auto `clasp push` on every backend change

See docs/ARCHITECTURE.md for the data model and API reference.