/**
 * QC Dashboard: one page, two tabs.
 *   Purchases          -> goods receipts waiting for incoming-material QC
 *   Production batches -> submitted batches waiting for finished-product QC
 * Nothing reaches inventory until QC approves it with remarks and a QC report file.
 * The QC file itself is kept in this browser's IndexedDB; the database stores its name and key.
 */
(function () {
  const TABS = ['purchase', 'production'];
  const FILTERS = [['pending', 'Under QC'], ['Approved', 'Approved'], ['Rejected', 'Rejected'], ['all', 'All']];
  const MAX_FILE_MB = 15;

  // ---------- QC report files (IndexedDB, so large files do not bloat the localStorage database) ----------

  const QcFiles = {
    open() {
      return new Promise((resolve, reject) => {
        const idb = window.indexedDB;
        if (!idb) {
          reject(new Error('This browser cannot store files.'));
          return;
        }
        const req = idb.open('petrochem_erp_files', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('qc_files');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    },
    async save(key, file) {
      const db = await this.open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction('qc_files', 'readwrite');
        tx.objectStore('qc_files').put({ name: file.name, type: file.type, blob: file }, key);
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => { db.close(); reject(tx.error); };
      });
    },
    async clear() {
      const db = await this.open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction('qc_files', 'readwrite');
        tx.objectStore('qc_files').clear();
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => { db.close(); reject(tx.error); };
      });
    },
    async get(key) {
      const db = await this.open();
      return new Promise((resolve, reject) => {
        const req = db.transaction('qc_files', 'readonly').objectStore('qc_files').get(key);
        req.onsuccess = () => { db.close(); resolve(req.result || null); };
        req.onerror = () => { db.close(); reject(req.error); };
      });
    }
  };

  async function openQcFile(request) {
    const App = window.App;
    let record = null;
    try {
      record = request.file_key ? await QcFiles.get(request.file_key) : null;
    } catch (_) {
      record = null;
    }
    if (!record) {
      // Decisions in the demo history name their report but have no file attached in this browser.
      App.toast(request.file_key
        ? `${request.file_name} was recorded, but no copy of the file is stored in this browser.`
        : `${request.file_name} is filed with the QC lab records. Only reports attached in this browser can be opened here.`,
      request.file_key ? 'error' : 'default');
      return;
    }
    const url = URL.createObjectURL(record.blob);
    // A page or SVG opened here would run its scripts inside the ERP, so only these types open; the rest download.
    const viewable = /^(image\/(png|jpeg|webp)|application\/pdf|text\/plain)$/.test(record.type || '');
    const link = document.createElement('a');
    link.href = url;
    if (viewable) link.target = '_blank';
    else link.download = record.name;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  // ---------- Helpers ----------

  function canDecide() {
    const user = window.App.getUser();
    return Boolean(user && (user.role === 'QC' || user.role === 'Manager'));
  }

  function parseStamp(stamp) {
    return Date.parse(`${String(stamp || '').replace(' ', 'T')}+05:30`); // stamps are Indian time
  }

  function ageText(stamp) {
    const t = parseStamp(stamp);
    if (Number.isNaN(t)) return '';
    const mins = Math.max(0, Math.round((Date.now() - t) / 60000));
    if (mins < 60) return `${mins} min`;
    const hours = Math.round(mins / 60);
    if (hours < 48) return `${hours} h`;
    return `${Math.round(hours / 24)} days`;
  }

  function stampText(stamp) {
    if (!stamp) return '—';
    return `${window.App.formatDate(stamp)} ${String(stamp).slice(11, 16)}`.trim();
  }

  function statusBadge(status) {
    if (status === 'Approved') return '<span class="badge badge-success">Approved</span>';
    if (status === 'Rejected') return '<span class="badge badge-danger">Rejected</span>';
    return '<span class="badge badge-warning">Under QC</span>';
  }

  // Plain text: escape it before putting it into HTML.
  function qtyText(r) {
    return `${window.App.formatNum(r.qty, r.unit === 'MT' ? 2 : 0)} ${r.unit}`;
  }

  function effectText(kind, r) {
    if (kind === 'purchase') return `+${qtyText(r)} ${r.material} into ${r.tank_name || 'the receiving tank'}`;
    if (r.stock_posted) return `no stock change (this batch was recorded before QC approval was required, so its output is already in ${r.tank_name || 'the output tank'})`;
    return `+${window.App.formatNum(r.finished_qty_mt, 2)} MT ${r.grade} into ${r.tank_name || 'the output tank'}`;
  }

  function remarksHint(kind, r) {
    if (kind === 'purchase') {
      return r.material === 'Bitumen'
        ? 'e.g. Penetration 62 dmm, softening point 49 °C: within VG-30 spec'
        : `e.g. Appearance, pH and assay checked against the supplier COA: ${r.material} within spec`;
    }
    return r.line === 'Line 1'
      ? 'e.g. Residue 62%, viscosity 28 s, sieve 0.03%: within IS 8887 limits'
      : 'e.g. Softening point 62 °C, elastic recovery 78%: within IS 15462 limits';
  }

  function detailGrid(items) {
    const App = window.App;
    return `<dl class="detail-grid">${items
      .filter(([, value]) => value !== null && value !== undefined && value !== '')
      .map(([label, value]) => `<div><dt>${App.esc(label)}</dt><dd>${value}</dd></div>`)
      .join('')}</dl>`;
  }

  // ---------- Page ----------

  window.App.views['qc'] = async function (container, params = {}) {
    const App = window.App;
    const tab = TABS.includes(params.tab) ? params.tab : 'purchase';
    const filter = FILTERS.some(([id]) => id === params.filter) ? params.filter : 'pending';
    const data = window.DB.getQcRequests();
    const counts = window.DB.qcPendingCounts();
    const list = data[tab];
    const today = App.todayISO();

    const pending = list.filter((r) => r.status === 'Pending');
    const oldest = pending.reduce((acc, r) => (!acc || r.requested_at < acc.requested_at ? r : acc), null);
    const approvedToday = list.filter((r) => r.status === 'Approved' && String(r.decided_at || '').slice(0, 10) === today);
    const rejectedToday = list.filter((r) => r.status === 'Rejected' && String(r.decided_at || '').slice(0, 10) === today);
    const heldMt = pending.reduce((s, r) => s + (tab === 'purchase' ? r.net_mt : r.finished_qty_mt), 0);

    const visible = filter === 'pending'
      ? pending.slice().sort((a, b) => (a.requested_at < b.requested_at ? -1 : 1))
      : list.filter((r) => filter === 'all' || r.status === filter);

    const docNo = (r) => (tab === 'purchase' ? r.grn_no : r.batch_no);
    const actionBtn = (r) => (r.status === 'Pending' && canDecide()
      ? `<button type="button" class="btn btn-primary btn-sm" data-qc-open="${r.id}">Review</button>`
      : `<button type="button" class="btn btn-outline btn-sm" data-qc-open="${r.id}">View</button>`);
    const sentCell = (r) => `${stampText(r.requested_at)}${r.status === 'Pending' ? `<div class="page-subtitle">waiting ${ageText(r.requested_at)}</div>` : `<div class="page-subtitle">${App.esc(r.decided_by || '')}</div>`}`;

    const purchaseRows = () => visible.map((r) => `
      <tr>
        <td><strong>${App.esc(r.qc_no)}</strong><div class="page-subtitle">by ${App.esc(r.requested_by || '—')}</div></td>
        <td>${App.esc(r.grn_no)}<div class="page-subtitle"><code>${App.esc(r.lot_no)}</code></div></td>
        <td>${App.esc(r.material)}${r.po_no ? `<div class="page-subtitle">${App.esc(r.po_no)}</div>` : ''}</td>
        <td class="num">${App.esc(qtyText(r))}</td>
        <td>${App.esc(r.supplier_name || '—')}</td>
        <td>${App.esc(r.tank_name || '—')}</td>
        <td>${sentCell(r)}</td>
        <td>${statusBadge(r.status)}</td>
        <td class="row-actions">${actionBtn(r)}</td>
      </tr>`).join('');

    const productionRows = () => visible.map((r) => `
      <tr>
        <td><strong>${App.esc(r.qc_no)}</strong><div class="page-subtitle">by ${App.esc(r.requested_by || '—')}</div></td>
        <td>${App.esc(r.batch_no)}</td>
        <td>${r.line === 'Line 1' ? 'Emulsion' : 'PMB'} · ${App.esc(r.grade)}</td>
        <td class="num">${App.formatNum(r.finished_qty_mt, 2)} MT</td>
        <td class="num">${App.formatNum(r.yield_pct, 1)}%</td>
        <td>${App.esc(r.tank_name || '—')}</td>
        <td>${sentCell(r)}</td>
        <td>${statusBadge(r.status)}</td>
        <td class="row-actions">${actionBtn(r)}</td>
      </tr>`).join('');

    const head = tab === 'purchase'
      ? '<th>QC no.</th><th>Receipt · lot</th><th>Material</th><th class="num">Qty</th><th>Supplier</th><th>Tank</th><th>Sent to QC</th><th>Status</th><th></th>'
      : '<th>QC no.</th><th>Batch</th><th>Line · grade</th><th class="num">Output</th><th class="num">Yield</th><th>Output tank</th><th>Sent to QC</th><th>Status</th><th></th>';
    const emptyText = filter === 'pending'
      ? `Nothing waiting. New ${tab === 'purchase' ? 'goods receipts' : 'production batches'} appear here when they are submitted.`
      : 'No QC requests match this filter.';

    container.innerHTML = `
      <div class="page-header">
        <div>
          <h2>QC Dashboard</h2>
          <p class="page-subtitle">Approve or reject incoming material and production batches. Approved items are moved to their tank and added to stock. Rejected items never reach the tank or the stock.</p>
        </div>
      </div>
      ${App.subTabsHtml([
        { id: 'purchase', label: 'Purchases', count: counts.purchase || null },
        { id: 'production', label: 'Production batches', count: counts.production || null }
      ], tab)}

      ${canDecide() ? '' : `<div class="form-warning qc-role-note">You are signed in as ${App.esc((App.getUser() || {}).role || 'a guest')}. Only QC staff or a manager can approve or reject. Sign in as <code>qc@petrochem.in</code> to try it.</div>`}

      <div class="grid-4">
        <div class="card">
          <div class="kpi-label">Awaiting QC</div>
          <div class="kpi-value ${pending.length ? 'text-warning' : ''}">${pending.length}</div>
          <div class="kpi-meta">${App.formatNum(heldMt, 2)} MT ${tab === 'purchase' ? 'received, not yet in stock' : 'produced, not yet in stock'}</div>
        </div>
        <div class="card">
          <div class="kpi-label">Oldest waiting</div>
          <div class="kpi-value">${oldest ? ageText(oldest.requested_at) : '—'}</div>
          <div class="kpi-meta">${oldest ? App.esc(docNo(oldest)) : 'Queue is clear'}</div>
        </div>
        <div class="card">
          <div class="kpi-label">Approved today</div>
          <div class="kpi-value">${approvedToday.length}</div>
          <div class="kpi-meta">added to inventory</div>
        </div>
        <div class="card">
          <div class="kpi-label">Rejected today</div>
          <div class="kpi-value ${rejectedToday.length ? 'text-danger' : ''}">${rejectedToday.length}</div>
          <div class="kpi-meta">kept out of stock</div>
        </div>
      </div>

      <div class="card">
        <div class="list-toolbar">
          <div class="chip-group" role="group" aria-label="Filter QC requests">
            ${FILTERS.map(([id, label]) => `<button type="button" class="chip ${filter === id ? 'active' : ''}" data-qc-filter="${id}">${label}</button>`).join('')}
          </div>
        </div>
        <div class="table-wrap">
          <table class="qc-table">
            <thead><tr>${head}</tr></thead>
            <tbody>
              ${visible.length
                ? (tab === 'purchase' ? purchaseRows() : productionRows())
                : `<tr><td colspan="9" class="empty-cell">${emptyText}</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>
    `;

    container.querySelectorAll('[data-subtab]').forEach((btn) => {
      btn.addEventListener('click', () => App.navigate('qc', { tab: btn.dataset.subtab }));
    });
    container.querySelectorAll('[data-qc-filter]').forEach((btn) => {
      btn.addEventListener('click', () => App.navigate('qc', { tab, filter: btn.dataset.qcFilter }));
    });
    container.querySelectorAll('[data-qc-open]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const request = list.find((r) => r.id === Number(btn.dataset.qcOpen));
        if (request) openReview(tab, request, { tab, filter });
      });
    });
  };

  // ---------- Review modal ----------

  function openReview(kind, r, returnTo) {
    const App = window.App;
    const isPending = r.status === 'Pending';
    let details;
    let materialsHtml = '';
    // QC checks quality and quantity; prices are for the manager.
    const showCosts = App.canSeeCosts();

    if (kind === 'purchase') {
      details = detailGrid([
        ['Goods receipt', `<strong>${App.esc(r.grn_no)}</strong>`],
        ['Lot no.', `<code>${App.esc(r.lot_no)}</code>`],
        ['Material', App.esc(r.material)],
        ['Net received', App.esc(qtyText(r))],
        ['Qty as per challan', `${App.formatMt(r.challan_qty_mt)} MT`],
        ['Supplier', App.esc(r.supplier_name || '—')],
        ['Challan no.', App.esc(r.challan_no || '—')],
        ['Vehicle', App.esc(r.vehicle_no || '—')],
        ['Purchase order', App.esc(r.po_no || 'Spot purchase')],
        ['Grade / viscosity', App.esc(r.grade_viscosity || '—')],
        ['Temperature', r.temp_c === null ? 'Not recorded' : `${App.formatNum(r.temp_c, 0)} °C`],
        ['Supplier certificate', App.esc(r.test_cert_name || 'None attached')],
        ['Storage tank', App.esc(r.tank_name || '—')],
        ['Landed cost', showCosts ? `${App.formatINR(r.landed_cost_per_unit)} / ${App.esc(r.unit)}` : null],
        ['Received', `${stampText(r.requested_at)} · ${App.esc(r.requested_by || '—')}`],
        ['Stores remarks', App.esc(r.source_remarks || '—')]
      ]);
    } else {
      const { materials } = window.DB.getBatchDetails(r.ref_id);
      const process = r.line === 'Line 1'
        ? [['Bitumen temp', `${App.formatNum(r.bitumen_temp_c, 0)} °C`], ['Soap solution pH', App.formatNum(r.soap_ph, 1)]]
        : [['Bitumen temp', `${App.formatNum(r.bitumen_temp_c, 0)} °C`], ['Blending temp', `${App.formatNum(r.blending_temp_c, 0)} °C`], ['Mixing time', `${App.formatNum(r.mixing_time_min, 0)} min`]];
      details = detailGrid([
        ['Batch', `<strong>${App.esc(r.batch_no)}</strong>`],
        ['Line · grade', `${r.line === 'Line 1' ? 'Emulsion' : 'PMB'} · ${App.esc(r.grade)}`],
        ['Finished qty', `${App.formatNum(r.finished_qty_mt, 2)} MT`],
        ['Bitumen used', `${App.formatNum(r.bitumen_qty_mt, 2)} MT`],
        ['Yield', `${App.formatNum(r.yield_pct, 1)}%`],
        ['Cost per MT', showCosts ? App.formatINR(r.cost_per_mt) : null],
        ['Output tank', App.esc(r.tank_name || '—')],
        ['Run time', App.esc([r.start_time, r.end_time].filter(Boolean).join(' – ') || '—')],
        ...process,
        ['Submitted', `${stampText(r.requested_at)} · ${App.esc(r.requested_by || '—')}`],
        ['Operator remarks', App.esc(r.source_remarks || '—')]
      ]);
      materialsHtml = materials.length ? `
        <h4 class="qc-subhead">Raw material used</h4>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Material</th><th>Lot no.</th><th class="num">Qty</th>${showCosts ? '<th class="num">Cost</th>' : ''}</tr></thead>
            <tbody>${materials.map((m) => `
              <tr><td>${App.esc(m.material)}</td><td><code>${App.esc(m.lot_no || '—')}</code></td>
              <td class="num">${App.formatNum(m.qty, m.unit === 'MT' ? 2 : 0)} ${App.esc(m.unit)}</td>${showCosts ? `<td class="num">${App.formatINR(m.cost)}</td>` : ''}</tr>`).join('')}
            </tbody>
          </table>
        </div>` : '';
    }

    const effect = effectText(kind, r);
    const effectHtml = isPending ? `
      <div class="qc-effect">
        <div><strong>Approve:</strong> ${App.esc(effect)}${kind === 'purchase' ? `; the lot becomes usable in batches${r.po_no ? ` and the ${App.esc(r.po_no)} line is marked received` : ''}.` : '.'}</div>
        <div><strong>Reject:</strong> ${kind === 'production' && r.stock_posted
          ? `${App.esc(window.App.formatNum(r.finished_qty_mt, 2))} MT is taken back out of ${App.esc(r.tank_name || 'the output tank')}; raw material already used stays deducted`
          : kind === 'production'
            ? `nothing is added to stock and the batch is not moved to ${App.esc(r.tank_name || 'the output tank')}; raw material already used stays deducted`
            : `nothing is added to stock and the material is not unloaded into ${App.esc(r.tank_name || 'the storage tank')}`}.</div>
      </div>` : '';

    let decisionHtml;
    if (!isPending) {
      decisionHtml = `
        <h4 class="qc-subhead">QC decision</h4>
        ${detailGrid([
          ['Decision', statusBadge(r.status)],
          ['Decided by', App.esc(r.decided_by || '—')],
          ['Decided at', stampText(r.decided_at)],
          ['QC report', `<button type="button" class="btn btn-link qc-file-link" id="qc-file-open">${App.esc(r.file_name || '—')}</button>`]
        ])}
        <div class="qc-remarks"><span>QC remarks</span><p>${App.esc(r.remarks || '—')}</p></div>
        <div class="modal-actions"><button type="button" class="btn btn-outline" id="qc-close">Close</button></div>`;
    } else if (!canDecide()) {
      decisionHtml = `
        <div class="form-warning">Only QC staff or a manager can approve or reject. This ${kind === 'purchase' ? 'receipt' : 'batch'} stays under QC until they add remarks and a QC report.</div>
        <div class="modal-actions"><button type="button" class="btn btn-outline" id="qc-close">Close</button></div>`;
    } else {
      decisionHtml = `
        <form id="qc-form" novalidate>
          <h4 class="qc-subhead">QC decision</h4>
          <div class="form-group">
            <label for="qc-remarks" class="req">QC remarks</label>
            <textarea id="qc-remarks" rows="3" placeholder="${App.esc(remarksHint(kind, r))}"></textarea>
          </div>
          <div class="form-group" style="margin-top:12px;">
            <label for="qc-file" class="req">QC report file</label>
            <input type="file" id="qc-file" accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xls,.xlsx,.csv,.txt" style="padding:5px;" />
            <div class="field-hint">Lab test report or signed QC sheet, up to ${MAX_FILE_MB} MB.</div>
          </div>
          <div id="qc-error" class="form-error hidden" role="alert"></div>
          <div class="modal-actions">
            <button type="button" class="btn btn-outline" id="qc-close">Cancel</button>
            <button type="button" class="btn btn-danger" data-qc-decision="Rejected">Reject</button>
            <button type="button" class="btn btn-primary" data-qc-decision="Approved">${kind === 'production' && r.stock_posted ? 'Approve' : 'Approve &amp; add to stock'}</button>
          </div>
        </form>`;
    }

    const modal = App.openModal(`QC review · ${r.qc_no}`, `
      <div class="qc-review-head">
        <div>
          <strong>${App.esc(kind === 'purchase' ? `${r.material} · ${r.grn_no}` : `${r.grade} · ${r.batch_no}`)}</strong>
          <div class="page-subtitle">${kind === 'purchase' ? 'Incoming material' : 'Production batch'} · sent to QC ${stampText(r.requested_at)}</div>
        </div>
        ${statusBadge(r.status)}
      </div>
      ${details}
      ${materialsHtml}
      ${effectHtml}
      ${decisionHtml}
    `, { wide: true });

    modal.querySelector('#qc-close').addEventListener('click', App.closeModal);
    const fileBtn = modal.querySelector('#qc-file-open');
    if (fileBtn) fileBtn.addEventListener('click', () => openQcFile(r));

    const form = modal.querySelector('#qc-form');
    if (!form) return;
    const errBox = modal.querySelector('#qc-error');
    const showError = (msg) => {
      errBox.textContent = msg;
      errBox.classList.remove('hidden');
    };

    form.querySelectorAll('[data-qc-decision]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const decision = btn.dataset.qcDecision;
        const remarks = modal.querySelector('#qc-remarks').value.trim();
        const fileInput = modal.querySelector('#qc-file');
        const file = fileInput.files && fileInput.files[0];
        const missing = [];
        if (!remarks) missing.push('QC remarks');
        if (!file) missing.push('a QC report file');
        if (missing.length) {
          showError(`Add ${missing.join(' and ')} first. Until then this ${kind === 'purchase' ? 'receipt' : 'batch'} stays under QC.`);
          (remarks ? fileInput : modal.querySelector('#qc-remarks')).focus();
          return;
        }
        if (!/\.(pdf|png|jpe?g|webp|docx?|xlsx?|csv|txt)$/i.test(file.name)) {
          showError(`${file.name} cannot be used as a QC report. Attach a PDF, image, Word, Excel, CSV or text file.`);
          return;
        }
        if (file.size === 0) {
          showError(`${file.name} is empty. Attach the actual QC report.`);
          return;
        }
        if (file.size > MAX_FILE_MB * 1024 * 1024) {
          showError(`The QC file is ${(file.size / 1048576).toFixed(1)} MB. Attach a file of ${MAX_FILE_MB} MB or less.`);
          return;
        }

        const fileKey = `qc-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        form.querySelectorAll('button').forEach((b) => { b.disabled = true; });
        try {
          window.DB.decideQc({
            requestId: r.id,
            decision,
            remarks,
            fileName: file.name,
            fileType: file.type,
            fileSize: file.size,
            fileKey,
            decidedBy: (App.getUser() || {}).name || 'QC',
            role: (App.getUser() || {}).role
          });
        } catch (err) {
          form.querySelectorAll('button').forEach((b) => { b.disabled = false; });
          showError(err.message);
          return;
        }

        let stored = true;
        try {
          await QcFiles.save(fileKey, file);
        } catch (_) {
          stored = false;
        }
        App.closeModal();
        App.toast(decision === 'Approved'
          ? (kind === 'production' && r.stock_posted ? `${r.qc_no} approved. Stock unchanged.` : `${r.qc_no} approved. ${effect} added to inventory.`)
          : (kind === 'production' && r.stock_posted ? `${r.qc_no} rejected. ${App.formatNum(r.finished_qty_mt, 2)} MT taken out of stock.` : `${r.qc_no} rejected. Nothing was added to stock.`), 'success');
        if (!stored) App.toast('The QC file name was recorded, but this browser could not keep a copy of the file.', 'error');
        App.navigate('qc', returnTo);
      });
    });
  }

  window.App.QcFiles = QcFiles;
})();
