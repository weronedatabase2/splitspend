#!/usr/bin/env bash
# watch.sh — start the auto-sync watcher (git auto-push + clasp push) in the background.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PIDFILE="$ROOT/scripts/.watch.pid"
LOG="$ROOT/scripts/.watch.log"

if [ -f "$PIDFILE" ] && kill -0 "$(cat "$PIDFILE")" 2>/dev/null; then
  echo "Watcher already running (pid $(cat "$PIDFILE")). Use scripts/stop-watch.sh to stop."
  exit 0
fi

nohup node "$ROOT/scripts/sync-backend.js" >> "$LOG" 2>&1 &
echo $! > "$PIDFILE"
echo "Watcher started (pid $(cat "$PIDFILE")). Log: $LOG"
echo "Tail with: tail -f $LOG"