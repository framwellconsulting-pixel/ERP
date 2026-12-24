/**
 * Sales module, with the same tabs as Zoho's Sales menu:
 *  Customers · Quotes · Sales Orders · Delivery Challans · Invoices · Payments Received · Sales Returns · Credit Notes
 *  - Quotes: draft -> sent -> accepted -> converted to a sales order or invoice (or declined / expired).
 *  - Sales orders: draft -> confirmed -> invoiced (or cancelled).
 *  - Delivery challans: dispatching deducts finished stock; the invoice raised from a challan does not deduct it again.
 *  - Sales returns: against an invoice, optionally restock the tank, and always create a GST credit note.
 *  - Credit notes: apply to the customer's open invoices or refund.
 *  - Invoices: created from scratch or converted from a sales order. Issuing an invoice dispatches
 *    the goods, so it deducts finished stock from the emulsion / PMB storage tank.
 *  - GST: CGST + SGST 9% each when the customer is in the plant's state, otherwise IGST 18%.
 */
(function () {
  const COMPANY = {
    name: 'PetroChem Specialities & Bitumens Pvt. Ltd.',
    address: 'Plant 1, MIDC Industrial Area, Maharashtra',
    gstin: '27AAACP4321Q1ZP'
  };
  const STATES = ['Maharashtra', 'Gujarat', 'Madhya Pradesh', 'Karnataka', 'Goa', 'Telangana', 'Rajasthan', 'Chhattisgarh', 'Andhra Pradesh', 'Delhi'];
  const TERMS = [[0, 'Due on receipt'], [15, 'Net 15'], [30, 'Net 30'], [45, 'Net 45'], [60, 'Net 60']];

  function orderBadge(status) {
    const map = { Draft: 'badge-neutral', Confirmed: 'badge-primary', 'Partially invoiced': 'badge-warning', Invoiced: 'badge-success', Cancelled: 'badge-neutral' };
    return `<span class="badge ${map[status] || 'badge-neutral'}">${window.App.esc(status)}</span>`;
  }

  function invoiceBadge(status) {
    const map = { Draft: 'badge-neutral', Unpaid: 'badge-primary', 'Partially paid': 'badge-warning', Paid: 'badge-success', Overdue: 'badge-danger' };
    return `<span class="badge ${map[status] || 'badge-neutral'}">${window.App.esc(status)}</span>`;
  }

  // Indian-system amount in words, for the tax invoice.
  function amountInWords(amount) {
    const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve',
      'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
    const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
    const two = (n) => (n < 20 ? ones[n] : `${tens[Math.floor(n / 10)]}${n % 10 ? ' ' + ones[n % 10] : ''}`);
    const three = (n) => {
      const h = Math.floor(n / 100);
      const r = n % 100;
      return [h ? `${ones[h]} Hundred` : '', r ? two(r) : ''].filter(Boolean).join(' ');
    };
    const words = (n) => {
      if (n === 0) return 'Zero';
      const parts = [];
      const crore = Math.floor(n / 1e7); n %= 1e7;
      const lakh = Math.floor(n / 1e5); n %= 1e5;
      const thousand = Math.floor(n / 1000); n %= 1000;
      if (crore) parts.push(`${words(crore)} Crore`);
      if (lakh) parts.push(`${two(lakh)} Lakh`);
      if (thousand) parts.push(`${two(thousand)} Thousand`);
      if (n) parts.push(three(n));
      return parts.join(' ');
    };
    const total = Math.round(amount * 100);
    const rupees = Math.floor(total / 100);
    const paise = total % 100;
    return `Rupees ${words(rupees)}${paise ? ` and ${two(paise)} Paise` : ''} Only`;
  }

  // Sales module bar, as in Zoho: three plain tabs and three dropdown tabs.
  const TABS = [
    { id: 'customers', label: 'Customers', newLabel: '+ New customer' },
    { id: 'quotes', label: 'Quotes', newLabel: '+ New quote', mode: 'new-quote' },
    { id: 'subscriptions', label: 'Subscriptions', newLabel: '+ New subscription' },
    { id: 'orders', label: 'Sales Orders', newLabel: '+ New sales order', mode: 'new-order' },
    { id: 'challans', label: 'Delivery Challans', newLabel: '+ New delivery challan', mode: 'new-challan' },
    { id: 'invoices', label: 'Invoices', newLabel: '+ New invoice', mode: 'new-invoice' },
    { id: 'returns', label: 'Sales Returns', newLabel: '+ New sales return' },
    { id: 'payments', label: 'Payments Received', newLabel: '+ Record payment' },
    { id: 'credits', label: 'Credit Notes', newLabel: '+ New credit note' }
  ];
  const BAR = [
    { id: 'customers' },
    { id: 'quotes' },
    { id: 'subscriptions' },
    { id: 'orders', label: 'Sales Orders', items: ['orders', 'challans'] },
    { id: 'invoices', label: 'Invoices', items: ['invoices', 'returns'] },
    { id: 'payments', label: 'Payments', items: ['payments', 'credits'] }
  ];
  const TAB_IDS = TABS.map((t) => t.id);
  const tabById = (id) => TABS.find((t) => t.id === id);
  const FORM_MODES = {
    'new-quote': 'quote', 'edit-quote': 'quote', 'new-order': 'order', 'edit-order': 'order',
    'new-challan': 'challan', 'new-invoice': 'invoice'
  };

  function salesBarHtml(active) {
    const esc = window.App.esc;
    const caret = '<svg class="subtab-caret" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    return `<div class="subtabs" role="tablist">${BAR.map((b) => {
      if (!b.items) {
        return `<button type="button" role="tab" class="subtab ${b.id === active ? 'active' : ''}" data-subtab="${b.id}" aria-selected="${b.id === active}">${esc(tabById(b.id).label)}</button>`;
      }
      const on = b.items.includes(active);
      return `<button type="button" role="tab" class="subtab has-menu ${on ? 'active' : ''}" data-menu="${b.id}" aria-haspopup="menu" aria-expanded="false" aria-selected="${on}">${esc(b.label)}${caret}</button>`;
    }).join('')}</div>`;
  }

  function closeSalesMenu() {
    const menu = document.getElementById('sales-tab-menu');
    if (!menu) return;
    menu.remove();
    document.querySelectorAll('.subtab.has-menu[aria-expanded="true"]').forEach((b) => b.setAttribute('aria-expanded', 'false'));
    document.removeEventListener('pointerdown', onMenuOutside, true);
    document.removeEventListener('keydown', onMenuKey, true);
    window.removeEventListener('resize', closeSalesMenu);
  }
  function onMenuOutside(e) {
    if (!e.target.closest('#sales-tab-menu, .subtab.has-menu')) closeSalesMenu();
  }
  function onMenuKey(e) {
    const items = [...document.querySelectorAll('#sales-tab-menu .tab-menu-item')];
    if (e.key === 'Escape') {
      const opener = document.querySelector('.subtab.has-menu[aria-expanded="true"]');
      closeSalesMenu();
      if (opener) opener.focus();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      items[(items.indexOf(document.activeElement) + step + items.length) % items.length].focus();
    }
  }
  window.App.closeMenus = closeSalesMenu; // the menu must not stay open over the next page

  function openSalesMenu(btn, group, active) {
    const App = window.App;
    const wasOpen = btn.getAttribute('aria-expanded') === 'true';
    closeSalesMenu();
    if (wasOpen) return;
    const menu = document.createElement('div');
    menu.id = 'sales-tab-menu';
    menu.className = 'tab-menu';
    menu.setAttribute('role', 'menu');
    menu.innerHTML = group.items.map((id) => `
      <button type="button" role="menuitem" class="tab-menu-item ${id === active ? 'active' : ''}" data-go="${id}">${App.esc(tabById(id).label)}</button>`).join('');
    document.body.appendChild(menu);
    const r = btn.getBoundingClientRect();
    menu.style.top = `${r.bottom + 4}px`;
    menu.style.left = `${Math.min(r.left, window.innerWidth - menu.offsetWidth - 8)}px`;
    btn.setAttribute('aria-expanded', 'true');
    menu.querySelectorAll('[data-go]').forEach((item) => item.addEventListener('click', () => {
      closeSalesMenu();
      App.navigate('sales', { tab: item.dataset.go });
    }));
    menu.querySelector('.tab-menu-item').focus();
    document.addEventListener('pointerdown', onMenuOutside, true);
    document.addEventListener('keydown', onMenuKey, true);
    window.addEventListener('resize', closeSalesMenu);
  }

  window.App.views['sales'] = async function (container, params = {}) {
    const App = window.App;
    closeSalesMenu();
    const tab = TAB_IDS.includes(params.tab) ? params.tab : 'orders';
    const ctx = window.DB.getSalesContext();

    if (FORM_MODES[params.mode]) return renderDocForm(container, FORM_MODES[params.mode], ctx, params);

    const current = tabById(tab);
    const group = BAR.find((b) => b.items && b.items.includes(tab));

    container.innerHTML = `
      <div class="page-header">
        <div>
          <h2>Sales</h2>
          <p class="page-subtitle">Quote, take orders, bill subscriptions, invoice with GST and collect payments.</p>
        </div>
        <div class="header-controls">
          <button type="button" class="btn btn-primary btn-sm" id="sales-new">${App.esc(current.newLabel)}</button>
        </div>
      </div>
      ${salesBarHtml(tab)}
      ${group && group.items[0] !== tab ? `<h3 class="sales-view-title">${App.esc(current.label)}</h3>` : ''}
      <div id="sales-tab-body"></div>
    `;

    container.querySelectorAll('[data-subtab]').forEach((btn) => {
      btn.addEventListener('click', () => App.navigate('sales', { tab: btn.dataset.subtab }));
    });
    container.querySelectorAll('[data-menu]').forEach((btn) => {
      btn.addEventListener('click', () => openSalesMenu(btn, BAR.find((b) => b.id === btn.dataset.menu), tab));
    });
    document.getElementById('sales-new').addEventListener('click', () => {
      if (current.mode) return App.navigate('sales', { tab, mode: current.mode });
      if (tab === 'customers') return openCustomerModal(() => App.refreshCurrent());
      if (tab === 'subscriptions') return openSubscriptionModal(ctx);
      if (tab === 'payments') return openReceivePaymentModal(ctx);
      if (tab === 'returns') return openSalesReturnModal(ctx);
      if (tab === 'credits') return openCreditNoteModal(ctx);
      return null;
    });

    const body = document.getElementById('sales-tab-body');
    const renderers = {
      customers: () => renderCustomers(body, ctx, params),
      quotes: () => renderQuotes(body, ctx, params),
      subscriptions: () => renderSubscriptions(body, ctx, params),
      orders: () => renderOrders(body, ctx, params),
      challans: () => renderChallans(body, ctx, params),
      invoices: () => renderInvoices(body, ctx, params),
      payments: () => renderPayments(body, ctx),
      returns: () => renderReturns(body, ctx),
      credits: () => renderCredits(body, ctx, params)
    };
    renderers[tab]();
  };

  function statusBadge(status) {
    const map = {
      Draft: 'badge-neutral', Sent: 'badge-primary', Accepted: 'badge-success', Declined: 'badge-neutral', Expired: 'badge-warning',
      Converted: 'badge-success', Dispatched: 'badge-primary', Delivered: 'badge-warning', Invoiced: 'badge-success', Cancelled: 'badge-neutral',
      Open: 'badge-primary', Closed: 'badge-neutral', Active: 'badge-success', Paused: 'badge-warning'
    };
    return `<span class="badge ${map[status] || 'badge-neutral'}">${window.App.esc(status)}</span>`;
  }

  function chips(filterKey, options, active, tab) {
    return `<div class="chip-group" role="group" aria-label="Filter">${options
      .map(([id, label]) => `<button type="button" class="chip ${active === id ? 'active' : ''}" data-chip="${id}" data-chip-tab="${tab}">${label}</button>`)
      .join('')}</div>`;
  }

  function bindChips(container) {
    container.querySelectorAll('[data-chip]').forEach((b) => b.addEventListener('click', () => {
      window.App.navigate('sales', { tab: b.dataset.chipTab, filter: b.dataset.chip });
    }));
  }

  const itemsSummary = (items) => items
    .map((it) => `<div>${window.App.esc(it.grade)} · ${window.App.formatMt(it.qty)} MT${it.rate != null ? ` @ ${window.App.formatINR(it.rate)}` : ''}</div>`)
    .join('');

  function act(fn, okMsg) {
    const App = window.App;
    try {
      const result = fn();
      if (okMsg) App.toast(typeof okMsg === 'function' ? okMsg(result) : okMsg, 'success');
      App.refreshCurrent();
      return result;
    } catch (err) {
      App.toast(err.message, 'error');
      return null;
    }
  }

  // ---------------------------------------------------------------- Quotes

  function renderQuotes(container, ctx, params) {
    const App = window.App;
    const filter = params.filter || 'all';
    const visible = ctx.quotes.filter((q) => filter === 'all' || q.display_status === filter);
    const open = ctx.quotes.filter((q) => ['Draft', 'Sent'].includes(q.display_status));
    const accepted = ctx.quotes.filter((q) => q.status === 'Accepted');
    const decided = ctx.quotes.filter((q) => ['Accepted', 'Converted', 'Declined'].includes(q.status));
    const won = decided.filter((q) => q.status !== 'Declined');
    const expiring = open.filter((q) => q.expiry_date && q.expiry_date <= App.addDaysISO(ctx.today, 7));

    container.innerHTML = `
      <div class="grid-4">
        <div class="card"><div class="kpi-label">Open quotes</div><div class="kpi-value">${open.length}</div>
          <div class="kpi-meta">${App.formatLakhs(open.reduce((s, q) => s + q.total, 0))} incl. GST</div></div>
        <div class="card"><div class="kpi-label">Accepted, not converted</div><div class="kpi-value">${accepted.length}</div>
          <div class="kpi-meta">${accepted.length ? 'Convert to an order or invoice' : 'Nothing waiting'}</div></div>
        <div class="card"><div class="kpi-label">Win rate</div><div class="kpi-value">${decided.length ? Math.round((won.length / decided.length) * 100) : 0}%</div>
          <div class="kpi-meta">${won.length} of ${decided.length} decided quotes</div></div>
        <div class="card"><div class="kpi-label">Expiring in 7 days</div><div class="kpi-value ${expiring.length ? 'text-danger' : ''}">${expiring.length}</div>
          <div class="kpi-meta">follow up with the customer</div></div>
      </div>
      <div class="card">
        <div class="list-toolbar">${chips('filter', [['all', 'All'], ['Draft', 'Draft'], ['Sent', 'Sent'], ['Accepted', 'Accepted'], ['Converted', 'Converted'], ['Declined', 'Declined'], ['Expired', 'Expired']], filter, 'quotes')}</div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Quote no.</th><th>Date</th><th>Customer</th><th>Items</th><th>Expiry</th><th class="num">Total</th><th>Status</th><th></th></tr></thead>
            <tbody>
              ${visible.length ? visible.map((q) => {
                const openForConvert = ['Draft', 'Sent', 'Accepted'].includes(q.status);
                return `
                  <tr>
                    <td><strong>${App.esc(q.quote_no)}</strong></td>
                    <td>${App.formatDate(q.quote_date)}</td>
                    <td>${App.esc(q.customer_name)}<div class="page-subtitle">${App.esc(q.customer_state)}</div></td>
                    <td>${itemsSummary(q.items)}</td>
                    <td class="${q.display_status === 'Expired' ? 'text-danger' : ''}">${App.formatDate(q.expiry_date)}</td>
                    <td class="num">${App.formatINR(q.total)}</td>
                    <td>${statusBadge(q.display_status)}${q.converted_to ? `<div class="page-subtitle">→ ${App.esc(q.converted_to)}</div>` : ''}</td>
                    <td class="row-actions">
                      ${q.status === 'Draft' ? `<button type="button" class="btn btn-outline btn-sm" data-q-status="Sent" data-q="${q.id}">Mark sent</button>` : ''}
                      ${['Draft', 'Sent'].includes(q.status) ? `<button type="button" class="btn btn-outline btn-sm" data-q-status="Accepted" data-q="${q.id}">Accepted</button>` : ''}
                      ${openForConvert ? `<button type="button" class="btn btn-primary btn-sm" data-q-so="${q.id}">Convert to sales order</button>` : ''}
                      ${openForConvert ? `<button type="button" class="btn btn-outline btn-sm" data-q-inv="${q.id}">Convert to invoice</button>` : ''}
                      ${['Draft', 'Sent'].includes(q.status) ? `<button type="button" class="btn btn-ghost btn-sm" data-q-edit="${q.id}">Edit</button>` : ''}
                      ${['Draft', 'Sent'].includes(q.status) ? `<button type="button" class="btn btn-ghost btn-sm" data-q-status="Declined" data-q="${q.id}">Declined</button>` : ''}
                    </td>
                  </tr>`;
              }).join('') : '<tr><td colspan="8" class="empty-cell">No quotes match this filter.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>`;

    bindChips(container);
    container.querySelectorAll('[data-q-status]').forEach((b) => b.addEventListener('click', () => {
      const q = ctx.quotes.find((x) => x.id === Number(b.dataset.q));
      act(() => window.DB.setQuoteStatus(q.id, b.dataset.qStatus), `${q.quote_no} marked ${b.dataset.qStatus.toLowerCase()}.`);
    }));
    container.querySelectorAll('[data-q-so]').forEach((b) => b.addEventListener('click', () => {
      const q = ctx.quotes.find((x) => x.id === Number(b.dataset.qSo));
      act(() => window.DB.convertQuoteToOrder(q.id, (App.getUser() || {}).name), (r) => `${q.quote_no} converted to ${r.soNo}.`);
    }));
    container.querySelectorAll('[data-q-inv]').forEach((b) => b.addEventListener('click', () => {
      App.navigate('sales', { tab: 'invoices', mode: 'new-invoice', quoteId: Number(b.dataset.qInv) });
    }));
    container.querySelectorAll('[data-q-edit]').forEach((b) => b.addEventListener('click', () => {
      App.navigate('sales', { tab: 'quotes', mode: 'edit-quote', quoteId: Number(b.dataset.qEdit) });
    }));
  }

  // ---------------------------------------------------------------- Subscriptions

  const PER_MONTH = { Weekly: 52 / 12, Monthly: 1, Quarterly: 1 / 3 };

  function renderSubscriptions(container, ctx, params) {
    const App = window.App;
    const filter = params.filter || 'all';
    const subs = ctx.subscriptions;
    const visible = subs.filter((x) => filter === 'all' || x.status === filter);
    const active = subs.filter((x) => x.status === 'Active');
    const due = active.filter((x) => x.next_date <= ctx.today);
    const week = active.filter((x) => x.next_date <= App.addDaysISO(ctx.today, 7));
    const mrr = active.reduce((sum, x) => sum + x.amount * PER_MONTH[x.frequency], 0);
    const mtPerMonth = active.reduce((sum, x) => sum + x.qty * PER_MONTH[x.frequency], 0);

    container.innerHTML = `
      <div class="grid-4">
        <div class="card"><div class="kpi-label">Active subscriptions</div><div class="kpi-value">${active.length}</div>
          <div class="kpi-meta">${subs.length - active.length} paused, cancelled or ended</div></div>
        <div class="card"><div class="kpi-label">Billing per month</div><div class="kpi-value">${App.formatLakhs(mrr)}</div>
          <div class="kpi-meta">incl. GST, active only</div></div>
        <div class="card"><div class="kpi-label">Committed volume</div><div class="kpi-value">${App.formatNum(mtPerMonth, 1)} MT</div>
          <div class="kpi-meta">per month</div></div>
        <div class="card"><div class="kpi-label">Due to bill</div><div class="kpi-value ${due.length ? 'text-danger' : ''}">${due.length}</div>
          <div class="kpi-meta">${week.length} due in the next 7 days</div></div>
      </div>
      <div class="card">
        <div class="list-toolbar">${chips('filter', [['all', 'All'], ['Active', 'Active'], ['Paused', 'Paused'], ['Expired', 'Ended'], ['Cancelled', 'Cancelled']], filter, 'subscriptions')}</div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Subscription no.</th><th>Customer</th><th>Product</th><th>Bills every</th><th>Next bill</th><th class="num">Per bill</th><th class="num">Invoices</th><th>Status</th><th></th></tr></thead>
            <tbody>
              ${visible.length ? visible.map((x) => {
                const late = x.status === 'Active' && x.next_date <= ctx.today;
                return `
                  <tr>
                    <td><strong>${App.esc(x.sub_no)}</strong>${x.notes ? `<div class="page-subtitle">${App.esc(x.notes)}</div>` : ''}</td>
                    <td>${App.esc(x.customer_name)}<div class="page-subtitle">${App.esc(x.customer_state)}</div></td>
                    <td>${App.esc(x.grade)} · ${App.formatNum(x.qty, 2)} MT<div class="page-subtitle">@ ${App.formatINR(x.rate)}</div></td>
                    <td>${App.esc({ Weekly: 'Week', Monthly: 'Month', Quarterly: 'Quarter' }[x.frequency])}<div class="page-subtitle">since ${App.formatDate(x.start_date)}</div></td>
                    <td class="${late ? 'text-danger' : ''}">${['Active', 'Paused'].includes(x.status) ? App.formatDate(x.next_date) : '—'}${x.end_date ? `<div class="page-subtitle">ends ${App.formatDate(x.end_date)}</div>` : ''}</td>
                    <td class="num">${App.formatINR(x.amount)}</td>
                    <td class="num">${x.invoice_count}${x.last_invoice ? `<div class="page-subtitle">${App.esc(x.last_invoice.invoice_no)}</div>` : ''}</td>
                    <td>${statusBadge(x.status === 'Expired' ? 'Ended' : x.status)}</td>
                    <td class="row-actions">
                      ${x.status === 'Active' ? `<button type="button" class="btn ${late ? 'btn-primary' : 'btn-outline'} btn-sm" data-sub-bill="${x.id}">Create invoice</button>` : ''}
                      ${x.status === 'Active' ? `<button type="button" class="btn btn-ghost btn-sm" data-sub-status="Paused" data-sub="${x.id}">Pause</button>` : ''}
                      ${x.status === 'Paused' ? `<button type="button" class="btn btn-outline btn-sm" data-sub-status="Active" data-sub="${x.id}">Resume</button>` : ''}
                      ${['Active', 'Paused'].includes(x.status) ? `<button type="button" class="btn btn-ghost btn-sm" data-sub-status="Cancelled" data-sub="${x.id}">Cancel</button>` : ''}
                    </td>
                  </tr>`;
              }).join('') : '<tr><td colspan="9" class="empty-cell">No subscriptions match this filter.</td></tr>'}
            </tbody>
          </table>
        </div>
        <p class="page-subtitle" style="margin-top:10px;">Create invoice raises the next bill as a draft invoice and moves the next bill date on. Stock leaves the tank when you issue that invoice.</p>
      </div>`;

    bindChips(container);
    container.querySelectorAll('[data-sub-bill]').forEach((b) => b.addEventListener('click', () => {
      act(() => window.DB.generateSubscriptionInvoice(Number(b.dataset.subBill)), (r) => `Draft invoice ${r.invoiceNo} created. Issue it from Invoices when the tanker is loaded.`);
    }));
    container.querySelectorAll('[data-sub-status]').forEach((b) => b.addEventListener('click', () => {
      const x = subs.find((y) => y.id === Number(b.dataset.sub));
      const status = b.dataset.subStatus;
      const run = () => act(() => window.DB.setSubscriptionStatus(x.id, status), `${x.sub_no} ${{ Paused: 'paused', Active: 'resumed', Cancelled: 'cancelled' }[status]}.`);
      if (status !== 'Cancelled') return run();
      const modal = App.openModal(`Cancel ${x.sub_no}?`, `
        <p>No more invoices will be raised for ${App.esc(x.customer_name)}. Invoices already raised are kept.</p>
        <div class="modal-actions">
          <button type="button" class="btn btn-outline" id="sub-keep">Keep subscription</button>
          <button type="button" class="btn btn-danger" id="sub-cancel">Cancel subscription</button>
        </div>`);
      modal.querySelector('#sub-keep').addEventListener('click', App.closeModal);
      modal.querySelector('#sub-cancel').addEventListener('click', () => { App.closeModal(); run(); });
      return null;
    }));
  }

  function openSubscriptionModal(ctx) {
    const App = window.App;
    const modal = App.openModal('New subscription', `
      <form id="sub-form">
        <div class="form-grid-2">
          <div class="form-group"><label for="s-cust">Customer</label>
            <select id="s-cust"><option value="">Select customer</option>${ctx.customers.map((c) => `<option value="${c.id}">${App.esc(c.name)}</option>`).join('')}</select></div>
          <div class="form-group"><label for="s-prod">Product</label>
            <select id="s-prod">${ctx.products.map((p) => `<option value="${p.id}" data-rate="${p.rate || ''}">${App.esc(p.grade)} · ${App.esc(p.name)}</option>`).join('')}</select></div>
          <div class="form-group"><label for="s-qty">Quantity per bill</label>
            <div class="input-suffix"><input type="number" id="s-qty" min="0" step="0.5" value="10" /><span>MT</span></div></div>
          <div class="form-group"><label for="s-rate">Rate</label>
            <div class="input-suffix"><input type="number" id="s-rate" min="0" step="100" /><span>₹ / MT</span></div></div>
          <div class="form-group"><label for="s-freq">Bill every</label>
            <select id="s-freq"><option value="Weekly">Week</option><option value="Monthly" selected>Month</option><option value="Quarterly">Quarter</option></select></div>
          <div class="form-group"><label for="s-start">First bill on</label><input type="date" id="s-start" value="${ctx.today}" /></div>
          <div class="form-group"><label for="s-end">Ends on (optional)</label><input type="date" id="s-end" /></div>
          <div class="form-group"><label for="s-notes">Notes</label><input type="text" id="s-notes" maxlength="120" placeholder="Contract reference" /></div>
        </div>
        <div id="s-error" class="form-error hidden" style="margin-top:12px;"></div>
        <div class="modal-actions">
          <button type="button" class="btn btn-outline" id="s-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary">Save subscription</button>
        </div>
      </form>`);
    const prod = modal.querySelector('#s-prod');
    const rate = modal.querySelector('#s-rate');
    const fillRate = () => { rate.value = prod.selectedOptions[0].dataset.rate || ''; };
    prod.addEventListener('change', fillRate);
    fillRate();
    modal.querySelector('#s-cancel').addEventListener('click', App.closeModal);
    modal.querySelector('#sub-form').addEventListener('submit', (e) => {
      e.preventDefault();
      try {
        const r = window.DB.saveSubscription({
          customerId: modal.querySelector('#s-cust').value,
          productId: prod.value,
          qty: modal.querySelector('#s-qty').value,
          rate: rate.value,
          frequency: modal.querySelector('#s-freq').value,
          startDate: modal.querySelector('#s-start').value,
          endDate: modal.querySelector('#s-end').value,
          notes: modal.querySelector('#s-notes').value.trim()
        });
        App.closeModal();
        App.toast(`${r.subNo} saved.`, 'success');
        App.refreshCurrent();
      } catch (err) {
        const box = modal.querySelector('#s-error');
        box.textContent = err.message;
        box.classList.remove('hidden');
      }
    });
  }

  // ---------------------------------------------------------------- Delivery challans

  function renderChallans(container, ctx, params) {
    const App = window.App;
    const filter = params.filter || 'all';
    const visible = ctx.challans.filter((d) => filter === 'all' || d.status === filter);
    const toInvoice = ctx.challans.filter((d) => ['Dispatched', 'Delivered'].includes(d.status));
    const qty = (list) => list.reduce((s, d) => s + d.items.reduce((a, it) => a + it.qty, 0), 0);

    container.innerHTML = `
      <div class="grid-4">
        <div class="card"><div class="kpi-label">Dispatched, not invoiced</div><div class="kpi-value">${toInvoice.length}</div>
          <div class="kpi-meta">${App.formatNum(qty(toInvoice), 1)} MT · ${App.formatLakhs(toInvoice.reduce((s, d) => s + d.total, 0))} before tax</div></div>
        <div class="card"><div class="kpi-label">In transit</div><div class="kpi-value">${ctx.challans.filter((d) => d.status === 'Dispatched').length}</div>
          <div class="kpi-meta">not yet confirmed delivered</div></div>
        <div class="card"><div class="kpi-label">Dispatched today</div><div class="kpi-value">${App.formatNum(ctx.summary.dispatchedTodayMt, 1)} MT</div>
          <div class="kpi-meta">${ctx.summary.dispatchedTodayTrucks} loads, with or without a challan</div></div>
        <div class="card"><div class="kpi-label">Draft challans</div><div class="kpi-value">${ctx.challans.filter((d) => d.status === 'Draft').length}</div>
          <div class="kpi-meta">waiting for loading</div></div>
      </div>
      <div class="card">
        <div class="list-toolbar">${chips('filter', [['all', 'All'], ['Draft', 'Draft'], ['Dispatched', 'Dispatched'], ['Delivered', 'Delivered'], ['Invoiced', 'Invoiced'], ['Cancelled', 'Cancelled']], filter, 'challans')}</div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Challan no.</th><th>Date</th><th>Customer</th><th>Sales order</th><th>Vehicle · driver</th><th>Items</th><th class="num">Value</th><th>Status</th><th></th></tr></thead>
            <tbody>
              ${visible.length ? visible.map((d) => `
                <tr>
                  <td><strong>${App.esc(d.dc_no)}</strong></td>
                  <td>${App.formatDate(d.dc_date)}</td>
                  <td>${App.esc(d.customer_name)}</td>
                  <td>${App.esc(d.so_no || '—')}</td>
                  <td>${App.esc(d.vehicle_no || '—')}${d.driver ? `<div class="page-subtitle">${App.esc(d.driver)}</div>` : ''}</td>
                  <td>${itemsSummary(d.items.map((it) => ({ ...it, rate: null })))}</td>
                  <td class="num">${App.formatINR(d.total)}</td>
                  <td>${statusBadge(d.status)}${d.invoice_no ? `<div class="page-subtitle">→ ${App.esc(d.invoice_no)}</div>` : ''}</td>
                  <td class="row-actions">
                    ${d.status === 'Draft' ? `<button type="button" class="btn btn-primary btn-sm" data-dc-status="Dispatched" data-dc="${d.id}">Dispatch</button>` : ''}
                    ${d.status === 'Dispatched' ? `<button type="button" class="btn btn-outline btn-sm" data-dc-status="Delivered" data-dc="${d.id}">Mark delivered</button>` : ''}
                    ${['Dispatched', 'Delivered'].includes(d.status) ? `<button type="button" class="btn btn-primary btn-sm" data-dc-inv="${d.id}">Convert to invoice</button>` : ''}
                    ${d.status === 'Draft' ? `<button type="button" class="btn btn-ghost btn-sm" data-dc-status="Cancelled" data-dc="${d.id}">Cancel</button>` : ''}
                  </td>
                </tr>`).join('') : '<tr><td colspan="9" class="empty-cell">No delivery challans match this filter.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>`;

    bindChips(container);
    container.querySelectorAll('[data-dc-status]').forEach((b) => b.addEventListener('click', () => {
      const d = ctx.challans.find((x) => x.id === Number(b.dataset.dc));
      const verb = { Dispatched: 'dispatched (stock deducted)', Delivered: 'marked delivered', Cancelled: 'cancelled' }[b.dataset.dcStatus];
      if (b.dataset.dcStatus === 'Dispatched' && !d.vehicle_no) return openVehicleModal(d);
      act(() => window.DB.setChallanStatus(d.id, b.dataset.dcStatus), `${d.dc_no} ${verb}.`);
    }));
    container.querySelectorAll('[data-dc-inv]').forEach((b) => b.addEventListener('click', () => {
      App.navigate('sales', { tab: 'invoices', mode: 'new-invoice', dcId: Number(b.dataset.dcInv) });
    }));
  }

  // A draft can be saved before the tanker is known, so ask for it when the goods leave.
  function openVehicleModal(d) {
    const App = window.App;
    const modal = App.openModal(`Dispatch ${d.dc_no}`, `
      <form id="veh-form">
        <div class="form-group"><label for="veh-no">Vehicle / tanker no.</label><input type="text" id="veh-no" placeholder="MH-12-TR-0000" /></div>
        <p class="page-subtitle" style="margin-top:8px;">Dispatching takes the goods out of the storage tank.</p>
        <div class="modal-actions">
          <button type="button" class="btn btn-outline" id="veh-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary">Dispatch</button>
        </div>
      </form>`);
    modal.querySelector('#veh-cancel').addEventListener('click', App.closeModal);
    modal.querySelector('#veh-form').addEventListener('submit', (e) => {
      e.preventDefault();
      try {
        window.DB.setChallanStatus(d.id, 'Dispatched', { vehicleNo: modal.querySelector('#veh-no').value });
        App.closeModal();
        App.toast(`${d.dc_no} dispatched (stock deducted).`, 'success');
        App.refreshCurrent();
      } catch (err) {
        App.toast(err.message, 'error');
      }
    });
    modal.querySelector('#veh-no').focus();
  }

  // ---------------------------------------------------------------- Payments received

  function renderPayments(container, ctx) {
    const App = window.App;
    const monthStart = ctx.today.slice(0, 8) + '01';
    const month = ctx.payments.filter((p) => p.payment_date >= monthStart);
    const cash = month.filter((p) => p.mode !== 'Credit note');
    const byMode = {};
    cash.forEach((p) => { byMode[p.mode] = (byMode[p.mode] || 0) + p.amount; });
    const topMode = Object.entries(byMode).sort((a, b) => b[1] - a[1])[0];

    container.innerHTML = `
      <div class="grid-4">
        <div class="card"><div class="kpi-label">Received this month</div><div class="kpi-value">${App.formatLakhs(cash.reduce((s, p) => s + p.amount, 0))}</div>
          <div class="kpi-meta">${cash.length} payments</div></div>
        <div class="card"><div class="kpi-label">Credits applied this month</div><div class="kpi-value">${App.formatLakhs(month.filter((p) => p.mode === 'Credit note').reduce((s, p) => s + p.amount, 0))}</div>
          <div class="kpi-meta">from credit notes</div></div>
        <div class="card"><div class="kpi-label">Most used mode</div><div class="kpi-value">${topMode ? App.esc(topMode[0]) : '—'}</div>
          <div class="kpi-meta">${topMode ? App.formatLakhs(topMode[1]) + ' this month' : 'No payments this month'}</div></div>
        <div class="card"><div class="kpi-label">Still to collect</div><div class="kpi-value">${App.formatLakhs(ctx.invoices.filter((i) => ['Unpaid', 'Partially paid'].includes(i.status)).reduce((s, i) => s + i.balance, 0))}</div>
          <div class="kpi-meta">across open invoices</div></div>
      </div>
      <div class="card">
        <div class="table-wrap">
          <table>
            <thead><tr><th>Payment #</th><th>Date</th><th>Customer</th><th>Invoice</th><th>Mode</th><th>Reference</th><th class="num">Amount</th></tr></thead>
            <tbody>
              ${ctx.payments.length ? ctx.payments.map((p) => `
                <tr class="clickable-row" data-pay-inv="${p.invoice_id}">
                  <td><strong>PMT-${String(p.id).padStart(5, '0')}</strong></td>
                  <td>${App.formatDate(p.payment_date)}</td>
                  <td>${App.esc(p.customer_name)}</td>
                  <td>${App.esc(p.invoice_no)}</td>
                  <td>${p.mode === 'Credit note' ? '<span class="badge badge-neutral">Credit applied</span>' : App.esc(p.mode)}</td>
                  <td>${App.esc(p.reference || '—')}</td>
                  <td class="num"><strong>${App.formatINR(p.amount)}</strong></td>
                </tr>`).join('') : '<tr><td colspan="7" class="empty-cell">No payments recorded yet.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>`;
    container.querySelectorAll('[data-pay-inv]').forEach((tr) => tr.addEventListener('click', () => openInvoiceModal(Number(tr.dataset.payInv))));
  }

  function openReceivePaymentModal(ctx) {
    const App = window.App;
    const open = ctx.invoices.filter((i) => ['Unpaid', 'Partially paid'].includes(i.status));
    if (!open.length) {
      App.toast('There are no open invoices to collect against.');
      return;
    }
    const modal = App.openModal('Record payment received', `
      <form id="rp-form">
        <div class="form-group"><label for="rp-inv">Invoice</label>
          <select id="rp-inv">${open.map((i) => `<option value="${i.id}" data-bal="${i.balance}">${App.esc(i.invoice_no)} · ${App.esc(i.customer_name)} · ${App.formatMoney(i.balance)} due${i.display_status === 'Overdue' ? ' · overdue' : ''}</option>`).join('')}</select></div>
        <div class="form-grid-2" style="margin-top:12px;">
          <div class="form-group"><label for="rp-amt">Amount received (₹)</label><input type="number" id="rp-amt" min="0" step="0.01" value="${open[0].balance}" /></div>
          <div class="form-group"><label for="rp-date">Payment date</label><input type="date" id="rp-date" value="${ctx.today}" /></div>
          <div class="form-group"><label for="rp-mode">Payment mode</label>
            <select id="rp-mode">${['NEFT', 'RTGS', 'UPI', 'Cheque', 'Cash'].map((m) => `<option>${m}</option>`).join('')}</select></div>
          <div class="form-group"><label for="rp-ref">Reference / UTR no.</label><input type="text" id="rp-ref" placeholder="Optional" /></div>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn-outline" id="rp-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary">Save payment</button>
        </div>
      </form>`);
    const sel = modal.querySelector('#rp-inv');
    sel.addEventListener('change', () => { modal.querySelector('#rp-amt').value = sel.selectedOptions[0].dataset.bal; });
    modal.querySelector('#rp-cancel').addEventListener('click', App.closeModal);
    modal.querySelector('#rp-form').addEventListener('submit', (e) => {
      e.preventDefault();
      try {
        window.DB.recordPayment({
          invoiceId: Number(sel.value), amount: parseFloat(modal.querySelector('#rp-amt').value) || 0,
          date: modal.querySelector('#rp-date').value, mode: modal.querySelector('#rp-mode').value,
          reference: modal.querySelector('#rp-ref').value.trim()
        });
        App.closeModal();
        App.toast('Payment recorded.', 'success');
        App.refreshCurrent();
      } catch (err) {
        App.toast(err.message, 'error');
      }
    });
  }

  // ---------------------------------------------------------------- Sales returns

  function renderReturns(container, ctx) {
    const App = window.App;
    const monthStart = ctx.today.slice(0, 8) + '01';
    const month = ctx.returns.filter((r) => r.return_date >= monthStart);
    const qty = (list) => list.reduce((s, r) => s + r.items.reduce((a, it) => a + it.qty, 0), 0);
    container.innerHTML = `
      <div class="grid-4">
        <div class="card"><div class="kpi-label">Returns this month</div><div class="kpi-value">${month.length}</div>
          <div class="kpi-meta">${App.formatNum(qty(month), 2)} MT returned</div></div>
        <div class="card"><div class="kpi-label">Credit issued for returns</div><div class="kpi-value">${App.formatLakhs(ctx.returns.reduce((s, r) => s + (r.credit_total || 0), 0))}</div>
          <div class="kpi-meta">all time, incl. GST</div></div>
        <div class="card"><div class="kpi-label">Taken back into stock</div><div class="kpi-value">${App.formatNum(qty(ctx.returns.filter((r) => r.restocked)), 2)} MT</div>
          <div class="kpi-meta">rest written off at site</div></div>
        <div class="card"><div class="kpi-label">Return rate</div><div class="kpi-value">${(() => {
          const sold = ctx.invoices.filter((i) => i.status !== 'Draft').reduce((s, i) => s + i.qty_mt, 0);
          return sold ? App.formatNum((qty(ctx.returns) / sold) * 100, 1) : '0.0';
        })()}%</div><div class="kpi-meta">of invoiced quantity</div></div>
      </div>
      <div class="card">
        <div class="table-wrap">
          <table>
            <thead><tr><th>Return no.</th><th>Date</th><th>Customer</th><th>Invoice</th><th>Items returned</th><th>Reason</th><th>Stock</th><th>Credit note</th><th class="num">Credit</th></tr></thead>
            <tbody>
              ${ctx.returns.length ? ctx.returns.map((r) => `
                <tr>
                  <td><strong>${App.esc(r.sr_no)}</strong></td>
                  <td>${App.formatDate(r.return_date)}</td>
                  <td>${App.esc(r.customer_name)}</td>
                  <td>${App.esc(r.invoice_no)}</td>
                  <td>${itemsSummary(r.items.map((it) => ({ ...it, rate: null })))}</td>
                  <td>${App.esc(r.reason || '—')}</td>
                  <td>${r.restocked ? '<span class="badge badge-success">Restocked</span>' : '<span class="badge badge-neutral">Not restocked</span>'}</td>
                  <td>${App.esc(r.cn_no || '—')}</td>
                  <td class="num">${App.formatINR(r.credit_total || 0)}</td>
                </tr>`).join('') : '<tr><td colspan="9" class="empty-cell">No sales returns.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>`;
  }

  function openSalesReturnModal(ctx, presetInvoiceId) {
    const App = window.App;
    const issued = ctx.invoices.filter((i) => i.status !== 'Draft');
    if (!issued.length) {
      App.toast('There are no issued invoices to return goods against.');
      return;
    }
    const modal = App.openModal('New sales return', `
      <form id="sr-form">
        <div class="form-grid-2">
          <div class="form-group"><label for="sr-inv">Against invoice</label>
            <select id="sr-inv">${issued.map((i) => `<option value="${i.id}" ${i.id === presetInvoiceId ? 'selected' : ''}>${App.esc(i.invoice_no)} · ${App.esc(i.customer_name)}</option>`).join('')}</select></div>
          <div class="form-group"><label for="sr-date">Return date</label><input type="date" id="sr-date" value="${ctx.today}" /></div>
        </div>
        <div class="table-wrap" style="margin-top:14px;">
          <table class="edit-table">
            <thead><tr><th>Product</th><th class="num">Invoiced</th><th class="num">Already returned</th><th class="num" style="width:150px;">Return qty (MT)</th><th class="num">Credit (before GST)</th></tr></thead>
            <tbody id="sr-lines"></tbody>
          </table>
        </div>
        <div class="form-group" style="margin-top:12px;"><label for="sr-reason">Reason</label>
          <input type="text" id="sr-reason" maxlength="160" placeholder="e.g. breaking time out of spec, excess delivered" /></div>
        <label class="check-row"><input type="checkbox" id="sr-restock" /> Material received back at the plant: add it to the storage tank</label>
        <p class="page-subtitle">A credit note with GST is created automatically. Apply it to an open invoice or refund it from the Credit Notes tab.</p>
        <div id="sr-error" class="form-error hidden" style="margin-top:12px;"></div>
        <div class="modal-actions">
          <button type="button" class="btn btn-outline" id="sr-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary">Save return &amp; credit note</button>
        </div>
      </form>`, { wide: true });

    const sel = modal.querySelector('#sr-inv');
    let lines = [];
    function load() {
      const inv = window.DB.getInvoice(Number(sel.value));
      lines = inv.returnable;
      modal.querySelector('#sr-lines').innerHTML = lines.map((l, idx) => `
        <tr data-idx="${idx}">
          <td>${App.esc(l.description)}</td>
          <td class="num">${App.formatMt(l.invoiced)}</td>
          <td class="num">${App.formatMt(l.returned)}</td>
          <td class="num"><input type="number" class="sr-qty" min="0" max="${l.returnable}" step="0.001" value="" placeholder="max ${App.formatMt(l.returnable)}" ${l.returnable <= 0 ? 'disabled' : ''} /></td>
          <td class="num sr-amt">₹ 0</td>
        </tr>`).join('');
    }
    load();
    sel.addEventListener('change', load);
    modal.querySelector('#sr-lines').addEventListener('input', (e) => {
      const tr = e.target.closest('tr');
      const l = lines[Number(tr.dataset.idx)];
      tr.querySelector('.sr-amt').textContent = App.formatINR((parseFloat(e.target.value) || 0) * l.rate);
    });
    modal.querySelector('#sr-cancel').addEventListener('click', App.closeModal);
    modal.querySelector('#sr-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const items = [...modal.querySelectorAll('#sr-lines tr')].map((tr) => ({
        productId: lines[Number(tr.dataset.idx)].productId,
        qty: parseFloat(tr.querySelector('.sr-qty').value) || 0
      }));
      try {
        const r = window.DB.createSalesReturn({
          invoiceId: Number(sel.value), date: modal.querySelector('#sr-date').value, reason: modal.querySelector('#sr-reason').value.trim(),
          restock: modal.querySelector('#sr-restock').checked, items
        });
        App.closeModal();
        App.toast(`${r.srNo} saved. ${r.cnNo} issued for ${App.formatINR(r.creditTotal)}.`, 'success');
        App.navigate('sales', { tab: 'returns' });
      } catch (err) {
        const box = modal.querySelector('#sr-error');
        box.textContent = err.message;
        box.classList.remove('hidden');
      }
    });
  }

  // ---------------------------------------------------------------- Credit notes

  function renderCredits(container, ctx, params) {
    const App = window.App;
    const filter = params.filter || 'all';
    const visible = ctx.creditNotes.filter((n) => filter === 'all' || n.status === filter);
    const open = ctx.creditNotes.filter((n) => n.status === 'Open');
    container.innerHTML = `
      <div class="grid-4">
        <div class="card"><div class="kpi-label">Unused credit</div><div class="kpi-value">${App.formatLakhs(open.reduce((s, n) => s + n.balance, 0))}</div>
          <div class="kpi-meta">${open.length} open credit notes</div></div>
        <div class="card"><div class="kpi-label">Applied to invoices</div><div class="kpi-value">${App.formatLakhs(ctx.creditNotes.reduce((s, n) => s + n.applied_amount, 0))}</div>
          <div class="kpi-meta">all time</div></div>
        <div class="card"><div class="kpi-label">Refunded</div><div class="kpi-value">${App.formatLakhs(ctx.creditNotes.reduce((s, n) => s + n.refunded_amount, 0))}</div>
          <div class="kpi-meta">paid back to customers</div></div>
        <div class="card"><div class="kpi-label">From sales returns</div><div class="kpi-value">${ctx.creditNotes.filter((n) => n.sr_id).length}</div>
          <div class="kpi-meta">of ${ctx.creditNotes.length} credit notes</div></div>
      </div>
      <div class="card">
        <div class="list-toolbar">${chips('filter', [['all', 'All'], ['Open', 'Open'], ['Closed', 'Closed']], filter, 'credits')}</div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Credit note</th><th>Date</th><th>Customer</th><th>Reason</th><th>Ref. invoice</th><th class="num">Total</th><th class="num">Balance</th><th>Status</th><th></th></tr></thead>
            <tbody>
              ${visible.length ? visible.map((n) => `
                <tr>
                  <td><strong>${App.esc(n.cn_no)}</strong>${n.sr_no ? `<div class="page-subtitle">${App.esc(n.sr_no)}</div>` : ''}</td>
                  <td>${App.formatDate(n.cn_date)}</td>
                  <td>${App.esc(n.customer_name)}</td>
                  <td>${App.esc(n.reason || '—')}</td>
                  <td>${App.esc(n.invoice_no || '—')}</td>
                  <td class="num">${App.formatINR(n.total)}</td>
                  <td class="num">${App.formatINR(n.balance)}</td>
                  <td>${statusBadge(n.status)}</td>
                  <td class="row-actions">
                    ${n.status === 'Open' ? `<button type="button" class="btn btn-primary btn-sm" data-cn-apply="${n.id}">Apply to invoice</button>
                      <button type="button" class="btn btn-ghost btn-sm" data-cn-refund="${n.id}">Refund</button>` : ''}
                  </td>
                </tr>`).join('') : '<tr><td colspan="9" class="empty-cell">No credit notes match this filter.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>`;

    bindChips(container);
    container.querySelectorAll('[data-cn-apply]').forEach((b) => b.addEventListener('click', () => {
      openApplyCreditModal(ctx, ctx.creditNotes.find((n) => n.id === Number(b.dataset.cnApply)));
    }));
    container.querySelectorAll('[data-cn-refund]').forEach((b) => b.addEventListener('click', () => {
      openRefundModal(ctx.creditNotes.find((n) => n.id === Number(b.dataset.cnRefund)));
    }));
  }

  function openApplyCreditModal(ctx, cn) {
    const App = window.App;
    const open = ctx.invoices.filter((i) => i.customer_id === cn.customer_id && ['Unpaid', 'Partially paid'].includes(i.status));
    if (!open.length) {
      App.toast(`${cn.customer_name} has no open invoices. Refund the credit instead, or keep it for the next invoice.`);
      return;
    }
    const suggest = (inv) => Math.min(cn.balance, inv.balance);
    const modal = App.openModal(`Apply ${cn.cn_no}`, `
      <form id="ac-form">
        <p class="page-subtitle" style="margin-bottom:14px;">${App.esc(cn.customer_name)} · ${App.formatMoney(cn.balance)} credit available</p>
        <div class="form-grid-2">
          <div class="form-group"><label for="ac-inv">Invoice</label>
            <select id="ac-inv">${open.map((i) => `<option value="${i.id}" data-bal="${i.balance}">${App.esc(i.invoice_no)} · ${App.formatMoney(i.balance)} due</option>`).join('')}</select></div>
          <div class="form-group"><label for="ac-amt">Amount to apply (₹)</label><input type="number" id="ac-amt" min="0" step="0.01" value="${suggest(open[0])}" /></div>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn-outline" id="ac-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary">Apply credit</button>
        </div>
      </form>`);
    const sel = modal.querySelector('#ac-inv');
    sel.addEventListener('change', () => { modal.querySelector('#ac-amt').value = Math.min(cn.balance, Number(sel.selectedOptions[0].dataset.bal)); });
    modal.querySelector('#ac-cancel').addEventListener('click', App.closeModal);
    modal.querySelector('#ac-form').addEventListener('submit', (e) => {
      e.preventDefault();
      try {
        window.DB.applyCreditNote({ cnId: cn.id, invoiceId: Number(sel.value), amount: parseFloat(modal.querySelector('#ac-amt').value) || 0 });
        App.closeModal();
        App.toast(`Credit from ${cn.cn_no} applied.`, 'success');
        App.refreshCurrent();
      } catch (err) {
        App.toast(err.message, 'error');
      }
    });
  }

  function openRefundModal(cn) {
    const App = window.App;
    const modal = App.openModal(`Refund ${cn.cn_no}`, `
      <form id="rf-form">
        <p class="page-subtitle" style="margin-bottom:14px;">${App.esc(cn.customer_name)} · ${App.formatMoney(cn.balance)} credit available</p>
        <div class="form-group"><label for="rf-amt">Refund amount (₹)</label><input type="number" id="rf-amt" min="0" step="0.01" value="${cn.balance}" /></div>
        <div class="modal-actions">
          <button type="button" class="btn btn-outline" id="rf-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary">Record refund</button>
        </div>
      </form>`);
    modal.querySelector('#rf-cancel').addEventListener('click', App.closeModal);
    modal.querySelector('#rf-form').addEventListener('submit', (e) => {
      e.preventDefault();
      try {
        window.DB.refundCreditNote({ cnId: cn.id, amount: parseFloat(modal.querySelector('#rf-amt').value) || 0 });
        App.closeModal();
        App.toast(`Refund recorded against ${cn.cn_no}.`, 'success');
        App.refreshCurrent();
      } catch (err) {
        App.toast(err.message, 'error');
      }
    });
  }

  function openCreditNoteModal(ctx) {
    const App = window.App;
    const modal = App.openModal('New credit note', `
      <form id="cn-form">
        <div class="form-grid-2">
          <div class="form-group"><label for="cn-cust">Customer</label>
            <select id="cn-cust">${ctx.customers.map((c) => `<option value="${c.id}">${App.esc(c.name)}</option>`).join('')}</select></div>
          <div class="form-group"><label for="cn-inv">Reference invoice</label><select id="cn-inv"></select></div>
          <div class="form-group"><label for="cn-amt">Credit amount before GST (₹)</label><input type="number" id="cn-amt" min="0" step="0.01" /></div>
          <div class="form-group"><label for="cn-date">Date</label><input type="date" id="cn-date" value="${ctx.today}" /></div>
        </div>
        <div class="form-group" style="margin-top:12px;"><label for="cn-reason">Reason</label>
          <input type="text" id="cn-reason" maxlength="160" placeholder="e.g. rate difference agreed on PMB 70" /></div>
        <div class="doc-total-row"><span id="cn-tax">GST</span><strong id="cn-total">₹ 0</strong></div>
        <p class="page-subtitle">For goods coming back, use Sales Returns instead: it creates the credit note and can restock the tank.</p>
        <div id="cn-error" class="form-error hidden" style="margin-top:12px;"></div>
        <div class="modal-actions">
          <button type="button" class="btn btn-outline" id="cn-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary">Save credit note</button>
        </div>
      </form>`);
    const cust = modal.querySelector('#cn-cust');
    const inv = modal.querySelector('#cn-inv');
    const amt = modal.querySelector('#cn-amt');
    function sync() {
      const c = ctx.customers.find((x) => x.id === Number(cust.value));
      inv.innerHTML = '<option value="">None</option>' + ctx.invoices
        .filter((i) => i.customer_id === c.id && i.status !== 'Draft')
        .map((i) => `<option value="${i.id}">${App.esc(i.invoice_no)}</option>`).join('');
      const t = window.DB.computeTotals([{ qty: 1, rate: parseFloat(amt.value) || 0 }], c.state);
      modal.querySelector('#cn-tax').textContent = `${t.intra ? 'CGST + SGST' : 'IGST'} ${App.formatMoney(t.taxTotal)} · Total`;
      modal.querySelector('#cn-total').textContent = App.formatMoney(t.total);
    }
    sync();
    cust.addEventListener('change', sync);
    amt.addEventListener('input', () => {
      const keep = inv.value;
      sync();
      inv.value = keep;
    });
    modal.querySelector('#cn-cancel').addEventListener('click', App.closeModal);
    modal.querySelector('#cn-form').addEventListener('submit', (e) => {
      e.preventDefault();
      try {
        const r = window.DB.saveCreditNote({
          customerId: Number(cust.value), invoiceId: inv.value ? Number(inv.value) : null, amount: parseFloat(amt.value) || 0,
          date: modal.querySelector('#cn-date').value, reason: modal.querySelector('#cn-reason').value
        });
        App.closeModal();
        App.toast(`${r.cnNo} created.`, 'success');
        App.navigate('sales', { tab: 'credits' });
      } catch (err) {
        const box = modal.querySelector('#cn-error');
        box.textContent = err.message;
        box.classList.remove('hidden');
      }
    });
  }

  // ---------------------------------------------------------------- Sales orders list

  function renderOrders(container, ctx, params) {
    const App = window.App;
    const filter = params.filter || 'all';
    const visible = ctx.orders.filter((o) => filter === 'all' || o.status === filter);
    const confirmed = ctx.orders.filter((o) => ['Confirmed', 'Partially invoiced'].includes(o.status));
    const monthStart = ctx.today.slice(0, 8) + '01';
    const month = ctx.orders.filter((o) => o.order_date >= monthStart && o.status !== 'Cancelled');

    container.innerHTML = `
      <div class="grid-4">
        <div class="card"><div class="kpi-label">Confirmed, to invoice</div><div class="kpi-value">${confirmed.length}</div>
          <div class="kpi-meta">${App.formatLakhs(confirmed.reduce((s, o) => s + o.to_invoice, 0))} incl. GST still to bill</div></div>
        <div class="card"><div class="kpi-label">Qty to dispatch</div><div class="kpi-value">${App.formatNum(confirmed.reduce((s, o) => s + o.remaining.reduce((a, r) => a + r.remaining, 0), 0), 1)} MT</div>
          <div class="kpi-meta">across confirmed orders</div></div>
        <div class="card"><div class="kpi-label">Orders this month</div><div class="kpi-value">${month.length}</div>
          <div class="kpi-meta">${App.formatLakhs(month.reduce((s, o) => s + o.subtotal, 0))} before tax</div></div>
        <div class="card"><div class="kpi-label">Drafts</div><div class="kpi-value">${ctx.orders.filter((o) => o.status === 'Draft').length}</div>
          <div class="kpi-meta">waiting for confirmation</div></div>
      </div>
      <div class="card">
        <div class="list-toolbar">
          <div class="chip-group" role="group" aria-label="Filter sales orders">
            ${['all', 'Draft', 'Confirmed', 'Partially invoiced', 'Invoiced', 'Cancelled']
              .map((f) => `<button type="button" class="chip ${filter === f ? 'active' : ''}" data-so-filter="${f}">${f === 'all' ? 'All' : f}</button>`)
              .join('')}
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Order no.</th><th>Date</th><th>Customer</th><th>Items</th><th>Expected shipment</th><th class="num">Total</th><th>Status</th><th></th></tr></thead>
            <tbody>
              ${visible.length
                ? visible
                    .map((o) => `
                      <tr>
                        <td><strong>${App.esc(o.so_no)}</strong></td>
                        <td>${App.formatDate(o.order_date)}</td>
                        <td>${App.esc(o.customer_name)}<div class="page-subtitle">${App.esc(o.customer_state)}</div></td>
                        <td>${o.items.map((it) => {
                          const r = o.remaining.find((x) => x.productId === it.product_id);
                          const shipped = r && r.remaining < it.qty - 1e-9 && o.status !== 'Invoiced';
                          return `<div>${App.esc(it.grade)} · ${App.formatNum(it.qty, 2)} MT @ ${App.formatINR(it.rate)}${shipped ? ` <span class="page-subtitle">· ${App.formatNum(r.remaining, 2)} MT left</span>` : ''}</div>`;
                        }).join('')}</td>
                        <td>${App.formatDate(o.expected_date)}</td>
                        <td class="num">${App.formatINR(o.total)}</td>
                        <td>${orderBadge(o.status)}</td>
                        <td class="row-actions">
                          ${['Draft', 'Confirmed', 'Partially invoiced'].includes(o.status) && o.remaining.some((r) => r.remaining > 0) ? `<button type="button" class="btn btn-primary btn-sm" data-so-invoice="${o.id}">Convert to invoice</button>` : ''}
                          ${['Confirmed', 'Partially invoiced'].includes(o.status) && o.remaining.some((r) => r.remaining > 0) ? `<button type="button" class="btn btn-outline btn-sm" data-so-dc="${o.id}">Create challan</button>` : ''}
                          ${o.status === 'Draft' ? `<button type="button" class="btn btn-outline btn-sm" data-so-confirm="${o.id}">Confirm</button>` : ''}
                          ${['Draft', 'Confirmed'].includes(o.status) ? `<button type="button" class="btn btn-ghost btn-sm" data-so-edit="${o.id}">Edit</button>` : ''}
                          ${['Draft', 'Confirmed'].includes(o.status) && !o.remaining.some((r) => r.invoiced + r.onChallan > 0) ? `<button type="button" class="btn btn-ghost btn-sm" data-so-cancel="${o.id}">Cancel</button>` : ''}
                        </td>
                      </tr>`)
                    .join('')
                : '<tr><td colspan="8" class="empty-cell">No sales orders match this filter.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>`;

    container.querySelectorAll('[data-so-filter]').forEach((b) => b.addEventListener('click', () => App.navigate('sales', { tab: 'orders', filter: b.dataset.soFilter })));
    container.querySelectorAll('[data-so-invoice]').forEach((b) => b.addEventListener('click', () => App.navigate('sales', { tab: 'invoices', mode: 'new-invoice', soId: Number(b.dataset.soInvoice) })));
    container.querySelectorAll('[data-so-dc]').forEach((b) => b.addEventListener('click', () => App.navigate('sales', { tab: 'challans', mode: 'new-challan', soId: Number(b.dataset.soDc) })));
    container.querySelectorAll('[data-so-edit]').forEach((b) => b.addEventListener('click', () => App.navigate('sales', { tab: 'orders', mode: 'edit-order', soId: Number(b.dataset.soEdit) })));
    const setStatus = (id, status, msg) => {
      try {
        window.DB.setSalesOrderStatus(id, status);
        App.toast(msg, 'success');
        App.refreshCurrent();
      } catch (err) {
        App.toast(err.message, 'error');
      }
    };
    container.querySelectorAll('[data-so-confirm]').forEach((b) => b.addEventListener('click', () => {
      const o = ctx.orders.find((x) => x.id === Number(b.dataset.soConfirm));
      setStatus(o.id, 'Confirmed', `${o.so_no} confirmed.`);
    }));
    container.querySelectorAll('[data-so-cancel]').forEach((b) => b.addEventListener('click', () => {
      const o = ctx.orders.find((x) => x.id === Number(b.dataset.soCancel));
      const modal = App.openModal(`Cancel ${o.so_no}?`, `
        <p>The order for ${App.esc(o.customer_name)} (${App.formatINR(o.total)}) will be marked cancelled. No stock has moved yet.</p>
        <div class="modal-actions">
          <button type="button" class="btn btn-outline" id="so-c-no">Keep order</button>
          <button type="button" class="btn btn-danger" id="so-c-yes">Cancel order</button>
        </div>`);
      modal.querySelector('#so-c-no').addEventListener('click', App.closeModal);
      modal.querySelector('#so-c-yes').addEventListener('click', () => {
        App.closeModal();
        setStatus(o.id, 'Cancelled', `${o.so_no} cancelled.`);
      });
    }));
  }

  // ---------------------------------------------------------------- Invoices list

  function renderInvoices(container, ctx, params) {
    const App = window.App;
    const filter = params.filter || 'all';
    const visible = ctx.invoices.filter((i) => {
      if (filter === 'all') return true;
      if (filter === 'open') return ['Unpaid', 'Partially paid', 'Overdue'].includes(i.display_status);
      return i.display_status === filter;
    });
    const open = ctx.invoices.filter((i) => ['Unpaid', 'Partially paid'].includes(i.status));
    const overdue = open.filter((i) => i.display_status === 'Overdue');
    const dueSoon = open.filter((i) => i.display_status !== 'Overdue' && i.due_date <= App.addDaysISO(ctx.today, 7));
    const monthStart = ctx.today.slice(0, 8) + '01';

    container.innerHTML = `
      <div class="grid-4">
        <div class="card"><div class="kpi-label">Total receivables</div><div class="kpi-value">${App.formatLakhs(open.reduce((s, i) => s + i.balance, 0))}</div>
          <div class="kpi-meta">${open.length} open invoices</div></div>
        <div class="card"><div class="kpi-label">Overdue</div><div class="kpi-value ${overdue.length ? 'text-danger' : ''}">${App.formatLakhs(overdue.reduce((s, i) => s + i.balance, 0))}</div>
          <div class="kpi-meta">${overdue.length} past due date</div></div>
        <div class="card"><div class="kpi-label">Due in next 7 days</div><div class="kpi-value">${App.formatLakhs(dueSoon.reduce((s, i) => s + i.balance, 0))}</div>
          <div class="kpi-meta">${dueSoon.length} invoices</div></div>
        <div class="card"><div class="kpi-label">Invoiced this month</div><div class="kpi-value">${App.formatLakhs(ctx.invoices.filter((i) => i.status !== 'Draft' && i.invoice_date >= monthStart).reduce((s, i) => s + i.total, 0))}</div>
          <div class="kpi-meta">incl. GST</div></div>
      </div>
      <div class="card">
        <div class="list-toolbar">
          <div class="chip-group" role="group" aria-label="Filter invoices">
            ${[['all', 'All'], ['open', 'Open'], ['Overdue', 'Overdue'], ['Paid', 'Paid'], ['Draft', 'Draft']]
              .map(([id, label]) => `<button type="button" class="chip ${filter === id ? 'active' : ''}" data-inv-filter="${id}">${label}</button>`)
              .join('')}
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Invoice no.</th><th>Date</th><th>Customer</th><th class="num">Qty</th><th>Due date</th><th class="num">Total</th><th class="num">Balance due</th><th>Status</th><th></th></tr></thead>
            <tbody>
              ${visible.length
                ? visible
                    .map((i) => `
                      <tr class="clickable-row" data-inv-view="${i.id}">
                        <td><strong>${App.esc(i.invoice_no)}</strong>${i.so_no ? `<div class="page-subtitle">${App.esc(i.so_no)}</div>` : ''}</td>
                        <td>${App.formatDate(i.invoice_date)}</td>
                        <td>${App.esc(i.customer_name)}</td>
                        <td class="num">${App.formatNum(i.qty_mt, 2)} MT</td>
                        <td class="${i.display_status === 'Overdue' ? 'text-danger' : ''}">${App.formatDate(i.due_date)}</td>
                        <td class="num">${App.formatINR(i.total)}</td>
                        <td class="num">${i.status === 'Draft' ? '—' : App.formatINR(i.balance)}</td>
                        <td>${invoiceBadge(i.display_status)}</td>
                        <td class="row-actions">
                          ${i.status === 'Draft' ? `<button type="button" class="btn btn-primary btn-sm" data-inv-issue="${i.id}">Issue</button>` : ''}
                          ${['Unpaid', 'Partially paid'].includes(i.status) ? `<button type="button" class="btn btn-outline btn-sm" data-inv-pay="${i.id}">Record payment</button>` : ''}
                        </td>
                      </tr>`)
                    .join('')
                : '<tr><td colspan="9" class="empty-cell">No invoices match this filter.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>`;

    container.querySelectorAll('[data-inv-filter]').forEach((b) => b.addEventListener('click', () => App.navigate('sales', { tab: 'invoices', filter: b.dataset.invFilter })));
    container.querySelectorAll('[data-inv-view]').forEach((tr) => tr.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      openInvoiceModal(Number(tr.dataset.invView));
    }));
    container.querySelectorAll('[data-inv-pay]').forEach((b) => b.addEventListener('click', () => openPaymentModal(Number(b.dataset.invPay))));
    container.querySelectorAll('[data-inv-issue]').forEach((b) => b.addEventListener('click', () => issueDraft(Number(b.dataset.invIssue))));

    if (params.viewInvoiceId) {
      openInvoiceModal(Number(params.viewInvoiceId));
      delete params.viewInvoiceId; // once only: later refreshes of this list must not open it again
    }
  }

  function issueDraft(id) {
    const App = window.App;
    try {
      window.DB.issueInvoice(id);
      App.toast('Invoice issued and finished stock dispatched.', 'success');
      App.closeModal();
      App.refreshCurrent();
    } catch (err) {
      App.toast(err.message, 'error');
    }
  }

  function openInvoiceModal(id) {
    const App = window.App;
    const inv = window.DB.getInvoice(id);
    if (!inv) return;
    const intra = inv.igst === 0 && (inv.cgst > 0 || inv.customer_state === window.DB.COMPANY_STATE);

    const modal = App.openModal(`${inv.invoice_no}`, `
      <div class="invoice-toolbar">
        ${invoiceBadge(inv.display_status)}
        <div class="row-actions">
          ${inv.status === 'Draft' ? '<button type="button" class="btn btn-primary btn-sm" id="iv-issue">Issue invoice</button>' : ''}
          ${['Unpaid', 'Partially paid'].includes(inv.status) ? '<button type="button" class="btn btn-primary btn-sm" id="iv-pay">Record payment</button>' : ''}
          ${inv.status !== 'Draft' && inv.returnable.some((r) => r.returnable > 0) ? '<button type="button" class="btn btn-outline btn-sm" id="iv-return">Sales return</button>' : ''}
          <button type="button" class="btn btn-outline btn-sm" id="iv-print">Print / Save PDF</button>
        </div>
      </div>
      <div class="invoice-sheet print-area">
        ${inv.status === 'Draft' ? '<div class="draft-stamp">DRAFT</div>' : ''}
        <div class="inv-head">
          <div>
            <div class="brand-mark sm">PC</div>
            <h3>${App.esc(COMPANY.name)}</h3>
            <p>${App.esc(COMPANY.address)}<br />GSTIN: ${App.esc(COMPANY.gstin)}</p>
          </div>
          <div class="inv-title">
            <h2>TAX INVOICE</h2>
            <table class="inv-meta">
              <tr><td>Invoice no.</td><td><strong>${App.esc(inv.invoice_no)}</strong></td></tr>
              <tr><td>Invoice date</td><td>${App.formatDate(inv.invoice_date)}</td></tr>
              <tr><td>Due date</td><td>${App.formatDate(inv.due_date)}</td></tr>
              ${inv.so_no ? `<tr><td>Sales order</td><td>${App.esc(inv.so_no)}</td></tr>` : ''}
              ${inv.dc_no ? `<tr><td>Delivery challan</td><td>${App.esc(inv.dc_no)}</td></tr>` : ''}
              ${inv.vehicle_no ? `<tr><td>Vehicle no.</td><td>${App.esc(inv.vehicle_no)}</td></tr>` : ''}
            </table>
          </div>
        </div>
        <div class="inv-parties">
          <div>
            <div class="kpi-label">Bill to</div>
            <strong>${App.esc(inv.customer_name)}</strong>
            <p>${App.esc(inv.customer_city || '')}${inv.customer_city ? ', ' : ''}${App.esc(inv.customer_state)}<br />GSTIN: ${App.esc(inv.customer_gstin || 'Unregistered')}</p>
          </div>
          <div>
            <div class="kpi-label">Place of supply</div>
            <strong>${App.esc(inv.customer_state)}</strong>
            <p>${intra ? 'Intra-state supply: CGST + SGST' : 'Inter-state supply: IGST'}</p>
          </div>
        </div>
        <div class="table-wrap"><table class="inv-items">
          <thead><tr><th>#</th><th>Item &amp; description</th><th>HSN</th><th class="num">Qty</th><th class="num">Rate</th><th class="num">Amount</th></tr></thead>
          <tbody>
            ${inv.items.map((it, idx) => `
              <tr><td>${idx + 1}</td><td>${App.esc(it.description)}</td><td>${App.esc(it.hsn || '')}</td>
                <td class="num">${App.formatMt(it.qty)} MT</td><td class="num">${App.formatMoney(it.rate)}</td><td class="num">${App.formatMoney(it.amount)}</td></tr>`).join('')}
          </tbody>
        </table></div>
        <div class="inv-bottom">
          <div class="inv-words">
            <div class="kpi-label">Total in words</div>
            <p>${App.esc(amountInWords(inv.total))}</p>
            ${inv.notes ? `<div class="kpi-label">Notes</div><p>${App.esc(inv.notes)}</p>` : ''}
          </div>
          <div class="inv-totals">
            <div class="cost-row"><span>Sub total</span><span>${App.formatMoney(inv.subtotal)}</span></div>
            ${intra
              ? `<div class="cost-row"><span>CGST 9%</span><span>${App.formatMoney(inv.cgst)}</span></div>
                 <div class="cost-row"><span>SGST 9%</span><span>${App.formatMoney(inv.sgst)}</span></div>`
              : `<div class="cost-row"><span>IGST 18%</span><span>${App.formatMoney(inv.igst)}</span></div>`}
            <div class="cost-row total"><span>Total</span><span>${App.formatMoney(inv.total)}</span></div>
            ${inv.amount_paid > 0 ? `<div class="cost-row"><span>Payments received</span><span>(−) ${App.formatMoney(inv.amount_paid)}</span></div>` : ''}
            ${inv.status !== 'Draft' ? `<div class="cost-row total"><span>Balance due</span><span>${App.formatMoney(inv.balance)}</span></div>` : ''}
            ${inv.credit_notes.length ? `<p class="page-subtitle" style="margin-top:6px;">Credit notes: ${inv.credit_notes.map((c) => `${App.esc(c.cn_no)} (${App.formatMoney(c.total)})`).join(', ')}</p>` : ''}
          </div>
        </div>
        ${inv.payments.length
          ? `<div class="inv-payments"><div class="kpi-label">Payment history</div>
              ${inv.payments.map((p) => `<div class="cost-row"><span>${App.formatDate(p.payment_date)} · ${App.esc(p.mode)}${p.reference ? ' · ' + App.esc(p.reference) : ''}</span><span>${App.formatMoney(p.amount)}</span></div>`).join('')}
            </div>`
          : ''}
        <p class="inv-foot">This is a computer-generated invoice from the PetroChem Plant ERP prototype.</p>
      </div>`, { wide: true });

    modal.querySelector('#iv-print').addEventListener('click', () => window.print());
    const ret = modal.querySelector('#iv-return');
    if (ret) ret.addEventListener('click', () => openSalesReturnModal(window.DB.getSalesContext(), inv.id));
    const pay = modal.querySelector('#iv-pay');
    if (pay) pay.addEventListener('click', () => openPaymentModal(inv.id));
    const issue = modal.querySelector('#iv-issue');
    if (issue) issue.addEventListener('click', () => issueDraft(inv.id));
  }

  function openPaymentModal(id) {
    const App = window.App;
    const inv = window.DB.getInvoice(id);
    if (!inv) return;
    const modal = App.openModal(`Record payment · ${inv.invoice_no}`, `
      <form id="pay-form">
        <p class="page-subtitle" style="margin-bottom:14px;">${App.esc(inv.customer_name)} · Balance due <strong>${App.formatMoney(inv.balance)}</strong></p>
        <div class="form-grid-2">
          <div class="form-group"><label for="pay-amt">Amount received (₹)</label>
            <input type="number" id="pay-amt" min="0" step="0.01" value="${inv.balance}" /></div>
          <div class="form-group"><label for="pay-date">Payment date</label>
            <input type="date" id="pay-date" value="${App.todayISO()}" /></div>
          <div class="form-group"><label for="pay-mode">Payment mode</label>
            <select id="pay-mode">${['NEFT', 'RTGS', 'UPI', 'Cheque', 'Cash'].map((m) => `<option>${m}</option>`).join('')}</select></div>
          <div class="form-group"><label for="pay-ref">Reference / UTR no.</label>
            <input type="text" id="pay-ref" placeholder="Optional" /></div>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn-outline" id="pay-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary">Save payment</button>
        </div>
      </form>`);
    modal.querySelector('#pay-cancel').addEventListener('click', App.closeModal);
    modal.querySelector('#pay-form').addEventListener('submit', (e) => {
      e.preventDefault();
      try {
        window.DB.recordPayment({
          invoiceId: inv.id,
          amount: parseFloat(modal.querySelector('#pay-amt').value) || 0,
          date: modal.querySelector('#pay-date').value,
          mode: modal.querySelector('#pay-mode').value,
          reference: modal.querySelector('#pay-ref').value.trim()
        });
        App.closeModal();
        App.toast(`Payment recorded against ${inv.invoice_no}.`, 'success');
        App.refreshCurrent();
      } catch (err) {
        App.toast(err.message, 'error');
      }
    });
  }

  // ---------------------------------------------------------------- Customers

  const CUSTOMER_VIEWS = [['all', 'All Customers'], ['due', 'Customers with balance due'], ['overdue', 'Customers with overdue invoices']];

  function renderCustomers(container, ctx, params = {}) {
    const App = window.App;
    const view = CUSTOMER_VIEWS.some(([id]) => id === params.view) ? params.view : 'all';
    const overdueIds = new Set(ctx.invoices.filter((i) => i.display_status === 'Overdue').map((i) => i.customer_id));
    const list = ctx.customers.filter((c) => view === 'all' || (view === 'due' ? c.outstanding > 0 : overdueIds.has(c.id)));
    container.innerHTML = `
      <div class="card">
        <div class="list-toolbar">
          <label class="view-select">
            <span class="sr-only">Customer view</span>
            <select id="cust-view">${CUSTOMER_VIEWS.map(([id, label]) => `<option value="${id}" ${id === view ? 'selected' : ''}>${label}</option>`).join('')}</select>
          </label>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Name</th><th>GSTIN</th><th>Location</th><th>Tax type</th><th>Payment terms</th><th class="num">Invoices</th><th class="num">Outstanding</th></tr></thead>
            <tbody>
              ${list.length ? list.map((c) => `
                <tr>
                  <td><strong>${App.esc(c.name)}</strong>${c.phone ? `<div class="page-subtitle">${App.esc(c.phone)}</div>` : ''}</td>
                  <td><code>${App.esc(c.gstin || '—')}</code></td>
                  <td>${App.esc(c.city || '')}${c.city ? ', ' : ''}${App.esc(c.state)}</td>
                  <td>${c.state === ctx.companyState ? 'CGST + SGST' : 'IGST'}</td>
                  <td>${c.terms_days ? `Net ${c.terms_days}` : 'Due on receipt'}</td>
                  <td class="num">${c.invoiceCount}</td>
                  <td class="num">${c.outstanding > 0 ? `<strong>${App.formatINR(c.outstanding)}</strong>` : '—'}</td>
                </tr>`).join('') : '<tr><td colspan="7" class="empty-cell">No customers in this view.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>`;
    document.getElementById('cust-view').addEventListener('change', (e) => App.navigate('sales', { tab: 'customers', view: e.target.value }));
  }

  function openCustomerModal(onSaved) {
    const App = window.App;
    const modal = App.openModal('New customer', `
      <form id="cust-form">
        <div class="form-group"><label for="c-name">Customer name</label><input type="text" id="c-name" maxlength="80" /></div>
        <div class="form-grid-2" style="margin-top:12px;">
          <div class="form-group"><label for="c-gstin">GSTIN</label><input type="text" id="c-gstin" maxlength="15" placeholder="27ABCDE1234F1Z5" /></div>
          <div class="form-group"><label for="c-state">State (place of supply)</label>
            <select id="c-state">${STATES.map((s) => `<option ${s === window.DB.COMPANY_STATE ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
          <div class="form-group"><label for="c-city">City</label><input type="text" id="c-city" /></div>
          <div class="form-group"><label for="c-terms">Payment terms</label>
            <select id="c-terms">${TERMS.map(([d, l]) => `<option value="${d}" ${d === 30 ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
          <div class="form-group"><label for="c-phone">Phone</label><input type="text" id="c-phone" /></div>
        </div>
        <div id="c-error" class="form-error hidden" style="margin-top:12px;"></div>
        <div class="modal-actions">
          <button type="button" class="btn btn-outline" id="c-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary">Save customer</button>
        </div>
      </form>`);
    modal.querySelector('#c-cancel').addEventListener('click', App.closeModal);
    modal.querySelector('#cust-form').addEventListener('submit', (e) => {
      e.preventDefault();
      try {
        const { customerId } = window.DB.saveCustomer({
          name: modal.querySelector('#c-name').value,
          gstin: modal.querySelector('#c-gstin').value,
          state: modal.querySelector('#c-state').value,
          city: modal.querySelector('#c-city').value.trim(),
          termsDays: Number(modal.querySelector('#c-terms').value),
          phone: modal.querySelector('#c-phone').value.trim()
        });
        App.closeModal();
        App.toast('Customer saved.', 'success');
        onSaved(customerId);
      } catch (err) {
        const box = modal.querySelector('#c-error');
        box.textContent = err.message;
        box.classList.remove('hidden');
      }
    });
  }

  // ---------------------------------------------------------------- Quote / order / challan / invoice form

  const KINDS = {
    quote: {
      tab: 'quotes', noLabel: 'Quote#', newTitle: 'New quote', final: 'Save &amp; mark as sent',
      sub: 'Quotes do not move stock. Convert an accepted quote into a sales order or an invoice.',
      stockNote: 'Projected stock if this quote ships.'
    },
    order: {
      tab: 'orders', noLabel: 'Sales order#', newTitle: 'New sales order', final: 'Save &amp; confirm',
      sub: 'Orders do not move stock. Dispatch on a delivery challan, or invoice directly when the tanker is loaded.',
      stockNote: 'Projected stock after this order ships.'
    },
    challan: {
      tab: 'challans', noLabel: 'Delivery challan#', newTitle: 'New delivery challan', final: 'Save &amp; dispatch',
      sub: 'Dispatching the challan deducts finished stock from the tank. The invoice raised from it will not deduct it again.',
      stockNote: 'Stock after this challan is dispatched.'
    },
    invoice: {
      tab: 'invoices', noLabel: 'Invoice#', newTitle: 'New invoice', final: 'Save &amp; issue invoice',
      sub: 'Issuing the invoice dispatches the goods: finished stock is deducted from the storage tank.',
      stockNote: 'Stock after this invoice is issued.'
    }
  };

  function renderDocForm(container, kind, ctx, params) {
    const App = window.App;
    const K = KINDS[kind];
    const back = () => App.navigate('sales', { tab: K.tab });
    const openSo = (o) => o && ['Draft', 'Confirmed', 'Partially invoiced'].includes(o.status);
    // Lines still to fulfil on an order: nothing when it has all been shipped or billed.
    const soLines = (o) => o.remaining.filter((r) => r.remaining > 0).map((r) => ({ productId: r.productId, qty: r.remaining, rate: r.rate }));

    // Where the form is prefilled from
    const editingOrder = params.mode === 'edit-order' ? ctx.orders.find((o) => o.id === Number(params.soId)) : null;
    const editingQuote = params.mode === 'edit-quote' ? ctx.quotes.find((q) => q.id === Number(params.quoteId)) : null;
    const fromSo = (kind === 'invoice' || kind === 'challan') && params.soId ? ctx.orders.find((o) => o.id === Number(params.soId)) : null;
    const fromDc = kind === 'invoice' && params.dcId ? ctx.challans.find((d) => d.id === Number(params.dcId)) : null;
    const fromQuote = kind === 'invoice' && params.quoteId ? ctx.quotes.find((q) => q.id === Number(params.quoteId)) : null;

    const invalid =
      (params.mode === 'edit-order' && !openSo(editingOrder)) ||
      (params.mode === 'edit-quote' && !(editingQuote && ['Draft', 'Sent'].includes(editingQuote.status))) ||
      (params.soId && (kind === 'invoice' || kind === 'challan') && !(openSo(fromSo) && soLines(fromSo).length)) ||
      (params.dcId && !(fromDc && ['Dispatched', 'Delivered'].includes(fromDc.status))) ||
      (params.quoteId && kind === 'invoice' && !(fromQuote && ['Draft', 'Sent', 'Accepted'].includes(fromQuote.status)));
    if (invalid) {
      App.toast('That document is no longer open for this action.', 'error');
      return back();
    }

    const source = editingOrder || editingQuote || fromSo || fromDc || fromQuote;
    const locked = Boolean(fromDc); // quantities on an invoice from a challan are what was dispatched
    let customerId = source ? source.customer_id : (ctx.customers[0] || {}).id;
    let lines = fromSo
      ? soLines(fromSo)
      : source
        ? source.items.map((it) => ({ productId: it.product_id, qty: it.qty, rate: it.rate }))
        : [{ productId: ctx.products[0].id, qty: 0, rate: ctx.products[0].rate }];
    let soId = fromSo ? fromSo.id : null;

    const docNo = {
      quote: editingQuote ? editingQuote.quote_no : ctx.nextQuoteNo,
      order: editingOrder ? editingOrder.so_no : ctx.nextSoNo,
      challan: ctx.nextDcNo,
      invoice: ctx.nextInvoiceNo
    }[kind];
    const editingDoc = editingOrder || editingQuote;
    const fromLabel = fromDc ? fromDc.dc_no : fromQuote ? fromQuote.quote_no : fromSo ? fromSo.so_no : null;
    const title = editingDoc ? `Edit ${docNo}` : fromLabel ? `${K.newTitle} from ${fromLabel}` : K.newTitle;

    const dateFields = {
      quote: `
        <div class="form-group"><label for="d-date">Quote date</label><input type="date" id="d-date" value="${editingQuote ? editingQuote.quote_date : ctx.today}" /></div>
        <div class="form-group"><label for="d-expiry">Expiry date</label><input type="date" id="d-expiry" value="${editingQuote ? editingQuote.expiry_date : App.addDaysISO(ctx.today, 15)}" /></div>`,
      order: `
        <div class="form-group"><label for="d-date">Order date</label><input type="date" id="d-date" value="${editingOrder ? editingOrder.order_date : ctx.today}" /></div>
        <div class="form-group"><label for="d-expected">Expected shipment date</label>
          <input type="date" id="d-expected" value="${editingOrder ? editingOrder.expected_date : App.addDaysISO(ctx.today, 3)}" /></div>`,
      challan: `
        <div class="form-group"><label for="d-date">Challan date</label><input type="date" id="d-date" value="${ctx.today}" /></div>
        <div class="form-group"><label for="d-so">Against sales order</label><select id="d-so"></select></div>
        <div class="form-group"><label for="d-vehicle">Vehicle / tanker no.</label><input type="text" id="d-vehicle" placeholder="MH-12-TR-0000" /></div>
        <div class="form-group"><label for="d-driver">Driver</label><input type="text" id="d-driver" placeholder="Optional" /></div>`,
      invoice: `
        <div class="form-group"><label for="d-date">Invoice date</label><input type="date" id="d-date" value="${ctx.today}" /></div>
        <div class="form-group"><label for="d-terms">Terms</label>
          <select id="d-terms">${TERMS.map(([d, l]) => `<option value="${d}">${l}</option>`).join('')}</select></div>
        <div class="form-group"><label for="d-due">Due date</label><input type="date" id="d-due" /></div>
        ${fromDc
          ? `<div class="form-group"><label>Delivery challan</label><input type="text" value="${App.esc(fromDc.dc_no)}${fromDc.so_no ? ' · ' + App.esc(fromDc.so_no) : ''}" readonly /></div>`
          : '<div class="form-group"><label for="d-so">Against sales order</label><select id="d-so"></select></div>'}
        <div class="form-group"><label for="d-vehicle">Vehicle / tanker no.</label><input type="text" id="d-vehicle" placeholder="MH-12-TR-0000" value="${App.esc(fromDc ? fromDc.vehicle_no || '' : '')}" /></div>`
    }[kind];

    container.innerHTML = `
      <div class="page-header">
        <div>
          <h2>${App.esc(title)}</h2>
          <p class="page-subtitle">${locked ? 'Goods already left on the delivery challan, so this invoice does not deduct stock again. Quantities are locked to what was dispatched; rates can still be adjusted.' : K.sub}</p>
        </div>
        <button type="button" class="icon-btn" id="doc-close" aria-label="Close">✕</button>
      </div>
      <div class="workspace-split">
        <form id="doc-form" class="card" novalidate>
          <div class="form-section">
            <div class="form-grid-3">
              <div class="form-group" style="grid-column: span 2;">
                <label for="d-customer">Customer name</label>
                <div class="inline-field">
                  <select id="d-customer" ${locked ? 'disabled' : ''}>
                    ${ctx.customers.map((c) => `<option value="${c.id}" ${c.id === customerId ? 'selected' : ''}>${App.esc(c.name)}</option>`).join('')}
                  </select>
                  ${locked ? '' : '<button type="button" class="btn btn-outline btn-sm" id="d-new-cust">+ New</button>'}
                </div>
                <div class="field-hint" id="d-cust-info"></div>
              </div>
              <div class="form-group">
                <label for="d-no">${K.noLabel}</label>
                <input type="text" id="d-no" value="${App.esc(docNo)}" readonly />
              </div>
            </div>
            <div class="form-grid-3" style="margin-top:12px;">${dateFields}</div>
          </div>

          <div class="form-section">
            <h3 class="section-title">Item table</h3>
            <div class="table-wrap">
              <table class="edit-table">
                <thead><tr><th style="width:36px;">#</th><th class="item-col">Item</th><th class="num" style="width:90px;">In stock</th><th class="num" style="width:110px;">Qty (MT)</th><th class="num" style="width:120px;">Rate (₹ / MT)</th><th class="num" style="width:120px;">Amount</th><th style="width:44px;"></th></tr></thead>
                <tbody id="d-lines"></tbody>
              </table>
            </div>
            ${locked ? '' : '<button type="button" class="btn btn-soft btn-sm" id="d-add-line" style="margin-top:10px;">⊕ Add another line</button>'}
            <div id="d-stock-warn" class="form-warning hidden"></div>
          </div>

          <div class="form-group">
            <label for="d-notes">${kind === 'invoice' || kind === 'quote' ? 'Customer notes' : 'Notes'}</label>
            <textarea id="d-notes" rows="2" maxlength="300" placeholder="Shown on the document">${App.esc(source ? source.notes || '' : '')}</textarea>
          </div>
          <div id="d-error" class="form-error hidden" style="margin-top:12px;"></div>

          <div class="form-footer">
            <button type="button" class="btn btn-outline" id="d-draft" data-once>Save as draft</button>
            <button type="submit" class="btn btn-primary">${K.final}</button>
            <button type="button" class="btn btn-ghost" id="d-cancel">Cancel</button>
          </div>
        </form>

        <div class="side-stack">
          <div class="card">
            <h3 class="card-title">Summary</h3>
            <div id="d-totals"></div>
          </div>
          <div class="card">
            <h3 class="card-title">Finished stock</h3>
            <div id="d-stock"></div>
          </div>
        </div>
      </div>`;

    const productById = (id) => ctx.products.find((p) => p.id === Number(id));
    const customer = () => ctx.customers.find((c) => c.id === Number(customerId));
    const movesStock = (kind === 'invoice' && !locked) || kind === 'challan';

    function stockFor(product) {
      return product ? ctx.finishedStock[product.tank_category] || 0 : 0;
    }

    function renderLines() {
      document.getElementById('d-lines').innerHTML = lines
        .map((l, idx) => {
          const p = productById(l.productId);
          return `
            <tr data-idx="${idx}">
              <td>${idx + 1}</td>
              <td><select class="dl-prod" aria-label="Item" ${locked ? 'disabled' : ''}>${ctx.products.map((pr) => `<option value="${pr.id}" ${pr.id === l.productId ? 'selected' : ''}>${App.esc(pr.name)}</option>`).join('')}</select></td>
              <td class="num page-subtitle">${App.formatNum(stockFor(p), 1)} MT</td>
              <td class="num"><input type="number" class="dl-qty" min="0" step="0.001" value="${l.qty || ''}" placeholder="0.00" aria-label="Quantity" ${locked ? 'readonly' : ''} /></td>
              <td class="num"><input type="number" class="dl-rate" min="0" step="1" value="${l.rate}" aria-label="Rate" /></td>
              <td class="num dl-amt">${App.formatINR((l.qty || 0) * (l.rate || 0))}</td>
              <td>${locked ? '' : '<button type="button" class="icon-btn danger dl-del" aria-label="Remove line">✕</button>'}</td>
            </tr>`;
        })
        .join('');
    }

    function renderTotals() {
      const c = customer();
      const totals = window.DB.computeTotals(lines, c ? c.state : '');
      document.getElementById('d-totals').innerHTML = `
        <div class="cost-row"><span>Sub total</span><span>${App.formatMoney(totals.subtotal)}</span></div>
        ${totals.intra
          ? `<div class="cost-row"><span>CGST 9%</span><span>${App.formatMoney(totals.cgst)}</span></div>
             <div class="cost-row"><span>SGST 9%</span><span>${App.formatMoney(totals.sgst)}</span></div>`
          : `<div class="cost-row"><span>IGST 18%</span><span>${App.formatMoney(totals.igst)}</span></div>`}
        <div class="cost-row total"><span>Total (₹)</span><span>${App.formatMoney(totals.total)}</span></div>
        <p class="page-subtitle" style="margin-top:8px;">${App.esc(App.formatNum(lines.reduce((s, l) => s + (Number(l.qty) || 0), 0), 2))} MT · ${totals.intra ? 'intra-state' : 'inter-state'} supply${kind === 'challan' ? ' · value shown for the e-way bill' : ''}</p>`;

      document.querySelectorAll('#d-lines tr').forEach((tr) => {
        const l = lines[Number(tr.dataset.idx)];
        tr.querySelector('.dl-amt').textContent = App.formatINR((Number(l.qty) || 0) * (Number(l.rate) || 0));
      });

      const need = {};
      lines.forEach((l) => {
        const p = productById(l.productId);
        if (p) need[p.tank_category] = (need[p.tank_category] || 0) + (Number(l.qty) || 0);
      });
      const short = locked ? [] : Object.entries(need).filter(([cat, q]) => q > (ctx.finishedStock[cat] || 0) + 1e-9);
      const warn = document.getElementById('d-stock-warn');
      if (short.length) {
        warn.textContent = short
          .map(([cat, q]) => `${cat === 'finished_pmb' ? 'PMB' : 'Emulsion'}: ${App.formatNum(q, 2)} MT needed, only ${App.formatNum(ctx.finishedStock[cat] || 0, 2)} MT in the tank.${movesStock ? ' This cannot be dispatched until more is produced.' : ''}`)
          .join(' ');
        warn.classList.remove('hidden');
      } else {
        warn.classList.add('hidden');
      }

      document.getElementById('d-stock').innerHTML = [['finished_emulsion', 'Emulsion storage'], ['finished_pmb', 'PMB storage']]
        .map(([cat, label]) => {
          const have = ctx.finishedStock[cat] || 0;
          const after = locked ? have : Math.max(0, have - (need[cat] || 0));
          return `<div class="cost-row"><span>${label}</span><span>${App.formatNum(have, 1)} → <strong>${App.formatNum(after, 1)} MT</strong></span></div>`;
        })
        .join('') + `<p class="page-subtitle" style="margin-top:8px;">${locked ? 'Already deducted when the challan was dispatched.' : K.stockNote}</p>`;
    }

    function renderSoOptions() {
      const soSel = document.getElementById('d-so');
      if (!soSel) return;
      const options = ctx.orders.filter((o) => o.customer_id === Number(customerId) && openSo(o) && soLines(o).length);
      soSel.innerHTML = '<option value="">None</option>' + options
        .map((o) => `<option value="${o.id}" ${o.id === soId ? 'selected' : ''}>${App.esc(o.so_no)} · ${App.formatMt(soLines(o).reduce((s, l) => s + l.qty, 0))} MT left</option>`)
        .join('');
      if (!options.some((o) => o.id === soId)) soId = null;
    }

    function renderCustomerInfo() {
      const c = customer();
      document.getElementById('d-cust-info').innerHTML = c
        ? `GSTIN ${App.esc(c.gstin || 'unregistered')} · ${App.esc(c.state)} · ${c.terms_days ? `Net ${c.terms_days}` : 'Due on receipt'}${c.outstanding > 0 ? ` · <span class="text-danger">${App.formatINR(c.outstanding)} outstanding</span>` : ''}`
        : '';
      if (kind === 'invoice') {
        const termsSel = document.getElementById('d-terms');
        if (c && TERMS.some(([d]) => d === c.terms_days)) termsSel.value = String(c.terms_days);
        updateDue();
      }
      renderSoOptions();
    }

    function updateDue() {
      const date = document.getElementById('d-date').value || ctx.today;
      document.getElementById('d-due').value = App.addDaysISO(date, Number(document.getElementById('d-terms').value));
    }

    renderLines();
    renderCustomerInfo();
    renderTotals();

    document.getElementById('d-customer').addEventListener('change', (e) => {
      customerId = Number(e.target.value);
      renderCustomerInfo();
      renderTotals();
    });
    const newCust = document.getElementById('d-new-cust');
    if (newCust) {
      newCust.addEventListener('click', () => {
        openCustomerModal((newId) => {
          ctx.customers = window.DB.getSalesContext().customers;
          customerId = newId;
          document.getElementById('d-customer').innerHTML = ctx.customers
            .map((c) => `<option value="${c.id}" ${c.id === newId ? 'selected' : ''}>${App.esc(c.name)}</option>`)
            .join('');
          renderCustomerInfo();
          renderTotals();
        });
      });
    }

    if (kind === 'invoice') {
      document.getElementById('d-date').addEventListener('change', updateDue);
      document.getElementById('d-terms').addEventListener('change', updateDue);
    }
    const soSel = document.getElementById('d-so');
    if (soSel) {
      soSel.addEventListener('change', (e) => {
        soId = e.target.value ? Number(e.target.value) : null;
        const so = ctx.orders.find((o) => o.id === soId);
        if (so) {
          lines = soLines(so);
          if (so.notes) document.getElementById('d-notes').value = so.notes;
          renderLines();
          renderTotals();
        }
      });
    }

    const linesEl = document.getElementById('d-lines');
    linesEl.addEventListener('input', (e) => {
      const tr = e.target.closest('tr');
      if (!tr) return;
      const l = lines[Number(tr.dataset.idx)];
      if (e.target.classList.contains('dl-qty') && !locked) l.qty = parseFloat(e.target.value) || 0;
      if (e.target.classList.contains('dl-rate')) l.rate = parseFloat(e.target.value) || 0;
      renderTotals();
    });
    linesEl.addEventListener('change', (e) => {
      if (!e.target.classList.contains('dl-prod')) return;
      const l = lines[Number(e.target.closest('tr').dataset.idx)];
      l.productId = Number(e.target.value);
      l.rate = productById(l.productId).rate;
      renderLines();
      renderTotals();
    });
    linesEl.addEventListener('click', (e) => {
      if (!e.target.classList.contains('dl-del')) return;
      lines.splice(Number(e.target.closest('tr').dataset.idx), 1);
      if (!lines.length) lines.push({ productId: ctx.products[0].id, qty: 0, rate: ctx.products[0].rate });
      renderLines();
      renderTotals();
    });
    const addLine = document.getElementById('d-add-line');
    if (addLine) {
      addLine.addEventListener('click', () => {
        const used = new Set(lines.map((l) => l.productId));
        const next = ctx.products.find((p) => !used.has(p.id)) || ctx.products[0];
        lines.push({ productId: next.id, qty: 0, rate: next.rate });
        renderLines();
        renderTotals();
      });
    }

    document.getElementById('doc-close').addEventListener('click', back);
    document.getElementById('d-cancel').addEventListener('click', back);

    const val = (id) => {
      const el = document.getElementById(id);
      return el ? el.value.trim() : '';
    };

    function save(final) {
      const errBox = document.getElementById('d-error');
      errBox.classList.add('hidden');
      const notes = val('d-notes');
      try {
        if (kind === 'invoice') {
          const result = window.DB.createInvoice({
            customerId, soId: fromDc ? null : soId, dcId: fromDc ? fromDc.id : null, quoteId: fromQuote ? fromQuote.id : null,
            invoiceDate: val('d-date'), dueDate: val('d-due'), vehicleNo: val('d-vehicle'), notes, items: lines, issue: final
          });
          App.toast(final ? `${result.invoiceNo} issued.${locked ? '' : ' Stock dispatched.'}` : `${result.invoiceNo} saved as draft.`, 'success');
          App.navigate('sales', { tab: 'invoices', viewInvoiceId: result.invoiceId });
        } else if (kind === 'order') {
          const result = window.DB.saveSalesOrder({
            id: editingOrder ? editingOrder.id : null, customerId, orderDate: val('d-date'), expectedDate: val('d-expected'),
            notes, items: lines, status: final ? 'Confirmed' : 'Draft', createdBy: (App.getUser() || {}).name
          });
          App.toast(`${result.soNo} ${final ? 'confirmed' : 'saved as draft'}.`, 'success');
          App.navigate('sales', { tab: 'orders' });
        } else if (kind === 'quote') {
          const result = window.DB.saveQuote({
            id: editingQuote ? editingQuote.id : null, customerId, quoteDate: val('d-date'), expiryDate: val('d-expiry'),
            notes, items: lines, status: final ? 'Sent' : 'Draft'
          });
          App.toast(`${result.quoteNo} ${final ? 'marked as sent' : 'saved as draft'}.`, 'success');
          App.navigate('sales', { tab: 'quotes' });
        } else {
          const result = window.DB.saveChallan({
            customerId, soId, dcDate: val('d-date'), vehicleNo: val('d-vehicle'), driver: val('d-driver'), notes, items: lines, dispatch: final
          });
          App.toast(`${result.dcNo} ${final ? 'dispatched. Stock deducted.' : 'saved as draft.'}`, 'success');
          App.navigate('sales', { tab: 'challans' });
        }
      } catch (err) {
        errBox.textContent = err.message;
        errBox.classList.remove('hidden');
      }
    }

    document.getElementById('d-draft').addEventListener('click', () => save(false));
    document.getElementById('doc-form').addEventListener('submit', (e) => {
      e.preventDefault();
      save(true);
    });
  }
})();
