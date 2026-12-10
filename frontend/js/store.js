/**
 * store.js — lightweight application state + event bus.
 */

const Store = {
  user: null,
  groups: [],          // list of group summaries (dashboard)
  group: null,         // current group detail { group, members, wallets, categories, budgets, recurring }
  expenses: [],         // current filtered expense list
  expensesTotal: 0,
  payments: [],
  activity: [],
  summary: null,       // Reports.groupSummary for current group/month
  filters: {},          // current expense filters
  ready: false,

  _listeners: {},

  on(event, fn) {
    (this._listeners[event] = this._listeners[event] || []).push(fn);
    return () => this.off(event, fn);
  },

  off(event, fn) {
    const arr = this._listeners[event];
    if (!arr) return;
    const i = arr.indexOf(fn);
    if (i !== -1) arr.splice(i, 1);
  },

  emit(event, payload) {
    const arr = this._listeners[event];
    if (!arr) return;
    arr.slice().forEach(fn => {
      try { fn(payload); } catch (e) { console.error(e); }
    });
  },

  setSession(token, user) {
    Api.setToken(token);
    this.user = user || null;
    this.emit('session');
  },

  clearSession() {
    Api.setToken('');
    this.user = null;
    this.groups = [];
    this.group = null;
    this.expenses = [];
    this.payments = [];
    this.activity = [];
    this.summary = null;
    this.emit('session');
  },

  setGroups(groups) {
    this.groups = groups || [];
    this.emit('groups');
  },

  setGroupDetail(detail) {
    this.group = detail;
    this.emit('group');
  },

  setExpenses(list, total) {
    this.expenses = list || [];
    this.expensesTotal = total != null ? total : this.expenses.length;
    this.emit('expenses');
  },

  setPayments(list) {
    this.payments = list || [];
    this.emit('payments');
  },

  setActivity(list) {
    this.activity = list || [];
    this.emit('activity');
  },

  setSummary(summary) {
    this.summary = summary;
    this.emit('summary');
  },

  /** Lookups used all over the UI. */
  memberName(userId) {
    if (!this.group || !this.group.members) return '?';
    const m = this.group.members.find(x => String(x.userId) === String(userId));
    return m ? m.name : '(removed)';
  },

  categoryById(categoryId) {
    if (!this.group || !this.group.categories) return null;
    return this.group.categories.find(c => String(c.categoryId) === String(categoryId)) || null;
  }
};