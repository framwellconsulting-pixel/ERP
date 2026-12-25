/**
 * Custom dashboards (modelled on Zoho's dashboard switcher + widget library).
 *  - "Overview" is the built-in dashboard (dashboard.js). Users add their own alongside it.
 *  - Each custom dashboard is an ordered list of widgets { type, size } stored in SQLite.
 *  - Resize any widget by dragging its bottom-right corner: width snaps to grid columns, height to
 *    an 8px row grid. Widgets without a set height auto-fit their content. Double-click the corner
 *    to return to auto-fit. The grid packs widgets densely, so smaller ones flow into gaps.
 *  - Edit layout: drag to reorder, move left/right, S/M/L/XL width presets, remove.
 *  - Any dashboard, including Overview, can be set as the one that opens first.
 */
(function () {
  let activeId = null; // 'overview' or a numeric dashboard id
  let editMode = false;
  let resizeListener = null;
  const ROW_PX = 8;   // must match .dash-grid grid-auto-rows
  const GAP_PX = 14;  // must match .dash-grid column-gap and .widget margin-bottom
  const MIN_HEIGHT_PX = 96;
  const SIZE_LABELS = { 1: 'S', 2: 'M', 3: 'L', 4: 'XL' };

  const App = () => window.App;
  window.App.sessionResets.push(() => { activeId = null; editMode = false; });
  const esc = (s) => window.App.esc(s);

  // ------------------------------------------------------------ shared widget pieces

  function kpi(label, value, meta, tone) {
    return `<div class="kpi-label">${esc(label)}</div>
      <div class="kpi-value ${tone === 'danger' ? 'text-danger' : ''}">${value}</div>
      <div class="kpi-meta">${meta}</div>`;
  }

  function hbars(items, fmt, emptyText) {
    if (!items.length || items.every((i) => !i.value)) return `<p class="page-subtitle">${esc(emptyText)}</p>`;
    const max = Math.max(...items.map((i) => i.value), 1);
    return `<div class="hbars">${items
      .map((i) => {
        const pct = Math.max(i.value > 0 ? 1.5 : 0, (i.value / max) * 100);
        return `<div class="hbar-row" title="${esc(i.label)}: ${esc(fmt(i.value))}">
            <span class="hbar-label">${esc(i.label)}</span>
            <span class="hbar-track"><span class="hbar-fill" style="width:${pct.toFixed(1)}%"></span></span>
            <span class="hbar-val">${esc(fmt(i.value))}</span>
          </div>`;
      })
      .join('')}</div>`;
  }

  function miniTable(headers, rowsHtml, emptyText) {
    return `<div class="table-wrap"><table class="mini-table">
      <thead><tr>${headers.map((h) => `<th class="${h.num ? 'num' : ''}">${esc(h.label)}</th>`).join('')}</tr></thead>
      <tbody>${rowsHtml || `<tr><td colspan="${headers.length}" class="empty-cell">${esc(emptyText)}</td></tr>`}</tbody>
    </table></div>`;
  }

  function computeAlerts(d) {
    const a = App();
    const alerts = [];
    d.tanks.forEach((t) => {
      const pct = Math.round((t.current_mt / t.capacity_mt) * 100);
      if (pct <= t.reorder_pct) alerts.push({ type: 'danger', title: 'Low stock', desc: `${t.name} at ${pct}% (reorder at ${t.reorder_pct}%)` });
    });
    if (d.qc && d.qc.total) {
      alerts.push({ type: 'warning', title: 'Awaiting QC', desc: `${d.qc.purchase} goods receipts and ${d.qc.production} batches not yet added to inventory` });
    }
    d.qcFails.forEach((b) => alerts.push({ type: 'danger', title: 'QC fail', desc: `Batch ${b.batch_no} (${b.grade}) rejected by QC, yield ${a.formatNum(b.yield_pct, 1)}%` }));
    if (d.sales.overdueCount) alerts.push({ type: 'warning', title: 'Overdue invoices', desc: `${d.sales.overdueCount} invoices, ${a.formatLakhs(d.sales.overdueAmount)} past due` });
    const today = a.todayISO();
    const late = d.purchases.openPos.filter((po) => po.expected_date && po.expected_date < today);
    if (late.length) alerts.push({ type: 'warning', title: 'Late deliveries', desc: `${late.length} purchase orders past expected date` });
    return alerts;
  }

  // ------------------------------------------------------------ widget library

  const WIDGETS = {
    'kpi-bitumen': {
      title: 'Bitumen in stock', category: 'Inventory', size: 1, desc: 'Total bitumen across tanks and days of cover.',
      render(d) {
        const stock = d.tanks.filter((t) => t.category === 'bitumen').reduce((s, t) => s + t.current_mt, 0);
        const avg = d.metrics.length ? d.metrics.reduce((s, m) => s + m.bitumen_consumed_mt, 0) / d.metrics.length : 0;
        return kpi('Bitumen in stock', `${App().formatNum(stock, 1)} MT`, `≈ ${avg > 0 ? Math.round(stock / avg) : 0} days of production`);
      }
    },
    'kpi-produced': {
      title: 'Produced today', category: 'Production', size: 1, desc: 'Emulsion and PMB output from today’s batches.',
      render(d) {
        // Only output QC has passed counts as produced; batches still under QC are listed separately.
        const done = d.todayBatches.filter((b) => b.status === 'Done');
        const out = (line) => done.filter((b) => b.line === line).reduce((s, b) => s + (b.finished_qty_mt || 0), 0);
        const waiting = d.todayBatches.filter((b) => b.status === 'Under QC');
        const waitingMt = waiting.reduce((s, b) => s + (b.finished_qty_mt || 0), 0);
        return kpi('Produced today (Emulsion / PMB)', `${App().formatNum(out('Line 1'), 1)} / ${App().formatNum(out('Line 2'), 1)} MT`,
          `${done.length} batches QC passed${waiting.length ? ` · ${App().formatNum(waitingMt, 1)} MT awaiting QC` : ''}`);
      }
    },
    'kpi-dispatched': {
      title: 'Dispatched today', category: 'Sales', size: 1, desc: 'Quantity that left the plant today, with or without a challan.',
      render(d) {
        return kpi('Dispatched today', `${App().formatNum(d.sales.dispatchedTodayMt, 1)} MT`, `${d.sales.dispatchedTodayTrucks} loads out of the plant`);
      }
    },
    'kpi-receivables': {
      title: 'Total receivables', category: 'Sales', size: 1, desc: 'Unpaid balance across issued invoices.',
      render(d) {
        return kpi('Total receivables', App().formatLakhs(d.sales.receivables), `${d.sales.overdueCount} overdue`);
      }
    },
    'kpi-overdue': {
      title: 'Overdue amount', category: 'Sales', size: 1, desc: 'Balance on invoices past their due date.',
      render(d) {
        return kpi('Overdue amount', App().formatLakhs(d.sales.overdueAmount), `${d.sales.overdueCount} invoices past due`, d.sales.overdueCount ? 'danger' : '');
      }
    },
    'kpi-month-sales': {
      title: 'Sales this month', category: 'Sales', size: 1, desc: 'Invoiced value (before GST) since the 1st.',
      render(d) {
        return kpi('Sales this month', App().formatLakhs(d.sales.monthSales), `${d.sales.monthInvoiceCount} invoices · before GST`);
      }
    },
    'kpi-open-orders': {
      title: 'Orders to invoice', category: 'Sales', size: 1, desc: 'Confirmed sales orders not yet invoiced.',
      render(d) {
        const o = d.sales.openOrders;
        return kpi('Orders to invoice', String(o.length), `${App().formatLakhs(o.reduce((s, x) => s + x.to_invoice, 0))} incl. GST still to bill`);
      }
    },
    'kpi-open-pos': {
      title: 'Open PO count & value', category: 'Purchases', size: 1, desc: 'Value on order and deliveries due this week.',
      render(d) {
        return kpi('Open purchase orders', String(d.purchases.openPos.length), `${App().formatLakhs(d.purchases.openPoValue)} on order · ${d.purchases.dueThisWeek} due in 7 days`);
      }
    },
    'line-status': {
      title: 'Production lines', category: 'Production', size: 2, desc: 'Latest batch, output and yield per line.',
      render(d) {
        const a = App();
        return `<h3 class="card-title">Production lines · today</h3>` + ['Line 1', 'Line 2']
          .map((line) => {
            const list = d.todayBatches.filter((b) => b.line === line);
            const draft = (d.drafts || []).find((b) => b.line === line && String(b.created_at).slice(0, 10) === a.todayISO());
            const latest = draft || list[0] || d.batches.find((b) => b.line === line);
            // Output and yield wait for QC: batches still under QC are not counted yet.
            const withYield = list.filter((b) => b.yield_pct > 0 && b.status !== 'Under QC');
            const yieldAvg = withYield.length ? withYield.reduce((s, b) => s + b.yield_pct, 0) / withYield.length : 0;
            const output = list.filter((b) => b.status === 'Done').reduce((s, b) => s + (b.finished_qty_mt || 0), 0);
            // A draft started today is a batch the line is running now.
            const running = Boolean(draft);
            return `<div class="mini-line">
              <div><strong>${line === 'Line 1' ? 'Line 1 · Emulsion' : 'Line 2 · PMB'}</strong>
                <span class="badge ${running ? 'badge-success' : 'badge-neutral'}">${running ? 'Running' : 'Idle'}</span></div>
              <div class="mini-line-stats">
                <span>Latest <strong>${latest ? esc(latest.batch_no.slice(-6)) + ' · ' + esc(latest.grade || 'grade not set') : '—'}</strong></span>
                <span>Output <strong>${a.formatNum(output, 1)} MT</strong></span>
                <span>Yield <strong>${a.formatNum(yieldAvg, 1)}%</strong></span>
              </div></div>`;
          })
          .join('');
      }
    },
    'chart-production': {
      title: 'Production & consumption trend', category: 'Production', size: 2, desc: '30-day production vs bitumen consumed.',
      render(d) {
        return `<h3 class="card-title">Production &amp; consumption – last 30 days</h3>${App().charts.productionTrend(d.metrics)}`;
      }
    },
    'list-inventory': {
      title: 'Tank levels', category: 'Inventory', size: 1, desc: 'Fill level of every raw and finished tank.',
      render(d) {
        return `<h3 class="card-title">Tank levels</h3>${d.tanks
          .map((t) => {
            const pct = Math.min(100, Math.round((t.current_mt / t.capacity_mt) * 100));
            const low = pct <= t.reorder_pct;
            return `<div class="tank-item"><div class="tank-row"><span>${esc(t.name)}</span>
              <span class="${low ? 'low-flag' : ''}">${App().formatNum(t.current_mt, 1)} MT · ${pct}%${low ? ' · reorder' : ''}</span></div>
              <div class="progress-track"><div class="progress-fill ${low ? 'low' : ''}" style="width:${pct}%"></div></div></div>`;
          })
          .join('')}`;
      }
    },
    'list-alerts': {
      title: 'Alerts', category: 'Inventory', size: 1, desc: 'Low stock, QC fails, overdue invoices, late POs.',
      render(d) {
        const alerts = computeAlerts(d);
        return `<h3 class="card-title">Alerts <span class="badge badge-warning">${alerts.length}</span></h3>${alerts.length
          ? alerts.map((x) => `<div class="alert-item ${x.type}"><strong>${esc(x.title)}</strong><span>${esc(x.desc)}</span></div>`).join('')
          : '<p class="page-subtitle">Nothing needs attention.</p>'}`;
      }
    },
    'chart-sales-product': {
      title: 'Sales by product', category: 'Sales', size: 2, desc: 'Invoiced value per grade, last 30 days.',
      render(d) {
        return `<h3 class="card-title">Sales by product · last 30 days <span class="page-subtitle">before GST</span></h3>${hbars(d.sales.byProduct, (v) => App().formatLakhs(v), 'No invoices in the last 30 days.')}`;
      }
    },
    'chart-aging': {
      title: 'Receivables aging', category: 'Sales', size: 2, desc: 'Unpaid balances by days past due.',
      render(d) {
        return `<h3 class="card-title">Receivables aging <span class="page-subtitle">days past due</span></h3>${hbars(d.sales.aging, (v) => App().formatLakhs(v), 'No unpaid invoices.')}`;
      }
    },
    'chart-spend': {
      title: 'Purchase spend by material', category: 'Purchases', size: 2, desc: 'Landed value of accepted receipts, last 30 days.',
      render(d) {
        return `<h3 class="card-title">Purchase spend by material · last 30 days</h3>${hbars(d.purchases.spendByMaterial, (v) => App().formatLakhs(v), 'No accepted receipts in the last 30 days.')}`;
      }
    },
    'table-invoices': {
      title: 'Recent invoices', category: 'Sales', size: 2, desc: 'Latest invoices with balance and status.',
      render(d) {
        const a = App();
        return `<h3 class="card-title">Recent invoices</h3>${miniTable(
          [{ label: 'Invoice' }, { label: 'Customer' }, { label: 'Balance', num: true }, { label: 'Status' }],
          d.sales.recentInvoices.map((i) => `<tr><td>${esc(i.invoice_no.slice(-6))}</td><td>${esc(i.customer_name)}</td>
            <td class="num">${i.status === 'Draft' ? '—' : a.formatINR(i.balance)}</td>
            <td><span class="badge ${i.display_status === 'Overdue' ? 'badge-danger' : i.display_status === 'Paid' ? 'badge-success' : 'badge-neutral'}">${esc(i.display_status)}</span></td></tr>`).join(''),
          'No invoices yet.'
        )}`;
      }
    },
    'table-customers': {
      title: 'Top customers by outstanding', category: 'Sales', size: 2, desc: 'Who owes the most right now.',
      render(d) {
        return `<h3 class="card-title">Top customers by outstanding</h3>${miniTable(
          [{ label: 'Customer' }, { label: 'State' }, { label: 'Outstanding', num: true }],
          d.sales.topCustomers.map((c) => `<tr><td>${esc(c.name)}</td><td>${esc(c.state)}</td><td class="num">${App().formatINR(c.outstanding)}</td></tr>`).join(''),
          'No outstanding balances.'
        )}`;
      }
    },
    'table-open-pos': {
      title: 'Open purchase orders', category: 'Purchases', size: 2, desc: 'POs still waiting for delivery.',
      render(d) {
        const a = App();
        const today = a.todayISO();
        return `<h3 class="card-title">Open purchase orders</h3>${miniTable(
          [{ label: 'PO' }, { label: 'Supplier' }, { label: 'Items' }, { label: 'Expected' }],
          d.purchases.openPos.map((po) => `<tr><td>${esc(po.po_no.slice(-6))}</td><td>${esc(po.supplier_code || po.supplier_name)}</td>
            <td>${po.items.filter((it) => it.pending_qty > 0).map((it) => `${esc(it.material)} ${a.formatNum(it.pending_qty, it.unit === 'MT' ? 1 : 0)} ${esc(it.unit)}`).join(', ')}</td>
            <td class="${po.expected_date && po.expected_date < today ? 'text-danger' : ''}">${a.formatDate(po.expected_date)}</td></tr>`).join(''),
          'No open purchase orders.'
        )}`;
      }
    },
    'table-grns': {
      title: 'Recent goods receipts', category: 'Purchases', size: 2, desc: 'Latest GRNs with QC result.',
      render(d) {
        const a = App();
        return `<h3 class="card-title">Recent goods receipts</h3>${miniTable(
          [{ label: 'GRN' }, { label: 'Material' }, { label: 'Qty', num: true }, { label: 'QC' }],
          d.purchases.recentReceipts.map((g) => `<tr><td>${esc(g.grn_no.slice(-6))}</td><td>${esc(g.material)}</td><td class="num">${a.formatNum(g.net_mt, 1)} MT</td>
            <td>${g.status === 'Draft' ? '<span class="badge badge-neutral">Draft</span>' : `<span class="badge ${g.qc_result === 'Accepted' ? 'badge-success' : g.qc_result === 'Hold' || g.qc_result === 'Under QC' ? 'badge-warning' : 'badge-danger'}">${esc(g.qc_result)}</span>`}</td></tr>`).join(''),
          'No receipts yet.'
        )}`;
      }
    },
    'table-batches': {
      title: 'Batch tracking', category: 'Production', size: 4, desc: 'Recent batches with yield and cost per MT.',
      render(d) {
        const a = App();
        return `<h3 class="card-title">Batch tracking</h3>${miniTable(
          [{ label: 'Batch' }, { label: 'Line · Grade' }, { label: 'Output', num: true }, { label: 'Yield', num: true }, { label: '₹ / MT', num: true }, { label: 'Status' }],
          d.batches.slice(0, 8).map((b) => `<tr class="clickable-row" data-batch-id="${b.id}"><td>${esc(b.batch_no)}</td><td>${b.line === 'Line 1' ? 'Emulsion' : 'PMB'} · ${esc(b.grade)}</td>
            <td class="num">${a.formatNum(b.finished_qty_mt, 2)} MT</td><td class="num">${a.formatNum(b.yield_pct, 1)}%</td><td class="num">${a.formatINR(b.cost_per_mt)}</td>
            <td><span class="badge ${b.status === 'Done' ? 'badge-success' : b.status === 'QC fail' ? 'badge-danger' : b.status === 'Under QC' ? 'badge-warning' : 'badge-primary'}">${esc(b.status)}</span></td></tr>`).join(''),
          'No batches yet.'
        )}`;
      }
    }
  };

  const CATEGORIES = ['Sales', 'Purchases', 'Production', 'Inventory'];

  const TEMPLATES = {
    blank: { label: 'Blank', desc: 'Start empty and add widgets yourself.', widgets: [] },
    sales: {
      label: 'Sales & receivables', desc: 'Invoicing, collections and top customers.',
      widgets: [['kpi-month-sales', 1], ['kpi-receivables', 1], ['kpi-overdue', 1], ['kpi-open-orders', 1], ['chart-sales-product', 2], ['chart-aging', 2], ['table-invoices', 2], ['table-customers', 2]]
    },
    purchasing: {
      label: 'Purchasing & stock', desc: 'Open POs, spend, receipts and tank levels.',
      widgets: [['kpi-open-pos', 1], ['kpi-bitumen', 1], ['list-inventory', 1], ['list-alerts', 1], ['chart-spend', 2], ['table-open-pos', 2], ['table-grns', 4]]
    },
    production: {
      label: 'Plant production', desc: 'Lines, output trend and batch tracking.',
      widgets: [['kpi-produced', 1], ['kpi-bitumen', 1], ['kpi-dispatched', 1], ['list-alerts', 1], ['line-status', 2], ['chart-production', 2], ['table-batches', 4]]
    }
  };

  // ------------------------------------------------------------ switcher (shared with Overview)

  function getActiveId() {
    if (activeId === null) {
      const def = window.DB.getDashboards().find((d) => d.is_default);
      activeId = def ? def.id : 'overview';
    }
    if (activeId !== 'overview' && !window.DB.getDashboards().some((d) => d.id === activeId)) activeId = 'overview';
    return activeId;
  }

  function switcherHtml(currentId) {
    const dashboards = window.DB.getDashboards();
    const overviewIsDefault = !dashboards.some((d) => d.is_default);
    const tab = (id, name, isDefault) => `
      <button type="button" class="dash-tab ${id === currentId ? 'active' : ''}" data-dash="${id}" ${id === currentId ? 'aria-current="page"' : ''}>
        ${esc(name)}${isDefault ? ' <span class="default-star" title="Opens first">★</span>' : ''}
      </button>`;
    return `
      <div class="dash-switcher">
        <div class="dash-tabs">
          ${tab('overview', 'Overview', overviewIsDefault)}
          ${dashboards.map((d) => tab(d.id, d.name, Boolean(d.is_default))).join('')}
        </div>
        <button type="button" class="btn btn-soft btn-sm" id="dash-new">+ New dashboard</button>
      </div>`;
  }

  function bindSwitcher(container) {
    container.querySelectorAll('[data-dash]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.dash === 'overview' ? 'overview' : Number(btn.dataset.dash);
        if (id !== activeId) editMode = false;
        activeId = id;
        App().navigate('dashboard');
      });
    });
    const newBtn = container.querySelector('#dash-new');
    if (newBtn) newBtn.addEventListener('click', openNewDashboardModal);
  }

  function openNewDashboardModal() {
    const a = App();
    const modal = a.openModal('New dashboard', `
      <form id="nd-form">
        <div class="form-group">
          <label for="nd-name">Dashboard name</label>
          <input type="text" id="nd-name" maxlength="40" placeholder="e.g. Monday sales review" />
        </div>
        <div class="form-group" style="margin-top:14px;">
          <label>Start from</label>
          <div class="template-grid">
            ${Object.entries(TEMPLATES).map(([id, t], i) => `
              <label class="template-card">
                <input type="radio" name="nd-template" value="${id}" ${i === 1 ? 'checked' : ''} />
                <span><strong>${esc(t.label)}</strong><small>${esc(t.desc)}</small><small class="page-subtitle">${t.widgets.length} widgets</small></span>
              </label>`).join('')}
          </div>
        </div>
        <div id="nd-error" class="form-error hidden" style="margin-top:12px;"></div>
        <div class="modal-actions">
          <button type="button" class="btn btn-outline" id="nd-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary">Create dashboard</button>
        </div>
      </form>`);
    const nameInput = modal.querySelector('#nd-name');
    modal.querySelectorAll('input[name="nd-template"]').forEach((r) => r.addEventListener('change', () => {
      if (!nameInput.dataset.touched) nameInput.value = r.value === 'blank' ? '' : TEMPLATES[r.value].label;
    }));
    nameInput.value = TEMPLATES.sales.label;
    nameInput.addEventListener('input', () => { nameInput.dataset.touched = '1'; });
    modal.querySelector('#nd-cancel').addEventListener('click', a.closeModal);
    modal.querySelector('#nd-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const tpl = TEMPLATES[modal.querySelector('input[name="nd-template"]:checked').value];
      try {
        const { id } = window.DB.saveDashboard({
          name: nameInput.value,
          widgets: tpl.widgets.map(([type, size]) => ({ type, size })),
          createdBy: (a.getUser() || {}).name
        });
        a.closeModal();
        activeId = id;
        editMode = tpl.widgets.length === 0;
        a.toast('Dashboard created. Use Edit layout to arrange widgets.', 'success');
        a.navigate('dashboard');
      } catch (err) {
        const box = modal.querySelector('#nd-error');
        box.textContent = err.message;
        box.classList.remove('hidden');
      }
    });
    nameInput.focus();
  }

  // ------------------------------------------------------------ custom dashboard view

  function renderCustom(container, id) {
    const a = App();
    const dash = window.DB.getDashboards().find((d) => d.id === id);
    if (!dash) {
      activeId = 'overview';
      return a.navigate('dashboard');
    }
    const widgets = dash.widgets.filter((w) => WIDGETS[w.type]);
    const data = widgets.length ? window.DB.getWidgetData() : null;
    const save = (next, msg) => {
      try {
        window.DB.saveDashboard({ id: dash.id, name: dash.name, widgets: next });
        if (msg) a.toast(msg, 'success');
        a.navigate('dashboard');
      } catch (err) {
        a.toast(err.message, 'error');
      }
    };

    container.innerHTML = `
      ${switcherHtml(dash.id)}
      <div class="page-header">
        <div>
          <h2>${esc(dash.name)}</h2>
          <p class="page-subtitle">Custom dashboard · ${widgets.length} widget${widgets.length === 1 ? '' : 's'} · live · updated ${new Date().toLocaleTimeString('en-IN', { hour12: false, timeZone: 'Asia/Kolkata' })}</p>
        </div>
        <div class="header-controls">
          ${editMode
            ? `<button type="button" class="btn btn-outline btn-sm" id="cd-rename">Rename</button>
               <button type="button" class="btn btn-outline btn-sm" id="cd-default" ${dash.is_default ? 'disabled' : ''}>${dash.is_default ? '★ Opens first' : 'Set as default'}</button>
               <button type="button" class="btn btn-ghost btn-sm danger-text" id="cd-delete">Delete</button>
               <button type="button" class="btn btn-soft btn-sm" id="cd-add">+ Add widget</button>
               <button type="button" class="btn btn-primary btn-sm" id="cd-done">Done</button>`
            : `<button type="button" class="btn btn-soft btn-sm" id="cd-add">+ Add widget</button>
               <button type="button" class="btn btn-outline btn-sm" id="cd-edit">Edit layout</button>`}
        </div>
      </div>
      ${editMode ? '<div class="edit-banner">Editing layout. Drag widgets to reorder, or use the arrows. Drag a widget’s bottom-right corner to resize; double-click the corner to auto-fit. Changes save as you go.</div>' : ''}
      ${widgets.length
        ? `<div class="dash-grid ${editMode ? 'editing' : ''}" id="cd-grid">
            ${widgets
              .map((w, idx) => {
                const def = WIDGETS[w.type];
                let inner;
                try {
                  inner = def.render(data);
                } catch (err) {
                  console.error('Widget render failed:', w.type, err);
                  inner = `<p class="form-error">${esc(def.title)} could not load: ${esc(err.message)}</p>`;
                }
                return `
                  <section class="card widget span-${w.size}" data-widx="${idx}" ${w.h ? `data-h="${w.h}" style="grid-row: span ${w.h};"` : ''} ${editMode ? 'draggable="true"' : ''} aria-label="${esc(def.title)}">
                    ${editMode
                      ? `<div class="widget-tools">
                          <span class="drag-handle" title="Drag to reorder" aria-hidden="true">⠿</span>
                          <span class="widget-tools-name">${esc(def.title)}</span>
                          <div class="size-picker" role="group" aria-label="Widget width">
                            ${[1, 2, 3, 4].map((s) => `<button type="button" class="${w.size === s ? 'active' : ''}" data-size="${s}" aria-pressed="${w.size === s}">${SIZE_LABELS[s]}</button>`).join('')}
                          </div>
                          <button type="button" class="icon-btn sm" data-move="-1" ${idx === 0 ? 'disabled' : ''} aria-label="Move earlier">◀</button>
                          <button type="button" class="icon-btn sm" data-move="1" ${idx === widgets.length - 1 ? 'disabled' : ''} aria-label="Move later">▶</button>
                          ${w.h ? '<button type="button" class="icon-btn sm" data-fit title="Auto-fit height" aria-label="Auto-fit height">↕</button>' : ''}
                          <button type="button" class="icon-btn sm danger" data-remove aria-label="Remove widget">✕</button>
                        </div>`
                      : ''}
                    <div class="widget-body">${inner}</div>
                    <span class="resize-handle" draggable="false" title="Drag to resize · double-click to auto-fit" aria-hidden="true"></span>
                    <span class="resize-badge" aria-hidden="true"></span>
                  </section>`;
              })
              .join('')}
          </div>`
        : `<div class="card empty-dash">
            <h3>This dashboard is empty</h3>
            <p class="page-subtitle">Add KPIs, charts and tables from sales, purchases, production and inventory.</p>
            <button type="button" class="btn btn-primary" id="cd-add-empty">+ Add widgets</button>
          </div>`}
    `;

    bindSwitcher(container);
    const on = (sel, fn) => {
      const el = container.querySelector(sel);
      if (el) el.addEventListener('click', fn);
    };
    on('#cd-add', () => openWidgetPicker(dash, widgets, save));
    on('#cd-add-empty', () => openWidgetPicker(dash, widgets, save));
    on('#cd-edit', () => { editMode = true; a.navigate('dashboard'); });
    on('#cd-done', () => { editMode = false; a.navigate('dashboard'); });
    on('#cd-default', () => {
      window.DB.setDefaultDashboard(dash.id);
      a.toast(`"${dash.name}" now opens first.`, 'success');
      a.navigate('dashboard');
    });
    on('#cd-rename', () => openRenameModal(dash));
    on('#cd-delete', () => {
      const modal = a.openModal(`Delete "${dash.name}"?`, `
        <p>The dashboard layout is removed. No plant, purchase or sales data is affected.</p>
        <div class="modal-actions">
          <button type="button" class="btn btn-outline" id="dd-no">Keep dashboard</button>
          <button type="button" class="btn btn-danger" id="dd-yes">Delete dashboard</button>
        </div>`);
      modal.querySelector('#dd-no').addEventListener('click', a.closeModal);
      modal.querySelector('#dd-yes').addEventListener('click', () => {
        window.DB.deleteDashboard(dash.id);
        a.closeModal();
        activeId = 'overview';
        editMode = false;
        a.toast('Dashboard deleted.', 'success');
        a.navigate('dashboard');
      });
    });

    if (resizeListener) {
      window.removeEventListener('resize', resizeListener);
      resizeListener = null;
    }
    const grid = container.querySelector('#cd-grid');
    if (!grid) return;

    grid.querySelectorAll('tr[data-batch-id]').forEach((tr) => {
      tr.addEventListener('click', () => a.openBatchModal && a.openBatchModal(Number(tr.dataset.batchId)));
    });

    // ---- Auto layout: widgets with no stored height span exactly as many rows as their content needs.
    const rowsFor = (px) => Math.max(1, Math.ceil((px + GAP_PX) / ROW_PX));
    function fitAuto() {
      if (!grid.isConnected) return;
      const autos = [...grid.querySelectorAll('.widget:not([data-h])')];
      // Measure at content height (not stretched to the grid area), then snap to rows.
      autos.forEach((el) => el.classList.add('measuring'));
      const heights = autos.map((el) => el.offsetHeight);
      autos.forEach((el, i) => {
        el.classList.remove('measuring');
        el.style.gridRow = `span ${rowsFor(Math.max(heights[i], MIN_HEIGHT_PX))}`;
      });
    }
    // First pass gives every auto widget room; second pass measures with final column widths.
    grid.querySelectorAll('.widget:not([data-h])').forEach((el) => { el.style.gridRow = 'span 60'; });
    fitAuto();
    requestAnimationFrame(fitAuto);
    let resizeTimer = null;
    resizeListener = () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        grid.querySelectorAll('.widget:not([data-h])').forEach((el) => { el.style.gridRow = 'span 60'; });
        fitAuto();
      }, 120);
    };
    window.addEventListener('resize', resizeListener);

    // ---- Corner-drag resizing (works in view and edit mode)
    let resizing = false;
    grid.querySelectorAll('.resize-handle').forEach((handle) => {
      const el = handle.closest('.widget');
      const idx = Number(el.dataset.widx);
      const badge = el.querySelector('.resize-badge');

      handle.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        resizing = true;
        handle.setPointerCapture(e.pointerId);
        const cols = getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length || 1;
        const colW = (grid.clientWidth - GAP_PX * (cols - 1)) / cols;
        const start = { x: e.clientX, y: e.clientY, w: el.offsetWidth, h: el.offsetHeight };
        // The height is stored only when the corner is dragged up or down; otherwise auto-fit stays on.
        let next = { size: Math.min(widgets[idx].size, cols), h: widgets[idx].h };
        el.classList.add('resizing');
        grid.classList.add('is-resizing');

        const onMove = (ev) => {
          const wPx = Math.max(colW * 0.5, start.w + (ev.clientX - start.x));
          const hPx = Math.max(MIN_HEIGHT_PX, start.h + (ev.clientY - start.y));
          const size = Math.min(cols, Math.max(1, Math.round((wPx + GAP_PX) / (colW + GAP_PX))));
          const h = Math.abs(ev.clientY - start.y) < ROW_PX ? widgets[idx].h : rowsFor(hPx);
          if (size !== next.size) {
            el.classList.remove(`span-${next.size}`);
            el.classList.add(`span-${size}`);
          }
          el.style.gridRow = `span ${h || rowsFor(start.h)}`;
          next = { size, h };
          badge.textContent = `${size} col${size > 1 ? 's' : ''} × ${h ? `${Math.round(h * ROW_PX - GAP_PX)}px` : 'auto'}`;
        };
        const onUp = () => {
          handle.removeEventListener('pointermove', onMove);
          handle.removeEventListener('pointerup', onUp);
          handle.removeEventListener('pointercancel', onUp);
          el.classList.remove('resizing');
          grid.classList.remove('is-resizing');
          setTimeout(() => { resizing = false; }, 0);
          const cur = widgets[idx];
          // Keep the stored width when the screen shows fewer columns than the widget's saved size.
          const size = next.size === Math.min(cur.size, cols) ? cur.size : next.size;
          if (size === cur.size && next.h === cur.h) return;
          const updated = widgets.map((w) => ({ ...w }));
          updated[idx] = { ...cur, size, h: next.h };
          save(updated);
        };
        handle.addEventListener('pointermove', onMove);
        handle.addEventListener('pointerup', onUp);
        handle.addEventListener('pointercancel', onUp);
      });

      handle.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        if (!widgets[idx].h) return;
        const updated = widgets.map((w) => ({ ...w }));
        updated[idx] = { ...updated[idx], h: 0 };
        save(updated, 'Height set to auto-fit.');
      });
    });

    if (!editMode) return;

    const indexOf = (el) => Number(el.closest('[data-widx]').dataset.widx);
    grid.querySelectorAll('[data-size]').forEach((b) => b.addEventListener('click', () => {
      const next = widgets.map((w) => ({ ...w }));
      next[indexOf(b)].size = Number(b.dataset.size);
      save(next);
    }));
    grid.querySelectorAll('[data-move]').forEach((b) => b.addEventListener('click', () => {
      const i = indexOf(b);
      const j = i + Number(b.dataset.move);
      const next = widgets.map((w) => ({ ...w }));
      [next[i], next[j]] = [next[j], next[i]];
      save(next);
    }));
    grid.querySelectorAll('[data-fit]').forEach((b) => b.addEventListener('click', () => {
      const next = widgets.map((w) => ({ ...w }));
      next[indexOf(b)].h = 0;
      save(next);
    }));
    grid.querySelectorAll('[data-remove]').forEach((b) => b.addEventListener('click', () => {
      const next = widgets.filter((_, i) => i !== indexOf(b));
      save(next, `${WIDGETS[widgets[indexOf(b)].type].title} removed.`);
    }));

    // Drag & drop reordering
    let dragFrom = null;
    grid.querySelectorAll('[data-widx]').forEach((el) => {
      el.addEventListener('dragstart', (e) => {
        if (resizing || e.target.closest('.resize-handle')) {
          e.preventDefault();
          return;
        }
        dragFrom = Number(el.dataset.widx);
        el.classList.add('dragging');
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(dragFrom));
      });
      el.addEventListener('dragend', () => {
        el.classList.remove('dragging');
        grid.querySelectorAll('.drop-target').forEach((x) => x.classList.remove('drop-target'));
      });
      el.addEventListener('dragover', (e) => {
        if (dragFrom === null) return;
        e.preventDefault();
        el.classList.add('drop-target');
      });
      el.addEventListener('dragleave', () => el.classList.remove('drop-target'));
      el.addEventListener('drop', (e) => {
        e.preventDefault();
        const to = Number(el.dataset.widx);
        if (dragFrom === null || dragFrom === to) return;
        const next = widgets.map((w) => ({ ...w }));
        const [moved] = next.splice(dragFrom, 1);
        next.splice(to, 0, moved);
        dragFrom = null;
        save(next);
      });
    });
  }

  function openRenameModal(dash) {
    const a = App();
    const modal = a.openModal('Rename dashboard', `
      <form id="rn-form">
        <div class="form-group"><label for="rn-name">Dashboard name</label>
          <input type="text" id="rn-name" maxlength="40" value="${esc(dash.name)}" /></div>
        <div id="rn-error" class="form-error hidden" style="margin-top:12px;"></div>
        <div class="modal-actions">
          <button type="button" class="btn btn-outline" id="rn-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary">Save name</button>
        </div>
      </form>`);
    modal.querySelector('#rn-cancel').addEventListener('click', a.closeModal);
    modal.querySelector('#rn-form').addEventListener('submit', (e) => {
      e.preventDefault();
      try {
        window.DB.saveDashboard({ id: dash.id, name: modal.querySelector('#rn-name').value, widgets: dash.widgets });
        a.closeModal();
        a.navigate('dashboard');
      } catch (err) {
        const box = modal.querySelector('#rn-error');
        box.textContent = err.message;
        box.classList.remove('hidden');
      }
    });
  }

  function openWidgetPicker(dash, widgets, save) {
    const a = App();
    const present = new Set(widgets.map((w) => w.type));
    const modal = a.openModal(`Add widgets to "${dash.name}"`, `
      <div class="chip-group" role="group" aria-label="Widget category" style="margin-bottom:14px;">
        <button type="button" class="chip active" data-cat="all">All</button>
        ${CATEGORIES.map((c) => `<button type="button" class="chip" data-cat="${c}">${c}</button>`).join('')}
      </div>
      <div class="widget-lib">
        ${Object.entries(WIDGETS).map(([type, w]) => `
          <label class="lib-card" data-cat-of="${w.category}">
            <input type="checkbox" value="${type}" />
            <span>
              <strong>${esc(w.title)}</strong>
              <small>${esc(w.desc)}</small>
              <small class="lib-meta">${esc(w.category)} · ${SIZE_LABELS[w.size]}${present.has(type) ? ' · already on dashboard' : ''}</small>
            </span>
          </label>`).join('')}
      </div>
      <div class="modal-actions">
        <button type="button" class="btn btn-outline" id="wl-cancel">Cancel</button>
        <button type="button" class="btn btn-primary" id="wl-add" disabled>Add widgets</button>
      </div>`, { wide: true });

    const addBtn = modal.querySelector('#wl-add');
    const picked = () => [...modal.querySelectorAll('.widget-lib input:checked')].map((i) => i.value);
    modal.querySelector('.widget-lib').addEventListener('change', () => {
      const n = picked().length;
      addBtn.disabled = n === 0;
      addBtn.textContent = n ? `Add ${n} widget${n > 1 ? 's' : ''}` : 'Add widgets';
    });
    modal.querySelectorAll('[data-cat]').forEach((chip) => chip.addEventListener('click', () => {
      modal.querySelectorAll('[data-cat]').forEach((c) => c.classList.toggle('active', c === chip));
      modal.querySelectorAll('[data-cat-of]').forEach((card) => {
        card.classList.toggle('hidden', chip.dataset.cat !== 'all' && card.dataset.catOf !== chip.dataset.cat);
      });
    }));
    modal.querySelector('#wl-cancel').addEventListener('click', a.closeModal);
    addBtn.addEventListener('click', () => {
      const types = picked();
      a.closeModal();
      save([...widgets, ...types.map((type) => ({ type, size: WIDGETS[type].size }))], `${types.length} widget${types.length > 1 ? 's' : ''} added.`);
    });
  }

  window.DashboardsUI = { getActiveId, switcherHtml, bindSwitcher, renderCustom, WIDGETS, TEMPLATES };
})();
