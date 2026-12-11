/**
 * views/dashboard.js — the user's groups: list, create, join.
 *
 * UX features: client-side search, skeleton loading, per-group monthly
 * stats (spent / income / your balance) filled in progressively, and
 * click-to-copy invite codes.
 */

const DashboardView = (() => {

  const TYPE_META = {
    family: { icon: '🏠', label: 'Family' },
    trip: { icon: '✈️', label: 'Trip' },
    friends: { icon: '🎉', label: 'Friends' },
    other: { icon: '📁', label: 'Group' }
  };

  // groupId -> groupSummary (cached so we only fetch what we're missing).
  const _summaries = {};

  async function render() {
    const app = document.getElementById('app');
    app.innerHTML = renderShell();
    bind();
    await refresh();
  }

  function renderShell() {
    return `
      ${App.shellHTML(activeNav('groups'))}
      <main class="main">
        <div class="page-head">
          <h1>Your groups</h1>
          <div class="spacer"></div>
          <input class="input hidden" id="groups-search" placeholder="Search groups…  ( / )"
                 style="max-width:220px" aria-label="Search groups">
          <button class="btn" id="join-btn">🔑 Join with code</button>
          <button class="btn btn-primary" id="create-btn">＋ New group</button>
        </div>
        <div id="groups-grid" class="grid grid-2">
          ${skeletonCardsHTML(4)}
        </div>
      </main>
    `;
  }

  function skeletonCardsHTML(n) {
    let html = '';
    for (let i = 0; i < n; i++) {
      html += `
        <div class="group-card" style="--i:${i};cursor:default" aria-hidden="true">
          <div class="gc-top">
            <div class="skeleton sk-circle"></div>
            <div style="flex:1">
              <div class="skeleton sk-line" style="width:55%"></div>
              <div class="skeleton sk-line" style="width:35%;height:9px"></div>
            </div>
          </div>
          <div class="gc-stats">
            <div><div class="skeleton sk-line" style="width:70%;height:9px"></div><div class="skeleton sk-line" style="width:90%"></div></div>
            <div><div class="skeleton sk-line" style="width:70%;height:9px"></div><div class="skeleton sk-line" style="width:90%"></div></div>
            <div><div class="skeleton sk-line" style="width:70%;height:9px"></div><div class="skeleton sk-line" style="width:90%"></div></div>
          </div>
          <div class="skeleton sk-line" style="width:40%"></div>
        </div>`;
    }
    return html;
  }

  function bind() {
    document.getElementById('create-btn').addEventListener('click', openCreateModal);
    document.getElementById('join-btn').addEventListener('click', openJoinModal);

    // Show the search box only when there is something to search.
    const search = document.getElementById('groups-search');
    search.addEventListener('input', debounce(() => filterGroups(search.value), 120));
    search.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') { search.value = ''; filterGroups(''); search.blur(); }
    });
  }

  async function refresh(detail) {
    const grid = document.getElementById('groups-grid');
    if (!grid) return;
    try {
      const groups = await Api.call('listMyGroups', {});
      Store.setGroups(groups);
      renderGroups(groups);
      fillSummaries(groups, detail);
    } catch (err) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1"><div class="es-icon">⚠️</div><p>${esc(err.message)}</p></div>`;
    }
  }

  /** Progressively fetch per-group summaries (month totals + your net). */
  async function fillSummaries(groups, detail) {
    const month = currentMonth();
    const wanted = detail && detail.groupId
      ? groups.filter(g => g.groupId === detail.groupId)
      : groups.filter(g => !_summaries[g.groupId]);
    if (!wanted.length) return;

    await Promise.allSettled(wanted.map(async (g) => {
      try {
        const s = await Api.call('groupSummary', { groupId: g.groupId, month });
        _summaries[g.groupId] = s;
        updateGroupCardStats(g.groupId);
      } catch (e) { /* leave the placeholder in place */ }
    }));
  }

  function filterGroups(q) {
    const query = String(q || '').trim().toLowerCase();
    const grid = document.getElementById('groups-grid');
    if (!grid) return;
    let visible = 0;
    grid.querySelectorAll('.group-card[data-gid]').forEach(card => {
      const match = !query || (card.getAttribute('data-search') || '').indexOf(query) !== -1;
      card.classList.toggle('hidden', !match);
      if (match) visible++;
    });
    // Empty-search feedback.
    let none = grid.querySelector('.search-none');
    if (!visible && query) {
      if (!none) {
        none = document.createElement('div');
        none.className = 'empty-state search-none';
        none.style.gridColumn = '1/-1';
        none.innerHTML = `<div class="es-icon">🔍</div><p>No groups match “${esc(query)}”.</p>`;
        grid.appendChild(none);
      }
    } else if (none) {
      none.remove();
    }
  }

  function netFor(groupId) {
    // Balance shown on the dashboard uses the summary cache if present.
    if (Store.summary && Store.summary.group && Store.summary.group.groupId === groupId) {
      return Store.summary.nets[Store.user.userId] || 0;
    }
    return null;
  }

  function renderGroups(groups) {
    const grid = document.getElementById('groups-grid');
    if (!grid) return;

    const search = document.getElementById('groups-search');
    if (search) {
      // Reveal the search box once there is content worth searching.
      search.classList.toggle('hidden', groups.length < 3);
    }

    if (!groups.length) {
      grid.innerHTML = `
        <div class="empty-state" style="grid-column:1/-1">
          <div class="es-icon">🪶</div>
          <p><strong>No groups yet.</strong></p>
          <p class="small muted">Create a family, trip or friends group — then invite people with the invite code.</p>
          <div class="row" style="justify-content:center;margin-top:12px;flex-wrap:wrap">
            <button class="btn btn-primary" id="empty-create" style="flex:0 0 auto">＋ Create your first group</button>
            <button class="btn" id="empty-join" style="flex:0 0 auto">🔑 Join with code</button>
          </div>
        </div>`;
      const btn = document.getElementById('empty-create');
      if (btn) btn.addEventListener('click', openCreateModal);
      const joinBtn = document.getElementById('empty-join');
      if (joinBtn) joinBtn.addEventListener('click', openJoinModal);
      return;
    }

    grid.innerHTML = groups.map((g, i) => {
      const meta = TYPE_META[g.type] || TYPE_META.other;
      const searchKey = [g.name, meta.label, g.currency].join(' ').toLowerCase();
      return `
        <div class="group-card" data-gid="${esc(g.groupId)}" data-search="${esc(searchKey)}"
             style="--i:${i}" tabindex="0" role="link" aria-label="Open ${esc(g.name)}">
          <div class="gc-top">
            <div class="gc-icon" style="background:${Colors.forString(g.groupId)}22">${meta.icon}</div>
            <div class="gc-headtext">
              <div class="gc-name">${esc(g.name)}</div>
              <div class="gc-meta">${esc(meta.label)} · ${esc(g.currency)} · ${g.memberCount} member${g.memberCount === 1 ? '' : 's'}${g.isOwner ? ' · you own this' : ''}</div>
            </div>
            ${g.isOwner ? '<span class="chip chip-primary">owner</span>' : ''}
          </div>
          <div class="gc-stats" id="gcs-${esc(g.groupId)}">${statsSkeletonHTML()}</div>
          <div class="gc-foot">
            <button class="chip mono gc-invite" data-code="${esc(g.inviteCode)}"
                    title="Click to copy invite code" aria-label="Invite code ${esc(g.inviteCode)} — click to copy">
              🎟 ${esc(g.inviteCode)}
            </button>
            <span class="spacer"></span>
            <span class="gc-open">Open →</span>
          </div>
        </div>`;
    }).join('');

    // Navigate on card activation (click, Enter or Space).
    grid.querySelectorAll('.group-card[data-gid]').forEach(card => {
      const open = () => { location.hash = '#/group/' + card.getAttribute('data-gid') + '/expenses'; };
      card.addEventListener('click', open);
      card.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); open(); }
      });
    });

    // Click-to-copy invite codes (stopPropagation so the card doesn't navigate).
    grid.querySelectorAll('.gc-invite').forEach(btn => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const code = btn.getAttribute('data-code');
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(code).then(
            () => toast('Invite code copied 📋', 'success'),
            () => toast('Copy failed — code: ' + code)
          );
        } else {
          toast('Copy failed — code: ' + code);
        }
      });
    });
  }

  function statsSkeletonHTML() {
    return `
      <div class="gc-stat"><span class="gc-stat-label">Spent</span><span class="skeleton sk-line" style="width:80%;height:16px"></span></div>
      <div class="gc-stat"><span class="gc-stat-label">Income</span><span class="skeleton sk-line" style="width:80%;height:16px"></span></div>
      <div class="gc-stat"><span class="gc-stat-label">Your balance</span><span class="skeleton sk-line" style="width:80%;height:16px"></span></div>`;
  }

  /** Fill one card's stat row once its summary has arrived. */
  function updateGroupCardStats(groupId) {
    const s = _summaries[groupId];
    const box = document.getElementById('gcs-' + groupId);
    if (!s || !box) return;
    const cur = s.group.currency;
    const myNet = s.nets && Store.user ? (s.nets[Store.user.userId] || 0) : 0;
    const netCls = myNet > 0.005 ? 'is-pos' : (myNet < -0.005 ? 'is-neg' : '');
    const netText = myNet > 0.005 ? 'owed ' + Fmt.money(myNet, cur)
      : (myNet < -0.005 ? 'owes ' + Fmt.money(-myNet, cur) : 'settled');
    box.innerHTML = `
      <div class="gc-stat" title="Expenses in ${esc(s.month)}">
        <span class="gc-stat-label">Spent · ${esc(s.month.slice(5))}</span>
        <span class="gc-stat-value">${Fmt.moneyShort(s.totals.expense, cur)}</span>
      </div>
      <div class="gc-stat" title="Income in ${esc(s.month)}">
        <span class="gc-stat-label">Income</span>
        <span class="gc-stat-value ${s.totals.income > 0 ? 'is-pos' : ''}">${Fmt.moneyShort(s.totals.income, cur)}</span>
      </div>
      <div class="gc-stat" title="Your all-time net balance in this group">
        <span class="gc-stat-label">You</span>
        <span class="gc-stat-value ${netCls}">${netText}</span>
      </div>`;
  }

  /* ---------- create group ---------- */
  function openCreateModal() {
    const currencies = (window.MONEY_CURRENCIES || []).map(c =>
      `<option value="${c}" ${c === 'USD' ? 'selected' : ''}>${c}</option>`).join('');
    const html = `
      <form id="cg-form">
        <div class="field">
          <label for="cg-name">Group name</label>
          <input class="input" id="cg-name" placeholder="e.g. Lisbon Trip, Family Home" maxlength="80" required>
        </div>
        <div class="row">
          <div class="field">
            <label for="cg-type">Type</label>
            <select class="select" id="cg-type">
              <option value="family">🏠 Family</option>
              <option value="trip">✈️ Trip</option>
              <option value="friends">🎉 Friends</option>
              <option value="other">📁 Other</option>
            </select>
          </div>
          <div class="field">
            <label for="cg-currency">Base currency</label>
            <select class="select" id="cg-currency">${currencies}</select>
          </div>
        </div>
        <p class="tiny">The base currency is used for balances, budgets and reports. Individual expenses can be entered in any currency.</p>
        <div class="error-text" id="cg-error"></div>
        <button class="btn btn-primary btn-block" type="submit">Create group</button>
      </form>`;
    const m = Modal.open('New group', html);
    document.getElementById('cg-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try {
        const data = await Api.call('createGroup', {
          name: document.getElementById('cg-name').value,
          type: document.getElementById('cg-type').value,
          currency: document.getElementById('cg-currency').value
        });
        m.close();
        toast('Group created 🎉', 'success');
        Sync.publish(data.group.groupId, { action: 'group.created' });
        await refresh();
        location.hash = '#/group/' + data.group.groupId + '/expenses';
      } catch (err) {
        document.getElementById('cg-error').textContent = err.message;
      }
    });
  }

  /* ---------- join group ---------- */
  function openJoinModal() {
    const html = `
      <form id="jn-form">
        <div class="field">
          <label for="jn-code">Invite code</label>
          <input class="input mono" id="jn-code" placeholder="e.g. K7MP2Q" maxlength="12"
                 style="text-transform:uppercase;letter-spacing:.15em;font-weight:700;text-align:center;font-size:18px" required>
          <span class="hint">Ask a group member for the code (shown on the group's Members tab).</span>
        </div>
        <div class="error-text" id="jn-error"></div>
        <button class="btn btn-primary btn-block" type="submit">Join group</button>
      </form>`;
    const m = Modal.open('Join a group', html);
    document.getElementById('jn-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try {
        const data = await Api.call('joinGroup', { inviteCode: document.getElementById('jn-code').value });
        m.close();
        toast('Joined “' + data.group.name + '”', 'success');
        await refresh();
        location.hash = '#/group/' + data.group.groupId + '/expenses';
      } catch (err) {
        document.getElementById('jn-error').textContent = err.message;
      }
    });
  }

  return { render, refresh };
})();