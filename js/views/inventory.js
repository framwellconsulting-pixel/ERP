/**
 * Inventory: what is in stock now, what is still waiting for QC, and the raw material lots behind it.
 * Not in the sidebar for now: the overview dashboard shows live inventory. To bring the page back, add a
 * nav-item with data-route="inventory" in index.html (and the route to ROLE_ROUTES in app.js for operators).
 * Quantities only, no prices. Material counts as stock only after QC approves it.
 */
(function () {
  const LOT_FILTERS = [['stock', 'In stock'], ['qc', 'Under QC'], ['rejected', 'Rejected']];

  function matches(lot, filter) {
    if (filter === 'qc') return lot.qc_status === 'Under QC';
    if (filter === 'rejected') return lot.qc_status === 'Rejected';
    return lot.qc_status === 'Accepted' && lot.remaining_qty > 0.001;
  }

  const LOT_BADGES = {
    Accepted: '<span class="badge badge-success">In stock</span>',
    'Under QC': '<span class="badge badge-warning">Under QC</span>',
    Rejected: '<span class="badge badge-danger">Rejected</span>'
  };

  window.App.views['inventory'] = async function (container, params = {}) {
    const App = window.App;
    const filter = LOT_FILTERS.some(([id]) => id === params.filter) ? params.filter : 'stock';
    const { tanks, materials, lots, waitingReceipts, waitingBatches } = window.DB.getInventory();

    const sumMt = (test) => tanks.filter(test).reduce((s, t) => s + t.current_mt, 0);
    const isFinished = (t) => t.category.startsWith('finished');
    const heldMt = tanks.reduce((s, t) => s + t.under_qc_mt, 0);
    const pctOf = (t) => Math.min(100, Math.round((t.current_mt / t.capacity_mt) * 100));
    const low = tanks.filter((t) => pctOf(t) <= t.reorder_pct);
    const visible = lots.filter((lot) => matches(lot, filter));
    const qty = (value, unit) => `${App.formatNum(value, unit === 'MT' ? 2 : 0)} ${App.esc(unit)}`;

    const tankHtml = (t) => {
      const pct = pctOf(t);
      const isLow = pct <= t.reorder_pct;
      return `
        <div class="tank-item">
          <div class="tank-row">
            <span>${App.esc(t.name)}</span>
            <span class="${isLow ? 'low-flag' : ''}">${App.formatNum(t.current_mt, 1)} / ${App.formatNum(t.capacity_mt, 0)} MT · ${pct}%${isLow ? ' · low' : ''}</span>
          </div>
          <div class="progress-track"><div class="progress-fill ${isLow ? 'low' : ''}" style="width:${pct}%"></div></div>
          ${t.under_qc_mt > 0 ? `<div class="page-subtitle">${App.formatNum(t.under_qc_mt, 2)} MT waiting for QC, not in this tank yet</div>` : ''}
        </div>`;
    };

    const emptyText = {
      stock: 'No raw material lots in stock.',
      qc: 'No lots are waiting for QC.',
      rejected: 'No lots have been rejected.'
    }[filter];

    container.innerHTML = `
      <div class="page-header">
        <div>
          <h2>Inventory</h2>
          <p class="page-subtitle">Stock goes up only when QC approves a receipt or batch. Rejected material is never added.</p>
        </div>
        <div class="header-controls">
          <button type="button" class="btn btn-primary btn-sm" id="inv-receive">+ Receive Material</button>
        </div>
      </div>

      <div class="grid-4">
        <div class="card">
          <div class="kpi-label">Bitumen in stock</div>
          <div class="kpi-value">${App.formatNum(sumMt((t) => t.category === 'bitumen'), 1)} MT</div>
          <div class="kpi-meta">across ${tanks.filter((t) => t.category === 'bitumen').length} tanks</div>
        </div>
        <div class="card">
          <div class="kpi-label">Finished goods in stock</div>
          <div class="kpi-value">${App.formatNum(sumMt(isFinished), 1)} MT</div>
          <div class="kpi-meta">emulsion and PMB, QC passed</div>
        </div>
        <div class="card">
          <div class="kpi-label">Waiting for QC</div>
          <div class="kpi-value ${heldMt > 0 ? 'text-warning' : ''}">${App.formatNum(heldMt, 1)} MT</div>
          <div class="kpi-meta">${waitingReceipts} receipt${waitingReceipts === 1 ? '' : 's'} · ${waitingBatches} batch${waitingBatches === 1 ? '' : 'es'} · not in stock</div>
        </div>
        <div class="card">
          <div class="kpi-label">Tanks at reorder level</div>
          <div class="kpi-value ${low.length ? 'text-danger' : ''}">${low.length}</div>
          <div class="kpi-meta">${low.length ? low.map((t) => App.esc(t.name)).join(', ') : 'All levels normal'}</div>
        </div>
      </div>

      <div class="grid-2">
        <div class="card">
          <h3 class="card-title">Tank levels</h3>
          ${tanks.map(tankHtml).join('')}
        </div>
        <div class="card">
          <h3 class="card-title">Raw material stock</h3>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Material</th><th class="num">In stock</th><th class="num">Under QC</th></tr></thead>
              <tbody>
                ${materials.map((m) => `
                  <tr>
                    <td><strong>${App.esc(m.material)}</strong></td>
                    <td class="num">${qty(m.available, m.unit)}</td>
                    <td class="num">${m.underQc > 0 ? qty(m.underQc, m.unit) : '—'}</td>
                  </tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div class="card">
        <h3 class="card-title">Raw material lots</h3>
        <div class="list-toolbar">
          <div class="chip-group" role="group" aria-label="Filter raw material lots">
            ${LOT_FILTERS.map(([id, label]) => `<button type="button" class="chip ${filter === id ? 'active' : ''}" data-lot-filter="${id}">${label} (${lots.filter((lot) => matches(lot, id)).length})</button>`).join('')}
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Lot no.</th><th>Material</th><th>Supplier</th><th>Tank</th><th>Received</th><th class="num">Received qty</th><th class="num">In stock</th><th>Status</th></tr></thead>
            <tbody>
              ${visible.length
                ? visible.map((lot) => `
                  <tr>
                    <td><code>${App.esc(lot.lot_no)}</code></td>
                    <td>${App.esc(lot.material)}</td>
                    <td>${App.esc(lot.supplier_name || '—')}</td>
                    <td>${lot.qc_status === 'Accepted' ? App.esc(lot.tank_name || '—') : '—'}</td>
                    <td>${App.formatDate(lot.received_at)}</td>
                    <td class="num">${qty(lot.received_qty, lot.unit)}</td>
                    <td class="num">${qty(lot.qc_status === 'Accepted' ? lot.remaining_qty : 0, lot.unit)}</td>
                    <td>${LOT_BADGES[lot.qc_status] || App.esc(lot.qc_status)}</td>
                  </tr>`).join('')
                : `<tr><td colspan="8" class="empty-cell">${emptyText}</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>
    `;

    document.getElementById('inv-receive').addEventListener('click', () => App.navigate('purchases', { tab: 'grn' }));
    container.querySelectorAll('[data-lot-filter]').forEach((btn) => {
      btn.addEventListener('click', () => App.navigate('inventory', { filter: btn.dataset.lotFilter }));
    });
  };
})();
