#!/usr/bin/env node
/**
 * sync-backend.js — zero-dependency dev watcher for SplitSpend.
 *
 * Watches the project with fs.watch (recursive). On any change (debounced):
 *   1. git add -A && git commit && git push        → auto-pushes to GitHub
 *   2. If backend/ changed AND clasp is logged in  → clasp push --force
 *      (auto-syncs code to the Google Apps Script project)
 *
 * Usage:
 *   node scripts/sync-backend.js            (foreground)
 *   scripts/watch.sh                        (background, with pid file)
 *
 * Requirements for the clasp step: `npm i -g @google/clasp` and `clasp login`
 * (one-time, opens a browser). Until then, git push still works and the
 * clasp step is skipped with a log line.
 */

const fs = require('fs');
const path = require('path');
const { execSync, spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const DEBOUNCE_MS = 1500;
const LOG_EVERY_MS = 10 * 60 * 1000; // heartbeat log

let pending = false;
let timer = null;
let lastCommit = null;
let backendChanged = false;
let changes = 0;

function log(msg) {
  console.log(`[watch ${new Date().toISOString()}] ${msg}`);
}

function sh(cmd, opts = {}) {
  try {
    return execSync(cmd, {
      cwd: ROOT,
      stdio: opts.verbose ? 'inherit' : 'pipe',
      encoding: 'utf8',
      timeout: 120000,
      env: Object.assign({}, process.env, { GIT_TERMINAL_PROMPT: '0' })
    }).trim();
  } catch (err) {
    return { failed: true, message: (err.stderr || err.message || String(err)).toString().trim().split('\n')[0] };
  }
}

function claspReady() {
  // clasp stores credentials in ~/.clasprc.json
  const home = process.env.HOME || process.env.USERPROFILE || '';
  return fs.existsSync(path.join(home, '.clasprc.json'));
}

function gitPushAndCommit() {
  const status = sh('git status --porcelain');
  if (typeof status === 'object' && status.failed) {
    log('git status failed: ' + status.message);
    return;
  }
  if (!status) {
    // Nothing changed on disk, but maybe earlier commits are unpushed.
    const ahead = sh('git rev-list --count @{u}..HEAD 2>/dev/null || echo 0');
    if (String(ahead).trim() !== '0') {
      const res = sh('git push origin HEAD 2>&1');
      log(typeof res === 'object' ? 'git push failed: ' + res.message : 'pushed ' + ahead + ' queued commit(s)');
    }
    return;
  }

  changes++;
  sh('git add -A');
  const summary = sh('git status --porcelain').split('\n').filter(Boolean).slice(0, 8).join(' | ');
  const msg = 'auto: ' + changes + ' change set(s) @ ' + new Date().toISOString() +
    (summary ? ' — ' + summary.slice(0, 180) : '');
  const commitRes = sh('git commit -m ' + JSON.stringify(msg));
  if (typeof commitRes === 'object') {
    log('git commit failed: ' + commitRes.message);
    return;
  }
  lastCommit = sh('git rev-parse --short HEAD');
  log('committed ' + lastCommit + ' (' + summary.slice(0, 120) + ')');

  const pushRes = sh('git push origin HEAD 2>&1');
  if (typeof pushRes === 'object') {
    log('git push failed: ' + pushRes.message + ' (will retry on next change)');
  } else {
    log('pushed to GitHub ✔');
  }
}

function claspPush() {
  if (!backendChanged) return;
  backendChanged = false;
  if (!claspReady()) {
    log('clasp not logged in yet — run: clasp login  (see docs/SETUP.md)');
    return;
  }
  if (!fs.existsSync(path.join(ROOT, 'backend', '.clasp.json'))) {
    log('backend not linked to an Apps Script project yet — run scripts/setup-gas.sh');
    return;
  }
  const res = sh('npx --yes @google/clasp push --force 2>&1', { verbose: false });
  if (typeof res === 'object') {
    log('clasp push failed: ' + res.message);
  } else {
    log('clasp push → Google Apps Script ✔');
  }
}

function onChange(filePath) {
  const rel = path.relative(ROOT, filePath);
  if (/(^|[\\/])node_modules([\\/])|\.git([\\/])/.test(rel)) return;
  if (/^backend[\\/]/.test(rel)) backendChanged = true;
  changes++;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    pending = false;
    gitPushAndCommit();
    claspPush();
  }, DEBOUNCE_MS);
}

/* ---------- startup ---------- */

function ensureGit() {
  if (!fs.existsSync(path.join(ROOT, '.git'))) {
    log('.git not found — run: git init -b main && git remote add origin <url>  (see docs/SETUP.md)');
    return;
  }
  // Initial commit if the repo is empty.
  const status = sh('git status --porcelain 2>&1');
  if (typeof status !== 'object' && status) onChange(path.join(ROOT, '.git-init-marker'));
}

function heartbeat() {
  setInterval(() => {
    const ahead = sh('git rev-list --count @{u}..HEAD 2>/dev/null || echo ?');
    log(`alive — watching ${ROOT} — unpushed commits: ${String(ahead).trim()} — backend dirty: ${backendChanged}`);
  }, LOG_EVERY_MS);
}

function main() {
  log('watching for changes in ' + ROOT);
  ensureGit();
  heartbeat();

  const dirs = ['backend', 'frontend', 'docs', 'scripts'];
  dirs.forEach(d => {
    const p = path.join(ROOT, d);
    if (fs.existsSync(p)) {
      fs.watch(p, { recursive: true }, (event, filename) => {
        if (!filename) return;
        onChange(path.join(p, filename.toString()));
      });
      log('watching ' + d + '/');
    }
  });
  ['README.md', '.gitignore'].forEach(f => {
    const p = path.join(ROOT, f);
    if (fs.existsSync(p)) {
      try { fs.watchFile(p, { interval: 2000 }, () => onChange(p)); } catch (e) {}
    }
  });

  process.on('SIGINT', () => { log('stopped'); process.exit(0); });
  process.on('SIGTERM', () => { log('stopped'); process.exit(0); });
}

main();