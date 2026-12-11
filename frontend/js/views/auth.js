/**
 * views/auth.js — login, register, forgot password, reset password.
 */

const AuthView = (() => {

  function shell(inner, mode) {
    return `
      <div class="auth-wrap">
        <button class="btn btn-ghost btn-icon theme-toggle auth-theme" title="Toggle theme" aria-label="Toggle theme">🌙</button>
        <div class="auth-card">
          <div class="auth-logo">
            <div class="l-emoji">💸</div>
            <div class="l-name">SplitSpend</div>
            <div class="l-tag">${esc((window.APP_CONFIG || {}).TAGLINE || '')}</div>
          </div>
          <div class="card" style="padding:22px">
            ${inner}
          </div>
          <div class="center tiny" style="margin-top:14px">
            Accounts, expenses and splits are stored in your own Google Sheets.<br>
            No third-party database is involved.
          </div>
        </div>
      </div>`;
  }

  function errorBox(id) {
    return `<div class="error-text" id="${id}"></div>`;
  }

  /* ---------- login ---------- */
  function renderLogin() {
    const html = shell(`
      <form id="login-form" novalidate>
        <div class="field">
          <label for="li-email">Email</label>
          <input class="input" type="email" id="li-email" autocomplete="email" required>
        </div>
        <div class="field">
          <label for="li-password">Password</label>
          <input class="input" type="password" id="li-password" autocomplete="current-password" required>
        </div>
        ${errorBox('li-error')}
        <button class="btn btn-primary btn-block" type="submit">Sign in</button>
        <div class="center small" style="margin-top:14px">
          <span class="link" data-go="register">Create an account</span> ·
          <span class="link" data-go="forgot">Forgot password?</span>
        </div>
      </form>
    `);
    mount(html);
    document.getElementById('login-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const email = document.getElementById('li-email').value.trim();
      const password = document.getElementById('li-password').value;
      const errBox = document.getElementById('li-error');
      errBox.textContent = '';
      try {
        const data = await Api.call('login', { email, password });
        Store.setSession(data.token, data.user);
        toast('Welcome back, ' + data.user.name + '!', 'success');
        location.hash = '#/groups';
      } catch (err) {
        errBox.textContent = err.message || 'Sign-in failed.';
      }
    });
    bindGoLinks();
  }

  /* ---------- register ---------- */
  function renderRegister() {
    const html = shell(`
      <form id="reg-form" novalidate>
        <div class="field">
          <label for="rg-name">Your name</label>
          <input class="input" type="text" id="rg-name" autocomplete="name" required>
        </div>
        <div class="field">
          <label for="rg-email">Email</label>
          <input class="input" type="email" id="rg-email" autocomplete="email" required>
        </div>
        <div class="field">
          <label for="rg-password">Password <span class="tiny">(min 8 characters)</span></label>
          <input class="input" type="password" id="rg-password" autocomplete="new-password" required>
        </div>
        <div class="field">
          <label for="rg-password2">Confirm password</label>
          <input class="input" type="password" id="rg-password2" autocomplete="new-password" required>
        </div>
        ${errorBox('rg-error')}
        <button class="btn btn-primary btn-block" type="submit">Create account</button>
        <div class="center small" style="margin-top:14px">
          Already have an account? <span class="link" data-go="login">Sign in</span>
        </div>
      </form>
    `);
    mount(html);
    document.getElementById('reg-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const errBox = document.getElementById('rg-error');
      errBox.textContent = '';
      const name = document.getElementById('rg-name').value.trim();
      const email = document.getElementById('rg-email').value.trim();
      const p1 = document.getElementById('rg-password').value;
      const p2 = document.getElementById('rg-password2').value;
      if (p1 !== p2) { errBox.textContent = 'Passwords do not match.'; return; }
      if (p1.length < 8) { errBox.textContent = 'Password must be at least 8 characters.'; return; }
      try {
        const data = await Api.call('register', { name, email, password: p1 });
        Store.setSession(data.token, data.user);
        toast('Account created — welcome! 🎉', 'success');
        location.hash = '#/groups';
      } catch (err) {
        errBox.textContent = err.message || 'Registration failed.';
      }
    });
    bindGoLinks();
  }

  /* ---------- forgot password ---------- */
  function renderForgot() {
    const html = shell(`
      <p class="small muted" style="margin-top:0">Enter the email you registered with. We'll send you a reset link (from the Google account that owns the Apps Script project).</p>
      <form id="fp-form" novalidate>
        <div class="field">
          <label for="fp-email">Email</label>
          <input class="input" type="email" id="fp-email" autocomplete="email" required>
        </div>
        ${errorBox('fp-error')}
        <button class="btn btn-primary btn-block" type="submit">Send reset link</button>
        <div class="center small" style="margin-top:14px">
          <span class="link" data-go="login">Back to sign in</span>
        </div>
      </form>
    `);
    mount(html);
    document.getElementById('fp-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const email = document.getElementById('fp-email').value.trim();
      try {
        await Api.call('requestPasswordReset', { email });
        document.getElementById('fp-form').innerHTML = `
          <div class="empty-state">
            <div class="es-icon">📬</div>
            <p><strong>Check your inbox.</strong></p>
            <p class="small muted">If an account exists for that email, a reset link is on its way. The link expires in 30 minutes.</p>
            <button class="btn" data-go="login" style="margin-top:8px">Back to sign in</button>
          </div>`;
        bindGoLinks();
      } catch (err) {
        document.getElementById('fp-error').textContent = err.message || 'Request failed.';
      }
    });
    bindGoLinks();
  }

  /* ---------- reset password (from email link) ---------- */
  function renderReset(token) {
    const html = shell(`
      <p class="small muted" style="margin-top:0">Choose a new password for your account.</p>
      <form id="rp-form" novalidate>
        <div class="field">
          <label for="rp-password">New password <span class="tiny">(min 8 characters)</span></label>
          <input class="input" type="password" id="rp-password" autocomplete="new-password" required>
        </div>
        <div class="field">
          <label for="rp-password2">Confirm new password</label>
          <input class="input" type="password" id="rp-password2" autocomplete="new-password" required>
        </div>
        ${errorBox('rp-error')}
        <button class="btn btn-primary btn-block" type="submit">Set new password</button>
        <div class="center small" style="margin-top:14px">
          <span class="link" data-go="login">Back to sign in</span>
        </div>
      </form>
    `);
    mount(html);
    document.getElementById('rp-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const errBox = document.getElementById('rp-error');
      errBox.textContent = '';
      const p1 = document.getElementById('rp-password').value;
      const p2 = document.getElementById('rp-password2').value;
      if (p1 !== p2) { errBox.textContent = 'Passwords do not match.'; return; }
      if (p1.length < 8) { errBox.textContent = 'Password must be at least 8 characters.'; return; }
      try {
        await Api.call('resetPassword', { token, password: p1 });
        toast('Password updated — please sign in.', 'success');
        location.hash = '#/login';
        location.reload();
      } catch (err) {
        errBox.textContent = err.message || 'Reset failed.';
      }
    });
    bindGoLinks();
  }

  function bindGoLinks() {
    document.querySelectorAll('[data-go]').forEach(el => {
      el.addEventListener('click', () => {
        const target = el.getAttribute('data-go');
        if (target === 'login') location.hash = '#/login';
        if (target === 'register') location.hash = '#/register';
        if (target === 'forgot') location.hash = '#/forgot';
      });
    });
  }

  function mount(html) {
    const app = document.getElementById('app');
    app.innerHTML = html;
    enhancePasswordToggles(app);
    // Focus the first field for fast keyboard entry.
    const first = app.querySelector('.auth-card input');
    if (first && !matchMedia('(pointer:coarse)').matches) setTimeout(() => first.focus(), 80);
  }

  return { renderLogin, renderRegister, renderForgot, renderReset };
})();