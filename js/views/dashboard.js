/**
 * Overview Dashboard (guided by PDF Page 2 + clickable Batch Cost Sheet modal from Page 7).
 */
(function () {
  let selectedRange = 'today';

  function statusBadge(status) {
    if (status === 'Done') return '<span class="badge badge-success">Done</span>';
    if (status === 'In progress') return '<span class="badge badge-primary">In progress</span>';
    if (status === 'QC fail') return '<span class="badge badge-danger">QC fail</span>';
    if (status === 'Under QC') return '<span class="badge badge-warning">Under QC</span>';
    return `<span class="badge badge-neutral">${window.App.esc(status)}</span>`;
  }

  function renderChartSVG(metrics) {
    if (!metrics.length) {
      return '<p class="page-subtitle">No 30-day data available.</p>';
    }
    const w = 360;
    const h = 155;
    const pad = 16;
    const maxVal = Math.max(
      ...metrics.map((m) => Math.max(m.production_mt, m.bitumen_consumed_mt)),
      50
    );

    const toX = (i) => pad + (i / Math.max(metrics.length - 1, 1)) * (w - pad * 2);
    const toY = (val) => h - pad - (val / maxVal) * (h - pad * 2);

    const prodPoints = metrics.map((m, i) => `${toX(i).toFixed(1)},${toY(m.production_mt).toFixed(1)}`).join(' ');
    const bitPoints = metrics.map((m, i) => `${toX(i).toFixed(1)},${toY(m.bitumen_consumed_mt).toFixed(1)}`).join(' ');

    return `
      <svg viewBox="0 0 ${w} ${h}" style="width:100%;height:170px;background:#f8fafc;border:1px solid #e5e7eb;border-radius:6px;">
        <line x1="${pad}" y1="${h - pad}" x2="${w - pad}" y2="${h - pad}" stroke="#cbd5e1" stroke-width="1" />
        <line x1="${pad}" y1="${pad}" x2="${pad}" y2="${h - pad}" stroke="#cbd5e1" stroke-width="1" />
        <line x1="${pad}" y1="${h / 2}" x2="${w - pad}" y2="${h / 2}" stroke="#e2e8f0" stroke-dasharray="3,3" stroke-width="1" />
        <polyline fill="none" stroke="#111827" stroke-width="2.2" points="${prodPoints}" />
        <polyline fill="none" stroke="#2563eb" stroke-width="2" stroke-dasharray="5,4" points="${bitPoints}" />
      </svg>
      <div style="display:flex;gap:14px;font-size:11.5px;color:#5b6472;margin-top:8px;">
        <span><strong style="color:#111827;">—</strong> Solid = production (MT)</span>
        <span><strong style="color:#2563eb;">--</strong> Dashed = bitumen consumed (MT)</span>
      </div>
    `;
  }

  async function openBatchModal(batchId) {
    const { batch, materials } = await window.DB.getBatchDetails(batchId);
    if (!batch) return;
    const showCosts = window.App.canSeeCosts();

    const rowsHtml = materials.length
      ? materials
          .map((m) => {
            const pct = batch.total_raw_cost > 0 ? ((m.cost / batch.total_raw_cost) * 100).toFixed(1) : '0.0';
            return `
              <tr>
                <td>${window.App.esc(m.material)}</td>
                <td><code>${window.App.esc(m.lot_no || '—')}</code></td>
                <td>${window.App.formatNum(m.qty, 2)} ${window.App.esc(m.unit)}</td>
                ${showCosts ? `<td>${window.App.formatINR(m.rate)}</td>
                <td>${window.App.formatINR(m.cost)}</td>
                <td>${pct}%</td>` : ''}
              </tr>`;
          })
          .join('')
      : '<tr><td colspan="6">No material breakdown recorded.</td></tr>';

    const html = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;flex-wrap:wrap;gap:8px;">
        <div>
          <strong>${window.App.esc(batch.batch_no)}</strong> · ${window.App.esc(batch.line)} · ${window.App.esc(batch.grade)}
          <div class="page-subtitle">Date: ${window.App.esc(batch.created_at)} · Operator: ${window.App.esc(batch.operator_name || '—')}</div>
        </div>
        <div>${statusBadge(batch.status)}</div>
      </div>

      <div class="grid-3" style="margin-bottom:14px;">
        <div class="card" style="padding:10px;">
          <div class="kpi-label">Finished Output</div>
          <div style="font-size:18px;font-weight:700;">${window.App.formatNum(batch.finished_qty_mt, 2)} MT</div>
        </div>
        ${showCosts ? `<div class="card" style="padding:10px;">
          <div class="kpi-label">Total Raw Cost</div>
          <div style="font-size:18px;font-weight:700;">${window.App.formatINR(batch.total_raw_cost)}</div>
        </div>
        <div class="card" style="padding:10px;">
          <div class="kpi-label">Cost per MT</div>
          <div style="font-size:18px;font-weight:700;">${window.App.formatINR(batch.cost_per_mt)}</div>
        </div>` : `<div class="card" style="padding:10px;">
          <div class="kpi-label">Yield</div>
          <div style="font-size:18px;font-weight:700;">${window.App.formatNum(batch.yield_pct, 1)}%</div>
        </div>`}
      </div>

      <h4 style="margin:0 0 8px;font-size:13.5px;">Raw Material Lot Trace${showCosts ? ' &amp; Cost Sheet' : ''}</h4>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Material</th>
              <th>Lot No.</th>
              <th>Qty</th>
              ${showCosts ? '<th>Rate (₹)</th><th>Cost (₹)</th><th>% of Total</th>' : ''}
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
      ${batch.remarks ? `<p style="margin-top:12px;font-size:12.5px;color:#5b6472;"><strong>Remarks:</strong> ${window.App.esc(batch.remarks)}</p>` : ''}
    `;

    window.App.openModal(`${showCosts ? 'Batch Cost Sheet' : 'Batch Details'} · ${batch.batch_no}`, html);
  }

  window.App.charts = window.App.charts || {};
  window.App.charts.productionTrend = renderChartSVG;
  window.App.openBatchModal = openBatchModal;

  window.App.views['dashboard'] = async function (container) {
    const App = window.App;
    const showSales = App.canAccess('sales');
    const showCosts = App.canSeeCosts();
    // Custom dashboards are shared and can hold sales and cost widgets, so roles without sales get the overview only.
    const activeDashboard = showSales ? window.DashboardsUI.getActiveId() : 'overview';
    if (activeDashboard !== 'overview') {
      return window.DashboardsUI.renderCustom(container, activeDashboard);
    }
    const customIsDefault = showSales && window.DB.getDashboards().some((d) => d.is_default);
    const data = await window.DB.getDashboardData(selectedRange);
    const { tanks, stats, batches, filteredBatches, drafts, qcFails, metrics, sales } = data;

    const bitumenTanks = tanks.filter((t) => t.category === 'bitumen');
    const bitumenStockMt = bitumenTanks.reduce((sum, t) => sum + t.current_mt, 0);
    const avgDailyBitumen = metrics.length
      ? metrics.reduce((sum, metric) => sum + metric.bitumen_consumed_mt, 0) / metrics.length
      : 0;
    const daysOfProd = avgDailyBitumen > 0 ? Math.round(bitumenStockMt / avgDailyBitumen) : 0;
    const rangeDays = selectedRange === 'today' ? 1 : selectedRange === '7days' ? 7 : 30;
    const productionPeriod = selectedRange === 'today' ? 'today' : `last ${rangeDays} days`;

    const l1Batches = filteredBatches.filter((b) => b.line === 'Line 1');
    const l2Batches = filteredBatches.filter((b) => b.line === 'Line 2');

    // Output counts only what QC has passed into the tanks. Batches still under QC are shown as
    // awaiting QC and stay out of output, yield and cost until QC decides.
    const passed = (list) => list.filter((b) => b.status === 'Done');
    const decided = (list) => list.filter((b) => b.status === 'Done' || b.status === 'QC fail');
    const inQc = (list) => list.filter((b) => b.status === 'Under QC');
    const sumOut = (list) => list.reduce((s, b) => s + (b.finished_qty_mt || 0), 0);
    const l1Output = sumOut(passed(l1Batches));
    const l2Output = sumOut(passed(l2Batches));
    const awaitingQcMt = sumOut(inQc(filteredBatches));
    // A draft started today is a batch the line is running now.
    const running = (line) => drafts.some((b) => b.line === line && String(b.created_at).slice(0, 10) === App.todayISO());
    const l1Target = (stats.line1_target_mt || 40) * rangeDays;
    const l2Target = (stats.line2_target_mt || 25) * rangeDays;

    const calcAvg = (arr, field) => {
      const valid = arr.filter((x) => x[field] > 0);
      return valid.length ? valid.reduce((s, x) => s + x[field], 0) / valid.length : 0;
    };

    const l1Latest = (running('Line 1') && drafts.find((b) => b.line === 'Line 1')) || l1Batches[0] || batches.find((b) => b.line === 'Line 1');
    const l2Latest = (running('Line 2') && drafts.find((b) => b.line === 'Line 2')) || l2Batches[0] || batches.find((b) => b.line === 'Line 2');

    // Fill and reorder levels come from the tanks themselves, as on every other stock screen.
    const tankLevels = tanks.map((t) => {
      const pct = Math.min(100, Math.round((t.current_mt / t.capacity_mt) * 100));
      return { name: t.name, mt: t.current_mt, pct, reorder: t.reorder_pct, low: pct <= t.reorder_pct };
    });

    const alerts = [];
    const qcCounts = window.DB.qcPendingCounts();
    if (qcCounts.total > 0) {
      const parts = [];
      if (qcCounts.purchase) parts.push(`${qcCounts.purchase} goods receipt${qcCounts.purchase > 1 ? 's' : ''}`);
      if (qcCounts.production) parts.push(`${qcCounts.production} production batch${qcCounts.production > 1 ? 'es' : ''}`);
      alerts.push({
        type: 'warning',
        title: 'Awaiting QC',
        desc: `${parts.join(' and ')} not yet added to inventory.${App.canAccess('qc') ? ' Open the QC dashboard.' : ' Waiting for QC approval.'}`,
        route: App.canAccess('qc') ? 'qc' : null,
        params: { tab: qcCounts.purchase ? 'purchase' : 'production' }
      });
    }
    tankLevels.filter((t) => t.low).forEach((t) => {
      alerts.push({ type: 'danger', title: 'Low stock', desc: `${t.name} at ${t.pct}% (reorder at ${t.reorder}%)` });
    });
    qcFails.forEach((b) => {
      alerts.push({ type: 'danger', title: 'QC fail', desc: `Batch ${b.batch_no} (${b.grade}) rejected by QC, yield ${App.formatNum(b.yield_pct, 1)}%` });
    });
    if (showSales && sales.overdueCount > 0) {
      alerts.push({
        type: 'warning',
        title: 'Overdue invoices',
        desc: `${sales.overdueCount} invoices past due date (${App.formatLakhs(sales.overdueAmount)})`
      });
    }

    const nowTime = new Date().toLocaleTimeString('en-IN', { hour12: false, timeZone: 'Asia/Kolkata' });

    container.innerHTML = `
      ${showSales ? window.DashboardsUI.switcherHtml('overview') : ''}
      <div class="page-header">
        <div>
          <h2>Overview Dashboard</h2>
          <p class="page-subtitle">Live · updated ${nowTime} · PetroChem Specialities &amp; Bitumens Pvt. Ltd.</p>
        </div>
        <div class="header-controls">
          <select id="dash-range-select" style="width:auto;min-width:140px;">
            <option value="today" ${selectedRange === 'today' ? 'selected' : ''}>Date range: Today</option>
            <option value="7days" ${selectedRange === '7days' ? 'selected' : ''}>Date range: Last 7 days</option>
            <option value="30days" ${selectedRange === '30days' ? 'selected' : ''}>Date range: Last 30 days</option>
          </select>
          ${customIsDefault ? '<button class="btn btn-ghost btn-sm" id="overview-default">Make Overview open first</button>' : ''}
          <button class="btn btn-primary btn-sm" id="quick-new-batch">+ New Batch</button>
          <button class="btn btn-outline btn-sm" id="quick-receive">+ Receive Material</button>
        </div>
      </div>

      <!-- Top KPI cards: 4, or 2 for roles without sales -->
      <div class="${showSales ? 'grid-4' : 'grid-2'}">
        <div class="card">
          <div class="kpi-label">Bitumen in stock</div>
          <div class="kpi-value">${App.formatNum(bitumenStockMt, 1)} MT</div>
          <div class="kpi-meta">≈ ${daysOfProd} days of production</div>
        </div>
        <div class="card">
          <div class="kpi-label">Produced ${productionPeriod} (Emulsion / PMB)</div>
          <div class="kpi-value">${App.formatNum(l1Output, 1)} / ${App.formatNum(l2Output, 1)} MT</div>
          <div class="kpi-meta">QC passed · target ${l1Target + l2Target} MT${awaitingQcMt > 0 ? ` · ${App.formatNum(awaitingQcMt, 1)} MT awaiting QC` : ''}</div>
        </div>
        ${showSales ? `<button type="button" class="card kpi-link" data-go-sales="invoices">
          <div class="kpi-label">Dispatched today</div>
          <div class="kpi-value">${App.formatNum(sales.dispatchedTodayMt, 1)} MT</div>
          <div class="kpi-meta">${sales.dispatchedTodayTrucks} loads out of the plant</div>
        </button>
        <button type="button" class="card kpi-link" data-go-sales="open">
          <div class="kpi-label">Unpaid invoices</div>
          <div class="kpi-value">${App.formatLakhs(sales.receivables)}</div>
          <div class="kpi-meta">${sales.overdueCount} overdue</div>
        </button>` : ''}
      </div>

      <!-- 2 Production Line Cards -->
      <div class="grid-2">
        <div class="card">
          <div class="line-card-header">
            <strong>Line 1 · Bitumen Emulsion</strong>
            <span class="badge ${running('Line 1') ? 'badge-success' : 'badge-neutral'}">
              ${running('Line 1') ? 'Running' : 'Idle'}
            </span>
          </div>
          <div class="line-metrics">
            <div>
              <div class="line-metric-label">Current / latest batch</div>
              <div class="line-metric-val">${l1Latest ? `${App.esc(l1Latest.batch_no.slice(-6))} · ${App.esc(l1Latest.grade || 'grade not set')}` : '—'}</div>
            </div>
            <div>
              <div class="line-metric-label">Output / target</div>
              <div class="line-metric-val">${App.formatNum(l1Output, 1)} / ${l1Target} MT</div>
            </div>
            <div>
              <div class="line-metric-label">Avg yield</div>
              <div class="line-metric-val">${App.formatNum(calcAvg(decided(l1Batches), 'yield_pct'), 1)}%</div>
            </div>
            <div>
              <div class="line-metric-label">Passed · in QC · failed</div>
              <div class="line-metric-val">${passed(l1Batches).length} · ${inQc(l1Batches).length} · ${l1Batches.filter((b) => b.status === 'QC fail').length}</div>
            </div>
          </div>
          ${showCosts ? `<div class="kpi-meta">Avg cost / MT (QC passed): <strong>${App.formatINR(calcAvg(passed(l1Batches), 'cost_per_mt'))}</strong></div>` : ''}
        </div>

        <div class="card">
          <div class="line-card-header">
            <strong>Line 2 · PMB</strong>
            <span class="badge ${running('Line 2') ? 'badge-success' : 'badge-neutral'}">
              ${running('Line 2') ? 'Running' : 'Idle'}
            </span>
          </div>
          <div class="line-metrics">
            <div>
              <div class="line-metric-label">Current / latest batch</div>
              <div class="line-metric-val">${l2Latest ? `${App.esc(l2Latest.batch_no.slice(-6))} · ${App.esc(l2Latest.grade || 'grade not set')}` : '—'}</div>
            </div>
            <div>
              <div class="line-metric-label">Output / target</div>
              <div class="line-metric-val">${App.formatNum(l2Output, 1)} / ${l2Target} MT</div>
            </div>
            <div>
              <div class="line-metric-label">Avg yield</div>
              <div class="line-metric-val">${App.formatNum(calcAvg(decided(l2Batches), 'yield_pct'), 1)}%</div>
            </div>
            <div>
              <div class="line-metric-label">Passed · in QC · failed</div>
              <div class="line-metric-val">${passed(l2Batches).length} · ${inQc(l2Batches).length} · ${l2Batches.filter((b) => b.status === 'QC fail').length}</div>
            </div>
          </div>
          ${showCosts ? `<div class="kpi-meta">Avg cost / MT (QC passed): <strong>${App.formatINR(calcAvg(passed(l2Batches), 'cost_per_mt'))}</strong></div>` : ''}
        </div>
      </div>

      <!-- 3-Column Middle Row -->
      <div class="grid-3">
        <div class="card">
          <h3 class="card-title">Live inventory (raw + finished)</h3>
          ${tankLevels
            .map((item) => {
              const isLow = item.low;
              return `
                <div class="tank-item">
                  <div class="tank-row">
                    <span>${App.esc(item.name)}</span>
                    <span class="${isLow ? 'low-flag' : ''}">${App.formatNum(item.mt, 1)} MT · ${item.pct}%${isLow ? ' · reorder' : ''}</span>
                  </div>
                  <div class="progress-track">
                    <div class="progress-fill ${isLow ? 'low' : ''}" style="width:${item.pct}%"></div>
                  </div>
                </div>`;
            })
            .join('')}
        </div>

        <div class="card">
          <h3 class="card-title">Production &amp; consumption – last 30 days</h3>
          ${renderChartSVG(metrics)}
        </div>

        <div class="card">
          <h3 class="card-title">Alerts <span class="badge badge-warning">${alerts.length}</span></h3>
          ${alerts.length
            ? alerts
                .map((a, i) => (a.route
                  ? `
                  <button type="button" class="alert-item ${a.type}" data-alert-idx="${i}">
                    <strong>${App.esc(a.title)}</strong>
                    <span>${App.esc(a.desc)}</span>
                  </button>`
                  : `
                  <div class="alert-item ${a.type}">
                    <strong>${App.esc(a.title)}</strong>
                    <span>${App.esc(a.desc)}</span>
                  </div>`))
                .join('')
            : '<p class="page-subtitle">All stock levels and QC parameters are normal.</p>'}
        </div>
      </div>

      <!-- Batch Tracking Table -->
      <div class="card">
        <h3 class="card-title">
          Batch tracking · ${productionPeriod}
          <span class="page-subtitle" style="font-weight:400;">Output reaches stock only after QC passes it. Click a row to inspect lot trace${showCosts ? ' &amp; batch cost sheet' : ''}</span>
        </h3>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Batch</th>
                <th>Line · Grade</th>
                <th>Bitumen used</th>
                <th>Additives</th>
                <th>Output</th>
                <th>Yield</th>
                ${showCosts ? '<th>Raw mat. cost</th><th>₹ / MT</th>' : ''}
                <th>Operator</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              ${filteredBatches.length ? filteredBatches
                .map(
                  (b) => `
                    <tr class="clickable-row" data-batch-id="${b.id}">
                      <td><strong>${App.esc(b.batch_no)}</strong></td>
                      <td>${b.line === 'Line 1' ? 'Emulsion' : 'PMB'} · ${App.esc(b.grade)}</td>
                      <td>${App.formatNum(b.bitumen_qty_mt, 2)} MT</td>
                      <td>${App.formatNum(b.additives_kg || 0, 0)} kg</td>
                      <td>${App.formatNum(b.finished_qty_mt, 2)} MT</td>
                      <td>${App.formatNum(b.yield_pct, 1)}%</td>
                      ${showCosts ? `<td>${App.formatINR(b.total_raw_cost)}</td>
                      <td>${App.formatINR(b.cost_per_mt)}</td>` : ''}
                      <td>${App.esc(b.operator_name || '—')}</td>
                      <td>${statusBadge(b.status)}</td>
                    </tr>`
                )
                .join('') : `<tr><td colspan="10">No batches submitted ${productionPeriod}.</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>
    `;

    window.DashboardsUI.bindSwitcher(container);
    container.querySelectorAll('[data-go-sales]').forEach((card) => {
      card.addEventListener('click', () => App.navigate('sales', { tab: 'invoices', filter: card.dataset.goSales === 'open' ? 'open' : 'all' }));
    });
    const makeDefault = document.getElementById('overview-default');
    if (makeDefault) {
      makeDefault.addEventListener('click', () => {
        window.DB.setDefaultDashboard(null);
        App.toast('Overview now opens first.', 'success');
        App.navigate('dashboard');
      });
    }

    document.getElementById('dash-range-select').addEventListener('change', (e) => {
      selectedRange = e.target.value;
      App.navigate('dashboard');
    });

    document.getElementById('quick-new-batch').addEventListener('click', () => App.navigate('production-batch'));
    document.getElementById('quick-receive').addEventListener('click', () => App.navigate('receive-material'));

    container.querySelectorAll('[data-alert-idx]').forEach((btn) => {
      const alert = alerts[Number(btn.dataset.alertIdx)];
      btn.addEventListener('click', () => App.navigate(alert.route, alert.params));
    });

    container.querySelectorAll('tr[data-batch-id]').forEach((row) => {
      row.addEventListener('click', () => openBatchModal(Number(row.dataset.batchId)));
    });
  };
})();
