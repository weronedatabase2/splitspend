/**
 * Reports.gs — group summaries, monthly trends, CSV export, exchange rates
 * and per-group data versions (for the polling sync fallback).
 */

var Reports = {};

/**
 * Full summary for a group: month totals, category breakdown, per-member
 * totals, 6-month trend, net balances and simplified settlements.
 */
Reports.groupSummary_ = function (payload, user) {
  var groupId = requireString_(payload.groupId, 'groupId');
  Groups.assertMember_(groupId, user.userId);
  var group = Groups.groupOf_(groupId);
  if (!group) throw apiError_('NOT_FOUND', 'Group not found.');
  var baseCurrency = String(group.currency);

  var month = payload.month ? String(payload.month).slice(0, 7) : currentMonth_();
  if (!/^\d{4}-\d{2}$/.test(month)) throw apiError_('VALIDATION', 'Month must be YYYY-MM.');

  var expenses = query_('Expenses', function (e) { return String(e.groupId) === groupId && String(e.type) === 'expense'; });
  var incomes = query_('Expenses', function (e) { return String(e.groupId) === groupId && String(e.type) === 'income'; });
  var payments = query_('Payments', function (p) { return String(p.groupId) === groupId; });
  var members = Groups.membersOf_(groupId);
  var memberNames = {};
  for (var mi = 0; mi < members.length; mi++) {
    var u = Auth.findUserById_(members[mi].userId);
    memberNames[String(members[mi].userId)] = u ? String(u.name) : '(removed)';
  }

  /* Month totals + category breakdown + per-member totals */
  var monthExpenses = 0, monthIncome = 0;
  var byCategory = {};   // categoryId -> {name, icon, color, total}
  var byMember = {};     // userId -> {paid, share}
  for (var i = 0; i < expenses.length; i++) {
    var e = expenses[i];
    var base = Number(e.baseAmount) || 0;
    if (String(e.date).slice(0, 7) === month) {
      monthExpenses += base;
      var catId = String(e.categoryId || '');
      if (!byCategory[catId]) byCategory[catId] = { categoryId: catId, name: 'Other', icon: '📦', color: '#78716c', total: 0 };
      byCategory[catId].total += base;
    }
    // Per-member paid/share are all-time (balance-relevant).
    var payer = String(e.payerId);
    if (!byMember[payer]) byMember[payer] = { paid: 0, share: 0 };
    byMember[payer].paid += base;
  }
  var splits = query_('ExpenseSplits', function (s) { return String(s.groupId) === groupId; });
  for (var si = 0; si < splits.length; si++) {
    var uid = String(splits[si].userId);
    if (!byMember[uid]) byMember[uid] = { paid: 0, share: 0 };
    byMember[uid].share += Number(splits[si].amountOwed) || 0;
  }
  for (var pi = 0; pi < payments.length; pi++) {
    var from = String(payments[pi].fromUserId);
    var to = String(payments[pi].toUserId);
    var amt = Number(payments[pi].baseAmount) || 0;
    if (!byMember[from]) byMember[from] = { paid: 0, share: 0 };
    if (!byMember[to]) byMember[to] = { paid: 0, share: 0 };
    byMember[from].paid += amt;   // paying settles debt → acts like paying
    byMember[to].share += amt;    // receiving settles debt → reduces what they are owed
  }
  for (var ii = 0; ii < incomes.length; ii++) {
    if (String(incomes[ii].date).slice(0, 7) === month) monthIncome += Number(incomes[ii].baseAmount) || 0;
  }

  /* Enrich category names from the Categories table */
  var allCats = query_('Categories', function (c) { return c.scope === 'global'; });
  for (var cid in byCategory) {
    if (!byCategory.hasOwnProperty(cid)) continue;
    var match = null;
    for (var ci = 0; ci < allCats.length; ci++) {
      if (String(allCats[ci].categoryId) === cid) { match = allCats[ci]; break; }
    }
    if (match) {
      byCategory[cid].name = String(match.name);
      byCategory[cid].icon = String(match.icon || '📦');
      byCategory[cid].color = String(match.color || '#78716c');
    }
  }

  /* 6-month trend */
  var trend = Reports.lastMonths_(month, 6);
  var trendMap = {};
  for (var t = 0; t < trend.length; t++) trendMap[trend[t]] = { month: trend[t], expense: 0, income: 0 };
  for (var te = 0; te < expenses.length; te++) {
    var m = String(expenses[te].date).slice(0, 7);
    if (trendMap[m]) trendMap[m].expense += Number(expenses[te].baseAmount) || 0;
  }
  for (var ti = 0; ti < incomes.length; ti++) {
    var mi2 = String(incomes[ti].date).slice(0, 7);
    if (trendMap[mi2]) trendMap[mi2].income += Number(incomes[ti].baseAmount) || 0;
  }
  var trendOut = trend.map(function (m) {
    var v = trendMap[m];
    return { month: m, expense: round2_(v.expense), income: round2_(v.income) };
  });

  /* Net balances + simplified settlements (all-time, in group currency) */
  var nets = {};
  for (var ni = 0; ni < members.length; ni++) {
    var memberId = String(members[ni].userId);
    var mm = byMember[memberId] || { paid: 0, share: 0 };
    nets[memberId] = round2_(mm.paid - mm.share);
  }
  var settlements = Money.simplifyDebts_(nets).map(function (s) {
    return {
      fromUserId: s.fromUserId,
      fromName: memberNames[s.fromUserId] || '(removed)',
      toUserId: s.toUserId,
      toName: memberNames[s.toUserId] || '(removed)',
      amount: s.amount
    };
  });

  var memberViews = Object.keys(byMember).map(function (uid) {
    return {
      userId: uid,
      name: memberNames[uid] || '(removed)',
      paid: round2_(byMember[uid].paid),
      share: round2_(byMember[uid].share),
      net: round2_(nets[uid] || 0)
    };
  }).sort(function (a, b) { return b.paid - a.paid; });

  var budgets = Wallets.listBudgets_({ groupId: groupId, month: month }, user);

  return {
    group: { groupId: String(group.groupId), currency: baseCurrency },
    month: month,
    totals: {
      expense: round2_(monthExpenses),
      income: round2_(monthIncome),
      net: round2_(monthIncome - monthExpenses)
    },
    byCategory: Object.keys(byCategory).map(function (k) { return byCategory[k]; })
      .sort(function (a, b) { return b.total - a.total; }),
    byMember: memberViews,
    trend: trendOut,
    nets: nets,
    settlements: settlements,
    budgets: budgets,
    wallets: Wallets.computeWallets_(groupId),
    version: metaGet_('v:' + groupId, 0)
  };
};

/** Return the last n months ending with `month` as ['YYYY-MM', ...]. */
Reports.lastMonths_ = function (month, n) {
  var parts = month.split('-');
  var y = parseInt(parts[0], 10);
  var m = parseInt(parts[1], 10);
  var out = [];
  for (var i = n - 1; i >= 0; i--) {
    var d = new Date(Date.UTC(y, m - 1 - i, 1));
    out.push(d.getUTCFullYear() + '-' + ('0' + (d.getUTCMonth() + 1)).slice(-2));
  }
  return out;
};

/* ------------------------------------------------------------------ */
/* CSV export (Spendee/Splitwise style)                                   */
/* ------------------------------------------------------------------ */

Reports.csvExport_ = function (payload, user) {
  var groupId = requireString_(payload.groupId, 'groupId');
  Groups.assertMember_(groupId, user.userId);
  var month = payload.month ? String(payload.month).slice(0, 7) : '';

  var group = Groups.groupOf_(groupId);
  if (!group) throw apiError_('NOT_FOUND', 'Group not found.');

  var expenses = query_('Expenses', function (e) {
    if (String(e.groupId) !== groupId) return false;
    if (month && String(e.date).slice(0, 7) !== month) return false;
    return true;
  });
  expenses.sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); });

  var splits = query_('ExpenseSplits', function (s) { return String(s.groupId) === groupId; });
  var payments = query_('Payments', function (p) { return String(p.groupId) === groupId; });

  var memberNames = {};
  var members = Groups.membersOf_(groupId);
  for (var mi = 0; mi < members.length; mi++) {
    var u = Auth.findUserById_(members[mi].userId);
    memberNames[String(members[mi].userId)] = u ? String(u.name) : '(removed)';
  }
  var catNames = {};
  var cats = query_('Categories', function (c) { return c.scope === 'global'; });
  for (var ci = 0; ci < cats.length; ci++) catNames[String(cats[ci].categoryId)] = String(cats[ci].name);

  function nameOf(id) { return memberNames[String(id)] || ''; }
  function csvCell(v) {
    var s = String(v == null ? '' : v);
    if (/[",\n]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  var lines = [];
  lines.push('recordType,expenseId,date,type,payer,payerId,category,note,amount,currency,fxRate,amountInGroupCurrency,createdBy,createdFrom');
  for (var i = 0; i < expenses.length; i++) {
    var e = expenses[i];
    lines.push([
      'expense', csvCell(e.expenseId), csvCell(e.date), csvCell(e.type),
      csvCell(nameOf(e.payerId)), csvCell(e.payerId),
      csvCell(catNames[String(e.categoryId)] || ''), csvCell(e.note),
      csvCell(e.amount), csvCell(e.currency), csvCell(e.fxRate), csvCell(e.baseAmount),
      csvCell(nameOf(e.createdBy)), csvCell(e.createdAt)
    ].join(','));
  }
  lines.push('');
  lines.push('recordType,expenseId,date,member,memberId,amountOwed');
  for (var si = 0; si < splits.length; si++) {
    var s = splits[si];
    var parentExpense = null;
    for (var ei = 0; ei < expenses.length; ei++) {
      if (String(expenses[ei].expenseId) === String(s.expenseId)) { parentExpense = expenses[ei]; break; }
    }
    lines.push([
      'split', csvCell(s.expenseId), csvCell(parentExpense ? parentExpense.date : ''),
      csvCell(nameOf(s.userId)), csvCell(s.userId), csvCell(s.amountOwed)
    ].join(','));
  }
  if (payments.length) {
    lines.push('');
    lines.push('recordType,date,fromUser,fromId,toUser,toId,amount,currency,note');
    for (var pi = 0; pi < payments.length; pi++) {
      var p = payments[pi];
      lines.push([
        'settlement', csvCell(p.date),
        csvCell(nameOf(p.fromUserId)), csvCell(p.fromUserId),
        csvCell(nameOf(p.toUserId)), csvCell(p.toUserId),
        csvCell(p.amount), csvCell(p.currency), csvCell(p.note)
      ].join(','));
    }
  }

  return { csv: lines.join('\r\n'), filename: 'splitspend-' + groupId + (month ? '-' + month : '') + '.csv' };
};

/* ------------------------------------------------------------------ */
/* Exchange rates (free, keyless)                                         */
/* ------------------------------------------------------------------ */

var RATES_TTL_MS = 12 * 60 * 60 * 1000;

Reports.getRates_ = function (payload) {
  var cached = metaGet_('fxRates', null);
  if (cached && cached.fetchedAt && (Date.now() - new Date(cached.fetchedAt).getTime()) < RATES_TTL_MS) {
    return cached;
  }
  try {
    var res = UrlFetchApp.fetch('https://open.er-api.com/v6/latest/USD', { muteHttpExceptions: true });
    if (res.getResponseCode() === 200) {
      var data = JSON.parse(res.getContentText());
      if (data && data.rates) {
        var out = { base: 'USD', rates: data.rates, fetchedAt: nowIso_(), source: 'open.er-api.com' };
        metaSet_('fxRates', out);
        return out;
      }
    }
  } catch (err) {
    console.error('Rate fetch failed: ' + err);
  }
  // Serve stale cache if the fetch failed.
  return cached || { base: 'USD', rates: { USD: 1 }, fetchedAt: null, source: 'unavailable' };
};

/* ------------------------------------------------------------------ */
/* Sync versions (polling fallback)                                        */
/* ------------------------------------------------------------------ */

Reports.getVersions_ = function (user) {
  var mine = query_('GroupMembers', function (m) { return String(m.userId) === String(user.userId); });
  var versions = {};
  for (var i = 0; i < mine.length; i++) {
    var gid = String(mine[i].groupId);
    versions[gid] = metaGet_('v:' + gid, 0);
  }
  return { versions: versions, serverTime: nowIso_() };
};