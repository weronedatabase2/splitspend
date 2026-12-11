/**
 * views/expense-form.js — the add/edit expense modal with the full
 * Splitwise-style split calculator (equal / exact / percent / shares),
 * plus income and transfer modes.
 */

const ExpenseForm = (() => {

  /**
   * Open the expense form.
   * @param {object} opts { groupId, expense (existing, for edit) }
   * @param {function} onSaved callback after a successful save
   */
  function open(opts, onSaved) {
    const g = Store.group;
    if (!g || !g.group) { toast('Group not loaded yet', 'error'); return; }
    const editing = !!opts.expense;
    const groupCurrency = g.group.currency;
    const members = g.members || [];
    const wallets = (g.wallets || []).filter(w => !w.archived);
    const categories = g.categories || [];

    // ---- state ----
    const state = {
      type: editing ? String(opts.expense.type) : 'expense',
      amount: editing ? opts.expense.amount : '',
      currency: editing ? opts.expense.currency : groupCurrency,
      fxRate: editing ? (opts.expense.fxRate || 1) : 1,
      categoryId: editing ? opts.expense.categoryId : '',
      walletId: editing ? opts.expense.walletId : (wallets.length ? wallets[0].walletId : ''),
      payerId: editing ? opts.expense.payerId : Store.user.userId,
      note: editing ? opts.expense.note : '',
      date: editing ? opts.expense.date : todayISO(),
      splitMode: editing ? (opts.expense.splitMode || 'equal') : 'equal',
      participants: members.map(m => ({ userId: m.userId, included: true }))
    };

    if (editing && opts.expense.splitMode) {
      // Pre-fill per-participant values for exact/percent/shares modes.
      // The server response for getExpense gives splits; we fetch lazily below.
    }

    const html = `
      <form id="ef-form" novalidate>
        <div class="split-mode-tabs" id="ef-type-tabs">
          <button type="button" class="split-mode-tab ${state.type === 'expense' ? 'active' : ''}" data-type="expense">💸 Expense</button>
          <button type="button" class="split-mode-tab ${state.type === 'income' ? 'active' : ''}" data-type="income">💰 Income</button>
          ${wallets.length >= 2 ? `<button type="button" class="split-mode-tab ${state.type === 'transfer' ? 'active' : ''}" data-type="transfer">🔁 Transfer</button>` : ''}
        </div>

        <div class="row">
          <div class="field" style="flex:2">
            <label for="ef-amount">Amount</label>
            <div class="amount-wrap">
              <span class="amount-prefix" id="ef-amount-prefix">${esc(state.currency)}</span>
              <input class="input input-amount" id="ef-amount" type="number" inputmode="decimal" step="0.01" min="0.01"
                     placeholder="0.00" value="${state.amount}" required>
            </div>
          </div>
          <div class="field">
            <label for="ef-currency">Currency</label>
            <select class="select" id="ef-currency"></select>
          </div>
        </div>

        <div class="field" id="ef-fx-wrap" style="display:none">
          <label for="ef-fx">Exchange rate <span class="tiny">(1 ${state.currency} = ? ${groupCurrency})</span></label>
          <div class="row">
            <input class="input" id="ef-fx" type="number" inputmode="decimal" step="any" min="0.000001" value="${state.fxRate}">
            <button type="button" class="btn btn-sm" id="ef-fx-fetch" style="flex:0 0 auto">↻ Latest rates</button>
          </div>
          <span class="hint">Leave 1 if the expense is already in ${esc(groupCurrency)}.</span>
        </div>

        <div class="row">
          <div class="field">
            <label for="ef-date">Date</label>
            <input class="input" id="ef-date" type="date" value="${state.date}">
          </div>
          <div class="field" id="ef-payer-wrap">
            <label for="ef-payer">Paid by</label>
            <select class="select" id="ef-payer"></select>
          </div>
        </div>

        <div class="row">
          <div class="field">
            <label for="ef-category">Category</label>
            <select class="select" id="ef-category"></select>
          </div>
          <div class="field" id="ef-wallet-wrap">
            <label for="ef-wallet">Wallet</label>
            <select class="select" id="ef-wallet"></select>
          </div>
        </div>

        <div class="field">
          <label for="ef-note">Note</label>
          <input class="input" id="ef-note" type="text" maxlength="500" placeholder="What was this for?" value="${esc(state.note)}">
        </div>

        <div class="field" id="ef-transfer-section" style="display:none">
          <label>Move money between wallets</label>
          <div class="row">
            <div class="field">
              <label for="ef-from-wallet" class="tiny">From</label>
              <select class="select" id="ef-from-wallet"></select>
            </div>
            <div class="field">
              <label for="ef-to-wallet" class="tiny">To</label>
              <select class="select" id="ef-to-wallet"></select>
            </div>
          </div>
          <span class="hint">Transfers do not affect who-owes-whom balances; they only move wallet balances.</span>
        </div>

        <div id="ef-split-section">
          <div class="split-mode-tabs" id="ef-split-tabs">
            <button type="button" class="split-mode-tab" data-mode="equal">Equal</button>
            <button type="button" class="split-mode-tab" data-mode="exact">Exact amounts</button>
            <button type="button" class="split-mode-tab" data-mode="percent">Percentages</button>
            <button type="button" class="split-mode-tab" data-mode="shares">Shares</button>
          </div>
          <div id="ef-participants"></div>
          <div class="split-summary" id="ef-split-summary"></div>
        </div>

        <div class="error-text" id="ef-error"></div>
        <button class="btn btn-primary btn-block" type="submit" id="ef-save">
          ${editing ? 'Save changes' : 'Add expense'}
        </button>
        ${editing ? `<button class="btn btn-ghost btn-block" type="button" id="ef-delete" style="margin-top:8px;color:var(--danger)">Delete expense</button>` : ''}
      </form>`;

    const m = Modal.open(editing ? 'Edit expense' : 'Add expense', html, { wide: true });
    const root = m.root;

    /* ---------- populate selects ---------- */
    const curSel = root.querySelector('#ef-currency');
    curSel.innerHTML = (window.MONEY_CURRENCIES || ['USD']).map(c =>
      `<option value="${c}" ${c === state.currency ? 'selected' : ''}>${c}</option>`).join('');

    const payerSel = root.querySelector('#ef-payer');
    payerSel.innerHTML = members.map(mm =>
      `<option value="${esc(mm.userId)}" ${mm.userId === state.payerId ? 'selected' : ''}>${esc(mm.name)}${mm.userId === Store.user.userId ? ' (you)' : ''}</option>`).join('');

    const catSel = root.querySelector('#ef-category');
    catSel.innerHTML = `<option value="">— No category —</option>` + categories.map(c =>
      `<option value="${esc(c.categoryId)}" ${c.categoryId === state.categoryId ? 'selected' : ''}>${esc(c.icon)} ${esc(c.name)}</option>`).join('');

    const walletSel = root.querySelector('#ef-wallet');
    walletSel.innerHTML = wallets.map(w =>
      `<option value="${esc(w.walletId)}" ${w.walletId === state.walletId ? 'selected' : ''}>${esc(w.name)} (${esc(w.currency)})</option>`).join('');
    if (!wallets.length) {
      root.querySelector('#ef-wallet-wrap').style.display = 'none';
    }

    const fromWalletSel = root.querySelector('#ef-from-wallet');
    const toWalletSel = root.querySelector('#ef-to-wallet');
    fromWalletSel.innerHTML = wallets.map(w =>
      `<option value="${esc(w.walletId)}">${esc(w.name)} (${esc(w.currency)})</option>`).join('');
    toWalletSel.innerHTML = wallets.map((w, i) =>
      `<option value="${esc(w.walletId)}" ${i === 1 ? 'selected' : ''}>${esc(w.name)} (${esc(w.currency)})</option>`).join('');
    if (wallets.length < 2) {
      fromWalletSel.disabled = true;
      toWalletSel.disabled = true;
    }
    fromWalletSel.addEventListener('change', () => {
      // Keep from != to.
      if (fromWalletSel.value === toWalletSel.value) {
        const other = wallets.find(w => w.walletId !== fromWalletSel.value);
        if (other) toWalletSel.value = other.walletId;
      }
    });

    /* ---------- split participant rows ---------- */
    function renderParticipants() {
      const wrap = root.querySelector('#ef-participants');
      const amount = parseAmount(root.querySelector('#ef-amount').value);
      const mode = state.splitMode;
      const base = amount * (state.fxRate > 0 ? state.fxRate : 1);

      if (mode === 'equal') {
        const included = state.participants.filter(p => p.included);
        const each = included.length ? base / included.length : 0;
        wrap.innerHTML = state.participants.map((p, i) => participantRow(p, i, mode, each)).join('');
      } else if (mode === 'exact') {
        wrap.innerHTML = state.participants.map((p, i) => participantRow(p, i, mode, null)).join('');
      } else if (mode === 'percent') {
        wrap.innerHTML = state.participants.map((p, i) => participantRow(p, i, mode, null)).join('');
      } else if (mode === 'shares') {
        wrap.innerHTML = state.participants.map((p, i) => participantRow(p, i, mode, null)).join('');
      }
      bindParticipantInputs();
      updateSplitSummary();
    }

    function participantRow(p, index, mode, equalEach) {
      const included = p.included;
      let control = '';
      if (mode === 'equal') {
        control = `<input class="input" type="text" value="${included && equalEach ? Fmt.money(equalEach, state.currency) : '—'}" disabled style="background:var(--surface-2)">`;
      } else if (mode === 'exact') {
        control = `<input class="input" type="number" step="0.01" min="0" data-pid="${index}" data-field="amount" value="${p.amount != null ? p.amount : ''}" placeholder="0.00">`;
      } else if (mode === 'percent') {
        control = `<input class="input" type="number" step="any" min="0" max="100" data-pid="${index}" data-field="percent" value="${p.percent != null ? p.percent : ''}" placeholder="%">`;
      } else if (mode === 'shares') {
        control = `<input class="input" type="number" step="1" min="0" data-pid="${index}" data-field="shares" value="${p.shares != null ? p.shares : ''}" placeholder="1">`;
      }
      return `
        <div class="split-participant">
          <input type="checkbox" class="ef-include" data-idx="${index}" ${included ? 'checked' : ''} style="width:18px;height:18px;flex:0 0 auto">
          ${avatarHTML(Store.memberName(p.userId))}
          <span class="sp-name">${esc(Store.memberName(p.userId))}${p.userId === Store.user.userId ? ' <span class="tiny">(you)</span>' : ''}</span>
          ${control}
        </div>`;
    }

    function bindParticipantInputs() {
      root.querySelectorAll('.ef-include').forEach(cb => {
        cb.addEventListener('change', () => {
          state.participants[Number(cb.getAttribute('data-idx'))].included = cb.checked;
          renderParticipants();
        });
      });
      root.querySelectorAll('[data-field]').forEach(inp => {
        inp.addEventListener('input', () => {
          const idx = Number(inp.getAttribute('data-pid'));
          const field = inp.getAttribute('data-field');
          state.participants[idx][field] = inp.value === '' ? null : Number(inp.value);
          updateSplitSummary();
        });
      });
    }

    function updateSplitSummary() {
      const sumEl = root.querySelector('#ef-split-summary');
      const amount = parseAmount(root.querySelector('#ef-amount').value);
      const base = amount * (state.fxRate > 0 ? state.fxRate : 1);
      const mode = state.splitMode;
      let msg = '';
      let bad = false;

      if (mode === 'equal') {
        const n = state.participants.filter(p => p.included).length;
        msg = n ? `Each person pays <strong>${Fmt.money(base / n, state.currency)}</strong> (${n} ${n === 1 ? 'person' : 'people'})` : 'Select at least one person';
        if (!n) bad = true;
      } else if (mode === 'exact') {
        const sum = state.participants.reduce((s, p) => s + (p.included && p.amount != null ? Number(p.amount) : 0), 0);
        const diff = Math.abs(sum - amount);
        msg = `Splits sum to <strong>${Fmt.money(sum, state.currency)}</strong> of ${Fmt.money(amount, state.currency)}`;
        if (diff > 0.011) { bad = true; msg += ` — <span style="color:var(--danger)">must equal the total</span>`; }
        else msg += ' ✓';
      } else if (mode === 'percent') {
        const sum = state.participants.reduce((s, p) => s + (p.included && p.percent != null ? Number(p.percent) : 0), 0);
        msg = `Percentages sum to <strong>${Math.round(sum * 100) / 100}%</strong>`;
        if (Math.abs(sum - 100) > 0.5) { bad = true; msg += ` — <span style="color:var(--danger)">must equal 100%</span>`; }
        else msg += ' ✓';
      } else if (mode === 'shares') {
        const sum = state.participants.reduce((s, p) => s + (p.included && p.shares != null ? Number(p.shares) : 0), 0);
        msg = sum > 0 ? `Total shares: <strong>${sum}</strong>` : 'Enter share counts';
        if (sum <= 0) bad = true;
      }
      sumEl.innerHTML = `<span>${msg}</span><span class="tiny">base: ${Fmt.money(base, Store.group.group.currency)}</span>`;
      sumEl.style.borderColor = bad ? 'var(--danger)' : '';
      return !bad;
    }

    /* ---------- type tabs ---------- */
    root.querySelectorAll('#ef-type-tabs .split-mode-tab').forEach(btn => {
      btn.addEventListener('click', () => {
        state.type = btn.getAttribute('data-type');
        root.querySelectorAll('#ef-type-tabs .split-mode-tab').forEach(b => b.classList.toggle('active', b === btn));
        const isExpense = state.type === 'expense';
        root.querySelector('#ef-split-section').style.display = isExpense ? '' : 'none';
        root.querySelector('#ef-transfer-section').style.display = state.type === 'transfer' ? '' : 'none';
        root.querySelector('#ef-payer-wrap').style.display = state.type === 'transfer' ? 'none' : '';
        updateFxVisibility();
        if (isExpense) renderParticipants();
      });
    });

    function updateFxVisibility() {
      root.querySelector('#ef-fx-wrap').style.display =
        (state.currency !== groupCurrency && state.type !== 'transfer') ? '' : 'none';
    }

    /* ---------- split mode tabs ---------- */
    root.querySelectorAll('#ef-split-tabs .split-mode-tab').forEach(btn => {
      btn.addEventListener('click', () => {
        state.splitMode = btn.getAttribute('data-mode');
        root.querySelectorAll('#ef-split-tabs .split-mode-tab').forEach(b => b.classList.toggle('active', b === btn));
        renderParticipants();
      });
    });
    // Mark initial active split tab.
    const initModeBtn = root.querySelector(`#ef-split-tabs .split-mode-tab[data-mode="${state.splitMode}"]`);
    if (initModeBtn) initModeBtn.classList.add('active');

    /* ---------- amount / currency / fx ---------- */
    root.querySelector('#ef-amount').addEventListener('input', () => {
      if (state.splitMode === 'equal') renderParticipants();
      updateSplitSummary();
    });
    curSel.addEventListener('change', () => {
      state.currency = curSel.value;
      const prefixEl = root.querySelector('#ef-amount-prefix');
      if (prefixEl) prefixEl.textContent = state.currency;
      if (state.currency === groupCurrency) state.fxRate = 1;
      root.querySelector('#ef-fx').value = state.fxRate;
      updateFxVisibility();
      updateSplitSummary();
    });
    root.querySelector('#ef-fx').addEventListener('input', () => {
      state.fxRate = Number(root.querySelector('#ef-fx').value) || 0;
      updateSplitSummary();
    });
    root.querySelector('#ef-fx-fetch').addEventListener('click', async () => {
      try {
        const rates = await Api.call('getRates', {});
        const base = rates.base || 'USD';
        const r = rates.rates || {};
        if (state.currency === base) {
          state.fxRate = 1;
        } else if (r[state.currency]) {
          // rates are per USD: 1 X = (1/r[X]) * ... compute rate from X to base:
          // r[X] = X per USD → 1 X = 1/r[X] USD.
          state.fxRate = 1 / r[state.currency];
        }
        root.querySelector('#ef-fx').value = state.fxRate;
        updateSplitSummary();
        toast('Exchange rates updated', 'success');
      } catch (err) {
        toast('Could not fetch rates: ' + err.message, 'error');
      }
    });

    /* ---------- delete ---------- */
    if (editing) {
      root.querySelector('#ef-delete').addEventListener('click', async () => {
        const ok = await confirmDialog('Delete this expense? Splits and comments will be removed too.', { danger: true, okText: 'Delete' });
        if (!ok) return;
        try {
          await Api.call('deleteExpense', { expenseId: opts.expense.expenseId });
          m.close();
          toast('Expense deleted', 'success');
          Sync.publish(Store.group.group.groupId, { action: 'expense.deleted' });
          if (onSaved) onSaved();
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    }

    /* ---------- submit ---------- */
    root.querySelector('#ef-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const errBox = root.querySelector('#ef-error');
      errBox.textContent = '';

      const amount = parseAmount(root.querySelector('#ef-amount').value);
      if (!(amount > 0)) { errBox.textContent = 'Enter an amount greater than zero.'; return; }
      state.amount = amount;
      state.date = root.querySelector('#ef-date').value || todayISO();
      state.note = root.querySelector('#ef-note').value.trim();
      state.categoryId = catSel.value;
      state.walletId = walletSel.value;
      state.payerId = payerSel.value || Store.user.userId;
      state.fxRate = Number(root.querySelector('#ef-fx').value) || 1;

      let payload;
      if (state.type === 'expense') {
        if (!updateSplitSummaryValid()) { errBox.textContent = 'Fix the split before saving.'; return; }
        const included = state.participants.filter(p => p.included);
        const participants = included.map(p => {
          const row = { userId: p.userId };
          if (state.splitMode === 'exact') row.amount = Number(p.amount) || 0;
          if (state.splitMode === 'percent') row.percent = Number(p.percent) || 0;
          if (state.splitMode === 'shares') row.shares = Number(p.shares) || 0;
          return row;
        });
        payload = {
          groupId: Store.group.group.groupId,
          type: 'expense',
          amount: state.amount,
          currency: state.currency,
          fxRate: state.fxRate,
          categoryId: state.categoryId,
          walletId: state.walletId,
          note: state.note,
          date: state.date,
          payerId: state.payerId,
          splitMode: state.splitMode,
          participants
        };
      } else if (state.type === 'income') {
        payload = {
          groupId: Store.group.group.groupId,
          type: 'income',
          amount: state.amount,
          currency: state.currency,
          fxRate: state.currency === groupCurrency ? 1 : state.fxRate,
          categoryId: state.categoryId,
          walletId: state.walletId,
          note: state.note || 'Income',
          date: state.date,
          payerId: state.payerId
        };
      } else {
        // transfer
        const fromWalletId = fromWalletSel.value;
        const toWalletId = toWalletSel.value;
        if (!fromWalletId || !toWalletId || fromWalletId === toWalletId) {
          errBox.textContent = 'Choose two different wallets to transfer between.';
          return;
        }
        payload = {
          groupId: Store.group.group.groupId,
          fromWalletId, toWalletId,
          amount: state.amount,
          currency: state.currency,
          note: state.note || 'Transfer',
          date: state.date
        };
      }

      try {
        const saveBtn = root.querySelector('#ef-save');
        saveBtn.disabled = true;
        saveBtn.textContent = 'Saving…';
        if (editing) {
          await Api.call('updateExpense', Object.assign({ expenseId: opts.expense.expenseId }, payload));
          toast('Expense updated', 'success');
        } else {
          await Api.call('addExpense', payload);
          toast('Expense added', 'success');
        }
        m.close();
        Sync.publish(Store.group.group.groupId, { action: 'expense.changed' });
        if (onSaved) onSaved();
      } catch (err) {
        errBox.textContent = err.message || 'Save failed.';
        const saveBtn = root.querySelector('#ef-save');
        saveBtn.disabled = false;
        saveBtn.textContent = editing ? 'Save changes' : 'Add expense';
      }
    });

    function updateSplitSummaryValid() {
      // updateSplitSummary already sets validity; re-run and read return.
      return updateSplitSummary();
    }

    renderParticipants();
  }

  function parseAmount(v) {
    const n = Number(String(v).replace(/[^0-9.\-]/g, ''));
    return isFinite(n) ? Math.round(n * 100) / 100 : 0;
  }

  return { open };
})();