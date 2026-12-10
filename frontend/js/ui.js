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

/* ---------- toasts ---------- */
function toast(msg, type, ms) {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const el = document.createElement('div');
  el.className = 'toast ' + (type || '');
  el.textContent = msg;
  root.appendChild(el);
  setTimeout(() => {
    el.style.transition = 'opacity .3s ease';
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 320);
  }, ms || 2600);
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
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal ${opts.wide ? 'modal-wide' : ''}" role="dialog" aria-modal="true">
        <div class="modal-head">
          <h2>${esc(title)}</h2>
          <button class="btn btn-ghost btn-icon modal-close" aria-label="Close">✕</button>
        </div>
        <div class="modal-body">${html}</div>
      </div>`;
    document.getElementById('modal-root').appendChild(overlay);

    const close = () => {
      overlay.remove();
      Modal._stack = Modal._stack.filter(m => m !== handle);
      document.removeEventListener('keydown onKey');
      if (opts.onClose) opts.onClose();
    };
    const handle = { close, root: overlay };
    Modal._stack.push(handle);

    overlay.querySelector('.modal-close').addEventListener('click', close);
    overlay.addEventListener('mousedown', (ev) => {
      if (ev.target === overlay) close();
    });
    const onKey = (ev) => {
      if (ev.key === 'Escape') {
        const top = Modal._stack[Modal._stack.length - 1];
        if (top === handle) close();
      }
    };
    document.addEventListener('keydown', onKey);
    handle._onKey = onKey;

    const firstInput = overlay.querySelector('input, select, textarea');
    if (firstInput) setTimeout(() => firstInput.focus(), 60);
    return handle;
  },

  closeTop() {
    const top = Modal._stack[Modal._stack.length - 1];
    if (top) top.close();
  }
};

/* ---------- confirm ---------- */
function confirmDialog(message, opts) {
  opts = opts || {};
  return new Promise((resolve) => {
    const html = `
      <p style="margin:4px 0 18px">${esc(message)}</p>
      <div class="row">
        <button class="btn" data-act="cancel">${esc(opts.cancelText || 'Cancel')}</button>
        <button class="btn ${opts.danger ? 'btn-danger' : 'btn-primary'}" data-act="ok">${esc(opts.okText || 'Confirm')}</button>
      </div>`;
    const m = Modal.open(opts.title || 'Are you sure?', html, {
      onClose: () => resolve(false)
    });
    m.root.querySelector('[data-act="cancel"]').addEventListener('click', () => { m.close(); });
    m.root.querySelector('[data-act="ok"]').addEventListener('click', () => {
      m.root.remove();
      Modal._stack = Modal._stack.filter(x => x !== m);
      resolve(true);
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