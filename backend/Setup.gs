/**
 * Setup.gs — one-time bootstrap: creates/verifies the database sheets,
 * seeds default categories, and installs the daily time-driven trigger
 * that materialises recurring expenses.
 *
 * The trigger installer also runs automatically (once) on the first API
 * request, but you can force it manually from the Apps Script editor by
 * running: Setup.runAll()
 */

var Setup = {};

/** Idempotent: creates every table, seeds defaults, reports status. */
function setupDatabase_() {
  var ss = getSpreadsheet_();
  var tables = Object.keys(SCHEMA);
  for (var i = 0; i < tables.length; i++) {
    getSheet_(tables[i]); // ensures the sheet + header row exist
  }
  Expenses.ensureDefaultCategories_();

  var props = PropertiesService.getScriptProperties();
  return {
    ok: true,
    spreadsheetId: ss.getId(),
    spreadsheetUrl: ss.getUrl(),
    tables: tables,
    triggerInstalled: !!metaGet_('triggersInstalled', false)
  };
}

/** Create the daily recurring-expense trigger if missing. */
function installTriggers_() {
  var existing = ScriptApp.getProjectTriggers();
  for (var i = 0; i < existing.length; i++) {
    if (existing[i].getHandlerFunction() === 'processRecurringDueTrigger') {
      metaSet_('triggersInstalled', true);
      return { installed: false, reason: 'already-installed' };
    }
  }
  ScriptApp.newTrigger('processRecurringDueTrigger')
    .timeBased()
    .everyDays(1)
    .atHour(0)
    .create();
  metaSet_('triggersInstalled', true);
  return { installed: true };
}

/** Wrapper invoked by the time-driven trigger. */
function processRecurringDueTrigger() {
  try {
    var created = Wallets.materialiseDue_(null);
    console.log('Recurring materialised: ' + created);
  } catch (err) {
    console.error('Recurring trigger failed: ' + err);
  }
}

/** Best-effort auto-install on first request (never breaks the API). */
function trySetupTriggers_() {
  try {
    if (metaGet_('triggersInstalled', false)) return;
    installTriggers_();
  } catch (err) {
    console.log('Auto trigger install skipped: ' + err);
  }
}

Setup.runAll = function () {
  var info = setupDatabase_();
  var trig = installTriggers_();
  console.log('Setup complete: ' + JSON.stringify(info));
  console.log('Triggers: ' + JSON.stringify(trig));
};