#!/usr/bin/env bash
# setup-gas.sh — one-time setup that links this project to a Google Apps Script
# project and deploys it as a web app.
#
# Prereqs: Node.js + npm. This script installs @google/clasp globally if needed.
#
# What it does:
#   1. Installs clasp (if missing)
#   2. clasp login          ← opens a browser; sign in with the Google account
#                              that will OWN the backend + the Google Sheet DB
#   3. clasp create          ← creates the Apps Script project and writes
#                              backend/.clasp.json (the "link" between this
#                              folder and Google Apps Script)
#   4. clasp push            ← uploads all backend/*.gs files
#   5. Opens the script editor so you can deploy:
#        Deploy → New deployment → Web app
#        Execute as: Me | Who has access: Anyone
#      Then copy the /exec URL into frontend/config.js (APP_CONFIG.API_URL).
#
# After step 3, the watcher (scripts/watch.sh) keeps backend/ in sync
# automatically with `clasp push` on every change.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

echo "=== SplitSpend → Google Apps Script setup ==="

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is required. Install it first (https://nodejs.org)." >&2
  exit 1
fi

if ! command -v clasp >/dev/null 2>&1; then
  echo "Installing @google/clasp globally…"
  npm install -g @google/clasp
fi

if [ ! -f "$HOME/.clasprc.json" ]; then
  echo "Starting clasp login — a browser window will open for Google sign-in."
  clasp login
else
  echo "clasp already logged in (~/.clasprc.json exists). Skipping login."
fi

cd "$ROOT/backend"
if [ ! -f .clasp.json ]; then
  echo "Creating the Apps Script project (this writes backend/.clasp.json)…"
  clasp create --type webapp --title "SplitSpend API"
else
  echo "backend/.clasp.json already exists — project already linked."
fi

echo "Pushing backend code to Apps Script…"
clasp push --force

echo ""
echo "=== Next steps ==="
echo "1. Open the script:  clasp open   (or visit https://script.google.com)"
echo "2. Deploy → New deployment → Web app"
echo "     Execute as: Me"
echo "     Who has access: Anyone"
echo "3. Copy the web app URL (ends in /exec) into frontend/config.js → APP_CONFIG.API_URL"
echo "4. Start the watcher:  scripts/watch.sh"
echo ""
echo "The first API call will auto-create the 'SplitSpend DB' spreadsheet"
echo "(see docs/SETUP.md for details)."