/**
 * views/group.js — the group workspace: expenses, settle-up, reports,
 * budgets, wallets, activity, members and settings tabs.
 */

const GroupView = (() => {

  const TABS = [
    { key: 'expenses', label: '💸 Expenses' },
    { key: 'settle', label: '🤝 Settle up' },
    { key: 'reports', label: '📊 Reports' },
    { key: 'budgets', label: '🎯 Budgets' },
    { key: 'wallets', label: '👛 Wallets' },
    { key: 'activity', label: '🕑 Activity' },
    { key: 'members', label: '👥 Members' },
    { key: 'settings', label: '⚙️ Settings' }
  ];

  let state = {
    groupId: null,
    tab: 'expenses',
    filters: { month: '', categoryId: '', payerId: '', q: '' },
    reloadTimer: null
  };

  /* ================================================================
     Entry point
     ================================================================ */

  async function render(groupId, tab) {
    state.groupId = groupId;
    state.tab = tab || 'expenses';
    state.filters = { month: currentMonth(), categoryId: '', payerId: '', q: '' };

    // Follow the group for real-time updates.
    Sync.follow(groupId, secretForGroup(groupId));

    const app = document.getElementById('app');
    app.innerHTML = renderShell();
    bindShell();
    ReportsView.destroyCharts();

    await loadEverything();
    renderTabBody();
  }

  function secretForGroup(groupId) {
    const g = Store.group;
    return (g && g.group && g.group.syncSecret) || '';
  }

  /* ================================================================
     Data loading
     ================================================================ */

  async function loadEverything() {
    const gid = state.groupId;
    try {
      const detail = await Api.call('getGroup', { groupId: gid });
      Store.setGroupDetail(detail);
      await Promise.all([
        loadExpenses(),
        loadPayments(),
        loadActivity(),
        loadSummary()
      ]);
    } catch (err) {
      if (err && (err.code === 'FORBIDDEN' || err.code === 'NOT_FOUND')) {
        toast('You no longer have access to this group.', 'error');
        location.hash = '#/groups';
        return;
      }
      toast(err.message || 'Failed to load group', 'error');
    }
  }

  async function loadExpenses() {
    try {
      const f = state.filters;
      const data = await Api.call('listExpenses', {
        groupId: state.groupId,
        month: f.month || undefined,
        categoryId: f.categoryId || undefined,
        payerId: f.payerId || undefined,
        q: f.q || undefined
      });
      Store.setExpenses(data.expenses, data.total);
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function loadPayments() {
    try {
      const data = await Api.call('listPayments', { groupId: state.groupId });
      Store.setPayments(data.payments);
    } catch (err) { /* handled on refresh */ }
  }

  async function loadActivity() {
    try {
      const data = await Api.call('listActivity', { groupId: state.groupId, limit: 80 });
      Store.setActivity(data);
    } catch (err) { /* best effort */ }
  }

  async function loadSummary() {
    try {
      const month = state.filters.month || currentMonth();
      const s = await Api.call('groupSummary', { groupId: state.groupId, month });
      Store.setSummary(s);
    } catch (err) { /* best effort */ }
  }

  /** Called on sync events / after mutations. */
  const softReload = debounce(async () => {
    if (!state.groupId || !Store.user) return;
    await loadEverything();
    renderTabBody();
  }, 350);

  /* ================================================================
     Shell
     ================================================================ */

  function renderShell() {
    const tabsHTML = TABS.map(t =>
      `<button class="tab ${state.tab === t.key ? 'active' : ''}" data-tab="${t.key}">${t.label}</button>`).join('');

    return `
      ${App.topbarHTML({
        back: '#/groups',
        title: 'Loading…',
        right: `<span class="conn-dot" id="conn-dot"><span class="dot"></span><span class="conn-label">${Sync.isConnected() ? 'live' : 'offline'}</span></span>`
      })}
      <main class="main">
        <div class="tabs" id="group-tabs">${tabsHTML}</div>
        <div id="tab-body"></div>
      </main>
      <button class="fab" id="fab-add" title="Add expense — shortcut: N" aria-label="Add expense">＋</button>
    `;
  }

  function bindShell() {
    document.querySelectorAll('#group-tabs .tab').forEach(btn => {
      btn.addEventListener('click', () => {
        state.tab = btn.getAttribute('data-tab');
        document.querySelectorAll('#group-tabs .tab').forEach(b => b.classList.toggle('active', b === btn));
        ReportsView.destroyCharts();
        renderTabBody();
      });
    });
    const fab = document.getElementById('fab-add');
    if (fab) fab.addEventListener('click', () => ExpenseForm.open({}, softReload));
    updateTopbarTitle();
  }

  function updateTopbarTitle() {
    const titleEl = document.querySelector('.topbar .tb-title');
    if (titleEl && Store.group && Store.group.group) {
      const g = Store.group.group;
      titleEl.textContent = g.name;
    }
  }

  function renderTabBody() {
    const body = document.getElementById('tab-body');
    if (!body) return;
    updateTopbarTitle();

    switch (state.tab) {
      case 'expenses': renderExpensesTab(body); break;
      case 'settle': renderSettleTab(body); break;
      case 'reports': ReportsView.render(); break;
      case 'budgets': renderBudgetsTab(body); break;
      case 'wallets': renderWalletsTab(body); break;
      case 'activity': renderActivityTab(body); break;
      case 'members': renderMembersTab(body); break;
      case 'settings': renderSettingsTab(body); break;
      default: renderExpensesTab(body);
    }
  }

  /* ================================================================
     Expenses tab
     ================================================================ */

  function renderExpensesTab(body) {
    const g = Store.group;
    if (!g) { body.innerHTML = loadingHTML(); return; }
    const cur = g.group.currency;
    const f = state.filters;

    const categoryOptions = `<option value="">All categories</option>` +
      (g.categories || []).map(c => `<option value="${esc(c.categoryId)}" ${f.categoryId === c.categoryId ? 'selected' : ''}>${esc(c.icon)} ${esc(c.name)}</option>`).join('');
    const payerOptions = `<option value="">Everyone</option>` +
      (g.members || []).map(mm => `<option value="${esc(mm.userId)}" ${f.payerId === mm.userId ? 'selected' : ''}>${esc(mm.name)}</option>`).join('');
    const monthOptions = monthSelectHTML(f.month);

    body.innerHTML = `
      <div id="stats-strip">${statsStripHTML()}</div>
      <div class="card" style="padding:12px">
        <div class="row" style="flex-wrap:wrap">
          <select class="select" id="f-month" style="flex:1;min-width:140px" aria-label="Filter by month">${monthOptions}</select>
          <select class="select" id="f-category" style="flex:1;min-width:150px" aria-label="Filter by category">${categoryOptions}</select>
          <select class="select" id="f-payer" style="flex:1;min-width:130px" aria-label="Filter by payer">${payerOptions}</select>
          <input class="input" id="f-q" placeholder="Search notes…  ( / )" style="flex:2;min-width:160px" value="${esc(f.q)}" aria-label="Search notes">
        </div>
      </div>
      <div id="expense-list">${expenseListHTML()}</div>
    `;

    document.getElementById('f-month').addEventListener('change', async (ev) => {
      state.filters.month = ev.target.value;
      await loadExpenses(); await loadSummary();
      renderExpensesTabBodyOnly();
    });
    document.getElementById('f-category').addEventListener('change', async (ev) => {
      state.filters.categoryId = ev.target.value;
      await loadExpenses(); renderExpensesTabBodyOnly();
    });
    document.getElementById('f-payer').addEventListener('change', async (ev) => {
      state.filters.payerId = ev.target.value;
      await loadExpenses(); renderExpensesTabBodyOnly();
    });
    document.getElementById('f-q').addEventListener('input', debounce(async (ev) => {
      state.filters.q = ev.target.value;
      await loadExpenses(); renderExpensesTabBodyOnly();
    }, 350));

    bindClearFilters();
    animateStats(document.getElementById('stats-strip'));
  }

  /** Month headline stats: spent / income / net / your balance. */
  function statsStripHTML() {
    const s = Store.summary;
    const g = Store.group;
    if (!s || !s.totals || !g) return '';
    const cur = g.group.currency;
    const monthLabel = s.month
      ? new Date(s.month + '-01T00:00:00').toLocaleDateString(undefined, { month: 'short', year: 'numeric' })
      : '';
    const myNet = (s.nets && Store.user) ? (Number(s.nets[Store.user.userId]) || 0) : 0;
    const netCls = myNet > 0.005 ? 'is-success' : (myNet < -0.005 ? 'is-danger' : '');
    const netText = myNet > 0.005 ? 'owed to you' : (myNet < -0.005 ? 'you owe' : 'settled');
    const netValue = Math.abs(myNet) < 0.005 ? Fmt.money(0, cur) : Fmt.money(Math.abs(myNet), cur);

    return `
      <div class="stats-strip">
        <div class="stat-card is-danger" style="--i:0">
          <div class="stat-icon">💸</div>
          <div style="min-width:0">
            <div class="stat-value" data-count="${s.totals.expense}" data-currency="${esc(cur)}">${Fmt.money(s.totals.expense, cur)}</div>
            <div class="stat-label">Spent · ${esc(monthLabel)}</div>
          </div>
        </div>
        <div class="stat-card is-success" style="--i:1">
          <div class="stat-icon">💰</div>
          <div style="min-width:0">
            <div class="stat-value" data-count="${s.totals.income}" data-currency="${esc(cur)}">${Fmt.money(s.totals.income, cur)}</div>
            <div class="stat-label">Income · ${esc(monthLabel)}</div>
          </div>
        </div>
        <div class="stat-card ${s.totals.net >= 0 ? 'is-success' : 'is-danger'}" style="--i:2">
          <div class="stat-icon">⚖️</div>
          <div style="min-width:0">
            <div class="stat-value" data-count="${s.totals.net}" data-currency="${esc(cur)}">${Fmt.money(s.totals.net, cur)}</div>
            <div class="stat-label">Net this month</div>
          </div>
        </div>
        <div class="stat-card ${netCls}" style="--i:3">
          <div class="stat-icon">🧑‍🤝‍🧑</div>
          <div style="min-width:0">
            <div class="stat-value">${netValue}</div>
            <div class="stat-label">${netText} · all time</div>
          </div>
        </div>
      </div>`;
  }

  /** Count-up animation for the stat values (respects prefers-reduced-motion). */
  function animateStats(container) {
    if (!container) return;
    container.querySelectorAll('.stat-value[data-count]').forEach(el => {
      const target = Number(el.getAttribute('data-count')) || 0;
      const cur = el.getAttribute('data-currency') || '';
      countUp(el, target, (n) => Fmt.money(n, cur), 550);
    });
  }

  function bindClearFilters() {
    const btn = document.getElementById('clear-filters');
    if (!btn) return;
    btn.addEventListener('click', async () => {
      state.filters = { month: '', categoryId: '', payerId: '', q: '' };
      await Promise.all([loadExpenses(), loadSummary()]);
      renderExpensesTab(document.getElementById('tab-body'));
    });
  }

  function renderExpensesTabBodyOnly() {
    const list = document.getElementById('expense-list');
    if (list) list.innerHTML = expenseListHTML();
    const strip = document.getElementById('stats-strip');
    if (strip) { strip.innerHTML = statsStripHTML(); animateStats(strip); }
    bindClearFilters();
  }

  function monthSelectHTML(selected) {
    const now = new Date();
    let html = '';
    for (let i = 0; i < 18; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const v = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
      html += `<option value="${v}" ${v === selected ? 'selected' : ''}>${d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</option>`;
    }
    html += `<option value="" ${selected === '' ? 'selected' : ''}>All time</option>`;
    return html;
  }

  function expenseListHTML() {
    const list = Store.expenses;
    if (!list.length) {
      return `<div class="empty-state"><div class="es-icon">🧾</div><p>No expenses match these filters.</p><p class="small muted">Tap ＋ to add the first one.</p></div>`;
    }
    let html = '';
    let lastDate = '';
    list.forEach(e => {
      if (e.date !== lastDate) {
        lastDate = e.date;
        html += `<div class="date-divider">${esc(Fmt.date(e.date))}</div>`;
      }
      html += expenseRowHTML(e);
    });
    return html;
  }

  function expenseRowHTML(e) {
    const g = Store.group;
    const cur = g.group.currency;
    const cat = Store.categoryById(e.categoryId);
    const payerName = Store.memberName(e.payerId);
    const isIncome = e.type === 'income';
    const isTransfer = e.type === 'transfer';
    const icon = isTransfer ? '🔁' : (cat ? cat.icon : (isIncome ? '💰' : '📦'));
    const catColor = cat ? cat.color : (isIncome ? '#22c55e' : '#78716c');

    let amountHTML;
    if (isIncome) {
      amountHTML = `<div class="er-amount amount-in">+${Fmt.money(e.baseAmount, cur)}</div>`;
    } else if (isTransfer) {
      amountHTML = `<div class="er-amount">${Fmt.money(e.baseAmount, cur)}</div>`;
    } else {
      amountHTML = `<div class="er-amount">${Fmt.money(e.baseAmount, cur)}</div>`;
    }
    const origHTML = (e.currency !== cur && !isTransfer)
      ? `<div class="er-orig">${Fmt.money(e.amount, e.currency)} @ ${e.fxRate}</div>` : '';

    const sub = isTransfer
      ? 'Transfer between wallets'
      : `${esc(payerName)} paid${isIncome ? '' : ' · ' + esc(e.note || (cat ? cat.name : ''))}`;

    return `
      <div class="expense-row" data-eid="${esc(e.expenseId)}">
        <div class="er-icon" style="background:${catColor}22">${icon}</div>
        <div class="er-main">
          <div class="er-title">${esc(e.note || (cat ? cat.name : (isIncome ? 'Income' : 'Expense')))}</div>
          <div class="er-sub">${sub}</div>
        </div>
        <div class="er-amounts">${amountHTML}${origHTML}</div>
      </div>`;
  }

  /* ================================================================
     Settle up tab
     ================================================================ */

  function renderSettleTab(body) {
    const s = Store.summary;
    if (!s) { body.innerHTML = loadingHTML(); return; }
    const cur = s.group.currency;

    const netsHTML = (s.byMember || []).map(mm => `
      <div class="balance-row">
        ${avatarHTML(mm.name)}
        <span class="b-name">${esc(mm.name)} ${mm.userId === Store.user.userId ? '<span class="tiny">(you)</span>' : ''}</span>
        <span class="mono ${mm.net >= 0 ? 'amount-in' : ''}" style="font-weight:700">${mm.net >= 0 ? 'is owed ' + Fmt.money(mm.net, cur) : 'owes ' + Fmt.money(-mm.net, cur)}</span>
      </div>`).join('');

    const settlementsHTML = (s.settlements || []).length
      ? s.settlements.map(st => `
        <div class="settle-line">
          ${avatarHTML(st.fromName)} <strong>${esc(st.fromName)}</strong>
          <span class="muted">should pay</span>
          ${avatarHTML(st.toName)} <strong>${esc(st.toName)}</strong>
          <span class="chip chip-primary mono">${Fmt.money(st.amount, cur)}</span>
          <button class="btn btn-sm btn-primary settle-record"
                  data-from="${esc(st.fromUserId)}" data-to="${esc(st.toUserId)}" data-amount="${st.amount}">
            Record payment
          </button>
        </div>`).join('')
      : `<div class="empty-state" style="padding:20px"><div class="es-icon">🎉</div><p><strong>All settled up!</strong></p></div>`;

    const paymentsHTML = (Store.payments || []).length
      ? `<div class="card"><h3>Recorded settlements</h3>` + Store.payments.slice(0, 30).map(p => `
          <div class="balance-row">
            <span class="chip chip-success">✓</span>
            <span class="b-name">${esc(Store.memberName(p.fromUserId))} → ${esc(Store.memberName(p.toUserId))}</span>
            <span class="mono" style="font-weight:700">${Fmt.money(p.baseAmount, cur)}</span>
            <span class="tiny">${esc(Fmt.date(p.date))}</span>
            <button class="btn btn-ghost btn-sm payment-delete" data-pid="${esc(p.paymentId)}" title="Delete">🗑</button>
          </div>`).join('') + `</div>`
      : '';

    body.innerHTML = `
      <div class="grid grid-2">
        <div class="card">
          <h3>Net balances (all time)</h3>
          ${netsHTML || '<p class="muted small">No activity yet.</p>'}
        </div>
        <div class="card">
          <h3>Suggested settlements (debt simplification)</h3>
          ${settlementsHTML}
        </div>
      </div>
      ${paymentsHTML}
    `;

    body.querySelectorAll('.settle-record').forEach(btn => {
      btn.addEventListener('click', () => openRecordPayment(btn.getAttribute('data-from'), btn.getAttribute('data-to'), btn.getAttribute('data-amount')));
    });
    body.querySelectorAll('.payment-delete').forEach(btn => {
      btn.addEventListener('click', async () => {
        const ok = await confirmDialog('Delete this settlement?', { danger: true, okText: 'Delete' });
        if (!ok) return;
        try {
          await Api.call('deletePayment', { paymentId: btn.getAttribute('data-pid') });
          toast('Settlement deleted', 'success');
          Sync.publish(state.groupId, { action: 'payment.deleted' });
          await softReloadImmediate();
        } catch (err) { toast(err.message, 'error'); }
      });
    });
  }

  async function softReloadImmediate() {
    await loadEverything();
    renderTabBody();
  }

  function openRecordPayment(defaultFrom, defaultTo, defaultAmount) {
    const g = Store.group;
    const cur = g.group.currency;
    const memberOptions = (g.members || []).map(mm =>
      `<option value="${esc(mm.userId)}" ${mm.userId === defaultFrom ? 'selected' : ''}>${esc(mm.name)}${mm.userId === Store.user.userId ? ' (you)' : ''}</option>`).join('');
    const toOptions = (g.members || []).map(mm =>
      `<option value="${esc(mm.userId)}" ${mm.userId === defaultTo ? 'selected' : ''}>${esc(mm.name)}${mm.userId === Store.user.userId ? ' (you)' : ''}</option>`).join('');

    const html = `
      <form id="pay-form">
        <div class="row">
          <div class="field">
            <label for="pay-from">From</label>
            <select class="select" id="pay-from">${memberOptions}</select>
          </div>
          <div class="field">
            <label for="pay-to">To</label>
            <select class="select" id="pay-to">${toOptions}</select>
          </div>
        </div>
        <div class="field">
          <label for="pay-amount">Amount (${esc(cur)})</label>
          <input class="input input-amount" id="pay-amount" type="number" step="0.01" min="0.01" value="${defaultAmount ? Number(defaultAmount).toFixed(2) : ''}" required>
        </div>
        <div class="row">
          <div class="field">
            <label for="pay-date">Date</label>
            <input class="input" id="pay-date" type="date" value="${todayISO()}">
          </div>
          <div class="field">
            <label for="pay-note">Note</label>
            <input class="input" id="pay-note" type="text" maxlength="300" placeholder="e.g. Cash, Revolut">
          </div>
        </div>
        <div class="error-text" id="pay-error"></div>
        <button class="btn btn-primary btn-block" type="submit">Record settlement</button>
      </form>`;

    const m = Modal.open('Record a payment', html);
    document.getElementById('pay-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try {
        await Api.call('recordPayment', {
          groupId: state.groupId,
          fromUserId: document.getElementById('pay-from').value,
          toUserId: document.getElementById('pay-to').value,
          amount: Number(document.getElementById('pay-amount').value),
          currency: cur,
          date: document.getElementById('pay-date').value,
          note: document.getElementById('pay-note').value
        });
        m.close();
        toast('Settlement recorded 🤝', 'success');
        Sync.publish(state.groupId, { action: 'payment.recorded' });
        await softReloadImmediate();
      } catch (err) {
        document.getElementById('pay-error').textContent = err.message;
      }
    });
  }

  /* ================================================================
     Budgets tab
     ================================================================ */

  function renderBudgetsTab(body) {
    const s = Store.summary;
    const g = Store.group;
    if (!g) { body.innerHTML = loadingHTML(); return; }
    const cur = g.group.currency;
    const month = (s && s.month) || currentMonth();

    const catOptions = `<option value="">🎯 Overall (all categories)</option>` +
      (g.categories || []).map(c => `<option value="${esc(c.categoryId)}">${esc(c.icon)} ${esc(c.name)}</option>`).join('');

    const budgets = (s && s.budgets) || [];
    body.innerHTML = `
      <div class="card">
        <h3>Set a budget — ${esc(month)}</h3>
        <form id="budget-form" class="row" style="align-items:flex-end;flex-wrap:wrap">
          <div class="field" style="flex:2;min-width:180px">
            <label for="bud-cat">Category</label>
            <select class="select" id="bud-cat">${catOptions}</select>
          </div>
          <div class="field" style="flex:1;min-width:140px">
            <label for="bud-limit">Monthly limit (${esc(cur)})</label>
            <input class="input" id="bud-limit" type="number" step="0.01" min="0.01" placeholder="0.00" required>
          </div>
          <button class="btn btn-primary" type="submit" style="height:42px">Save budget</button>
        </form>
      </div>
      <div class="card">
        <h3>Budgets for ${esc(month)}</h3>
        ${budgets.length ? budgets.map(b => `
          <div style="margin-bottom:14px">
            <div class="kv" style="border:none;padding:2px 0">
              <span class="k">${esc(b.categoryIcon)} ${esc(b.categoryName)}</span>
              <span class="v">
                ${Fmt.money(b.spent, cur)} / ${Fmt.money(b.limitAmount, cur)}
                <button class="btn btn-ghost btn-sm budget-delete" data-bid="${esc(b.budgetId)}">🗑</button>
              </span>
            </div>
            <div class="progress ${b.spent > b.limitAmount ? 'over' : ''}"><div style="width:${Math.min(100, b.limitAmount ? (b.spent / b.limitAmount) * 100 : 0)}%"></div></div>
            ${b.remaining < 0 ? `<div class="tiny" style="color:var(--danger);margin-top:3px">Over budget by ${Fmt.money(-b.remaining, cur)}</div>` : ''}
          </div>`).join('') : '<p class="muted small">No budgets for this month yet.</p>'}
      </div>
    `;

    document.getElementById('budget-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try {
        await Api.call('setBudget', {
          groupId: state.groupId,
          month: month,
          categoryId: document.getElementById('bud-cat').value,
          limitAmount: Number(document.getElementById('bud-limit').value)
        });
        toast('Budget saved', 'success');
        Sync.publish(state.groupId, { action: 'budget.set' });
        await softReloadImmediate();
      } catch (err) { toast(err.message, 'error'); }
    });

    body.querySelectorAll('.budget-delete').forEach(btn => {
      btn.addEventListener('click', async () => {
        try {
          await Api.call('deleteBudget', { budgetId: btn.getAttribute('data-bid') });
          toast('Budget removed', 'success');
          Sync.publish(state.groupId, { action: 'budget.deleted' });
          await softReloadImmediate();
        } catch (err) { toast(err.message, 'error'); }
      });
    });
  }

  /* ================================================================
     Wallets tab
     ================================================================ */

  function renderWalletsTab(body) {
    const g = Store.group;
    if (!g) { body.innerHTML = loadingHTML(); return; }
    const wallets = (g.wallets || []).filter(w => !w.archived);
    const cur = g.group.currency;

    const TYPE_ICONS = { cash: '💵', bank: '🏦', card: '💳', savings: '🏦', other: '👛' };

    body.innerHTML = `
      <div class="page-head">
        <h1 style="font-size:18px">Wallets</h1>
        <div class="spacer"></div>
        <button class="btn" id="wallet-add">＋ Add wallet</button>
        ${wallets.length >= 2 ? `<button class="btn" id="wallet-transfer">🔁 Transfer</button>` : ''}
      </div>
      <div class="grid grid-3" id="wallet-grid">
        ${wallets.length ? wallets.map(w => `
          <div class="wallet-card">
            <div class="w-name">${TYPE_ICONS[w.type] || '👛'} ${esc(w.name)}</div>
            <div class="w-balance ${w.balance >= 0 ? '' : 'amount-out'}" style="${w.balance < 0 ? 'color:var(--danger)' : ''}">${Fmt.money(w.balance, w.currency)}</div>
            <div class="tiny">opening ${Fmt.money(w.openingBalance, w.currency)}${w.type ? ' · ' + esc(w.type) : ''}</div>
            <div class="row" style="margin-top:6px">
              <button class="btn btn-sm wallet-edit" data-wid="${esc(w.walletId)}">Edit</button>
              <button class="btn btn-sm btn-ghost wallet-archive" data-wid="${esc(w.walletId)}" style="color:var(--danger)">Archive</button>
            </div>
          </div>`).join('') : '<div class="empty-state" style="grid-column:1/-1"><div class="es-icon">👛</div>No wallets yet.</div>'}
      </div>
      <p class="tiny muted">Wallet balances = opening balance + income − expenses ± transfers. Expenses are always attributed to a wallet when you pick one.</p>
    `;

    document.getElementById('wallet-add').addEventListener('click', () => openWalletModal(null));
    body.querySelectorAll('.wallet-edit').forEach(btn => {
      btn.addEventListener('click', () => {
        const w = wallets.find(x => x.walletId === btn.getAttribute('data-wid'));
        if (w) openWalletModal(w);
      });
    });
    body.querySelectorAll('.wallet-archive').forEach(btn => {
      btn.addEventListener('click', async () => {
        const ok = await confirmDialog('Archive this wallet? Its history stays in expenses.', { okText: 'Archive' });
        if (!ok) return;
        try {
          await Api.call('updateWallet', { walletId: btn.getAttribute('data-wid'), archived: true });
          toast('Wallet archived', 'success');
          Sync.publish(state.groupId, { action: 'wallet.archived' });
          await softReloadImmediate();
        } catch (err) { toast(err.message, 'error'); }
      });
    });
    const transferBtn = document.getElementById('wallet-transfer');
    if (transferBtn) transferBtn.addEventListener('click', () => ExpenseForm.open({ transferMode: true }, softReload));
  }

  function openWalletModal(wallet) {
    const editing = !!wallet;
    const currencies = (window.MONEY_CURRENCIES || ['USD']).map(c =>
      `<option value="${c}" ${editing && editing.currency === c ? 'selected' : (!editing && c === Store.group.group.currency ? 'selected' : '')}>${c}</option>`).join('');
    const html = `
      <form id="wallet-form">
        <div class="field">
          <label for="w-name">Name</label>
          <input class="input" id="w-name" maxlength="60" value="${editing ? esc(editing.name) : ''}" required>
        </div>
        <div class="row">
          <div class="field">
            <label for="w-type">Type</label>
            <select class="select" id="w-type">
              ${['cash', 'bank', 'card', 'savings', 'other'].map(t =>
                `<option value="${t}" ${editing && editing.type === t ? 'selected' : ''}>${t}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label for="w-currency">Currency</label>
            <select class="select" id="w-currency">${currencies}</select>
          </div>
        </div>
        ${editing ? '' : `
        <div class="field">
          <label for="w-opening">Opening balance</label>
          <input class="input" id="w-opening" type="number" step="0.01" value="0">
        </div>`}
        <div class="error-text" id="w-error"></div>
        <button class="btn btn-primary btn-block" type="submit">${editing ? 'Save wallet' : 'Add wallet'}</button>
      </form>`;
    const m = Modal.open(editing ? 'Edit wallet' : 'Add wallet', html);
    document.getElementById('wallet-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try {
        if (editing) {
          await Api.call('updateWallet', {
            walletId: editing.walletId,
            name: document.getElementById('w-name').value,
            type: document.getElementById('w-type').value
          });
        } else {
          await Api.call('addWallet', {
            groupId: state.groupId,
            name: document.getElementById('w-name').value,
            type: document.getElementById('w-type').value,
            currency: document.getElementById('w-currency').value,
            openingBalance: Number(document.getElementById('w-opening').value) || 0
          });
        }
        m.close();
        toast('Wallet saved', 'success');
        Sync.publish(state.groupId, { action: 'wallet.changed' });
        await softReloadImmediate();
      } catch (err) {
        document.getElementById('w-error').textContent = err.message;
      }
    });
  }

  /* ================================================================
     Activity tab
     ================================================================ */

  function renderActivityTab(body) {
    const items = Store.activity || [];
    body.innerHTML = `
      <div class="card">
        <h3>Recent activity</h3>
        ${items.length ? items.map(a => `
          <div class="activity-row">
            ${avatarHTML(a.name)}
            <div class="a-body">
              <strong>${esc(a.name)}</strong> ${activityText(a)}
            </div>
            <div class="a-time">${esc(timeAgo(a.createdAt))}</div>
          </div>`).join('') : '<p class="muted small">Nothing yet.</p>'}
      </div>`;
  }

  function activityText(a) {
    const m = a.message || {};
    const cur = Store.group ? Store.group.group.currency : '';
    switch (a.type) {
      case 'expense.added': return `added an expense${m.amount ? ' of ' + Fmt.money(m.amount, m.currency || cur) : ''}`;
      case 'expense.updated': return 'updated an expense';
      case 'expense.deleted': return 'deleted an expense';
      case 'payment.recorded': return `recorded a settlement of ${Fmt.money(m.amount, m.currency || cur)}`;
      case 'payment.deleted': return 'deleted a settlement';
      case 'comment.added': return 'commented on an expense';
      case 'member.joined': return 'joined the group 🎉';
      case 'member.left': return 'left the group';
      case 'member.added': return 'was added to the group';
      case 'member.removed': return 'was removed from the group';
      case 'group.created': return `created the group "${esc(m.name || '')}"`;
      case 'group.updated': return 'updated group settings';
      case 'group.invite_reset': return 'regenerated the invite code';
      case 'group.ownership_transferred': return 'received group ownership';
      case 'wallet.added': return `added wallet "${esc(m.name || '')}"`;
      case 'wallet.updated': return 'updated a wallet';
      case 'wallet.deleted': return 'deleted a wallet';
      case 'wallet.transfer': return 'transferred money between wallets';
      case 'budget.set': return 'set a budget';
      case 'recurring.added': return 'added a recurring expense';
      default: return a.type;
    }
  }

  /* ================================================================
     Members tab
     ================================================================ */

  function renderMembersTab(body) {
    const g = Store.group;
    if (!g) { body.innerHTML = loadingHTML(); return; }
    const isOwner = g.group.isOwner;

    body.innerHTML = `
      <div class="card">
        <h3>Invite code</h3>
        <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
          <span class="chip chip-primary mono" style="font-size:18px;letter-spacing:.2em;padding:8px 16px">${esc(g.group.inviteCode)}</span>
          <button class="btn btn-sm" id="copy-invite">📋 Copy</button>
          ${isOwner ? `<button class="btn btn-sm" id="regen-invite">🔄 Regenerate</button>` : ''}
        </div>
        <p class="tiny muted" style="margin-top:8px">Share this code so people can join the group (Join with code on the dashboard).</p>
      </div>

      <div class="card">
        <h3>Members (${(g.members || []).length})</h3>
        ${(g.members || []).map(mm => `
          <div class="member-row">
            ${avatarHTML(mm.name, 'avatar-lg')}
            <div class="m-info">
              <div class="m-name">${esc(mm.name)} ${mm.userId === Store.user.userId ? '<span class="tiny">(you)</span>' : ''} ${String(mm.role) === 'owner' ? '<span class="chip chip-primary">owner</span>' : ''}</div>
              <div class="m-email">${esc(mm.email || '')}</div>
            </div>
            ${isOwner && String(mm.role) !== 'owner' ? `
              <button class="btn btn-sm btn-ghost member-remove" data-uid="${esc(mm.userId)}" data-name="${esc(mm.name)}">Remove</button>
              <button class="btn btn-sm btn-ghost member-makeowner" data-uid="${esc(mm.userId)}" data-name="${esc(mm.name)}">Make owner</button>` : ''}
          </div>`).join('')}
        ${isOwner ? `
          <div class="divider"></div>
          <form id="add-member-form" class="row">
            <input class="input" id="add-member-email" type="email" placeholder="Add member by email…" required>
            <button class="btn" type="submit" style="flex:0 0 auto">Add</button>
          </form>` : ''}
      </div>

      ${isOwner ? `
      <div class="card">
        <h3>Danger zone</h3>
        <button class="btn btn-danger" id="delete-group">Delete this group</button>
        <p class="tiny muted" style="margin-top:8px">Deletes all expenses, splits, payments, budgets and wallets in this group. This cannot be undone.</p>
      </div>` : `
      <div class="card">
        <button class="btn btn-danger" id="leave-group">Leave group</button>
      </div>`}
    `;

    const copyBtn = document.getElementById('copy-invite');
    if (copyBtn) copyBtn.addEventListener('click', () => {
      const code = g.group.inviteCode;
      if (navigator.clipboard) navigator.clipboard.writeText(code).then(() => toast('Invite code copied', 'success'));
      else toast('Copy failed — code: ' + code);
    });

    const regen = document.getElementById('regen-invite');
    if (regen) regen.addEventListener('click', async () => {
      const ok = await confirmDialog('Regenerate the invite code? The old code will stop working.', { okText: 'Regenerate' });
      if (!ok) return;
      try {
        await Api.call('regenerateInvite', { groupId: state.groupId });
        toast('Invite code regenerated', 'success');
        await softReloadImmediate();
      } catch (err) { toast(err.message, 'error'); }
    });

    body.querySelectorAll('.member-remove').forEach(btn => {
      btn.addEventListener('click', async () => {
        const ok = await confirmDialog('Remove ' + btn.getAttribute('data-name') + ' from the group?', { danger: true, okText: 'Remove' });
        if (!ok) return;
        try {
          await Api.call('removeMember', { groupId: state.groupId, userId: btn.getAttribute('data-uid') });
          toast('Member removed', 'success');
          Sync.publish(state.groupId, { action: 'member.removed' });
          await softReloadImmediate();
        } catch (err) { toast(err.message, 'error'); }
      });
    });

    body.querySelectorAll('.member-makeowner').forEach(btn => {
      btn.addEventListener('click', async () => {
        const ok = await confirmDialog('Transfer group ownership to ' + btn.getAttribute('data-name') + '?', { okText: 'Transfer' });
        if (!ok) return;
        try {
          await Api.call('transferOwnership', { groupId: state.groupId, userId: btn.getAttribute('data-uid') });
          toast('Ownership transferred', 'success');
          await softReloadImmediate();
          location.hash = '#/group/' + state.groupId + '/members';
        } catch (err) { toast(err.message, 'error'); }
      });
    });

    const addForm = document.getElementById('add-member-form');
    if (addForm) addForm.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try {
        await Api.call('addMemberByEmail', {
          groupId: state.groupId,
          email: document.getElementById('add-member-email').value
        });
        document.getElementById('add-member-email').value = '';
        toast('Member added', 'success');
        Sync.publish(state.groupId, { action: 'member.added' });
        await softReloadImmediate();
      } catch (err) { toast(err.message, 'error'); }
    });

    const leave = document.getElementById('leave-group');
    if (leave) leave.addEventListener('click', async () => {
      const ok = await confirmDialog('Leave this group? You can rejoin with the invite code.', { danger: true, okText: 'Leave' });
      if (!ok) return;
      try {
        await Api.call('leaveGroup', { groupId: state.groupId });
        toast('You left the group', 'success');
        location.hash = '#/groups';
      } catch (err) { toast(err.message, 'error'); }
    });

    const del = document.getElementById('delete-group');
    if (del) del.addEventListener('click', async () => {
      const ok = await confirmDialog('Permanently delete this group and ALL of its data?', { danger: true, okText: 'Delete forever' });
      if (!ok) return;
      try {
        await Api.call('deleteGroup', { groupId: state.groupId });
        toast('Group deleted', 'success');
        location.hash = '#/groups';
      } catch (err) { toast(err.message, 'error'); }
    });
  }

  /* ================================================================
     Settings tab
     ================================================================ */

  function renderSettingsTab(body) {
    const g = Store.group;
    if (!g) { body.innerHTML = loadingHTML(); return; }
    const isOwner = g.group.isOwner;
    const recurring = g.recurring || [];

    body.innerHTML = `
      ${isOwner ? `
      <div class="card">
        <h3>Group settings</h3>
        <form id="group-settings-form">
          <div class="row">
            <div class="field">
              <label for="gs-name">Name</label>
              <input class="input" id="gs-name" maxlength="80" value="${esc(g.group.name)}" required>
            </div>
            <div class="field">
              <label for="gs-type">Type</label>
              <select class="select" id="gs-type">
                ${['family', 'trip', 'friends', 'other'].map(t =>
                  `<option value="${t}" ${g.group.type === t ? 'selected' : ''}>${t}</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label for="gs-currency">Base currency</label>
              <select class="select" id="gs-currency">
                ${(window.MONEY_CURRENCIES || ['USD']).map(c =>
                  `<option value="${c}" ${g.group.currency === c ? 'selected' : ''}>${c}</option>`).join('')}
              </select>
            </div>
          </div>
          <p class="tiny muted">Changing the base currency does not convert existing amounts — it only affects new expenses and how totals are presented.</p>
          <button class="btn btn-primary" type="submit">Save settings</button>
        </form>
      </div>` : ''}

      <div class="card">
        <h3>Recurring expenses</h3>
        <form id="recurring-form" class="row" style="flex-wrap:wrap;align-items:flex-end">
          <div class="field" style="flex:1;min-width:120px">
            <label for="rec-amount">Amount (${esc(g.group.currency)})</label>
            <input class="input" id="rec-amount" type="number" step="0.01" min="0.01" placeholder="0.00" required>
          </div>
          <div class="field" style="flex:1;min-width:130px">
            <label for="rec-freq">Frequency</label>
            <select class="select" id="rec-freq">
              <option value="weekly">Weekly</option>
              <option value="monthly" selected>Monthly</option>
              <option value="quarterly">Quarterly</option>
              <option value="yearly">Yearly</option>
            </select>
          </div>
          <div class="field" style="flex:1;min-width:150px">
            <label for="rec-date">First run</label>
            <input class="input" id="rec-date" type="date" value="${todayISO()}">
          </div>
          <div class="field" style="flex:2;min-width:160px">
            <label for="rec-note">Note / description</label>
            <input class="input" id="rec-note" type="text" maxlength="200" placeholder="e.g. Rent, Netflix">
          </div>
          <button class="btn btn-primary" type="submit" style="height:42px">Add</button>
        </form>
        <div class="divider"></div>
        <div id="recurring-list">
          ${recurring.length ? recurring.map(r => `
            <div class="member-row">
              <span class="chip ${r.active ? 'chip-success' : ''}">${r.active ? 'active' : 'paused'}</span>
              <div class="m-info">
                <div class="m-name">${Fmt.money(r.template.amount || 0, r.template.currency || g.group.currency)} — ${esc(r.template.note || 'Recurring')}</div>
                <div class="m-email">${esc(r.frequency)} · next ${esc(r.nextRunDate)} · by ${esc(r.createdBy)}</div>
              </div>
              <button class="btn btn-sm rec-toggle" data-rid="${esc(r.recurringId)}">${r.active ? 'Pause' : 'Resume'}</button>
              <button class="btn btn-sm btn-ghost rec-delete" data-rid="${esc(r.recurringId)}" style="color:var(--danger)">🗑</button>
            </div>`).join('') : '<p class="muted small">No recurring expenses. Add rent, subscriptions or weekly splits above.</p>'}
        </div>
        <p class="tiny muted" style="margin-top:8px">Due recurring expenses are materialised automatically by a daily Google Apps Script trigger (installed on first use).</p>
      </div>

      <div class="card">
        <h3>Categories</h3>
        <div class="legend" id="cat-legend">
          ${(g.categories || []).map(c => `
            <span class="item">
              <span class="swatch" style="background:${esc(c.color)}"></span>
              ${esc(c.icon)} ${esc(c.name)}
              ${c.scope !== 'global' ? `<button class="btn btn-ghost btn-sm cat-delete" data-cid="${esc(c.categoryId)}">🗑</button>` : ''}
            </span>`).join('')}
        </div>
        <form id="cat-form" class="row" style="margin-top:10px;flex-wrap:wrap;align-items:flex-end">
          <div class="field" style="flex:1;min-width:140px">
            <label for="cat-name">New category</label>
            <input class="input" id="cat-name" maxlength="40" placeholder="e.g. Pets">
          </div>
          <div class="field" style="flex:0 0 90px">
            <label for="cat-icon">Icon</label>
            <input class="input" id="cat-icon" maxlength="4" placeholder="🐶">
          </div>
          <div class="field" style="flex:0 0 130px">
            <label for="cat-scope">Scope</label>
            <select class="select" id="cat-scope">
              <option value="user">Just me</option>
              ${isOwner ? `<option value="group">This group</option>` : ''}
            </select>
          </div>
          <button class="btn" type="submit" style="height:42px">Add</button>
        </form>
      </div>
    `;

    const gsForm = document.getElementById('group-settings-form');
    if (gsForm) gsForm.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try {
        await Api.call('updateGroup', {
          groupId: state.groupId,
          name: document.getElementById('gs-name').value,
          type: document.getElementById('gs-type').value,
          currency: document.getElementById('gs-currency').value
        });
        toast('Group settings saved', 'success');
        Sync.publish(state.groupId, { action: 'group.updated' });
        await softReloadImmediate();
      } catch (err) { toast(err.message, 'error'); }
    });

    document.getElementById('recurring-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try {
        const amount = Number(document.getElementById('rec-amount').value);
        if (!(amount > 0)) { toast('Enter an amount', 'error'); return; }
        await Api.call('addRecurring', {
          groupId: state.groupId,
          frequency: document.getElementById('rec-freq').value,
          nextRunDate: document.getElementById('rec-date').value,
          template: {
            amount: amount,
            currency: g.group.currency,
            note: document.getElementById('rec-note').value,
            splitMode: 'equal',
            payerId: Store.user.userId
          }
        });
        document.getElementById('rec-amount').value = '';
        document.getElementById('rec-note').value = '';
        toast('Recurring expense added', 'success');
        Sync.publish(state.groupId, { action: 'recurring.added' });
        await softReloadImmediate();
      } catch (err) { toast(err.message, 'error'); }
    });

    body.querySelectorAll('.rec-toggle').forEach(btn => {
      btn.addEventListener('click', async () => {
        try {
          await Api.call('toggleRecurring', { recurringId: btn.getAttribute('data-rid') });
          await softReloadImmediate();
        } catch (err) { toast(err.message, 'error'); }
      });
    });
    body.querySelectorAll('.rec-delete').forEach(btn => {
      btn.addEventListener('click', async () => {
        const ok = await confirmDialog('Delete this recurring template?', { danger: true, okText: 'Delete' });
        if (!ok) return;
        try {
          await Api.call('deleteRecurring', { recurringId: btn.getAttribute('data-rid') });
          toast('Recurring template deleted', 'success');
          await softReloadImmediate();
        } catch (err) { toast(err.message, 'error'); }
      });
    });

    document.getElementById('cat-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try {
        await Api.call('addCategory', {
          name: document.getElementById('cat-name').value,
          icon: document.getElementById('cat-icon').value || '🏷️',
          scope: document.getElementById('cat-scope').value,
          groupId: state.groupId
        });
        document.getElementById('cat-name').value = '';
        document.getElementById('cat-icon').value = '';
        toast('Category added', 'success');
        await softReloadImmediate();
      } catch (err) { toast(err.message, 'error'); }
    });

    body.querySelectorAll('.cat-delete').forEach(btn => {
      btn.addEventListener('click', async () => {
        const ok = await confirmDialog('Delete this category?', { danger: true, okText: 'Delete' });
        if (!ok) return;
        try {
          await Api.call('deleteCategory', { categoryId: btn.getAttribute('data-cid') });
          await softReloadImmediate();
        } catch (err) { toast(err.message, 'error'); }
      });
    });
  }

  function loadingHTML() {
    return `<div class="empty-state"><div class="es-icon">⏳</div>Loading…</div>`;
  }

  /* ================================================================
     Expense detail (expand a row)
     ================================================================ */

  async function openExpenseDetail(expenseId) {
    let data;
    try {
      data = await Api.call('getExpense', { expenseId });
    } catch (err) { toast(err.message, 'error'); return; }

    const e = data.expense;
    const g = Store.group;
    const cur = g.group.currency;
    const cat = Store.categoryById(e.categoryId);
    const canEdit = String(e.createdBy) === String(Store.user.userId) || g.group.isOwner;

    const splitsHTML = (data.splits || []).map(sp => `
      <div class="kv">
        <span class="k" style="display:flex;align-items:center;gap:8px">${avatarHTML(sp.name)} ${esc(sp.name)}${sp.userId === Store.user.userId ? ' <span class="tiny">(you)</span>' : ''}</span>
        <span class="v">${Fmt.money(sp.amountOwed * (e.currency === cur ? 1 : 1), cur)}</span>
      </div>`).join('');

    const commentsHTML = (data.comments || []).map(c => `
      <div class="activity-row">
        ${avatarHTML(c.name)}
        <div class="a-body"><strong>${esc(c.name)}</strong> ${esc(c.text)}</div>
        <div class="a-time">${esc(timeAgo(c.createdAt))}</div>
      </div>`).join('');

    const html = `
      <div class="kv"><span class="k">Amount</span><span class="v">${Fmt.money(e.amount, e.currency)} ${e.currency !== cur ? `(= ${Fmt.money(e.baseAmount, cur)})` : ''}</span></div>
      <div class="kv"><span class="k">Type</span><span class="v">${esc(e.type)}</span></div>
      <div class="kv"><span class="k">Paid by</span><span class="v">${esc(Store.memberName(e.payerId))}</span></div>
      <div class="kv"><span class="k">Date</span><span class="v">${esc(Fmt.date(e.date))}</span></div>
      <div class="kv"><span class="k">Category</span><span class="v">${cat ? esc(cat.icon + ' ' + cat.name) : '—'}</span></div>
      <div class="kv"><span class="k">Note</span><span class="v">${esc(e.note || '—')}</span></div>
      ${e.extra && e.extra.recurringId ? '<div class="kv"><span class="k">Recurring</span><span class="v">auto-generated</span></div>' : ''}
      ${e.type === 'expense' ? `<div class="divider"></div><h3 style="margin:0 0 6px;font-size:13px;color:var(--text-2)">Splits (${esc(e.splitMode)})</h3>${splitsHTML}` : ''}
      <div class="divider"></div>
      <h3 style="margin:0 0 6px;font-size:13px;color:var(--text-2)">Comments</h3>
      <div id="detail-comments">${commentsHTML || '<p class="tiny muted">No comments yet.</p>'}</div>
      <form id="comment-form" class="row" style="margin-top:8px">
        <input class="input" id="comment-text" placeholder="Write a comment…" maxlength="1000">
        <button class="btn" type="submit" style="flex:0 0 auto">Send</button>
      </form>
      ${canEdit ? `
      <div class="row" style="margin-top:14px">
        <button class="btn" id="detail-edit">✏️ Edit</button>
        <button class="btn btn-danger" id="detail-delete">🗑 Delete</button>
      </div>` : ''}
    `;

    const m = Modal.open('Expense details', html);
    const root = m.root;

    root.querySelector('#comment-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const input = root.querySelector('#comment-text');
      const text = input.value.trim();
      if (!text) return;
      try {
        await Api.call('addComment', { expenseId, text });
        input.value = '';
        const box = root.querySelector('#detail-comments');
        const placeholder = box.querySelector('.tiny.muted');
        if (placeholder) placeholder.remove();
        box.insertAdjacentHTML('beforeend', `
          <div class="activity-row">
            ${avatarHTML(Store.user.name)}
            <div class="a-body"><strong>${esc(Store.user.name)}</strong> ${esc(text)}</div>
            <div class="a-time">just now</div>
          </div>`);
        Sync.publish(state.groupId, { action: 'comment.added' });
      } catch (err) { toast(err.message, 'error'); }
    });

    const editBtn = root.querySelector('#detail-edit');
    if (editBtn) editBtn.addEventListener('click', () => {
      m.close();
      ExpenseForm.open({ expense: e }, async () => { await softReloadImmediate(); });
    });
    const delBtn = root.querySelector('#detail-delete');
    if (delBtn) delBtn.addEventListener('click', async () => {
      const ok = await confirmDialog('Delete this expense? Splits and comments will be removed too.', { danger: true, okText: 'Delete' });
      if (!ok) return;
      try {
        await Api.call('deleteExpense', { expenseId });
        m.close();
        toast('Expense deleted', 'success');
        Sync.publish(state.groupId, { action: 'expense.deleted' });
        await softReloadImmediate();
      } catch (err) { toast(err.message, 'error'); }
    });
  }

  /** Open the add-expense modal (used by the global "N" shortcut). */
  function newExpense() {
    if (!Store.group) return;
    ExpenseForm.open({}, softReload);
  }

  return { render, newExpense, openExpenseDetail, onSyncChange: softReload };
})();