/**
 * Purchases module: one page, three tabs.
 *   Goods Receipts (GRN)   -> receiveMaterial.js
 *   Bill of Materials      -> bom.js (includes raw material purchase planning)
 *   Purchase Orders        -> this file
 */
(function () {
  const TAB_IDS = ['grn', 'bom', 'orders'];

  function poStatusBadge(status) {
    const map = {
      Open: 'badge-primary',
      'Partially received': 'badge-warning',
      Received: 'badge-success',
      Cancelled: 'badge-neutral'
    };
    return `<span class="badge ${map[status] || 'badge-neutral'}">${window.App.esc(status)}</span>`;
  }

  window.App.views['purchases'] = async function (container, params = {}) {
    const App = window.App;
    const tab = TAB_IDS.includes(params.tab) ? params.tab : 'grn';
    const openPoCount = window.DB.getPurchaseOrders().filter((po) => ['Open', 'Partially received'].includes(po.status)).length;
    const bomCount = window.DB.getBoms().length;

    container.innerHTML = `
      <div class="page-header">
        <div>
          <h2>Purchases</h2>
          <p class="page-subtitle">Receive raw material, maintain bills of materials, and turn production plans into purchase orders.</p>
        </div>
      </div>
      ${App.subTabsHtml([
        { id: 'grn', label: 'Goods Receipts' },
        { id: 'bom', label: 'Bill of Materials', count: bomCount },
        { id: 'orders', label: 'Purchase Orders', count: openPoCount || null }
      ], tab)}
      <div id="purchases-tab-body"></div>
    `;

    container.querySelectorAll('[data-subtab]').forEach((btn) => {
      btn.addEventListener('click', () => App.navigate('purchases', { tab: btn.dataset.subtab }));
    });

    const body = document.getElementById('purchases-tab-body');
    await App.purchaseTabs[tab](body, params);
  };

  window.App.purchaseTabs = window.App.purchaseTabs || {};

  window.App.purchaseTabs.orders = async function (container, params = {}) {
    const App = window.App;
    const orders = window.DB.getPurchaseOrders();
    const filter = params.filter || 'open';
    const visible = orders.filter((po) => {
      if (filter === 'open') return ['Open', 'Partially received'].includes(po.status);
      if (filter === 'closed') return ['Received', 'Cancelled'].includes(po.status);
      return true;
    });
    const open = orders.filter((po) => ['Open', 'Partially received'].includes(po.status));
    const today = App.todayISO();
    const late = open.filter((po) => po.expected_date && po.expected_date < today);

    const itemLine = (it) => {
      const pct = it.qty > 0 ? Math.min(100, Math.round((it.received_qty / it.qty) * 100)) : 0;
      const dec = it.unit === 'MT' ? 2 : 0;
      return `
        <div class="po-line">
          <div class="po-line-head">
            <span><strong>${App.esc(it.material)}</strong> · ${App.formatNum(it.qty, dec)} ${App.esc(it.unit)} @ ${App.formatINR(it.rate)}</span>
            <span class="page-subtitle">${App.formatNum(it.received_qty, dec)} received${it.under_qc_qty > 0 ? ` · ${App.formatNum(it.under_qc_qty, dec)} under QC` : ''}</span>
          </div>
          <div class="progress-track thin"><div class="progress-fill ${pct >= 98 ? 'done' : ''}" style="width:${pct}%"></div></div>
        </div>`;
    };

    container.innerHTML = `
      <div class="grid-4">
        <div class="card">
          <div class="kpi-label">Open purchase orders</div>
          <div class="kpi-value">${open.length}</div>
          <div class="kpi-meta">${App.formatLakhs(open.reduce((s, po) => s + po.open_value, 0))} still on order</div>
        </div>
        <div class="card">
          <div class="kpi-label">Past expected date</div>
          <div class="kpi-value ${late.length ? 'text-danger' : ''}">${late.length}</div>
          <div class="kpi-meta">${late.length ? 'Follow up with suppliers' : 'All deliveries on schedule'}</div>
        </div>
        <div class="card">
          <div class="kpi-label">Raised from BOM plans</div>
          <div class="kpi-value">${orders.filter((po) => po.source === 'BOM plan').length}</div>
          <div class="kpi-meta">of ${orders.length} purchase orders</div>
        </div>
        <div class="card">
          <div class="kpi-label">Fully received</div>
          <div class="kpi-value">${orders.filter((po) => po.status === 'Received').length}</div>
          <div class="kpi-meta">closed by goods receipts</div>
        </div>
      </div>

      <div class="card">
        <div class="list-toolbar">
          <div class="chip-group" role="group" aria-label="Filter purchase orders">
            ${[['open', 'Open'], ['closed', 'Closed'], ['all', 'All']]
              .map(([id, label]) => `<button type="button" class="chip ${filter === id ? 'active' : ''}" data-po-filter="${id}">${label}</button>`)
              .join('')}
          </div>
          <button type="button" class="btn btn-primary btn-sm" id="po-new-btn">+ New purchase order</button>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>PO no.</th>
                <th>Date</th>
                <th>Supplier</th>
                <th style="min-width:260px;">Items · received</th>
                <th>Expected</th>
                <th class="num">Amount</th>
                <th>Status</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              ${visible.length
                ? visible
                    .map((po) => {
                      const isLate = ['Open', 'Partially received'].includes(po.status) && po.expected_date && po.expected_date < today;
                      const receivable = po.items.filter((it) => it.received_qty < it.qty * 0.98);
                      const canReceive = ['Open', 'Partially received'].includes(po.status) && receivable.length;
                      return `
                        <tr>
                          <td><strong>${App.esc(po.po_no)}</strong><div class="page-subtitle">${App.esc(po.source)}</div></td>
                          <td>${App.formatDate(po.created_at)}</td>
                          <td>${App.esc(po.supplier_name || '—')}</td>
                          <td>${po.items.map(itemLine).join('')}</td>
                          <td class="${isLate ? 'text-danger' : ''}">${App.formatDate(po.expected_date)}${isLate ? '<div class="page-subtitle">late</div>' : ''}</td>
                          <td class="num">${App.formatINR(po.total)}</td>
                          <td>${poStatusBadge(po.status)}</td>
                          <td class="row-actions">
                            ${canReceive
                              ? receivable
                                  .map((it) => `<button type="button" class="btn btn-outline btn-sm" data-receive-item="${it.id}">Receive ${App.esc(it.material)}</button>`)
                                  .join('')
                              : ''}
                            ${po.status === 'Open' && !po.items.some((it) => it.under_qc_qty > 0) ? `<button type="button" class="btn btn-ghost btn-sm" data-cancel-po="${po.id}">Cancel</button>` : ''}
                          </td>
                        </tr>`;
                    })
                    .join('')
                : `<tr><td colspan="8" class="empty-cell">No ${filter === 'all' ? '' : filter + ' '}purchase orders. Create one here, or from the Bill of Materials tab's purchase planner.</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>
    `;

    container.querySelectorAll('[data-po-filter]').forEach((btn) => {
      btn.addEventListener('click', () => App.navigate('purchases', { tab: 'orders', filter: btn.dataset.poFilter }));
    });
    container.querySelectorAll('[data-receive-item]').forEach((btn) => {
      btn.addEventListener('click', () => App.navigate('purchases', { tab: 'grn', poItemId: Number(btn.dataset.receiveItem) }));
    });
    container.querySelectorAll('[data-cancel-po]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const po = orders.find((o) => o.id === Number(btn.dataset.cancelPo));
        const modal = App.openModal(`Cancel ${po.po_no}?`, `
          <p>This marks the purchase order as cancelled. Nothing has been received against it, so stock is not affected.</p>
          <div class="modal-actions">
            <button type="button" class="btn btn-outline" id="po-cancel-no">Keep order</button>
            <button type="button" class="btn btn-danger" id="po-cancel-yes">Cancel purchase order</button>
          </div>`);
        modal.querySelector('#po-cancel-no').addEventListener('click', App.closeModal);
        modal.querySelector('#po-cancel-yes').addEventListener('click', () => {
          try {
            window.DB.cancelPurchaseOrder(po.id);
            App.closeModal();
            App.toast(`${po.po_no} cancelled.`, 'success');
            App.refreshCurrent();
          } catch (err) {
            App.toast(err.message, 'error');
          }
        });
      });
    });
    document.getElementById('po-new-btn').addEventListener('click', openNewPoModal);
  };

  function openNewPoModal() {
    const App = window.App;
    const suppliers = window.DB.getSuppliers();
    const materials = window.DB.MATERIALS.filter((m) => m.purchasable);
    const lineHtml = () => `
      <tr class="po-row">
        <td>
          <select class="po-mat">${materials.map((m) => `<option value="${App.esc(m.name)}">${App.esc(m.name)}</option>`).join('')}</select>
        </td>
        <td><input type="number" class="po-qty" min="0" step="0.01" value="" placeholder="0" /></td>
        <td class="po-unit">MT</td>
        <td><input type="number" class="po-rate" min="0" step="0.01" /></td>
        <td class="num po-amt">₹ 0</td>
        <td><button type="button" class="icon-btn danger po-del" aria-label="Remove line">✕</button></td>
      </tr>`;

    const modal = App.openModal('New purchase order', `
      <form id="po-form">
        <div class="form-grid-2">
          <div class="form-group">
            <label for="po-supplier">Supplier</label>
            <select id="po-supplier">${suppliers.map((s) => `<option value="${s.id}">${App.esc(s.name)}</option>`).join('')}</select>
          </div>
          <div class="form-group">
            <label for="po-expected">Expected delivery</label>
            <input type="date" id="po-expected" value="${App.addDaysISO(App.todayISO(), 5)}" />
          </div>
        </div>
        <div class="table-wrap" style="margin-top:14px;">
          <table class="edit-table">
            <thead><tr><th>Material</th><th>Quantity</th><th>Unit</th><th>Rate (₹)</th><th class="num">Amount</th><th></th></tr></thead>
            <tbody id="po-lines">${lineHtml()}</tbody>
          </table>
        </div>
        <button type="button" class="btn btn-link" id="po-add-line">+ Add material</button>
        <div class="form-group" style="margin-top:10px;">
          <label for="po-notes">Notes</label>
          <input type="text" id="po-notes" placeholder="Optional: delivery instructions, grade, etc." />
        </div>
        <div class="doc-total-row"><span>Total</span><strong id="po-total">₹ 0</strong></div>
        <div class="modal-actions">
          <button type="button" class="btn btn-outline" id="po-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary">Create purchase order</button>
        </div>
      </form>`);

    const tbody = modal.querySelector('#po-lines');
    function syncRow(tr, resetRate) {
      const mat = tr.querySelector('.po-mat').value;
      tr.querySelector('.po-unit').textContent = window.DB.materialInfo(mat).unit;
      if (resetRate) tr.querySelector('.po-rate').value = window.DB.latestPurchaseRate(mat);
      const amt = (parseFloat(tr.querySelector('.po-qty').value) || 0) * (parseFloat(tr.querySelector('.po-rate').value) || 0);
      tr.querySelector('.po-amt').textContent = App.formatINR(amt);
    }
    function syncAll() {
      let total = 0;
      tbody.querySelectorAll('.po-row').forEach((tr) => {
        syncRow(tr, false);
        total += (parseFloat(tr.querySelector('.po-qty').value) || 0) * (parseFloat(tr.querySelector('.po-rate').value) || 0);
      });
      modal.querySelector('#po-total').textContent = App.formatINR(total);
    }
    tbody.addEventListener('input', syncAll);
    tbody.addEventListener('change', (e) => {
      if (e.target.classList.contains('po-mat')) syncRow(e.target.closest('tr'), true);
      syncAll();
    });
    tbody.addEventListener('click', (e) => {
      if (!e.target.classList.contains('po-del')) return;
      if (tbody.querySelectorAll('.po-row').length > 1) e.target.closest('tr').remove();
      syncAll();
    });
    modal.querySelector('#po-add-line').addEventListener('click', () => {
      tbody.insertAdjacentHTML('beforeend', lineHtml());
      syncRow(tbody.lastElementChild, true);
      syncAll();
    });
    modal.querySelector('#po-cancel').addEventListener('click', App.closeModal);
    syncRow(tbody.firstElementChild, true);
    syncAll();

    modal.querySelector('#po-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const supplierId = Number(modal.querySelector('#po-supplier').value);
      const items = [...tbody.querySelectorAll('.po-row')].map((tr) => ({
        material: tr.querySelector('.po-mat').value,
        qty: parseFloat(tr.querySelector('.po-qty').value) || 0,
        rate: parseFloat(tr.querySelector('.po-rate').value) || 0,
        supplierId
      }));
      try {
        const [po] = window.DB.createPurchaseOrders(items, {
          expectedDate: modal.querySelector('#po-expected').value,
          notes: modal.querySelector('#po-notes').value.trim(),
          source: 'Manual'
        });
        App.closeModal();
        App.toast(`${po.poNo} created.`, 'success');
        App.navigate('purchases', { tab: 'orders' });
      } catch (err) {
        App.toast(err.message, 'error');
      }
    });
  }
})();
