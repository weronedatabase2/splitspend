/**
 * Money.gs — currency helpers, split computation and debt simplification.
 *
 * All amounts that participate in balances are normalised to the group's base
 * currency via each expense's fxRate. The split engine supports the four
 * Splitwise split modes: equal, exact amounts, percentages and shares.
 */

var Money = {};

/** Common currencies for pickers (frontend also allows free entry). */
Money.CURRENCIES = [
  'USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'CHF', 'CNY', 'INR', 'SGD',
  'HKD', 'NZD', 'SEK', 'NOK', 'DKK', 'PLN', 'CZK', 'HUF', 'RON', 'BGN',
  'TRY', 'RUB', 'BRL', 'MXN', 'ZAR', 'AED', 'SAR', 'THB', 'MYR', 'IDR',
  'PHP', 'VND', 'KRW', 'TWD', 'ILS', 'EGP'
];

/** Convert an amount using an explicit rate (base = amount * rate). */
Money.convert_ = function (amount, rate) {
  var r = Number(rate);
  if (!isFinite(r) || r <= 0) r = 1;
  return round2_(Number(amount) * r);
};

function round2_(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

/**
 * Compute per-user owed amounts (in group base currency) for an expense.
 *
 * @param {number} baseAmount  total in group currency
 * @param {string} mode        'equal' | 'exact' | 'percent' | 'shares'
 * @param {Array}  participants [{userId, amount?, percent?, shares?}]
 * @returns {Array} [{userId, amountOwed}] rounded to 2dp, summing to baseAmount
 */
Money.computeSplits_ = function (baseAmount, mode, participants) {
  var total = round2_(baseAmount);
  var parts = (participants || []).filter(function (p) { return p && p.userId; });
  if (!parts.length) throw apiError_('VALIDATION', 'At least one participant is required.');

  var result = [];
  var sum = 0;
  var i;

  if (mode === 'equal') {
    var n = parts.length;
    var each = round2_(total / n);
    var allocated = round2_(each * n);
    var remainder = round2_(total - allocated);
    for (i = 0; i < n; i++) {
      var owed = each;
      if (i < Math.abs(remainder) * 100) {
        // Distribute rounding cents one-by-one across participants.
        owed = round2_(owed + (remainder > 0 ? 0.01 : -0.01));
      }
      result.push({ userId: String(parts[i].userId), amountOwed: owed });
      sum = round2_(sum + owed);
    }
    // Final correction so the sum matches exactly.
    var diff = round2_(total - sum);
    if (diff !== 0 && result.length) {
      result[0].amountOwed = round2_(result[0].amountOwed + diff);
    }
    return result;
  }

  if (mode === 'exact') {
    var exactSum = 0;
    for (i = 0; i < parts.length; i++) {
      var amt = round2_(Number(parts[i].amount));
      if (!isFinite(amt) || amt < 0) throw apiError_('VALIDATION', 'Exact-amount splits must be non-negative numbers.');
      exactSum = round2_(exactSum + amt);
      result.push({ userId: String(parts[i].userId), amountOwed: amt });
    }
    if (Math.abs(exactSum - total) > 0.011) {
      throw apiError_('VALIDATION',
        'Exact splits must add up to the total: splits sum to ' + exactSum.toFixed(2) +
        ' but the expense is ' + total.toFixed(2) + '.');
    }
    return result;
  }

  if (mode === 'percent') {
    var pctSum = 0;
    for (i = 0; i < parts.length; i++) {
      var pct = Number(parts[i].percent);
      if (!isFinite(pct) || pct < 0) throw apiError_('VALIDATION', 'Percent splits must be non-negative numbers.');
      pctSum += pct;
    }
    if (Math.abs(pctSum - 100) > 0.5) {
      throw apiError_('VALIDATION', 'Percentage splits must add up to 100% (got ' + pctSum + '%).');
    }
    for (i = 0; i < parts.length; i++) {
      result.push({
        userId: String(parts[i].userId),
        amountOwed: round2_(total * (Number(parts[i].percent) / 100))
      });
    }
    Money.fixSumToTotal_(result, total);
    return result;
  }

  if (mode === 'shares') {
    var shareSum = 0;
    for (i = 0; i < parts.length; i++) {
      var sh = Number(parts[i].shares);
      if (!isFinite(sh) || sh <= 0) throw apiError_('VALIDATION', 'Share counts must be positive numbers.');
      shareSum += sh;
    }
    if (shareSum <= 0) throw apiError_('VALIDATION', 'Share counts must add up to a positive number.');
    for (i = 0; i < parts.length; i++) {
      result.push({
        userId: String(parts[i].userId),
        amountOwed: round2_(total * (Number(parts[i].shares) / shareSum))
      });
    }
    Money.fixSumToTotal_(result, total);
    return result;
  }

  throw apiError_('VALIDATION', 'Unknown split mode: ' + mode);
};

/** Adjust rounding drift so the owed amounts sum exactly to total. */
Money.fixSumToTotal_ = function (rows, total) {
  var sum = 0;
  for (var i = 0; i < rows.length; i++) sum = round2_(sum + rows[i].amountOwed);
  var diff = round2_(total - sum);
  if (diff !== 0 && rows.length) {
    // Give the remainder to the largest share to keep percentages sensible.
    var largest = rows[0];
    for (var j = 1; j < rows.length; j++) {
      if (rows[j].amountOwed > largest.amountOwed) largest = rows[j];
    }
    largest.amountOwed = round2_(largest.amountOwed + diff);
  }
};

/**
 * Given net balances per user (positive = others owe them), compute the
 * minimum set of payments that settles everyone (greedy, largest-first).
 *
 * @param {Object} nets {userId: amount}
 * @returns {Array} [{fromUserId, toUserId, amount}]
 */
Money.simplifyDebts_ = function (nets) {
  var debtors = [];
  var creditors = [];
  for (var id in nets) {
    if (!nets.hasOwnProperty(id)) continue;
    var v = round2_(nets[id]);
    if (v < -0.005) debtors.push({ id: id, amount: -v });
    else if (v > 0.005) creditors.push({ id: id, amount: v });
  }
  debtors.sort(function (a, b) { return b.amount - a.amount; });
  creditors.sort(function (a, b) { return b.amount - a.amount; });

  var payments = [];
  var di = 0, ci = 0;
  var guard = 0;
  while (di < debtors.length && ci < creditors.length && guard++ < 1000) {
    var pay = round2_(Math.min(debtors[di].amount, creditors[ci].amount));
    if (pay > 0.005) {
      payments.push({ fromUserId: debtors[di].id, toUserId: creditors[ci].id, amount: pay });
      debtors[di].amount = round2_(debtors[di].amount - pay);
      creditors[ci].amount = round2_(creditors[ci].amount - pay);
    }
    if (debtors[di].amount <= 0.005) di++;
    if (creditors[ci].amount <= 0.005) ci++;
  }
  return payments;
};