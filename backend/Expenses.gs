/**
 * Expenses.gs — expenses, income, transfers, splits, payments (settlements),
 * comments, activity feed and categories.
 *
 * Expense types:
 *   'expense'  — money going out, split among participants, affects balances
 *   'income'   — money coming in (salary, refund), affects wallets only
 *   'transfer' — money moving between the user's own wallets; excluded from
 *                inter-member balances.
 */

var Expenses = {};

var EXPENSE_TYPES = ['expense', 'income', 'transfer'];
var SPLIT_MODES = ['equal', 'exact', 'percent', 'shares'];

/* ------------------------------------------------------------------ */
/* Categories                                                             */
/* ------------------------------------------------------------------ */

var DEFAULT_CATEGORIES = [
  { name: 'Groceries', icon: '🛒', color: '#10b981' },
  { name: 'Rent', icon: '🏠', color: '#8b5cf6' },
  { name: 'Utilities', icon: '💡', color: '#f59e0b' },
  { name: 'Transport', icon: '🚗', color: '#3b82f6' },
  { name: 'Dining', icon: '🍽️', color: '#ef4444' },
  { name: 'Shopping', icon: '🛍️', color: '#ec4899' },
  { name: 'Health', icon: '🩺', color: '#14b8a6' },
  { name: 'Entertainment', icon: '🎬', color: '#a855f7' },
  { name: 'Travel', icon: '✈️', color: '#0ea5e9' },
  { name: 'Education', icon: '📚', color: '#6366f1' },
  { name: 'Subscriptions', icon: '📱', color: '#64748b' },
  { name: 'Gifts', icon: '🎁', color: '#f43f5e' },
  { name: 'Income', icon: '💰', color: '#22c55e' },
  { name: 'Transfer', icon: '🔁', color: '#94a3b8' },
  { name: 'Other', icon: '📦', color: '#78716c' }
];

Expenses.ensureDefaultCategories_ = function () {
  var seeded = metaGet_('defaultCategoriesSeeded', false);
  if (seeded) return;
  withLock_(function () {
    if (metaGet_('defaultCategoriesSeeded', false)) return;
    for (var i = 0; i < DEFAULT_CATEGORIES.length; i++) {
      var c = DEFAULT_CATEGORIES[i];
      insert_('Categories', {
        name: c.name, icon: c.icon, color: c.color,
        scope: 'global', ownerId: '', groupId: ''
      });
    }
    metaSet_('defaultCategoriesSeeded', true);
  });
};

/** Visible categories = global defaults + this user's custom + this group's custom. */
Expenses.listCategories_ = function (payload, user) {
  Expenses.ensureDefaultCategories_();
  var groupId = payload.groupId ? String(payload.groupId) : '';
  var isMember = groupId ? Groups.isMember_(groupId, user.userId) : false;

  var cats = query_('Categories', function (c) {
    if (c.scope === 'global') return true;
    if (c.scope === 'user' && String(c.ownerId) === String(user.userId)) return true;
    if (c.scope === 'group' && isMember && String(c.groupId) === groupId) return true;
    return false;
  });

  return cats.map(function (c) {
    return {
      categoryId: String(c.categoryId),
      name: String(c.name),
      icon: String(c.icon || '📦'),
      color: String(c.color || '#78716c'),
      scope: String(c.scope),
      groupId: String(c.groupId || '')
    };
  });
};

Expenses.addCategory_ = function (payload, user) {
  var name = requireString_(payload.name, 'Category name', 40);
  var icon = String(payload.icon || '📦').slice(0, 8);
  var color = /^#[0-9a-fA-F]{3,8}$/.test(String(payload.color || '')) ? String(payload.color) : '#78716c';
  var scope = String(payload.scope || 'user');
  var groupId = '';
  if (scope === 'group') {
    groupId = requireString_(payload.groupId, 'groupId');
    Groups.assertMember_(groupId, user.userId);
  }
  return withLock_(function () {
    var cat = insert_('Categories', {
      name: name, icon: icon, color: color, scope: scope,
      ownerId: scope === 'user' ? user.userId : '', groupId: groupId
    });
    return { category: { categoryId: String(cat.categoryId), name: name, icon: icon, color: color, scope: scope } };
  });
};

Expenses.deleteCategory_ = function (payload, user) {
  var categoryId = requireString_(payload.categoryId, 'categoryId');
  var cats = query_('Categories', function (c) { return String(c.categoryId) === categoryId; });
  if (!cats.length) throw apiError_('NOT_FOUND', 'Category not found.');
  var c = cats[0];
  if (c.scope === 'global') throw apiError_('FORBIDDEN', 'Default categories cannot be deleted.');
  if (c.scope === 'user' && String(c.ownerId) !== String(user.userId)) {
    throw apiError_('FORBIDDEN', 'You can only delete your own categories.');
  }
  if (c.scope === 'group') {
    Groups.assertMember_(c.groupId, user.userId);
    var group = Groups.groupOf_(c.groupId);
    if (group && String(group.ownerId) !== String(user.userId)) {
      throw apiError_('FORBIDDEN', 'Only the group owner can delete group categories.');
    }
  }
  delete_('Categories', categoryId);
  return { ok: true };
};

/* ------------------------------------------------------------------ */
/* Expenses                                                              */
/* ------------------------------------------------------------------ */

/** Resolve/validate a category reference (optional; falls back to blank). */
function resolveCategoryId_(payload, user) {
  if (!payload.categoryId) return '';
  var id = String(payload.categoryId);
  var cats = query_('Categories', function (c) {
    return String(c.categoryId) === id &&
      (c.scope === 'global' ||
        (c.scope === 'user' && String(c.ownerId) === String(user.userId)));
  });
  return cats.length ? id : '';
}

/**
 * Core expense creation, shared by addExpense_ and the recurring processor.
 * Must be called inside withLock_.
 */
function createExpenseRecord_(groupId, actor, data) {
  var type = data.type;
  var amount = round2_(data.amount);
  var currency = data.currency;
  var fxRate = data.fxRate && Number(data.fxRate) > 0 ? Number(data.fxRate) : 1;
  var baseAmount = round2_(amount * fxRate);

  var expense = insert_('Expenses', {
    groupId: groupId,
    type: type,
    payerId: data.payerId,
    amount: amount,
    currency: currency,
    fxRate: fxRate,
    baseAmount: baseAmount,
    categoryId: data.categoryId || '',
    walletId: data.walletId || '',
    note: data.note || '',
    date: data.date,
    createdAt: nowIso_(),
    createdBy: actor.userId,
    splitMode: data.splitMode || '',
    extra: data.extra ? JSON.stringify(data.extra) : ''
  });

  var splitRows = [];
  if (type === 'expense') {
    splitRows = Money.computeSplits_(baseAmount, data.splitMode, data.splits);
    for (var i = 0; i < splitRows.length; i++) {
      insert_('ExpenseSplits', {
        expenseId: expense.expenseId,
        groupId: groupId,
        userId: splitRows[i].userId,
        amountOwed: splitRows[i].amountOwed
      });
    }
  }
  return { expense: expense, splits: splitRows };
}

Expenses.addExpense_ = function (payload, user) {
  var groupId = requireString_(payload.groupId, 'groupId');
  Groups.assertMember_(groupId, user.userId);
  var group = Groups.groupOf_(groupId);
  if (!group) throw apiError_('NOT_FOUND', 'Group not found.');

  return withLock_(function () {
    Groups.assertMember_(groupId, user.userId);

    var type = String(payload.type || 'expense').toLowerCase();
    if (EXPENSE_TYPES.indexOf(type) === -1) throw apiError_('VALIDATION', 'Unknown expense type.');

    var payerId = payload.payerId ? String(payload.payerId) : String(user.userId);
    if (!Groups.isMember_(groupId, payerId)) {
      throw apiError_('VALIDATION', 'Payer must be a member of the group.');
    }

    var amount = requireNumber_(payload.amount, 'Amount', 0.01, 1e12);
    var currency = requireCurrency_(payload.currency || group.currency, 'Currency');
    var fxRate = (payload.fxRate !== undefined && payload.fxRate !== null && payload.fxRate !== '')
      ? requireNumber_(payload.fxRate, 'Exchange rate', 0.000001, 1e9)
      : 1;

    var data = {
      type: type,
      payerId: payerId,
      amount: amount,
      currency: currency,
      fxRate: fxRate,
      categoryId: resolveCategoryId_(payload, user),
      walletId: payload.walletId ? String(payload.walletId) : '',
      note: requireStringSafe_(payload.note, 500),
      date: requireDate_(payload.date, 'Date'),
      splitMode: '',
      splits: [],
      extra: payload.extra || null
    };

    if (type === 'expense') {
      data.splitMode = SPLIT_MODES.indexOf(String(payload.splitMode || 'equal')) !== -1
        ? String(payload.splitMode || 'equal') : 'equal';
      var participants = payload.participants;
      if (!Array.isArray(participants) || !participants.length) {
        throw apiError_('VALIDATION', 'At least one split participant is required.');
      }
      var clean = [];
      for (var i = 0; i < participants.length; i++) {
        var p = participants[i];
        if (!p || !p.userId) continue;
        if (!Groups.isMember_(groupId, p.userId)) {
          throw apiError_('VALIDATION', 'Split participants must be group members.');
        }
        clean.push({
          userId: String(p.userId),
          amount: p.amount,
          percent: p.percent,
          shares: p.shares
        });
      }
      if (!clean.length) throw apiError_('VALIDATION', 'At least one split participant is required.');
      data.splits = clean;
    }

    var created = createExpenseRecord_(groupId, user, data);
    logActivity_(groupId, user.userId, 'expense.added', {
      expenseId: String(created.expense.expenseId),
      type: type, amount: amount, currency: currency, payer: payerId
    });
    bumpVersion_(groupId);

    return {
      expense: publicExpense_(created.expense),
      splits: created.splits
    };
  });
};

function requireStringSafe_(value, maxLen) {
  if (value === null || value === undefined) return '';
  var s = String(value).trim();
  return (maxLen && s.length > maxLen) ? s.slice(0, maxLen) : s;
}

Expenses.updateExpense_ = function (payload, user) {
  var expenseId = requireString_(payload.expenseId, 'expenseId');
  return withLock_(function () {
    var expense = Expenses.findExpense_(expenseId);
    var groupId = String(expense.groupId);
    Groups.assertMember_(groupId, user.userId);
    Expenses.assertCanEdit_(expense, user);

    var patch = {};

    if (payload.amount !== undefined) {
      patch.amount = round2_(requireNumber_(payload.amount, 'Amount', 0.01, 1e12));
    }
    if (payload.currency !== undefined) patch.currency = requireCurrency_(payload.currency, 'Currency');
    if (payload.fxRate !== undefined && payload.fxRate !== null && payload.fxRate !== '') {
      patch.fxRate = requireNumber_(payload.fxRate, 'Exchange rate', 0.000001, 1e9);
    }
    if (payload.categoryId !== undefined) {
      patch.categoryId = resolveCategoryId_({ categoryId: payload.categoryId }, user);
    }
    if (payload.walletId !== undefined) patch.walletId = String(payload.walletId || '');
    if (payload.note !== undefined) patch.note = requireStringSafe_(payload.note, 500);
    if (payload.date !== undefined) patch.date = requireDate_(payload.date, 'Date');
    if (payload.payerId !== undefined) {
      var newPayer = String(payload.payerId);
      if (!Groups.isMember_(groupId, newPayer)) throw apiError_('VALIDATION', 'Payer must be a group member.');
      patch.payerId = newPayer;
    }

    var current = query_('Expenses', function (e) { return String(e.expenseId) === expenseId; })[0];
    var amount = patch.amount !== undefined ? patch.amount : round2_(current.amount);
    var fxRate = patch.fxRate !== undefined ? patch.fxRate : (Number(current.fxRate) || 1);
    patch.baseAmount = round2_(amount * fxRate);

    if (Object.keys(patch).length) update_('Expenses', expenseId, patch);

    // Recompute splits whenever this is an expense type.
    if (String(current.type) === 'expense') {
      var splitMode = payload.splitMode !== undefined ? String(payload.splitMode) : String(current.splitMode);
      if (SPLIT_MODES.indexOf(splitMode) === -1) splitMode = 'equal';
      var participants = Array.isArray(payload.participants) ? payload.participants : null;
      if (!participants) {
        // Keep existing participant set, re-derive amounts.
        participants = query_('ExpenseSplits', function (s) { return String(s.expenseId) === expenseId; })
          .map(function (s) { return { userId: s.userId }; });
      }
      var clean = [];
      for (var i = 0; i < participants.length; i++) {
        var p = participants[i];
        if (!p || !p.userId) continue;
        if (!Groups.isMember_(groupId, p.userId)) {
          throw apiError_('VALIDATION', 'Split participants must be group members.');
        }
        clean.push({ userId: String(p.userId), amount: p.amount, percent: p.percent, shares: p.shares });
      }
      var splitRows = Money.computeSplits_(patch.baseAmount, splitMode, clean);
      update_('Expenses', expenseId, { splitMode: splitMode });
      deleteWhere_('ExpenseSplits', function (s) { return String(s.expenseId) === expenseId; });
      for (var j = 0; j < splitRows.length; j++) {
        insert_('ExpenseSplits', {
          expenseId: expenseId, groupId: groupId,
          userId: splitRows[j].userId, amountOwed: splitRows[j].amountOwed
        });
      }
    }

    logActivity_(groupId, user.userId, 'expense.updated', { expenseId: expenseId });
    bumpVersion_(groupId);
    var updated = query_('Expenses', function (e) { return String(e.expenseId) === expenseId; })[0];
    return { expense: publicExpense_(updated) };
  });
};

Expenses.findExpense_ = function (expenseId) {
  var rows = query_('Expenses', function (e) { return String(e.expenseId) === String(expenseId); });
  if (!rows.length) throw apiError_('NOT_FOUND', 'Expense not found.');
  return rows[0];
};

Expenses.assertCanEdit_ = function (expense, user) {
  if (String(expense.createdBy) === String(user.userId)) return;
  var group = Groups.groupOf_(expense.groupId);
  if (group && String(group.ownerId) === String(user.userId)) return;
  throw apiError_('FORBIDDEN', 'Only the creator or the group owner can change this expense.');
};

Expenses.deleteExpense_ = function (payload, user) {
  var expenseId = requireString_(payload.expenseId, 'expenseId');
  return withLock_(function () {
    var expense = Expenses.findExpense_(expenseId);
    var groupId = String(expense.groupId);
    Groups.assertMember_(groupId, user.userId);
    Expenses.assertCanEdit_(expense, user);

    deleteWhere_('ExpenseSplits', function (s) { return String(s.expenseId) === expenseId; });
    deleteWhere_('Comments', function (c) { return String(c.expenseId) === expenseId; });
    delete_('Expenses', expenseId);

    logActivity_(groupId, user.userId, 'expense.deleted', { expenseId: expenseId });
    bumpVersion_(groupId);
    return { ok: true };
  });
};

Expenses.listExpenses_ = function (payload, user) {
  var groupId = requireString_(payload.groupId, 'groupId');
  Groups.assertMember_(groupId, user.userId);

  var month = payload.month ? String(payload.month) : '';       // 'YYYY-MM'
  var from = payload.from ? String(payload.from) : '';            // 'YYYY-MM-DD'
  var to = payload.to ? String(payload.to) : '';
  var categoryId = payload.categoryId ? String(payload.categoryId) : '';
  var payerId = payload.payerId ? String(payload.payerId) : '';
  var walletId = payload.walletId ? String(payload.walletId) : '';
  var type = payload.type ? String(payload.type) : '';
  var q = payload.q ? String(payload.q).trim().toLowerCase() : '';
  var limit = Math.min(Number(payload.limit) || 200, MAX_LIST_LIMIT);

  var rows = query_('Expenses', function (e) {
    if (String(e.groupId) !== groupId) return false;
    if (month && String(e.date).slice(0, 7) !== month) return false;
    if (from && String(e.date) < from) return false;
    if (to && String(e.date) > to) return false;
    if (categoryId && String(e.categoryId) !== categoryId) return false;
    if (payerId && String(e.payerId) !== payerId) return false;
    if (walletId && String(e.walletId) !== walletId) return false;
    if (type && String(e.type) !== type) return false;
    if (q && String(e.note).toLowerCase().indexOf(q) === -1) return false;
    return true;
  });

  rows.sort(function (a, b) {
    var d = String(b.date).localeCompare(String(a.date));
    if (d !== 0) return d;
    return String(b.createdAt).localeCompare(String(a.createdAt));
  });
  var total = rows.length;
  rows = rows.slice(0, limit);

  return {
    expenses: rows.map(publicExpense_),
    total: total,
    version: metaGet_('v:' + groupId, 0)
  };
};

Expenses.getExpense_ = function (payload, user) {
  var expenseId = requireString_(payload.expenseId, 'expenseId');
  var expense = Expenses.findExpense_(expenseId);
  Groups.assertMember_(expense.groupId, user.userId);

  var splits = query_('ExpenseSplits', function (s) { return String(s.expenseId) === expenseId; })
    .map(function (s) {
      var u = Auth.findUserById_(s.userId);
      return {
        userId: String(s.userId),
        name: u ? String(u.name) : '(removed)',
        amountOwed: Number(s.amountOwed)
      };
    });
  var comments = Expenses.listComments_({ expenseId: expenseId }, user);

  return { expense: publicExpense_(expense), splits: splits, comments: comments };
};

function publicExpense_(e) {
  if (!e) return null;
  return {
    expenseId: String(e.expenseId),
    groupId: String(e.groupId),
    type: String(e.type),
    payerId: String(e.payerId),
    amount: Number(e.amount),
    currency: String(e.currency),
    fxRate: Number(e.fxRate) || 1,
    baseAmount: Number(e.baseAmount),
    categoryId: String(e.categoryId || ''),
    walletId: String(e.walletId || ''),
    note: String(e.note || ''),
    date: String(e.date),
    createdAt: String(e.createdAt),
    createdBy: String(e.createdBy),
    splitMode: String(e.splitMode || ''),
    extra: e.extra ? safeJsonParse_(e.extra) : null
  };
}

function safeJsonParse_(s) {
  try { return JSON.parse(s); } catch (err) { return null; }
}

/* ------------------------------------------------------------------ */
/* Payments (settle up)                                                    */
/* ------------------------------------------------------------------ */

Expenses.recordPayment_ = function (payload, user) {
  var groupId = requireString_(payload.groupId, 'groupId');
  Groups.assertMember_(groupId, user.userId);
  var group = Groups.groupOf_(groupId);
  if (!group) throw apiError_('NOT_FOUND', 'Group not found.');

  var fromUserId = requireString_(payload.fromUserId, 'fromUserId');
  var toUserId = requireString_(payload.toUserId, 'toUserId');
  if (fromUserId === toUserId) throw apiError_('VALIDATION', 'Payer and receiver must be different.');
  if (!Groups.isMember_(groupId, fromUserId) || !Groups.isMember_(groupId, toUserId)) {
    throw apiError_('VALIDATION', 'Both payer and receiver must be group members.');
  }

  var amount = requireNumber_(payload.amount, 'Amount', 0.01, 1e12);
  var currency = requireCurrency_(payload.currency || group.currency, 'Currency');

  return withLock_(function () {
    Groups.assertMember_(groupId, user.userId);
    var payment = insert_('Payments', {
      groupId: groupId,
      fromUserId: fromUserId,
      toUserId: toUserId,
      amount: round2_(amount),
      currency: currency,
      baseAmount: round2_(amount),
      note: requireStringSafe_(payload.note, 300),
      date: requireDate_(payload.date, 'Date'),
      createdAt: nowIso_(),
      createdBy: user.userId
    });
    logActivity_(groupId, user.userId, 'payment.recorded', {
      paymentId: String(payment.paymentId), from: fromUserId, to: toUserId, amount: amount, currency: currency
    });
    bumpVersion_(groupId);
    return { payment: publicPayment_(payment) };
  });
};

function publicPayment_(p) {
  if (!p) return null;
  return {
    paymentId: String(p.paymentId),
    groupId: String(p.groupId),
    fromUserId: String(p.fromUserId),
    toUserId: String(p.toUserId),
    amount: Number(p.amount),
    currency: String(p.currency),
    baseAmount: Number(p.baseAmount),
    note: String(p.note || ''),
    date: String(p.date),
    createdAt: String(p.createdAt),
    createdBy: String(p.createdBy)
  };
}

Expenses.listPayments_ = function (payload, user) {
  var groupId = requireString_(payload.groupId, 'groupId');
  Groups.assertMember_(groupId, user.userId);
  var month = payload.month ? String(payload.month) : '';

  var rows = query_('Payments', function (p) {
    if (String(p.groupId) !== groupId) return false;
    if (month && String(p.date).slice(0, 7) !== month) return false;
    return true;
  });
  rows.sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); });
  return { payments: rows.slice(0, MAX_LIST_LIMIT).map(publicPayment_) };
};

Expenses.deletePayment_ = function (payload, user) {
  var paymentId = requireString_(payload.paymentId, 'paymentId');
  return withLock_(function () {
    var rows = query_('Payments', function (p) { return String(p.paymentId) === paymentId; });
    if (!rows.length) throw apiError_('NOT_FOUND', 'Payment not found.');
    var p = rows[0];
    Groups.assertMember_(p.groupId, user.userId);
    if (String(p.createdBy) !== String(user.userId)) {
      var group = Groups.groupOf_(p.groupId);
      if (!group || String(group.ownerId) !== String(user.userId)) {
        throw apiError_('FORBIDDEN', 'Only the creator or group owner can delete a settlement.');
      }
    }
    delete_('Payments', paymentId);
    logActivity_(p.groupId, user.userId, 'payment.deleted', { paymentId: paymentId });
    bumpVersion_(p.groupId);
    return { ok: true };
  });
};

/* ------------------------------------------------------------------ */
/* Comments                                                               */
/* ------------------------------------------------------------------ */

Expenses.addComment_ = function (payload, user) {
  var expenseId = requireString_(payload.expenseId, 'expenseId');
  var text = requireString_(payload.text, 'Comment', 1000);
  var expense = Expenses.findExpense_(expenseId);
  Groups.assertMember_(expense.groupId, user.userId);

  return withLock_(function () {
    var comment = insert_('Comments', {
      expenseId: expenseId,
      groupId: expense.groupId,
      userId: user.userId,
      text: text,
      createdAt: nowIso_()
    });
    logActivity_(expense.groupId, user.userId, 'comment.added', { expenseId: expenseId });
    bumpVersion_(expense.groupId);
    return {
      comment: {
        commentId: String(comment.commentId),
        expenseId: expenseId,
        userId: String(user.userId),
        name: String(user.name),
        text: text,
        createdAt: String(comment.createdAt)
      }
    };
  });
};

Expenses.listComments_ = function (payload, user) {
  var expenseId = requireString_(payload.expenseId, 'expenseId');
  var expense = Expenses.findExpense_(expenseId);
  Groups.assertMember_(expense.groupId, user.userId);

  var rows = query_('Comments', function (c) { return String(c.expenseId) === expenseId; });
  rows.sort(function (a, b) { return String(a.createdAt).localeCompare(String(b.createdAt)); });
  return rows.map(function (c) {
    var u = Auth.findUserById_(c.userId);
    return {
      commentId: String(c.commentId),
      expenseId: expenseId,
      userId: String(c.userId),
      name: u ? String(u.name) : '(removed)',
      text: String(c.text),
      createdAt: String(c.createdAt)
    };
  });
};

/* ------------------------------------------------------------------ */
/* Activity feed                                                            */
/* ------------------------------------------------------------------ */

Expenses.listActivity_ = function (payload, user) {
  var groupId = requireString_(payload.groupId, 'groupId');
  Groups.assertMember_(groupId, user.userId);
  var limit = Math.min(Number(payload.limit) || 50, 200);

  var rows = query_('Activity', function (a) { return String(a.groupId) === groupId; });
  rows.sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); });
  rows = rows.slice(0, limit);

  return rows.map(function (a) {
    var u = Auth.findUserById_(a.userId);
    return {
      activityId: String(a.activityId),
      userId: String(a.userId),
      name: u ? String(u.name) : '(removed)',
      type: String(a.type),
      message: safeJsonParse_(a.message) || {},
      createdAt: String(a.createdAt)
    };
  });
};