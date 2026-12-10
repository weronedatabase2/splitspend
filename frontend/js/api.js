/**
 * api.js — transport layer for the Google Apps Script backend.
 *
 * Strategy:
 *  1. POST with Content-Type "text/plain" → a CORS "simple request" (no
 *     preflight). Apps Script web apps answer this fine from any origin.
 *  2. If fetch fails (network/CORS restrictions), transparently fall back to
 *     JSONP via GET — the backend supports both transports.
 *
 * All responses look like { ok, data, error, app }.
 */

const Api = (() => {
  const TOKEN_KEY = 'splitspend_token';
  let token = '';
  let usingJsonp = false;
  let apiMissing = false;

  function getToken() {
    if (!token) token = localStorage.getItem(TOKEN_KEY) || '';
    return token;
  }

  function setToken(t) {
    token = t || '';
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  }

  function configUrl() {
    return (window.APP_CONFIG && window.APP_CONFIG.API_URL || '').trim();
  }

  function notConfiguredError() {
    const err = new Error('The backend URL is not configured. Open frontend/config.js and set APP_CONFIG.API_URL to your Google Apps Script web app URL (/exec).');
    err.code = 'NOT_CONFIGURED';
    return err;
  }

  function normalize(err) {
    // Wrap into { code, message }
    if (err && err.code) return err;
    const e = new Error(String(err && err.message ? err.message : err));
    e.code = 'NETWORK';
    return e;
  }

  async function postJson(action, payload) {
    const url = configUrl();
    if (!url) throw notConfiguredError();
    const body = JSON.stringify({ action: action, token: getToken(), payload: payload || {} });
    const res = await fetch(url, {
      method: 'POST',
      body: body,
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      redirect: 'follow'
    });
    if (!res.ok) throw Object.assign(new Error('HTTP ' + res.status), { code: 'HTTP_' + res.status });
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); }
    catch (e) { throw Object.assign(new Error('Unexpected response from server.'), { code: 'BAD_RESPONSE' }); }
    return data;
  }

  function jsonp(action, payload) {
    return new Promise((resolve, reject) => {
      const url = configUrl();
      if (!url) { reject(notConfiguredError()); return; }
      const cbName = '__sscb_' + Math.random().toString(36).slice(2, 10);
      const qs = [
        'action=' + encodeURIComponent(action),
        'token=' + encodeURIComponent(getToken()),
        'payload=' + encodeURIComponent(JSON.stringify(payload || {})),
        'callback=' + cbName,
        '_=' + Date.now()
      ].join('&');
      const sep = url.indexOf('?') === -1 ? '?' : '&';
      const script = document.createElement('script');
      let settled = false;

      const cleanup = () => {
        settled = true;
        delete window[cbName];
        if (script.parentNode) script.parentNode.removeChild(script);
        clearTimeout(timer);
      };
      const timer = setTimeout(() => {
        if (!settled) { cleanup(); reject(Object.assign(new Error('Request timed out.'), { code: 'TIMEOUT' })); }
      }, 25000);

      window[cbName] = (data) => {
        if (settled) return;
        cleanup();
        resolve(data);
      };
      script.onerror = () => {
        if (!settled) { cleanup(); reject(Object.assign(new Error('Network error — cannot reach the backend.'), { code: 'NETWORK' })); }
      };
      script.src = url + sep + qs;
      document.head.appendChild(script);
    });
  }

  /**
   * Call an API action. Returns the parsed envelope { ok, data, error }.
   * Never throws for API-level errors; throws only for transport failures
   * after the JSONP fallback has also been attempted.
   */
  async function call(action, payload) {
    let envelope;
    if (!usingJsonp) {
      try {
        envelope = await postJson(action, payload);
      } catch (err) {
        const e = normalize(err);
        if (e.code === 'NOT_CONFIGURED') throw e;
        // Fall back to JSONP once; remember for subsequent calls.
        usingJsonp = true;
        console.warn('POST transport failed (' + e.message + '); switching to JSONP.');
        envelope = await jsonp(action, payload);
      }
    } else {
      envelope = await jsonp(action, payload);
    }

    if (!envelope || typeof envelope !== 'object') {
      throw Object.assign(new Error('Bad server response.'), { code: 'BAD_RESPONSE' });
    }
    if (envelope.ok === false) {
      const err = envelope.error || { code: 'ERROR', message: 'Unknown error' };
      const wrapped = Object.assign(new Error(err.message || 'Error'), { code: err.code || 'ERROR' });
      wrapped.serverError = err;
      if (err.code === 'UNAUTHORIZED') {
        setToken('');
        window.dispatchEvent(new CustomEvent('ss:unauthorized'));
      }
      throw wrapped;
    }
    return envelope.data;
  }

  /** Convenience: call and surface errors as toasts. */
  async function callToast(action, payload, successMsg) {
    try {
      const data = await call(action, payload);
      if (successMsg) toast(successMsg, 'success');
      return data;
    } catch (err) {
      const msg = err && err.code === 'NOT_CONFIGURED'
        ? 'Backend not configured — see frontend/config.js'
        : (err && err.message) || 'Something went wrong';
      toast(msg, 'error', 4000);
      throw err;
    }
  }

  return { call, callToast, getToken, setToken, isJsonp: () => usingJsonp };
})();

/* Global handler: session expired → back to login. */
window.addEventListener('ss:unauthorized', () => {
  if (window.App && App.onUnauthorized) App.onUnauthorized();
});