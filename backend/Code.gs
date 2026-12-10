/**
 * SplitSpend — the "Spendee × Splitwise" hybrid expense tracker.
 * Backend: Google Apps Script + Google Sheets (no external database).
 *
 * This file: HTTP entry points, action router, shared constants, error handling.
 *
 * All business logic lives in the other .gs files:
 *   Db.gs        – schema-driven Google Sheets table layer (with locking + cache)
 *   Auth.gs      – registration, login, sessions, password reset via email
 *   Groups.gs    – groups (family / trip / friends), members, invites
 *   Expenses.gs  – expenses, income, transfers, splits, payments, comments, activity
 *   Money.gs     – currency conversion, split computation, debt simplification
 *   Wallets.gs   – wallets, budgets, recurring expenses
 *   Reports.gs   – summaries, trends, CSV export, exchange rates
 *   Mailer.gs    – email templates (welcome, password reset)
 *   Setup.gs     – one-time database bootstrap + time-driven triggers
 */

var APP_NAME = 'SplitSpend';
var APP_VERSION = 1;
var SESSION_TTL_DAYS = 30;
var RESET_TTL_MINUTES = 30;
var LOGIN_FAIL_MAX = 8;
var LOGIN_FAIL_LOCK_MINUTES = 15;
var MAX_LIST_LIMIT = 500;

/**
 * Base URL of the hosted frontend. Used for password-reset emails.
 * Prefer setting a script property FRONTEND_URL (App Settings > Script properties)
 * so you don't have to edit code on every redeploy.
 */
var FRONTEND_URL_FALLBACK = 'https://YOUR-FRONTEND-URL';

/* ------------------------------------------------------------------ */
/* HTTP entry points                                                  */
/* ------------------------------------------------------------------ */

function doGet(e) {
  return handleRequest_(e);
}

function doPost(e) {
  return handleRequest_(e);
}

/**
 * Parse the incoming request into { action, token, payload, callback }.
 * Supports both POST (JSON body) and GET (query params, used for the JSONP
 * fallback transport so the frontend works from any origin without CORS).
 */
function parseRequest_(e) {
  var req = { action: '', token: '', payload: {}, callback: '', method: 'GET' };
  if (!e) return req;

  if (e.postData && e.postData.contents) {
    req.method = 'POST';
    var body;
    try {
      body = JSON.parse(e.postData.contents);
    } catch (err) {
      throw apiError_('BAD_REQUEST', 'Malformed JSON body.');
    }
    req.action = body.action || '';
    req.token = body.token || '';
    req.payload = body.payload || {};
    return req;
  }

  var p = e.parameter || {};
  req.method = 'GET';
  req.action = p.action || '';
  req.token = p.token || '';
  if (p.payload) {
    try {
      req.payload = JSON.parse(p.payload);
    } catch (err) {
      throw apiError_('BAD_REQUEST', 'Malformed payload parameter.');
    }
  }
  if (p.callback) {
    if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(p.callback)) {
      throw apiError_('BAD_REQUEST', 'Invalid JSONP callback name.');
    }
    req.callback = p.callback;
  }
  return req;
}

/** Central dispatcher. Uses a switch so cross-file function references are safe. */
function dispatch_(req) {
  var a = req.action;
  var payload = req.payload || {};

  /* ---- public / auth ---- */
  if (a === 'ping') return { pong: true, version: APP_VERSION, serverTime: new Date().toISOString() };
  if (a === 'setupDatabase') return setupDatabase_();
  if (a === 'register') return Auth.register_(payload);
  if (a === 'login') return Auth.login_(payload);
  if (a === 'requestPasswordReset') return Auth.requestPasswordReset_(payload);
  if (a === 'resetPassword') return Auth.resetPassword_(payload);

  /* ---- everything below requires a valid session token ---- */
  var user = Auth.requireUser_(req.token);

  if (a === 'logout') return Auth.logout_(req.token, user);
  if (a === 'me') return Auth.me_(user);
  if (a === 'updateProfile') return Auth.updateProfile_(payload, user);
  if (a === 'changePassword') return Auth.changePassword_(payload, user);

  /* ---- groups ---- */
  if (a === 'createGroup') return Groups.createGroup_(payload, user);
  if (a === 'joinGroup') return Groups.joinGroup_(payload, user);
  if (a === 'listMyGroups') return Groups.listMyGroups_(user);
  if (a === 'getGroup') return Groups.getGroup_(payload, user);
  if (a === 'updateGroup') return Groups.updateGroup_(payload, user);
  if (a === 'leaveGroup') return Groups.leaveGroup_(payload, user);
  if (a === 'deleteGroup') return Groups.deleteGroup_(payload, user);
  if (a === 'regenerateInvite') return Groups.regenerateInvite_(payload, user);
  if (a === 'addMemberByEmail') return Groups.addMemberByEmail_(payload, user);
  if (a === 'removeMember') return Groups.removeMember_(payload, user);
  if (a === 'transferOwnership') return Groups.transferOwnership_(payload, user);

  /* ---- expenses / splits / payments / comments ---- */
  if (a === 'addExpense') return Expenses.addExpense_(payload, user);
  if (a === 'updateExpense') return Expenses.updateExpense_(payload, user);
  if (a === 'deleteExpense') return Expenses.deleteExpense_(payload, user);
  if (a === 'listExpenses') return Expenses.listExpenses_(payload, user);
  if (a === 'getExpense') return Expenses.getExpense_(payload, user);
  if (a === 'recordPayment') return Expenses.recordPayment_(payload, user);
  if (a === 'listPayments') return Expenses.listPayments_(payload, user);
  if (a === 'deletePayment') return Expenses.deletePayment_(payload, user);
  if (a === 'addComment') return Expenses.addComment_(payload, user);
  if (a === 'listComments') return Expenses.listComments_(payload, user);
  if (a === 'listActivity') return Expenses.listActivity_(payload, user);

  /* ---- categories ---- */
  if (a === 'listCategories') return Expenses.listCategories_(payload, user);
  if (a === 'addCategory') return Expenses.addCategory_(payload, user);
  if (a === 'deleteCategory') return Expenses.deleteCategory_(payload, user);

  /* ---- wallets / budgets / recurring ---- */
  if (a === 'listWallets') return Wallets.listWallets_(payload, user);
  if (a === 'addWallet') return Wallets.addWallet_(payload, user);
  if (a === 'updateWallet') return Wallets.updateWallet_(payload, user);
  if (a === 'deleteWallet') return Wallets.deleteWallet_(payload, user);
  if (a === 'transfer') return Wallets.transfer_(payload, user);
  if (a === 'listBudgets') return Wallets.listBudgets_(payload, user);
  if (a === 'setBudget') return Wallets.setBudget_(payload, user);
  if (a === 'deleteBudget') return Wallets.deleteBudget_(payload, user);
  if (a === 'listRecurring') return Wallets.listRecurring_(payload, user);
  if (a === 'addRecurring') return Wallets.addRecurring_(payload, user);
  if (a === 'deleteRecurring') return Wallets.deleteRecurring_(payload, user);
  if (a === 'toggleRecurring') return Wallets.toggleRecurring_(payload, user);
  if (a === 'processRecurring') return Wallets.processRecurring_(payload, user);

  /* ---- reports / sync ---- */
  if (a === 'groupSummary') return Reports.groupSummary_(payload, user);
  if (a === 'csvExport') return Reports.csvExport_(payload, user);
  if (a === 'getRates') return Reports.getRates_(payload);
  if (a === 'getVersions') return Reports.getVersions_(user);

  throw apiError_('UNKNOWN_ACTION', 'Unknown action: ' + a);
}

/** Actions that may run with an optional (invalid/expired) token without failing auth. */
var PUBLIC_ACTIONS_ = {
  ping: true, setupDatabase: true, register: true, login: true,
  requestPasswordReset: true, resetPassword: true
};

function handleRequest_(e) {
  var req;
  try {
    req = parseRequest_(e);
  } catch (err) {
    return respond_({ ok: false, error: normalizeError_(err) }, '');
  }

  // Auto-install time-driven triggers once (recurring expenses materializer).
  trySetupTriggers_();

  var result;
  try {
    if (!req.action) throw apiError_('BAD_REQUEST', 'Missing action.');
    result = { ok: true, data: dispatch_(req) };
  } catch (err) {
    result = { ok: false, error: normalizeError_(err) };
  }
  result.data = result.data || null;
  result.app = { name: APP_NAME, version: APP_VERSION, serverTime: new Date().toISOString() };
  return respond_(result, req.callback);
}

function respond_(obj, callback) {
  var text = JSON.stringify(obj);
  if (callback) {
    text = callback + '(' + text + ');';
    return ContentService.createTextOutput(text)
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(text)
    .setMimeType(ContentService.MimeType.JSON);
}

/* ------------------------------------------------------------------ */
/* Errors                                                                */
/* ------------------------------------------------------------------ */

/** Structured API error. */
function ApiError(code, message) {
  this.code = code;
  this.message = message;
}
ApiError.prototype = Object.create(Error.prototype);
ApiError.prototype.name = 'ApiError';

function apiError_(code, message) {
  return new ApiError(code, message);
}

function normalizeError_(err) {
  if (err && err.code && err.message) {
    return { code: String(err.code), message: String(err.message) };
  }
  var msg = (err && err.message) ? String(err.message) : String(err);
  // Don't leak stack traces to clients.
  if (msg.length > 300) msg = msg.slice(0, 300) + '…';
  return { code: 'INTERNAL', message: msg };
}

/* ------------------------------------------------------------------ */
/* Small shared helpers                                                  */
/* ------------------------------------------------------------------ */

function nowIso_() {
  return new Date().toISOString();
}

function shortId_(prefix) {
  return (prefix || '') + Utilities.getUuid().replace(/-/g, '').slice(0, 12);
}

function requireString_(value, field, maxLen) {
  var s = (value === null || value === undefined) ? '' : String(value).trim();
  if (!s) throw apiError_('VALIDATION', field + ' is required.');
  if (maxLen && s.length > maxLen) s = s.slice(0, maxLen);
  return s;
}

function requireNumber_(value, field, min, max) {
  var n = Number(value);
  if (!isFinite(n)) throw apiError_('VALIDATION', field + ' must be a number.');
  if (min !== undefined && n < min) throw apiError_('VALIDATION', field + ' must be at least ' + min + '.');
  if (max !== undefined && n > max) throw apiError_('VALIDATION', field + ' must be at most ' + max + '.');
  return n;
}

function requireCurrency_(value, field) {
  var c = String(value || '').trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(c)) throw apiError_('VALIDATION', field + ' must be a 3-letter currency code (e.g. USD).');
  return c;
}

function requireDate_(value, field) {
  if (value === undefined || value === null || value === '') return todayIso_();
  var s = String(value).trim();
  if (!/^\d{4}-\d{2}-\d{2}/.test(s)) throw apiError_('VALIDATION', field + ' must be a date (YYYY-MM-DD).');
  return s.slice(0, 10);
}

function todayIso_() {
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
}

function currentMonth_() {
  return todayIso_().slice(0, 7);
}

function bytesToHex_(bytes) {
  var out = '';
  for (var i = 0; i < bytes.length; i++) {
    var b = bytes[i] & 0xff;
    out += (b < 16 ? '0' : '') + b.toString(16);
  }
  return out;
}

function sha256Hex_(text) {
  return bytesToHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text));
}

/** Random code from an unambiguous alphabet (no 0/O, 1/I/L). */
function randomCode_(len, alphabet) {
  var src = alphabet || 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  var out = '';
  for (var i = 0; i < len; i++) {
    out += src.charAt(Math.floor(Math.random() * src.length));
  }
  return out;
}