/**
 * views/reports.js — charts + summary rendering for the group Reports tab.
 * Uses Chart.js when available; degrades to tables otherwise.
 */

const ReportsView = (() => {

  let charts = [];

  function destroyCharts() {
    charts.forEach(c => { try { c.destroy(); } catch (e) {} });
    charts = [];
  }

  /**
   * Render the reports tab body into #tab-body.
   * Expects Store.summary to be loaded (GroupView loads it).
   */
  async function render() {
    destroyCharts();
    const body = document.getElementById('tab-body');
    if (!body) return;
    const s = Store.summary;
    if (!s) {
      body.innerHTML = `<div class="empty-state"><div class="es-icon">⏳</div>Loading summary…</div>`;
      return;
    }

    const cur = s.group.currency;
    const monthOpts = monthOptions();

    body.innerHTML = `
      <div class="card">
        <div class="page-head" style="margin-bottom:8px">
          <h1 style="font-size:18px">Reports</h1>
          <div class="spacer"></div>
          <select class="select" id="rpt-month" style="width:auto" aria-label="Report month">${monthOpts}</select>
          <button class="btn btn-sm" id="rpt-csv">⬇ Export CSV</button>
        </div>
      </div>

      <div class="stats-strip">
        <div class="stat-card is-danger">
          <div class="stat-icon">💸</div>
          <div style="min-width:0">
            <div class="stat-value" data-count="${s.totals.expense}" data-currency="${esc(cur)}">${Fmt.money(s.totals.expense, cur)}</div>
            <div class="stat-label">Spent · ${esc(s.month)}</div>
          </div>
        </div>
        <div class="stat-card is-success">
          <div class="stat-icon">💰</div>
          <div style="min-width:0">
            <div class="stat-value" data-count="${s.totals.income}" data-currency="${esc(cur)}">${Fmt.money(s.totals.income, cur)}</div>
            <div class="stat-label">Income · ${esc(s.month)}</div>
          </div>
        </div>
        <div class="stat-card ${s.totals.net >= 0 ? 'is-success' : 'is-danger'}">
          <div class="stat-icon">⚖️</div>
          <div style="min-width:0">
            <div class="stat-value" data-count="${s.totals.net}" data-currency="${esc(cur)}">${Fmt.money(s.totals.net, cur)}</div>
            <div class="stat-label">Net</div>
          </div>
        </div>
      </div>

      <div class="grid grid-2">
        <div class="card">
          <h3>Spending by category — ${esc(s.month)}</h3>
          <div class="chart-box"><canvas id="chart-cat"></canvas></div>
          <div class="legend" id="legend-cat"></div>
        </div>
        <div class="card">
          <h3>Last 6 months</h3>
          <div class="chart-box"><canvas id="chart-trend"></canvas></div>
        </div>
      </div>

      <div class="card">
        <h3>Who paid what (all time)</h3>
        ${s.byMember.length ? s.byMember.map(mm => `
          <div class="kv">
            <span class="k" style="display:flex;align-items:center;gap:8px">${avatarHTML(mm.name)} ${esc(mm.name)} ${mm.userId === Store.user.userId ? '<span class="tiny">(you)</span>' : ''}</span>
            <span class="v">paid ${Fmt.money(mm.paid, cur)} · owes ${Fmt.money(mm.share, cur)} · <span class="${mm.net >= 0 ? 'amount-in' : ''}">net ${Fmt.money(mm.net, cur)}</span></span>
          </div>`).join('') : '<p class="muted small">No expenses yet.</p>'}
      </div>

      <div class="card">
        <h3>Budgets — ${esc(s.month)}</h3>
        ${s.budgets && s.budgets.length ? s.budgets.map(b => budgetHTML(b, cur)).join('') : '<p class="muted small">No budgets set for this month. Add some on the Budgets tab.</p>'}
      </div>
    `;

    document.getElementById('rpt-month').value = s.month;
    document.getElementById('rpt-month').addEventListener('change', (ev) => {
      window.dispatchEvent(new CustomEvent('ss:reports-month', { detail: ev.target.value }));
    });
    document.getElementById('rpt-csv').addEventListener('click', exportCSV);

    // Animate the headline numbers.
    body.querySelectorAll('.stat-value[data-count]').forEach(el => {
      const target = Number(el.getAttribute('data-count')) || 0;
      const currency = el.getAttribute('data-currency') || '';
      countUp(el, target, (n) => Fmt.money(n, currency), 550);
    });

    drawCategoryChart(s);
    drawTrendChart(s);
  }

  /** Read a CSS custom property from :root (used to theme Chart.js). */
  function cssVar(name, fallback) {
    try {
      const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
      return v || fallback;
    } catch (e) { return fallback; }
  }

  function monthOptions() {
    // Last 12 months + current.
    const out = [];
    const now = new Date();
    for (let i = 0; i < 12; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const v = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
      out.push(`<option value="${v}">${d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</option>`);
    }
    return out.join('');
  }

  function budgetHTML(b, cur) {
    const pct = b.limitAmount > 0 ? Math.min(100, (b.spent / b.limitAmount) * 100) : 0;
    const cls = b.spent > b.limitAmount ? 'over' : (pct > 80 ? 'warn' : '');
    return `
      <div style="margin-bottom:12px">
        <div class="kv" style="border:none;padding:2px 0">
          <span class="k">${esc(b.categoryIcon)} ${esc(b.categoryName)}</span>
          <span class="v">${Fmt.money(b.spent, cur)} / ${Fmt.money(b.limitAmount, cur)} ${b.remaining >= 0 ? '(' + Fmt.money(b.remaining, cur) + ' left)' : '(over budget)'}</span>
        </div>
        <div class="progress ${cls}"><div style="width:${pct}%"></div></div>
      </div>`;
  }

  function drawCategoryChart(s) {
    const canvas = document.getElementById('chart-cat');
    if (!canvas) return;
    const data = s.byCategory.filter(c => c.total > 0);
    const legend = document.getElementById('legend-cat');
    if (!data.length) {
      canvas.parentNode.innerHTML = '<div class="empty-state"><div class="es-icon">📊</div>No spending in this month.</div>';
      return;
    }
    if (!window.Chart) {
      legend.innerHTML = data.map(c =>
        `<span class="item"><span class="swatch" style="background:${esc(c.color)}"></span>${esc(c.icon)} ${esc(c.name)}: ${Fmt.money(c.total, s.group.currency)}</span>`).join('');
      return;
    }
    const chart = new Chart(canvas, {
      type: 'doughnut',
      data: {
        labels: data.map(c => c.icon + ' ' + c.name),
        datasets: [{
          data: data.map(c => c.total),
          backgroundColor: data.map(c => c.color),
          borderWidth: 0
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (ctx) => ' ' + Fmt.money(ctx.parsed, Store.group.group.currency)
            }
          }
        },
        cutout: '58%'
      }
    });
    charts.push(chart);
    legend.innerHTML = data.map((c, i) =>
      `<span class="item"><span class="swatch" style="background:${esc(c.color)}"></span>${esc(c.name)}: ${Fmt.money(c.total, Store.group.group.currency)}</span>`).join('');
  }

  function drawTrendChart(s) {
    const canvas = document.getElementById('chart-trend');
    if (!canvas) return;
    if (!window.Chart) {
      canvas.parentNode.innerHTML = `<pre class="small" style="white-space:pre-wrap;overflow-wrap:anywhere">${s.trend.map(t => t.month + ': ' + Fmt.money(t.expense, Store.group.group.currency) + ' out, ' + Fmt.money(t.income, Store.group.group.currency) + ' in').join('\n')}</pre>`;
      return;
    }
    const chart = new Chart(canvas, {
      type: 'bar',
      data: {
        labels: s.trend.map(t => t.month),
        datasets: [
          {
            label: 'Expenses',
            data: s.trend.map(t => t.expense),
            backgroundColor: 'rgba(239, 68, 68, .75)',
            borderRadius: 6
          },
          {
            label: 'Income',
            data: s.trend.map(t => t.income),
            backgroundColor: 'rgba(34, 197, 94, .75)',
            borderRadius: 6
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { position: 'bottom', labels: { color: cssVar('--text-2', '#5b6980'), usePointStyle: true, boxWidth: 8 } },
          tooltip: {
            callbacks: {
              label: (ctx) => ' ' + Fmt.money(ctx.parsed.y != null ? ctx.parsed.y : ctx.parsed, Store.group.group.currency)
            }
          }
        },
        scales: {
          x: { ticks: { color: cssVar('--text-3', '#9aa9c0') }, grid: { display: false } },
          y: {
            beginAtZero: true,
            ticks: { color: cssVar('--text-3', '#9aa9c0') },
            grid: { color: cssVar('--border', '#e3e7f0') }
          }
        }
      }
    });
    charts.push(chart);
  }

  async function exportCSV() {
    try {
      const gid = Store.group.group.groupId;
      const month = document.getElementById('rpt-month') ? document.getElementById('rpt-month').value : '';
      const data = await Api.call('csvExport', { groupId: gid, month });
      const blob = new Blob([data.csv], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = data.filename || 'export.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast('CSV downloaded', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  return { render, destroyCharts };
})();