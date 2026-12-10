/**
 * Auth.gs — user accounts, sessions and password reset.
 * Accounts live in the Google Sheets "Users" table; sessions in "Sessions";
 * password-reset tokens in "ResetTokens". Passwords are stored as salted,
 * iterated SHA-256 hashes (never plaintext).
 */

var Auth = {};

/* ------------------------------------------------------------------ */
/* Password hashing                                                      */
/* ------------------------------------------------------------------ */

var AUTH_HASH_ITERATIONS = 200;

Auth.hashPassword_ = function (password, salt) {
  var digest = salt + ':' + password;
  for (var i = 0; i < AUTH_HASH_ITERATIONS; i++) {
    digest = sha256Hex_(digest + '|' + i);
  }
  return digest;
};

/* ------------------------------------------------------------------ */
/* Users                                                                  */
/* ------------------------------------------------------------------ */

Auth.findUserByEmail_ = function (email) {
  var e = String(email || '').trim().toLowerCase();
  if (!e) return null;
  var users = query_('Users', function (u) {
    return String(u.email).toLowerCase() === e && u.status !== 'deleted';
  });
  return users.length ? users[0] : null;
};

Auth.findUserById_ = function (userId) {
  if (!userId) return null;
  var users = query_('Users', function (u) {
    return String(u.userId) === String(userId) && u.status !== 'deleted';
  });
  return users.length ? users[0] : null;
};

Auth.publicUser_ = function (u) {
  if (!u) return null;
  return {
    userId: String(u.userId),
    email: String(u.email),
    name: String(u.name),
    createdAt: String(u.createdAt)
  };
};

/* ------------------------------------------------------------------ */
/* Sessions                                                               */
/* ------------------------------------------------------------------ */

Auth.createSession_ = function (userId) {
  var token = Utilities.getUuid() + Utilities.getUuid().replace(/-/g, '');
  var expires = new Date(Date.now() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000).toISOString();
  insert_('Sessions', { token: token, userId: userId, createdAt: nowIso_(), expiresAt: expires });
  return token;
};

Auth.sessionUser_ = function (token) {
  if (!token) return null;
  var sessions = query_('Sessions', function (s) { return String(s.token) === String(token); });
  if (!sessions.length) return null;
  var session = sessions[0];
  if (new Date(session.expiresAt).getTime() < Date.now()) {
    // Expired — clean up lazily.
    delete_('Sessions', session.token);
    return null;
  }
  return Auth.findUserById_(session.userId);
};

Auth.requireUser_ = function (token) {
  var user = Auth.sessionUser_(token);
  if (!user) {
    throw apiError_('UNAUTHORIZED', 'Your session is invalid or has expired. Please sign in again.');
  }
  return user;
};

/* ------------------------------------------------------------------ */
/* Actions                                                                */
/* ------------------------------------------------------------------ */

Auth.register_ = function (payload) {
  var email = String(payload.email || '').trim().toLowerCase();
  var name = String(payload.name || '').trim();
  var password = String(payload.password || '');

  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    throw apiError_('VALIDATION', 'Please enter a valid email address.');
  }
  if (name.length < 2) throw apiError_('VALIDATION', 'Please enter your name (at least 2 characters).');
  if (password.length < 8) throw apiError_('VALIDATION', 'Password must be at least 8 characters.');
  if (password.length > 200) throw apiError_('VALIDATION', 'Password is too long.');

  return withLock_(function () {
    if (Auth.findUserByEmail_(email)) {
      throw apiError_('CONFLICT', 'An account with this email already exists. Try signing in instead.');
    }
    var salt = Utilities.getUuid();
    var user = insert_('Users', {
      email: email,
      name: name,
      passwordHash: Auth.hashPassword_(password, salt),
      salt: salt,
      createdAt: nowIso_(),
      lastLoginAt: nowIso_(),
      status: 'active'
    });
    Mailer.sendWelcome_(email, name);
    var token = Auth.createSession_(user.userId);
    return { token: token, user: Auth.publicUser_(user) };
  });
};

Auth.login_ = function (payload) {
  var email = String(payload.email || '').trim().toLowerCase();
  var password = String(payload.password || '');
  if (!email || !password) {
    throw apiError_('VALIDATION', 'Email and password are required.');
  }

  // Simple brute-force protection per email.
  var lockKey = 'loginfail:' + email;
  var fails = metaGet_(lockKey, null);
  if (fails && fails.lockedUntil && new Date(fails.lockedUntil).getTime() > Date.now()) {
    throw apiError_('RATE_LIMITED', 'Too many failed attempts. Please try again later.');
  }

  var user = Auth.findUserByEmail_(email);
  var ok = false;
  if (user && user.status === 'active') {
    var hash = Auth.hashPassword_(password, user.salt);
    ok = (hash === String(user.passwordHash));
  }

  if (!ok) {
    fails = fails || { count: 0 };
    fails.count += 1;
    if (fails.count >= LOGIN_FAIL_MAX) {
      fails.lockedUntil = new Date(Date.now() + LOGIN_FAIL_LOCK_MINUTES * 60 * 1000).toISOString();
      fails.count = 0;
    }
    metaSet_(lockKey, fails);
    throw apiError_('UNAUTHORIZED', 'Incorrect email or password.');
  }

  metaSet_(lockKey, null);
  update_('Users', user.userId, { lastLoginAt: nowIso_() });
  var token = Auth.createSession_(user.userId);
  return { token: token, user: Auth.publicUser_(Auth.findUserById_(user.userId)) };
};

Auth.logout_ = function (token, user) {
  var sessions = query_('Sessions', function (s) { return String(s.token) === String(token); });
  for (var i = 0; i < sessions.length; i++) {
    delete_('Sessions', sessions[i].token);
  }
  return { ok: true };
};

Auth.me_ = function (user) {
  var groups = Groups.listMyGroups_(user);
  return { user: Auth.publicUser_(user), groups: groups };
};

Auth.updateProfile_ = function (payload, user) {
  var name = requireString_(payload.name, 'Name', 100);
  update_('Users', user.userId, { name: name });
  return { user: Auth.publicUser_(Auth.findUserById_(user.userId)) };
};

Auth.changePassword_ = function (payload, user) {
  var current = String(payload.currentPassword || '');
  var next = String(payload.newPassword || '');
  if (next.length < 8) throw apiError_('VALIDATION', 'New password must be at least 8 characters.');

  return withLock_(function () {
    var fresh = Auth.findUserById_(user.userId);
    if (!fresh || Auth.hashPassword_(current, fresh.salt) !== String(fresh.passwordHash)) {
      throw apiError_('UNAUTHORIZED', 'Current password is incorrect.');
    }
    var salt = Utilities.getUuid();
    update_('Users', user.userId, {
      passwordHash: Auth.hashPassword_(next, salt),
      salt: salt
    });
    // Invalidate all sessions so every device must sign in again.
    var sessions = query_('Sessions', function (s) { return String(s.userId) === String(user.userId); });
    for (var i = 0; i < sessions.length; i++) delete_('Sessions', sessions[i].token);
    return { ok: true };
  });
};

/* ------------------------------------------------------------------ */
/* Password reset via registered email                                    */
/* ------------------------------------------------------------------ */

Auth.requestPasswordReset_ = function (payload) {
  var email = String(payload.email || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    throw apiError_('VALIDATION', 'Please enter a valid email address.');
  }

  return withLock_(function () {
    var user = Auth.findUserByEmail_(email);
    // Always return the same response — do not reveal whether the email exists.
    if (!user) return { ok: true, sent: false };

    var token = Utilities.getUuid().replace(/-/g, '');
    var expires = new Date(Date.now() + RESET_TTL_MINUTES * 60 * 1000).toISOString();
    insert_('ResetTokens', {
      token: token,
      userId: user.userId,
      createdAt: nowIso_(),
      expiresAt: expires,
      used: ''
    });
    Mailer.sendPasswordReset_(email, user.name, token, Auth.frontendUrl_());
    return { ok: true, sent: true };
  });
};

Auth.resetPassword_ = function (payload) {
  var token = String(payload.token || '').trim();
  var password = String(payload.password || '');
  if (!token) throw apiError_('VALIDATION', 'Reset token is missing.');
  if (password.length < 8) throw apiError_('VALIDATION', 'Password must be at least 8 characters.');

  return withLock_(function () {
    var rows = query_('ResetTokens', function (r) { return String(r.token) === token && !r.used; });
    if (!rows.length) {
      throw apiError_('NOT_FOUND', 'This reset link is invalid or has already been used.');
    }
    var record = rows[0];
    if (new Date(record.expiresAt).getTime() < Date.now()) {
      throw apiError_('EXPIRED', 'This reset link has expired. Please request a new one.');
    }

    var salt = Utilities.getUuid();
    update_('Users', record.userId, {
      passwordHash: Auth.hashPassword_(password, salt),
      salt: salt
    });
    update_('ResetTokens', record.token, { used: '1' });
    // Force re-login everywhere.
    var sessions = query_('Sessions', function (s) { return String(s.userId) === String(record.userId); });
    for (var i = 0; i < sessions.length; i++) delete_('Sessions', sessions[i].token);

    var user = Auth.findUserById_(record.userId);
    Mailer.sendPasswordChanged_(user.email, user.name);
    return { ok: true };
  });
};

/* ------------------------------------------------------------------ */
/* Helpers                                                                */
/* ------------------------------------------------------------------ */

Auth.frontendUrl_ = function () {
  var url = PropertiesService.getScriptProperties().getProperty('FRONTEND_URL');
  if (url) return String(url).replace(/\/+$/, '');
  return String(FRONTEND_URL_FALLBACK).replace(/\/+$/, '');
};