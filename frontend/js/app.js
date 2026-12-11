/**
 * app.js — boot, hash router, topbar helpers, global event wiring.
 * Provides the App namespace used by the views (App.topbarHTML, App.shellHTML,
 * App.onUnauthorized) and the global activeNav() helper.
 */

const App = (() => {

  /* ---------- topbar helpers (used by views) ---------- */

  function topbarHTML(opts) {
    opts = opts || {};
    const back = opts.back
      ? `<a class="btn btn-ghost btn-icon" href="${esc(opts.back)}" aria-label="Back">←</a>` : '';
    const title = opts.title ? `<span class="tb-title">${esc(opts.title)}</span>` : '';
    const right = opts.right || userMenuHTML();
    return `
      <div class="topbar">
        ${back}
        <span class="logo" id="logo-link" title="Go to your groups">💸<span class="logo-text">SplitSpend</span></span>
        ${title}
        <span class="spacer"></span>
        <button class="btn btn-ghost btn-icon theme-toggle" title="Toggle theme">🌙</button>
        ${right}
      </div>`;
  }

  function shellHTML(navInner) {
    return topbarHTML({ right: navInner });
  }

  function userMenuHTML() {
    if (!Store.user) return '';
    return `
      <span class="conn-dot" id="conn-dot" title="Real-time sync status">
        <span class="dot"></span><span class="conn-label">${Sync.isConnected() ? 'live' : 'offline'}</span>
      </span>
      <a class="btn btn-ghost btn-sm" href="#/profile" title="Profile">👤 ${esc(Store.user.name.split(' ')[0])}</a>
      <button class="btn btn-ghost btn-sm" id="logout-btn" title="Sign out">Sign out</button>`;
  }

  function onUnauthorized() {
    Store.clearSession();
    if (location.hash.indexOf('#/login') !== 0) location.hash = '#/login';
  }

  return { topbarHTML, shellHTML, onUnauthorized, userMenuHTML };
})();

/** Topbar nav links (dashboard-style pages), with active highlighting. */
function activeNav(key) {
  const cls = (k) => key === k ? 'nav-active' : '';
  return `
    <a class="btn btn-ghost btn-sm ${cls('groups')}" href="#/groups">Groups</a>
    <a class="btn btn-ghost btn-sm ${cls('profile')}" href="#/profile">Profile</a>
    <button class="btn btn-ghost btn-sm" id="logout-btn" title="Sign out">Sign out</button>`;
}

/* ==================================================================
   Router
   ================================================================== */

const Router = (() => {

  function parse() {
    // Strip a leading ?reset=... query param (password-reset email links).
    const q = window.location.search;
    if (q && q.indexOf('reset=') !== -1) {
      const token = q.split('reset=')[1].split('&')[0];
      if (token) {
        history.replaceState(null, '', window.location.pathname + '#/reset/' + token);
        return { view: 'reset', token: decodeURIComponent(token) };
      }
    }
    const hash = (location.hash || '#/').replace(/^#\/?/, '');
    const parts = hash.split('/').filter(Boolean);
    if (!parts.length) return { view: 'home' };
    switch (parts[0]) {
      case 'login': return { view: 'login' };
      case 'register': return { view: 'register' };
      case 'forgot': return { view: 'forgot' };
      case 'reset': return { view: 'reset', token: parts[1] || '' };
      case 'groups': return { view: 'groups' };
      case 'group': return { view: 'group', groupId: parts[1] || '', tab: parts[2] || 'expenses' };
      case 'profile': return { view: 'profile' };
      default: return { view: 'home' };
    }
  }

  async function handle() {
    const route = parse();
    const authed = !!Store.user;

    // Public routes.
    if (route.view === 'login') { AuthView.renderLogin(); return; }
    if (route.view === 'register') { AuthView.renderRegister(); return; }
    if (route.view === 'forgot') { AuthView.renderForgot(); return; }
    if (route.view === 'reset') {
      if (!route.token) { location.hash = '#/forgot'; return; }
      AuthView.renderReset(route.token); return;
    }

    // Everything else needs a session.
    if (!authed) {
      if (!Store.user) {
        // Try to restore a stored token.
        const token = Api.getToken();
        if (token) {
          try {
            const data = await Api.call('me', {});
            Store.user = data.user;
            Store.setGroups(data.groups || []);
          } catch (err) {
            if (err && err.code === 'UNAUTHORIZED') { Api.setToken(''); }
            else { toast(err.message || 'Could not reach the server', 'error'); }
          }
        }
      }
      if (!Store.user) { location.hash = '#/login'; return; }
    }

    if (route.view === 'home' || route.view === 'groups') {
      window.scrollTo(0, 0);
      await DashboardView.render();
      return;
    }
    if (route.view === 'group') {
      if (!route.groupId) { location.hash = '#/groups'; return; }
      window.scrollTo(0, 0);
      await GroupView.render(route.groupId, route.tab);
      return;
    }
    if (route.view === 'profile') { window.scrollTo(0, 0); renderProfile(); return; }

    location.hash = '#/groups';
  }

  /* ---------- profile page ---------- */

  async function renderProfile() {
    const u = Store.user;
    const app = document.getElementById('app');
    app.innerHTML = `
      ${App.shellHTML(activeNav('profile'))}
      <main class="main" style="max-width:640px">
        <div class="page-head">
          ${avatarHTML(u.name, 'avatar-lg')}
          <div>
            <h1 style="font-size:22px">${esc(u.name)}</h1>
            <div class="tiny">${esc(u.email)}</div>
          </div>
        </div>
        <div class="card">
          <h3>Account</h3>
          <div class="kv"><span class="k">Email</span><span class="v">${esc(u.email)}</span></div>
          <div class="kv"><span class="k">Member since</span><span class="v">${esc(u.createdAt ? u.createdAt.slice(0, 10) : '—')}</span></div>
          <form id="profile-form" style="margin-top:12px">
            <div class="field">
              <label for="pf-name">Display name</label>
              <div class="row">
                <input class="input" id="pf-name" value="${esc(u.name)}" maxlength="100" required>
                <button class="btn" type="submit" style="flex:0 0 auto">Save</button>
              </div>
            </div>
          </form>
        </div>
        <div class="card">
          <h3>Change password</h3>
          <form id="pw-form">
            <div class="field">
              <label for="pw-current">Current password</label>
              <input class="input" type="password" id="pw-current" autocomplete="current-password" required>
            </div>
            <div class="row">
              <div class="field">
                <label for="pw-new">New password (min 8)</label>
                <input class="input" type="password" id="pw-new" autocomplete="new-password" required>
              </div>
              <div class="field">
                <label for="pw-new2">Confirm</label>
                <input class="input" type="password" id="pw-new2" autocomplete="new-password" required>
              </div>
            </div>
            <div class="error-text" id="pw-error"></div>
            <button class="btn btn-primary" type="submit">Change password</button>
          </form>
        </div>
        <div class="card">
          <h3>About</h3>
          <div class="kv"><span class="k">App</span><span class="v">SplitSpend v1 — Spendee × Splitwise hybrid</span></div>
          <div class="kv"><span class="k">Backend</span><span class="v">Google Apps Script + Google Sheets</span></div>
          <div class="kv"><span class="k">API transport</span><span class="v">${Api.isJsonp() ? 'JSONP fallback' : 'POST (text/plain)'}</span></div>
          <div class="kv"><span class="k">Real-time sync</span><span class="v">${Sync.isConnected() ? 'WebSocket (MQTT) connected' : 'polling fallback'}</span></div>
          <div class="kv"><span class="k">API URL</span><span class="v tiny" style="word-break:break-all">${esc((window.APP_CONFIG || {}).API_URL || '(not configured)')}</span></div>
        </div>
      </main>`;

    enhancePasswordToggles(app);

    document.getElementById('profile-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try {
        const data = await Api.call('updateProfile', { name: document.getElementById('pf-name').value });
        Store.user = data.user;
        toast('Profile updated', 'success');
      } catch (err) { toast(err.message, 'error'); }
    });

    document.getElementById('pw-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const errBox = document.getElementById('pw-error');
      errBox.textContent = '';
      const p1 = document.getElementById('pw-new').value;
      const p2 = document.getElementById('pw-new2').value;
      if (p1 !== p2) { errBox.textContent = 'New passwords do not match.'; return; }
      try {
        await Api.call('changePassword', {
          currentPassword: document.getElementById('pw-current').value,
          newPassword: p1
        });
        toast('Password changed — please sign in again.', 'success');
        Store.clearSession();
        location.hash = '#/login';
      } catch (err) { errBox.textContent = err.message; }
    });
  }

  return { handle, parse };
})();

/* ==================================================================
   Boot + global wiring
   ================================================================== */

window.addEventListener('hashchange', () => Router.handle());

/* Real-time change events. */
window.addEventListener('ss:change', (ev) => {
  const detail = ev.detail || {};
  const hash = location.hash;
  if (hash.indexOf('#/group/') === 0) {
    const gid = hash.split('/')[2];
    if (!detail.groupId || detail.groupId === gid) GroupView.onSyncChange();
  } else if (hash === '#/groups' || hash === '#/' || hash === '') {
    DashboardView.refresh(detail);
  }
});

/* Connection status indicator. */
window.addEventListener('ss:connection', () => {
  document.querySelectorAll('#conn-dot').forEach(el => {
    el.classList.toggle('live', Sync.isConnected());
    const label = el.querySelector('.conn-label');
    if (label) label.textContent = Sync.isConnected() ? 'live' : 'offline';
  });
});

/* Expense row click → detail modal (event delegation). */
document.addEventListener('click', (ev) => {
  const row = ev.target.closest ? ev.target.closest('.expense-row') : null;
  if (row && row.getAttribute('data-eid')) {
    GroupView.openExpenseDetail(row.getAttribute('data-eid'));
  }
  const logo = ev.target.closest ? ev.target.closest('#logo-link') : null;
  if (logo) { location.hash = '#/groups'; }
});

/* Sign-out buttons in dynamically rendered topbars. */
document.addEventListener('click', (ev) => {
  if (ev.target && ev.target.id === 'logout-btn') {
    (async () => {
      try { await Api.call('logout', {}); } catch (e) { /* ignore */ }
      Store.clearSession();
      toast('Signed out', 'success');
      location.hash = '#/login';
    })();
  }
});

/* Theme toggle buttons (topbar + auth pages). */
document.addEventListener('click', (ev) => {
  if (ev.target && ev.target.closest && ev.target.closest('.theme-toggle')) {
    Theme.toggle();
  }
});

/* Keyboard shortcuts (efficiency boost):
   - N → add a new expense (on a group page)
   - / → focus the first search box on the page
   Shortcuts are ignored while typing in a field or inside an open modal. */
document.addEventListener('keydown', (ev) => {
  if (ev.defaultPrevented || ev.ctrlKey || ev.metaKey || ev.altKey) return;
  const tag = (ev.target && ev.target.tagName) || '';
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag) || (ev.target && ev.target.isContentEditable)) return;
  if (Modal.isOpen()) return; // modals handle their own keys (Escape, focus trap)
  const k = (ev.key || '').toLowerCase();
  if (k === 'n' && location.hash.indexOf('#/group/') === 0) {
    ev.preventDefault();
    GroupView.newExpense();
  } else if (ev.key === '/') {
    const search = document.querySelector('#groups-search') || document.querySelector('#f-q');
    if (search) { ev.preventDefault(); search.focus(); search.select(); }
  }
});

/* Config banner: warn if the API URL is not set. */
function showConfigBanner() {
  const cfg = window.APP_CONFIG || {};
  if ((cfg.API_URL || '').trim()) return;
  const banner = document.getElementById('config-banner');
  if (!banner) return;
  banner.innerHTML = `
    <div class="config-warning">
      ⚠️ <strong>Backend not configured:</strong> open <code>frontend/config.js</code> and set
      <code>APP_CONFIG.API_URL</code> to your Google Apps Script web app URL (ends in <code>/exec</code>).
      See <code>docs/SETUP.md</code>.
    </div>`;
}

/* Boot. */
(async function boot() {
  Theme.init();
  showConfigBanner();
  Sync.init();

  // Restore session if we have a token.
  const token = Api.getToken();
  if (token) {
    try {
      const data = await Api.call('me', {});
      Store.user = data.user;
      Store.setGroups(data.groups || []);
    } catch (err) {
      if (err && err.code === 'UNAUTHORIZED') Api.setToken('');
    }
  }

  // Default route.
  if (!location.hash || location.hash === '#' || location.hash === '#/') {
    location.hash = Store.user ? '#/groups' : '#/login';
  } else {
    await Router.handle();
  }
})();