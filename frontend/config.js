/**
 * SplitSpend frontend — configuration.
 *
 * API_URL: the Google Apps Script Web App URL (ends in /exec).
 *   Deploy: Apps Script editor → Deploy → New deployment → Web app
 *   (Execute as: Me, Who has access: Anyone), then paste the URL below
 *   WITHOUT a trailing slash.
 *
 * Leave API_URL empty while developing locally: the app will show a setup
 * banner telling you to paste the URL here.
 */
window.APP_CONFIG = {
  APP_NAME: 'SplitSpend',
  TAGLINE: 'Spendee × Splitwise in one app',

  // ← Paste your Google Apps Script Web App URL here, e.g.
  // 'https://script.google.com/macros/s/AKfycb.../exec'
  API_URL: 'https://script.google.com/macros/s/AKfycbyKydjYaXs4yb5xjh3qTzrIQdUar3aHYL-2J3yVpxsQWcDMPtW3VfKX5rzQ2FOWcs4A/exec',

  // Real-time sync uses MQTT over WebSocket (free public EMQX broker — no
  // signup required). The per-group secret topic keeps other people's data
  // private in practice. Set to '' to disable WebSockets (polling fallback
  // still works).
  MQTT_WS_URL: 'wss://broker.emqx.io:8084/mqtt',
  SYNC_PREFIX: 'splitspend/v1',

  // Polling fallback interval (ms) — used when WebSockets are unavailable.
  POLL_MS: 30000,

  // CDN dependencies (loaded lazily; app degrades gracefully if blocked).
  CHART_JS_URL: 'https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js',
  MQTT_JS_URL: 'https://cdn.jsdelivr.net/npm/mqtt@5.10.1/dist/mqtt.min.js'
};

/** Currency picker list (matches the backend Money.CURRENCIES list). */
window.MONEY_CURRENCIES = [
  'USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'CHF', 'CNY', 'INR', 'SGD',
  'HKD', 'NZD', 'SEK', 'NOK', 'DKK', 'PLN', 'CZK', 'HUF', 'RON', 'BGN',
  'TRY', 'RUB', 'BRL', 'MXN', 'ZAR', 'AED', 'SAR', 'THB', 'MYR', 'IDR',
  'PHP', 'VND', 'KRW', 'TWD', 'ILS', 'EGP'
];
