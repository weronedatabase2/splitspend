/**
 * Wallets.gs — wallets (Spendee-style accounts), monthly budgets and
 * recurring expense templates.
 *
 * Wallet balance is computed on the fly:
 *   openingBalance + income − expenses + transfers-in − transfers-out
 * (per wallet currency; conversions to the group currency happen in reports).
 */

var Wallets = {};

var WALLET_TYPES = ['cash', 'bank', 'card', 'savings', 'other'];
var FREQUENCIES = ['weekly', 'monthly', 'quarterly', 'yearly'];

/* ------------------------------------------------------------------ */
/* Wallets                                                                  */
/* ------------------------------------------------------------------ */

Wallets.listWallets_ = function (payload, user) {
  var groupId = requireString_(payload.groupId, 'groupId');
  Groups.assertMember_(groupId, user.userId);
  return Wallets.computeWallets_(groupId);
};

Wallets.computeWallets_ = function (groupId) {
  var wallets = query_('Wallets', function (w) {
    return String(w.groupId) === groupId && !w.archived;
  });
  var expenses = query_('Expenses', function (e) { return String(e.groupId) === groupId; });

  return wallets.map(function (w) {
    var balance = Number(w.openingBalance) || 0;
    for (var i = 0; i < expenses.length; i++) {
      var e = expenses[i];
      if (String(e.walletId) !== String(w.walletId)) continue;
      var amt = Number(e.baseAmount) || 0;
      if (e.type === 'income') balance += amt;
      else if (e.type === 'expense') balance -= amt;
      else if (e.type === 'transfer') {
        // extra.toWalletId identifies the destination wallet.
        var extra = e.extra ? safeJsonParse_(e.extra) : null;
        if (extra && String(extra.toWalletId) === String(w.walletId)) balance += amt;
        else balance -= amt;
      }
    }
    return {
      walletId: String(w.walletId),
      name: String(w.name),
      type: String(w.type),
      currency: String(w.currency),
      openingBalance: Number(w.openingBalance) || 0,
      balance: round2_(balance),
      archived: !!w.archived
    };
  });
};

Wallets.addWallet_ = function (payload, user) {
  var groupId = requireString_(payload.groupId, 'groupId');
  Groups.assertMember_(groupId, user.userId);
  var group = Groups.groupOf_(groupId);
  if (!group) throw apiError_('NOT_FOUND', 'Group not found.');

  var name = requireString_(payload.name, 'Wallet name', 60);
  var type = WALLET_TYPES.indexOf(String(payload.type || 'other')) !== -1 ? String(payload.type) : 'other';
  var currency = requireCurrency_(payload.currency || group.currency, 'Currency');
  var openingBalance = payload.openingBalance !== undefined && payload.openingBalance !== null && payload.openingBalance !== ''
    ? Number(payload.openingBalance) : 0;
  if (!isFinite(openingBalance)) throw apiError_('VALIDATION', 'Opening balance must be a number.');

  return withLock_(function () {
    Groups.assertMember_(groupId, user.userId);
    var wallet = insert_('Wallets', {
      groupId: groupId, name: name, type: type, currency: currency,
      openingBalance: round2_(openingBalance), archived: '', createdAt: nowIso_()
    });
    logActivity_(groupId, user.userId, 'wallet.added', { name: name });
    bumpVersion_(groupId);
    return { wallet: { walletId: String(wallet.walletId), name: name, type: type, currency: currency, openingBalance: round2_(openingBalance), balance: round2_(openingBalance) } };
  });
};

Wallets.updateWallet_ = function (payload, user) {
  var walletId = requireString_(payload.walletId, 'walletId');
  var wallet = Wallets.findWallet_(walletId, user);
  var patch = {};
  if (payload.name !== undefined) patch.name = requireString_(payload.name, 'Wallet name', 60);
  if (payload.type !== undefined && WALLET_TYPES.indexOf(String(payload.type)) !== -1) patch.type = String(payload.type);
  if (payload.openingBalance !== undefined && payload.openingBalance !== null && payload.openingBalance !== '') {
    var ob = Number(payload.openingBalance);
    if (!isFinite(ob)) throw apiError_('VALIDATION', 'Opening balance must be a number.');
    patch.openingBalance = round2_(ob);
  }
  if (payload.archived !== undefined) patch.archived = payload.archived ? '1' : '';

  return withLock_(function () {
    Groups.assertMember_(wallet.groupId, user.userId);
    update_('Wallets', walletId, patch);
    logActivity_(wallet.groupId, user.userId, 'wallet.updated', { walletId: walletId });
    bumpVersion_(wallet.groupId);
    return { wallets: Wallets.computeWallets_(wallet.groupId) };
  });
};

Wallets.findWallet_ = function (walletId, user) {
  var rows = query_('Wallets', function (w) { return String(w.walletId) === String(walletId); });
  if (!rows.length) throw apiError_('NOT_FOUND', 'Wallet not found.');
  Groups.assertMember_(rows[0].groupId, user.userId);
  return rows[0];
};

Wallets.deleteWallet_ = function (payload, user) {
  var walletId = requireString_(payload.walletId, 'walletId');
  var wallet = Wallets.findWallet_(walletId, user);
  return withLock_(function () {
    Groups.assertMember_(wallet.groupId, user.userId);
    var used = query_('Expenses', function (e) { return String(e.walletId) === String(walletId); });
    if (used.length) {
      throw apiError_('CONFLICT', 'This wallet has ' + used.length + ' transaction(s). Archive it instead of deleting.');
    }
    delete_('Wallets', walletId);
    logActivity_(wallet.groupId, user.userId, 'wallet.deleted', { walletId: walletId });
    bumpVersion_(wallet.groupId);
    return { wallets: Wallets.computeWallets_(wallet.groupId) };
  });
};

/** Move money between two wallets of the same group (Spendee-style transfer). */
Wallets.transfer_ = function (payload, user) {
  var groupId = requireString_(payload.groupId, 'groupId');
  Groups.assertMember_(groupId, user.userId);
  var fromWalletId = requireString_(payload.fromWalletId, 'fromWalletId');
  var toWalletId = requireString_(payload.toWalletId, 'toWalletId');
  if (fromWalletId === toWalletId) throw apiError_('VALIDATION', 'Choose two different wallets.');
  var amount = requireNumber_(payload.amount, 'Amount', 0.01, 1e12);
  var currency = requireCurrency_(payload.currency, 'Currency');

  return withLock_(function () {
    Groups.assertMember_(groupId, user.userId);
    var from = Wallets.findWallet_(fromWalletId, user);
    var to = Wallets.findWallet_(toWalletId, user);
    if (String(from.groupId) !== groupId || String(to.groupId) !== groupId) {
      throw apiError_('VALIDATION', 'Wallets must belong to this group.');
    }

    var expense = insert_('Expenses', {
      groupId: groupId,
      type: 'transfer',
      payerId: user.userId,
      amount: round2_(amount),
      currency: currency,
      fxRate: 1,
      baseAmount: round2_(amount),
      categoryId: '',
      walletId: fromWalletId,
      note: requireStringSafe_(payload.note, 300),
      date: requireDate_(payload.date, 'Date'),
      createdAt: nowIso_(),
      createdBy: user.userId,
      splitMode: '',
      extra: JSON.stringify({ toWalletId: toWalletId })
    });
    logActivity_(groupId, user.userId, 'wallet.transfer', { from: fromWalletId, to: toWalletId, amount: amount });
    bumpVersion_(groupId);
    return { expense: publicExpense_(expense), wallets: Wallets.computeWallets_(groupId) };
  });
};

/* ------------------------------------------------------------------ */
/* Budgets                                                                  */
/* ------------------------------------------------------------------ */

Wallets.listBudgets_ = function (payload, user) {
  var groupId = requireString_(payload.groupId, 'groupId');
  Groups.assertMember_(groupId, user.userId);
  var month = payload.month ? String(payload.month) : currentMonth_();

  var rows = query_('Budgets', function (b) {
    return String(b.groupId) === groupId && String(b.month) === month;
  });
  var expenses = query_('Expenses', function (e) {
    return String(e.groupId) === groupId && String(e.type) === 'expense' && String(e.date).slice(0, 7) === month;
  });

  return rows.map(function (b) {
    var spent = 0;
    for (var i = 0; i < expenses.length; i++) {
      if (String(b.categoryId) === String(expenses[i].categoryId)) {
        spent += Number(expenses[i].baseAmount) || 0;
      }
    }
    var cat = b.categoryId
      ? query_('Categories', function (c) { return String(c.categoryId) === String(b.categoryId); })[0]
      : null;
    return {
      budgetId: String(b.budgetId),
      month: String(b.month),
      categoryId: String(b.categoryId || ''),
      categoryName: cat ? String(cat.name) : 'Overall',
      categoryIcon: cat ? String(cat.icon || '') : '🎯',
      limitAmount: Number(b.limitAmount),
      spent: round2_(spent),
      remaining: round2_(Number(b.limitAmount) - spent)
    };
  });
};

Wallets.setBudget_ = function (payload, user) {
  var groupId = requireString_(payload.groupId, 'groupId');
  Groups.assertMember_(groupId, user.userId);
  var month = payload.month ? String(payload.month).slice(0, 7) : currentMonth_();
  if (!/^\d{4}-\d{2}$/.test(month)) throw apiError_('VALIDATION', 'Month must be YYYY-MM.');
  var categoryId = payload.categoryId ? String(payload.categoryId) : '';
  var limit = requireNumber_(payload.limitAmount, 'Budget limit', 0.01, 1e12);

  return withLock_(function () {
    Groups.assertMember_(groupId, user.userId);
    var existing = query_('Budgets', function (b) {
      return String(b.groupId) === groupId && String(b.month) === month && String(b.categoryId) === categoryId;
    });
    if (existing.length) {
      update_('Budgets', existing[0].budgetId, { limitAmount: round2_(limit) });
    } else {
      insert_('Budgets', {
        groupId: groupId, month: month, categoryId: categoryId,
        limitAmount: round2_(limit), createdAt: nowIso_()
      });
    }
    logActivity_(groupId, user.userId, 'budget.set', { month: month, categoryId: categoryId, limit: limit });
    bumpVersion_(groupId);
    return { budgets: Wallets.listBudgets_({ groupId: groupId, month: month }, user) };
  });
};

Wallets.deleteBudget_ = function (payload, user) {
  var budgetId = requireString_(payload.budgetId, 'budgetId');
  var rows = query_('Budgets', function (b) { return String(b.budgetId) === budgetId; });
  if (!rows.length) throw apiError_('NOT_FOUND', 'Budget not found.');
  Groups.assertMember_(rows[0].groupId, user.userId);
  delete_('Budgets', budgetId);
  bumpVersion_(rows[0].groupId);
  return { ok: true };
};

/* ------------------------------------------------------------------ */
/* Recurring expenses                                                      */
/* ------------------------------------------------------------------ */

Wallets.listRecurring_ = function (payload, user) {
  var groupId = requireString_(payload.groupId, 'groupId');
  Groups.assertMember_(groupId, user.userId);

  var rows = query_('Recurring', function (r) { return String(r.groupId) === groupId; });
  return rows.map(function (r) {
    var template = safeJsonParse_(r.template) || {};
    var creator = Auth.findUserById_(r.createdBy);
    return {
      recurringId: String(r.recurringId),
      frequency: String(r.frequency),
      nextRunDate: String(r.nextRunDate),
      active: r.active !== '',
      template: template,
      createdBy: creator ? String(creator.name) : '(removed)',
      createdAt: String(r.createdAt)
    };
  });
};

Wallets.addRecurring_ = function (payload, user) {
  var groupId = requireString_(payload.groupId, 'groupId');
  Groups.assertMember_(groupId, user.userId);
  var group = Groups.groupOf_(groupId);
  if (!group) throw apiError_('NOT_FOUND', 'Group not found.');

  var frequency = FREQUENCIES.indexOf(String(payload.frequency || 'monthly')) !== -1
    ? String(payload.frequency) : 'monthly';
  var template = payload.template && typeof payload.template === 'object' ? payload.template : {};
  if (!template.amount) throw apiError_('VALIDATION', 'Recurring template needs an amount.');
  var nextRunDate = requireDate_(payload.nextRunDate, 'Next run date');

  return withLock_(function () {
    Groups.assertMember_(groupId, user.userId);
    var row = insert_('Recurring', {
      groupId: groupId,
      template: JSON.stringify(template),
      frequency: frequency,
      nextRunDate: nextRunDate,
      active: '1',
      createdBy: user.userId,
      createdAt: nowIso_()
    });
    logActivity_(groupId, user.userId, 'recurring.added', { frequency: frequency, nextRunDate: nextRunDate });
    bumpVersion_(groupId);
    return { recurringId: String(row.recurringId) };
  });
};

Wallets.deleteRecurring_ = function (payload, user) {
  var recurringId = requireString_(payload.recurringId, 'recurringId');
  var rows = query_('Recurring', function (r) { return String(r.recurringId) === recurringId; });
  if (!rows.length) throw apiError_('NOT_FOUND', 'Recurring template not found.');
  Groups.assertMember_(rows[0].groupId, user.userId);
  delete_('Recurring', recurringId);
  bumpVersion_(rows[0].groupId);
  return { ok: true };
};

Wallets.toggleRecurring_ = function (payload, user) {
  var recurringId = requireString_(payload.recurringId, 'recurringId');
  var rows = query_('Recurring', function (r) { return String(r.recurringId) === recurringId; });
  if (!rows.length) throw apiError_('NOT_FOUND', 'Recurring template not found.');
  Groups.assertMember_(rows[0].groupId, user.userId);
  var active = rows[0].active !== '' ? '' : '1';
  update_('Recurring', recurringId, { active: active });
  bumpVersion_(rows[0].groupId);
  return { active: active === '1' };
};

/**
 * Materialise due recurring expenses. Called by a daily time-driven trigger
 * and manually via the 'processRecurring' action (group members only).
 */
Wallets.processRecurring_ = function (payload, user) {
  if (payload && payload.groupId) {
    Groups.assertMember_(String(payload.groupId), user.userId);
  }
  return withLock_(function () {
    var created = Wallets.materialiseDue_(payload && payload.groupId ? String(payload.groupId) : null);
    return { created: created };
  });
};

Wallets.materialiseDue_ = function (groupIdFilter) {
  var today = todayIso_();
  var rows = query_('Recurring', function (r) {
    if (r.active === '') return false;
    if (groupIdFilter && String(r.groupId) !== groupIdFilter) return false;
    return String(r.nextRunDate) <= today;
  });

  var createdCount = 0;
  for (var i = 0; i < rows.length && i < 50; i++) {
    var r = rows[i];
    var template = safeJsonParse_(r.template) || {};
    var group = Groups.groupOf_(r.groupId);
    if (!group) continue;

    // Build the expense from the template.
    var payerId = template.payerId && Groups.isMember_(r.groupId, template.payerId)
      ? String(template.payerId) : null;
    if (!payerId) {
      // Fall back to the first member (usually the creator).
      var members = Groups.membersOf_(r.groupId);
      payerId = members.length ? String(members[0].userId) : null;
    }
    if (!payerId) continue;

    var amount = Number(template.amount) || 0;
    if (amount <= 0) continue;
    var currency = template.currency ? String(template.currency).toUpperCase() : String(group.currency);
    var fxRate = template.fxRate ? Number(template.fxRate) : 1;

    try {
      var data = {
        type: template.type === 'income' ? 'income' : 'expense',
        payerId: payerId,
        amount: amount,
        currency: currency,
        fxRate: fxRate,
        categoryId: template.categoryId || '',
        walletId: template.walletId || '',
        note: template.note || 'Recurring',
        date: String(r.nextRunDate),
        splitMode: template.splitMode || 'equal',
        splits: [],
        extra: { recurringId: String(r.recurringId) }
      };
      if (data.type === 'expense') {
        var participants = Array.isArray(template.participants) ? template.participants : null;
        if (participants && participants.length) {
          data.splits = participants
            .filter(function (p) { return p && Groups.isMember_(r.groupId, p.userId); })
            .map(function (p) { return { userId: String(p.userId), amount: p.amount, percent: p.percent, shares: p.shares }; });
        }
        if (!data.splits.length) {
          // Default: split equally among all current members.
          var members2 = Groups.membersOf_(r.groupId);
          data.splits = members2.map(function (m) { return { userId: String(m.userId) }; });
        }
      }
      createExpenseRecord_(r.groupId, { userId: payerId }, data);
      createdCount++;
    } catch (err) {
      console.error('Recurring materialisation failed for ' + r.recurringId + ': ' + err);
    }

    // Advance the schedule.
    update_('Recurring', r.recurringId, { nextRunDate: Wallets.advanceDate_(String(r.nextRunDate), String(r.frequency), today) });
    bumpVersion_(r.groupId);
    if (groupIdFilter) bumpVersion_(groupIdFilter);
  }
  return createdCount;
};

/** Advance a yyyy-mm-dd date by frequency, catching up to `until` (inclusive). */
Wallets.advanceDate_ = function (dateStr, frequency, until) {
  var d = new Date(dateStr + 'T00:00:00Z');
  if (isNaN(d.getTime())) return until;
  var guard = 0;
  while (guard++ < 600) {
    if (frequency === 'weekly') d.setUTCDate(d.getUTCDate() + 7);
    else if (frequency === 'monthly') d.setUTCMonth(d.getUTCMonth() + 1);
    else if (frequency === 'quarterly') d.setUTCMonth(d.getUTCMonth() + 3);
    else if (frequency === 'yearly') d.setUTCFullYear(d.getUTCFullYear() + 1);
    else d.setUTCMonth(d.getUTCMonth() + 1);
    var iso = d.toISOString().slice(0, 10);
    if (iso > until) return iso;
  }
  return until;
};