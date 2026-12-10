/**
 * sync.js — real-time updates.
 *
 * Google Apps Script cannot host a WebSocket server, so real-time delivery
 * uses MQTT-over-WebSocket against a free public broker (EMQX). Each group
 * gets a secret topic path (groupId + syncSecret) that only members know,
 * which keeps other groups' events private in practice.
 *
 * Two complementary channels:
 *   1. WebSocket push (instant) — clients publish "change" events after
 *      every mutation; all subscribers refetch.
 *   2. Polling fallback (every POLL_MS) — compares per-group data versions
 *      from the backend; guarantees eventual consistency even if the broker
 *      is unreachable or a client was offline.
 */

const Sync = (() => {
  const state = {
    client: null,
    connected: false,
    topics: new Map(),        // topic -> true
    groupTopics: new Map(),   // groupId -> topic
    lastKnown: {},            // groupId -> version (from polling)
    pollTimer: null,
    retryTimer: null,
    retryDelay: 2000,
    started: false
  };

  function cfg() { return window.APP_CONFIG || {}; }

  function topicFor(groupId, secret) {
    const prefix = cfg().SYNC_PREFIX || 'splitspend/v1';
    return prefix + '/' + encodeURIComponent(groupId) + '/' + encodeURIComponent(secret);
  }

  /* ---------- WebSocket (MQTT) ---------- */

  async function ensureMqttLib() {
    if (window.mqtt) return true;
    const url = cfg().MQTT_JS_URL;
    if (!url) return false;
    return await ScriptLoader.load(url);
  }

  async function connect() {
    const wsUrl = cfg().MQTT_WS_URL;
    if (!wsUrl) return;
    const ok = await ensureMqttLib();
    if (!ok || !window.mqtt) {
      console.warn('sync: mqtt.js unavailable; using polling fallback only.');
      setConnected(false);
      return;
    }
    if (state.client) return;

    try {
      const client = window.mqtt.connect(wsUrl, {
        clientId: 'ss_' + Math.random().toString(16).slice(2, 12),
        clean: true,
        keepalive: 30,
        reconnectPeriod: 4000,
        connectTimeout: 8000,
        protocolVersion: 4
      });
      state.client = client;

      client.on('connect', () => {
        console.log('sync: WebSocket connected');
        state.retryDelay = 2000;
        setConnected(true);
        // Resubscribe to all known topics.
        state.topics.forEach((_, topic) => {
          client.subscribe(topic, { qos: 0 });
        });
      });

      client.on('message', (topic, message) => {
        try {
          const evt = JSON.parse(message.toString());
          if (evt && evt.groupId) {
            window.dispatchEvent(new CustomEvent('ss:change', { detail: evt }));
          }
        } catch (e) { /* ignore malformed */ }
      });

      client.on('offline', () => setConnected(false));
      client.on('error', (err) => {
        console.warn('sync: mqtt error', err && err.message);
        setConnected(false);
      });
      client.on('close', () => setConnected(false));
    } catch (err) {
      console.warn('sync: connect failed', err);
      setConnected(false);
      scheduleRetry();
    }
  }

  function scheduleRetry() {
    if (state.retryTimer) return;
    state.retryTimer = setTimeout(() => {
      state.retryTimer = null;
      state.retryDelay = Math.min(state.retryDelay * 2, 60000);
      connect();
    }, state.retryDelay);
  }

  function setConnected(v) {
    if (state.connected === v) return;
    state.connected = v;
    window.dispatchEvent(new CustomEvent('ss:connection', { detail: { connected: v } }));
  }

  /* ---------- polling fallback ---------- */

  function startPolling() {
    if (state.pollTimer) return;
    const interval = (cfg().POLL_MS || 30000);
    state.pollTimer = setInterval(pollVersions, interval);
  }

  async function pollVersions() {
    if (!Api.getToken()) return;
    try {
      const data = await Api.call('getVersions', {});
      const versions = (data && data.versions) || {};
      let changed = [];
      for (const gid of Object.keys(versions)) {
        const known = state.lastKnown[gid];
        if (known === undefined) {
          state.lastKnown[gid] = versions[gid];
        } else if (versions[gid] !== known) {
          state.lastKnown[gid] = versions[gid];
          changed.push(gid);
        }
      }
      for (const gid of changed) {
        window.dispatchEvent(new CustomEvent('ss:change', {
          detail: { groupId: gid, source: 'poll', ts: Date.now() }
        }));
      }
    } catch (err) {
      if (err && err.code === 'UNAUTHORIZED') return; // handled globally
      // Silent: polling is best-effort.
    }
  }

  /* ---------- public API ---------- */

  function init() {
    if (state.started) return;
    state.started = true;
    startPolling();
    connect();
  }

  /** Start following a group (call when entering a group view). */
  function follow(groupId, secret) {
    if (!groupId || !secret) return;
    const topic = topicFor(groupId, secret);
    if (state.groupTopics.get(groupId) === topic) return;
    state.groupTopics.set(groupId, topic);
    state.topics.set(topic, true);
    if (state.client && state.connected !== undefined) {
      try { state.client.subscribe(topic, { qos: 0 }); } catch (e) { /* retry on connect */ }
    }
  }

  /** Stop following a group (call when leaving). */
  function unfollow(groupId) {
    const topic = state.groupTopics.get(groupId);
    if (!topic) return;
    state.groupTopics.delete(groupId);
    state.topics.delete(topic);
    if (state.client) {
      try { state.client.unsubscribe(topic); } catch (e) { /* noop */ }
    }
  }

  /** Publish a change event for a group after a successful mutation. */
  function publish(groupId, detail) {
    const topic = state.groupTopics.get(groupId);
    if (!topic || !state.client || !state.connected) return;
    try {
      const payload = Object.assign({
        groupId: groupId,
        ts: Date.now(),
        actor: Store.user ? Store.user.name : '?',
        source: 'ws'
      }, detail || {});
      state.client.publish(topic, JSON.stringify(payload), { qos: 0 });
    } catch (e) { /* best-effort */ }
  }

  function isConnected() { return state.connected; }

  return { init, follow, unfollow, publish, isConnected };
})();