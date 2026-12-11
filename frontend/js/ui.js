/**
 * ui.js — small DOM/formatting helpers shared by all views.
 * No dependencies; exposes globals: UI, fmt helpers.
 */

/* ---------- escaping ---------- */
function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/* ---------- formatting ---------- */
const Fmt = {
  money(amount, currency) {
    const n = Number(amount);
    if (!isFinite(n)) return '—';
    try {
      return new Intl.NumberFormat(undefined, {
        style: 'currency',
        currency: currency || 'USD',
        maximumFractionDigits: 2
      }).format(n);
    } catch (e) {
      return n.toFixed(2) + ' ' + (currency || '');
    }
  },
  moneyShort(amount, currency) {
    const n = Number(amount);
    if (!isFinite(n)) return '—';
    try {
      return new Intl.NumberFormat(undefined, {
        style: 'currency', currency: currency || 'USD',
        maximumFractionDigits: Math.abs(n) >= 1000 ? 0 : 2,
        minimumFractionDigits: 0
      }).format(n);
    } catch (e) {
      return n.toFixed(2);
    }
  },
  date(iso) {
    if (!iso) return '';
    const d = new Date(String(iso).slice(0, 10) + 'T00:00:00');
    if (isNaN(d)) return String(iso);
    const today = new Date();
    const diffDays = Math.round((today.setHours(0, 0, 0, 0) - d.setHours(0, 0, 0, 0)) / 86400000);
    if (diffDays === 0) return 'Today';
    if (diffDays === 1) return 'Yesterday';
    if (diffDays > 1 && diffDays < 7) return d.toLocaleDateString(undefined, { weekday: 'long' });
    return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  },
  dateTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d)) return '';
    return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  },
  initials(name) {
    const s = String(name || '?').trim();
    const parts = s.split(/\s+/).filter(Boolean);
    if (!parts.length) return '?';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }
};

/* ---------- colors ---------- */
const Colors = {
  forString(str) {
    let h = 0;
    const s = String(str || '');
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    const hue = h % 360;
    return `hsl(${hue}, 62%, 46%)`;
  }
};

function avatarHTML(name, cls) {
  return `<span class="avatar ${cls || ''}" style="background:${Colors.forString(name)}" title="${esc(name)}">${esc(Fmt.initials(name))}</span>`;
}

/* ---------- theme ---------- */
const Theme = (() => {
  const KEY = 'splitspend_theme';

  function saved() {
    try {
      const v = localStorage.getItem(KEY);
      return (v === 'light' || v === 'dark') ? v : null;
    } catch (e) { return null; }
  }

  function current() {
    const attr = document.documentElement.getAttribute('data-theme');
    if (attr === 'light' || attr === 'dark') return attr;
    return (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
  }

  function apply(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    try { localStorage.setItem(KEY, theme); } catch (e) { /* private mode */ }
    const meta = document.getElementById('theme-color-meta');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#0c0e15' : '#f4f5fb');
    updateToggleButtons();
  }

  function toggle() {
    apply(current() === 'dark' ? 'light' : 'dark');
  }

  function updateToggleButtons() {
    const dark = current() === 'dark';
    document.querySelectorAll('.theme-toggle').forEach(btn => {
      btn.textContent = dark ? '☀️' : '🌙';
      btn.title = dark ? 'Switch to light theme' : 'Switch to dark theme';
      btn.setAttribute('aria-label', btn.title);
    });
  }

  function init() {
    // The inline <head> script already applied any saved theme before first
    // paint; here we just keep the toggle buttons + theme-color meta in sync
    // and follow the OS while the user has not made an explicit choice.
    // (No apply() here — that would persist the OS theme and pin it forever.)
    const meta = document.getElementById('theme-color-meta');
    if (meta) meta.setAttribute('content', current() === 'dark' ? '#0c0e15' : '#f4f5fb');
    updateToggleButtons();
    if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').addEventListener) {
      window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
        if (!saved()) updateToggleButtons();
      });
    }
  }

  return { init, toggle, current, apply };
})();

/* ---------- toasts ---------- */
const TOAST_ICONS = { success: '✓', error: '✕', info: 'ℹ' };

function toast(msg, type, ms) {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const el = document.createElement('div');
  el.className = 'toast ' + (type || '');
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  el.innerHTML = `<span class="toast-icon">${TOAST_ICONS[type] || 'ℹ'}</span><span>${esc(msg)}</span>`;
  root.appendChild(el);
  // Keep at most 3 toasts on screen.
  while (root.children.length > 3) root.removeChild(root.firstChild);
  setTimeout(() => {
    el.classList.add('leaving');
    setTimeout(() => el.remove(), 260);
  }, ms || 2600);
}

/* ---------- animated numbers ---------- */
function countUp(el, to, fmt, ms) {
  if (!el) return;
  const target = Number(to) || 0;
  const format = fmt || ((n) => String(Math.round(n)));
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce || ms === 0) { el.textContent = format(target); return; }
  const dur = ms || 650;
  const start = performance.now();
  function frame(now) {
    const t = Math.min(1, (now - start) / dur);
    const eased = 1 - Math.pow(1 - t, 3); // ease-out cubic
    el.textContent = format(target * eased);
    if (t < 1) requestAnimationFrame(frame);
    else el.textContent = format(target);
  }
  requestAnimationFrame(frame);
}

/* ---------- password visibility toggles ---------- */
function enhancePasswordToggles(root) {
  (root || document).querySelectorAll('input[type="password"]').forEach(inp => {
    if (inp.dataset.pwEnhanced) return;
    inp.dataset.pwEnhanced = '1';
    const wrap = document.createElement('div');
    wrap.className = 'pass-wrap';
    inp.parentNode.insertBefore(wrap, inp);
    wrap.appendChild(inp);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pass-toggle';
    btn.textContent = '👁';
    btn.title = 'Show password';
    btn.setAttribute('aria-label', 'Show password');
    btn.addEventListener('click', () => {
      const showing = inp.type === 'text';
      inp.type = showing ? 'password' : 'text';
      btn.textContent = showing ? '👁' : '🙈';
      btn.title = showing ? 'Show password' : 'Hide password';
      btn.setAttribute('aria-label', btn.title);
      inp.focus();
    });
    wrap.appendChild(btn);
  });
}

/* ---------- modals ---------- */
const Modal = {
  _stack: [],

  /**
   * Open a modal. html is inserted into .modal-body.
   * Returns { close(), root }.
   */
  open(title, html, opts) {
    opts = opts || {};
    const titleId = 'mt_' + Math.random().toString(36).slice(2, 8);
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal ${opts.wide ? 'modal-wide' : ''}" role="dialog" aria-modal="true" aria-labelledby="${titleId}">
        <div class="modal-head">
          <h2 id="${titleId}">${esc(title)}</h2>
          <button class="btn btn-ghost btn-icon modal-close" aria-label="Close">✕</button>
        </div>
        <div class="modal-body">${html}</div>
      </div>`;
    document.getElementById('modal-root').appendChild(overlay);
    document.body.classList.add('ss-modal-open');

    const prevFocus = document.activeElement;
    let closed = false;

    const close = () => {
      if (closed) return;
      closed = true;
      overlay.remove();
      Modal._stack = Modal._stack.filter(m => m !== handle);
      document.removeEventListener('keydown', onKey, true);
      if (!Modal._stack.length) document.body.classList.remove('ss-modal-open');
      // Restore focus to whatever opened the modal (buttons, rows, …).
      if (prevFocus && document.contains(prevFocus)) {
        try { prevFocus.focus({ preventScroll: true }); } catch (e) { /* noop */ }
      }
      if (opts.onClose) opts.onClose();
    };
    const handle = { close, root: overlay };
    Modal._stack.push(handle);

    overlay.querySelector('.modal-close').addEventListener('click', close);
    overlay.addEventListener('mousedown', (ev) => {
      if (ev.target === overlay) close();
    });
    const onKey = (ev) => {
      const top = Modal._stack[Modal._stack.length - 1];
      if (ev.key === 'Escape') {
        if (top === handle) { ev.stopPropagation(); close(); }
        return;
      }
      // Focus trap: keep Tab cycling inside the topmost modal.
      if (ev.key === 'Tab' && top === handle) {
        const focusables = overlay.querySelectorAll(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        if (!focusables.length) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (ev.shiftKey && (document.activeElement === first || !overlay.contains(document.activeElement))) {
          ev.preventDefault(); last.focus();
        } else if (!ev.shiftKey && document.activeElement === last) {
          ev.preventDefault(); first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey, true);
    handle._onKey = onKey;

    const firstInput = overlay.querySelector('.modal-body input:not([type="hidden"]), .modal-body select, .modal-body textarea');
    if (firstInput) setTimeout(() => firstInput.focus(), 60);
    return handle;
  },

  closeTop() {
    const top = Modal._stack[Modal._stack.length - 1];
    if (top) top.close();
  },

  isOpen() {
    return Modal._stack.length > 0;
  }
};

/* ---------- confirm ---------- */
function confirmDialog(message, opts) {
  opts = opts || {};
  return new Promise((resolve) => {
    let settled = false;
    const done = (val) => { if (!settled) { settled = true; resolve(val); } };
    const html = `
      <p style="margin:4px 0 18px">${esc(message)}</p>
      <div class="row">
        <button class="btn" data-act="cancel">${esc(opts.cancelText || 'Cancel')}</button>
        <button class="btn ${opts.danger ? 'btn-danger' : 'btn-primary'}" data-act="ok">${esc(opts.okText || 'Confirm')}</button>
      </div>`;
    const m = Modal.open(opts.title || 'Are you sure?', html, {
      onClose: () => done(false)
    });
    // Default focus lands on Cancel so Enter can never trigger a destructive
    // action by accident.
    const cancelBtn = m.root.querySelector('[data-act="cancel"]');
    setTimeout(() => cancelBtn.focus(), 60);
    cancelBtn.addEventListener('click', () => m.close());
    m.root.querySelector('[data-act="ok"]').addEventListener('click', () => {
      done(true);
      m.close();
    });
  });
}

/* ---------- misc helpers ---------- */
function debounce(fn, ms) {
  let t;
  return function (...args) {
    clearTimeout(t);
    t = setTimeout(() => fn.apply(this, args), ms);
  };
}

function todayISO() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

function currentMonth() {
  return todayISO().slice(0, 7);
}

/** Relative time ("2h ago"). */
function timeAgo(iso) {
  if (!iso) return '';
  const then = new Date(iso).getTime();
  if (isNaN(then)) return '';
  const s = Math.max(1, Math.floor((Date.now() - then) / 1000));
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60);
  if (m < 60) return m + 'm ago';
  const h = Math.floor(m / 60);
  if (h < 24) return h + 'h ago';
  const d = Math.floor(h / 24);
  if (d < 30) return d + 'd ago';
  return new Date(then).toLocaleDateString();
}

/** Load an external script once; resolves true/false. */
const ScriptLoader = {
  _cache: {},
  load(url) {
    if (this._cache[url]) return this._cache[url];
    this._cache[url] = new Promise((resolve) => {
      const s = document.createElement('script');
      s.src = url;
      s.onload = () => resolve(true);
      s.onerror = () => resolve(false);
      document.head.appendChild(s);
      setTimeout(() => resolve(!!window.mqtt || !!window.Chart), 8000);
    });
    return this._cache[url];
  }
};