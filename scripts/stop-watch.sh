#!/usr/bin/env bash
# stop-watch.sh — stop the background auto-sync watcher.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PIDFILE="$ROOT/scripts/.watch.pid"

if [ -f "$PIDFILE" ]; then
  PID="$(cat "$PIDFILE")"
  if kill -0 "$PID" 2>/dev/null; then
    kill "$PID" && echo "Watcher stopped (pid $PID)."
  else
    echo "Watcher not running (stale pid file)."
  fi
  rm -f "$PIDFILE"
else
  echo "No pid file — watcher is not running."
fi