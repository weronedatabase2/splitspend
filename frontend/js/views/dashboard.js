/**
 * views/dashboard.js — the user's groups: list, create, join.
 */

const DashboardView = (() => {

  const TYPE_META = {
    family: { icon: '🏠', label: 'Family' },
    trip: { icon: '✈️', label: 'Trip' },
    friends: { icon: '🎉', label: 'Friends' },
    other: { icon: '📁', label: 'Group' }
  };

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
          <button class="btn" id="join-btn">🔑 Join with code</button>
          <button class="btn btn-primary" id="create-btn">＋ New group</button>
        </div>
        <div id="groups-grid" class="grid grid-2">
          <div class="empty-state"><div class="es-icon">⏳</div>Loading…</div>
        </div>
      </main>
    `;
  }

  function bind() {
    document.getElementById('create-btn').addEventListener('click', openCreateModal);
    document.getElementById('join-btn').addEventListener('click', openJoinModal);
  }

  async function refresh() {
    const grid = document.getElementById('groups-grid');
    if (!grid) return;
    try {
      const groups = await Api.call('listMyGroups', {});
      Store.setGroups(groups);
      renderGroups(groups);
    } catch (err) {
      grid.innerHTML = `<div class="empty-state"><div class="es-icon">⚠️</div>${esc(err.message)}</div>`;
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
    if (!groups.length) {
      grid.innerHTML = `
        <div class="empty-state" style="grid-column:1/-1">
          <div class="es-icon">🪶</div>
          <p><strong>No groups yet.</strong></p>
          <p class="small muted">Create a family, trip or friends group — then invite people with the invite code.</p>
          <button class="btn btn-primary" id="empty-create" style="margin-top:10px">＋ Create your first group</button>
        </div>`;
      const btn = document.getElementById('empty-create');
      if (btn) btn.addEventListener('click', openCreateModal);
      return;
    }

    grid.innerHTML = groups.map(g => {
      const meta = TYPE_META[g.type] || TYPE_META.other;
      return `
        <div class="group-card" data-gid="${esc(g.groupId)}">
          <div class="gc-top">
            <div class="gc-icon" style="background:${Colors.forString(g.groupId)}22">${meta.icon}</div>
            <div>
              <div class="gc-name">${esc(g.name)}</div>
              <div class="gc-meta">${esc(meta.label)} · ${esc(g.currency)} · ${g.memberCount} member${g.memberCount === 1 ? '' : 's'}${g.isOwner ? ' · you own this' : ''}</div>
            </div>
          </div>
          <div class="gc-balance-label">Invite code</div>
          <div class="mono" style="font-weight:700;letter-spacing:.12em">${esc(g.inviteCode)}</div>
        </div>`;
    }).join('');

    grid.querySelectorAll('.group-card').forEach(card => {
      card.addEventListener('click', () => {
        location.hash = '#/group/' + card.getAttribute('data-gid') + '/expenses';
      });
    });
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
                 style="text-transform:uppercase;letter-spacing:.15em;font-weight:700" required>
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