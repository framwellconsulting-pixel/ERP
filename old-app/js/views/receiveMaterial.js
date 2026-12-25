/**
 * Goods Receipt (GRN) tab of the Purchases page (guided by PDF Page 5).
 * A receipt can be raised against an open purchase-order line, which updates the PO's received quantity.
 */
(function () {
  window.App.purchaseTabs = window.App.purchaseTabs || {};
  window.App.purchaseTabs.grn = async function (container, params = {}) {
    const App = window.App;
    const { suppliers, rawTanks, recentReceipts, drafts, draft, nextGrnNo, purchaseRates, openPoItems } = await window.DB.getGrnContext(params.draftId);

    // The numbers shown are a preview; the database gives out the real ones when the receipt is saved.
    const grnNo = draft ? draft.grn_no : nextGrnNo;
    const nowStr = window.DB.nowStamp();
    const DEFAULT_TARE_KG = 12400;

    container.innerHTML = `
      <p class="page-subtitle tab-intro">A confirmed receipt goes to QC first. The material is unloaded into its tank and added to stock only after QC approves it; if QC rejects it, stock does not change. Every receipt gets a lot number for tracing. Pick an open purchase order to receive against it.</p>

      <div class="stepper">
        <div class="step-pill done">1. Truck arrives · enter challan</div>
        <div class="step-pill done">2. Weigh in / out</div>
        <div class="step-pill active">3. Confirm receipt · QC check</div>
        <div class="step-pill">4. QC approves · unload to tank, stock updated</div>
      </div>

      <div class="workspace-split">
        <!-- Main GRN Form -->
        <div class="card">
          <form id="grn-form">
            <div class="form-section">
              <h3 class="section-title">Receipt details</h3>
              <div class="form-grid-3">
                <div class="form-group">
                  <label>Receipt no. (auto)</label>
                  <input type="text" id="g-no" value="${App.esc(grnNo)}" readonly />
                </div>
                <div class="form-group">
                  <label>Lot no. (auto)</label>
                  <input type="text" id="g-lot" value="" readonly />
                </div>
                <div class="form-group">
                  <label>Date · time</label>
                  <input type="text" id="g-date" value="${nowStr}" readonly />
                </div>
              </div>

              <div class="form-grid-3" style="margin-top:12px;">
                <div class="form-group">
                  <label>Material</label>
                  <select id="g-mat" required>
                    <option value="Bitumen">Bitumen</option>
                    <option value="Emulsifier">Emulsifier</option>
                    <option value="Acid">Acid</option>
                    <option value="Latex">Latex</option>
                    <option value="Polymer">Polymer</option>
                    <option value="Extender oil">Extender oil</option>
                    <option value="Stabiliser">Stabiliser</option>
                  </select>
                </div>
                <div class="form-group">
                  <label>Supplier</label>
                  <select id="g-sup" required>
                    ${suppliers.map((s) => `<option value="${s.id}">${App.esc(s.name)}</option>`).join('')}
                  </select>
                </div>
                <div class="form-group">
                  <label>Challan / invoice no.</label>
                  <input type="text" id="g-challan" placeholder="Type or scan" required />
                </div>
              </div>

              <div class="form-grid-2" style="margin-top:12px;">
                <div class="form-group">
                  <label>Vehicle no.</label>
                  <input type="text" id="g-vehicle" placeholder="XX-00-XX-0000" required />
                </div>
                <div class="form-group">
                  <label for="g-po">Against purchase order</label>
                  <select id="g-po">
                    <option value="">No PO (spot purchase)</option>
                    ${openPoItems
                      .map((it) => {
                        const dec = it.unit === 'MT' ? 2 : 0;
                        const pending = Math.max(0, it.qty - it.received_qty - it.under_qc_qty);
                        const qcNote = it.under_qc_qty > 0 ? ` (+${App.formatNum(it.under_qc_qty, dec)} under QC)` : '';
                        return `<option value="${it.id}">${App.esc(it.po_no)} · ${App.esc(it.material)} · ${App.formatNum(pending, dec)} ${App.esc(it.unit)} pending${qcNote}</option>`;
                      })
                      .join('')}
                  </select>
                </div>
              </div>
            </div>

            <div class="form-section">
              <h3 class="section-title">Quantity</h3>
              <div class="form-grid-3">
                <div class="form-group">
                  <label>Qty as per challan (MT)</label>
                  <input type="number" step="0.001" min="0" id="g-challan-qty" placeholder="0.00" required />
                </div>
                <div class="form-group">
                  <label>Gross weight (kg)</label>
                  <input type="number" step="1" min="0" id="g-gross" placeholder="0" required />
                </div>
                <div class="form-group">
                  <label>Tare weight (kg)</label>
                  <input type="number" step="1" min="0" id="g-tare" placeholder="0" required />
                </div>
              </div>
              <div class="form-grid-2" style="margin-top:12px;">
                <div class="form-group">
                  <label>Net received (MT, auto)</label>
                  <input type="text" id="g-net-mt" readonly />
                </div>
                <div class="form-group">
                  <label>Variance vs challan</label>
                  <input type="text" id="g-variance" readonly />
                </div>
              </div>
              <div id="g-var-warn" class="form-warning hidden"></div>
            </div>

            <div class="form-section">
              <h3 class="section-title">Cost</h3>
              <div class="form-grid-3">
                <div class="form-group">
                  <label id="g-rate-label">Rate (₹ per MT)</label>
                  <input type="number" step="0.01" min="0" id="g-rate" required />
                </div>
                <div class="form-group">
                  <label>Freight &amp; other charges (₹)</label>
                  <input type="number" step="1" min="0" id="g-freight" value="0" />
                </div>
                <div class="form-group">
                  <label>Non-claimable tax (₹)</label>
                  <input type="number" step="1" min="0" id="g-tax" value="0" />
                </div>
              </div>
              <div class="form-grid-2" style="margin-top:12px;">
                <div class="form-group">
                  <label>Landed cost per unit (auto)</label>
                  <input type="text" id="g-landed" readonly />
                </div>
              </div>
            </div>

            <div class="form-section">
              <h3 class="section-title">Quality &amp; storage</h3>
              <div class="form-grid-3">
                <div class="form-group">
                  <label>Grade / viscosity</label>
                  <select id="g-grade">
                    <option value="VG-30">VG-30</option>
                    <option value="VG-10">VG-10</option>
                    <option value="VG-40">VG-40</option>
                    <option value="SBS Linear">SBS Linear</option>
                    <option value="Standard">Standard</option>
                  </select>
                </div>
                <div class="form-group">
                  <label>Temperature (°C)</label>
                  <input type="number" step="1" id="g-temp" placeholder="Optional" />
                </div>
                <div class="form-group">
                  <label>Test certificate</label>
                  <input type="file" id="g-cert" style="padding:5px;" />
                </div>
              </div>

              <div class="form-grid-2" style="margin-top:12px;">
                <div class="form-group">
                  <label for="g-qc-note">QC status</label>
                  <input type="text" id="g-qc-note" value="Sent to QC on confirm" readonly />
                </div>
                <div class="form-group">
                  <label>Storage tank (unload after QC approval)</label>
                  <select id="g-tank" required>
                    ${rawTanks
                      .map(
                        (t) =>
                          `<option value="${t.id}" ${t.category === 'bitumen' && t.id === 2 ? 'selected' : ''}>${App.esc(t.name)} (${Math.round((t.current_mt / t.capacity_mt) * 100)}%)</option>`
                      )
                      .join('')}
                  </select>
                </div>
              </div>

              <div class="form-group" style="margin-top:12px;">
                <label>Remarks</label>
                <input type="text" id="g-remarks" placeholder="Optional inspection or tanker notes" />
              </div>
            </div>

            <div style="display:flex;gap:10px;flex-wrap:wrap;">
              <button type="button" class="btn btn-outline" id="g-draft-btn" data-once>Save draft</button>
              <button type="submit" class="btn btn-primary" id="g-confirm-btn">Confirm receipt &amp; send to QC</button>
              ${draft ? '<button type="button" class="btn btn-ghost" id="g-new-btn">New blank</button><button type="button" class="btn btn-ghost" id="g-delete-btn">Delete draft</button>' : ''}
            </div>
          </form>
        </div>

        <!-- Right Side Live Panels -->
        <div class="side-stack">
          <div class="card">
            <h3 class="card-title">Stock preview (after QC approval)</h3>
            <div id="stock-preview-box"></div>
          </div>

          <div class="card">
            <h3 class="card-title">What happens on confirm</h3>
            <p class="page-subtitle" style="line-height:1.6;">
              Lot created and tagged <strong>Under QC</strong> · request sent to the QC dashboard · stock, tank level and the PO line stay unchanged.
              When QC approves with remarks and a QC report, raw stock and the tank level go up, the lot becomes usable for batches, and the PO line is received. If QC rejects, the material is not unloaded and stock is not added.
            </p>
          </div>

          ${drafts.length ? `<div class="card">
            <h3 class="card-title">Draft receipts</h3>
            ${drafts.map((d) => `<div class="cost-row"><span><strong>…${App.esc(d.grn_no.slice(-3))}</strong> · ${App.esc(d.material)} · ${App.formatNum(d.net_mt, 2)} MT</span>
              ${draft && d.id === draft.id ? '<span class="page-subtitle">open</span>' : `<button type="button" class="btn btn-outline btn-sm" data-open-draft="${d.id}">Open</button>`}</div>`).join('')}
          </div>` : ''}

          <div class="card">
            <h3 class="card-title">Recent receipts</h3>
            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>GRN</th>
                    <th>Material</th>
                    <th>Qty</th>
                    <th>QC</th>
                  </tr>
                </thead>
                <tbody>
                  ${recentReceipts
                    .map(
                      (r) => `
                      <tr>
                        <td><strong>…${App.esc(r.grn_no.slice(-3))}</strong></td>
                        <td>${App.esc(r.material)}</td>
                        <td>${r.net_mt < 1 ? `${App.formatNum(r.net_mt * 1000, 0)} kg` : `${App.formatNum(r.net_mt, 1)} MT`}</td>
                        <td>${`<span class="badge ${r.qc_result === 'Accepted' ? 'badge-success' : r.qc_result === 'Hold' || r.qc_result === 'Under QC' ? 'badge-warning' : 'badge-danger'}">${r.qc_result === 'Accepted' ? 'OK' : App.esc(r.qc_result)}</span>`}</td>
                      </tr>`
                    )
                    .join('')}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    `;

    function updateMaterialControls() {
      const material = document.getElementById('g-mat').value;
      const category = material === 'Bitumen' ? 'bitumen' : material === 'Polymer' ? 'polymer' : 'chemical';
      const tankSelect = document.getElementById('g-tank');
      const currentTankId = Number(tankSelect.value);
      const compatibleTanks = rawTanks.filter((tank) => tank.category === category);
      const selectedTank = compatibleTanks.find((tank) => tank.id === currentTankId) || compatibleTanks[0];
      tankSelect.innerHTML = compatibleTanks
        .map((tank) => {
          const pct = Math.round((tank.current_mt / tank.capacity_mt) * 100);
          return `<option value="${tank.id}" ${selectedTank && tank.id === selectedTank.id ? 'selected' : ''}>${App.esc(tank.name)} (${pct}%)</option>`;
        })
        .join('');

      // The last rate paid to a supplier, before freight and tax: those are entered separately below.
      document.getElementById('g-rate').value = purchaseRates[material] || '';

      const gradeOptions = material === 'Bitumen'
        ? ['VG-30', 'VG-10', 'VG-40']
        : material === 'Polymer'
          ? ['SBS Linear', 'Standard']
          : ['Standard'];
      const gradeSelect = document.getElementById('g-grade');
      gradeSelect.innerHTML = gradeOptions
        .map((grade, index) => `<option value="${App.esc(grade)}" ${index === 0 ? 'selected' : ''}>${App.esc(grade)}</option>`)
        .join('');
    }

    function recalcAll() {
      const mat = document.getElementById('g-mat').value;
      document.getElementById('g-lot').value = window.DB.lotNoFor(mat, grnNo);

      const isBitumen = mat === 'Bitumen';
      document.getElementById('g-rate-label').textContent = isBitumen ? 'Rate (₹ per MT)' : 'Rate (₹ per kg)';

      const challanQty = parseFloat(document.getElementById('g-challan-qty').value) || 0;
      const grossKg = parseFloat(document.getElementById('g-gross').value) || 0;
      const tareKg = parseFloat(document.getElementById('g-tare').value) || 0;
      const netMt = Math.max(0, (grossKg - tareKg) / 1000);
      // Small loads need the kilograms: 2 decimals of MT would turn 125 kg into 0.13 MT.
      const mt = (n) => n.toFixed(Math.abs(n * 100 - Math.round(n * 100)) < 1e-6 ? 2 : 3);
      document.getElementById('g-net-mt').value = mt(netMt);

      const diffMt = Math.round((netMt - challanQty) * 1000) / 1000;
      const diffPct = challanQty > 0 ? (diffMt / challanQty) * 100 : 0;
      document.getElementById('g-variance').value = challanQty > 0
        ? `${diffMt >= 0 ? '+' : ''}${mt(diffMt)} MT (${diffPct >= 0 ? '+' : ''}${diffPct.toFixed(1)}%)`
        : 'Enter the challan quantity';

      const warnEl = document.getElementById('g-var-warn');
      if (netMt > 0 && !(challanQty > 0)) {
        warnEl.textContent = 'The challan quantity is 0, so the weight cannot be checked against it.';
        warnEl.classList.remove('hidden');
      } else if (netMt > 0 && Math.abs(diffPct) > 2) {
        warnEl.textContent = `Shortage / excess (${diffPct.toFixed(1)}%) exceeds ±2.0% tolerance.`;
        warnEl.classList.remove('hidden');
      } else {
        warnEl.classList.add('hidden');
      }

      const rate = parseFloat(document.getElementById('g-rate').value) || 0;
      const freight = parseFloat(document.getElementById('g-freight').value) || 0;
      const tax = parseFloat(document.getElementById('g-tax').value) || 0;
      const units = isBitumen ? netMt : netMt * 1000;
      const landed = units > 0 ? rate + (freight + tax) / units : rate;
      document.getElementById('g-landed').value = `${App.formatINR(landed)} / ${isBitumen ? 'MT' : 'kg'}`;

      const tankId = Number(document.getElementById('g-tank').value);
      const tank = rawTanks.find((t) => t.id === tankId);
      const previewBox = document.getElementById('stock-preview-box');
      if (tank) {
        const nowPct = Math.min(100, Math.round((tank.current_mt / tank.capacity_mt) * 100));
        const afterMt = tank.current_mt + netMt;
        const afterPct = Math.min(100, Math.round((afterMt / tank.capacity_mt) * 100));
        const held = tank.under_qc_mt || 0; // already promised to receipts waiting for QC
        const freeSpace = Math.max(0, tank.capacity_mt - tank.current_mt - held);
        const overflow = netMt > freeSpace + 1e-9;

        previewBox.innerHTML = `
          <div class="tank-item">
            <div class="tank-row">
              <span>${App.esc(tank.name)} – now</span>
              <span class="${nowPct <= tank.reorder_pct ? 'low-flag' : ''}">${nowPct}%</span>
            </div>
            <div class="progress-track">
              <div class="progress-fill ${nowPct <= tank.reorder_pct ? 'low' : ''}" style="width:${nowPct}%"></div>
            </div>
          </div>
          <div class="tank-item" style="margin-top:12px;">
            <div class="tank-row">
              <span>After QC approves this receipt</span>
              <strong>${afterPct}%</strong>
            </div>
            <div class="progress-track">
              <div class="progress-fill preview" style="width:${afterPct}%"></div>
            </div>
          </div>
          <p class="page-subtitle" style="margin-top:10px;">
            Tank capacity: ${tank.capacity_mt} MT · Free space: ${freeSpace.toFixed(1)} MT${held > 0 ? ` (${held.toFixed(1)} MT held for items under QC)` : ''}.
          </p>
          ${overflow ? `<div class="form-warning">Load (${netMt.toFixed(1)} MT) exceeds free space (${freeSpace.toFixed(1)} MT)!</div>` : ''}
        `;
      }

      return { netMt, landed, isBitumen };
    }

    // The automatic remark goes when the PO line goes; a remark someone typed stays.
    function clearPoRemark() {
      const remarks = document.getElementById('g-remarks');
      if (/^Against PO-[\d-]+$/.test(remarks.value.trim())) remarks.value = '';
    }

    function applyPoLine() {
      const poItem = openPoItems.find((it) => String(it.id) === document.getElementById('g-po').value);
      clearPoRemark();
      if (!poItem) return;
      document.getElementById('g-mat').value = poItem.material;
      updateMaterialControls();
      if (suppliers.some((sup) => sup.id === poItem.supplier_id)) document.getElementById('g-sup').value = poItem.supplier_id;
      const pending = Math.max(0, poItem.qty - poItem.received_qty - poItem.under_qc_qty);
      const pendingMt = poItem.unit === 'MT' ? pending : pending / 1000;
      const tareBox = document.getElementById('g-tare');
      if (tareBox.value === '') tareBox.value = DEFAULT_TARE_KG;
      document.getElementById('g-challan-qty').value = Number(pendingMt.toFixed(3));
      document.getElementById('g-gross').value = Math.round((parseFloat(tareBox.value) || 0) + pendingMt * 1000);
      document.getElementById('g-rate').value = poItem.rate;
      document.getElementById('g-remarks').value = `Against ${poItem.po_no}`;
    }

    if (draft) document.getElementById('g-mat').value = draft.material;
    updateMaterialControls();
    if (draft) {
      const set = (id, value) => { document.getElementById(id).value = value === null || value === undefined ? '' : value; };
      set('g-sup', draft.supplier_id);
      set('g-challan', draft.challan_no);
      set('g-vehicle', draft.vehicle_no);
      set('g-po', openPoItems.some((it) => it.id === draft.po_item_id) ? draft.po_item_id : '');
      set('g-challan-qty', draft.challan_qty_mt || '');
      set('g-gross', draft.gross_kg || '');
      set('g-tare', draft.gross_kg || draft.tare_kg ? draft.tare_kg : '');
      set('g-rate', draft.rate || '');
      set('g-freight', draft.freight);
      set('g-tax', draft.non_claimable_tax);
      set('g-grade', draft.grade_viscosity);
      set('g-temp', draft.temp_c);
      set('g-tank', draft.tank_id);
      set('g-remarks', draft.remarks);
    } else if (params.poItemId && openPoItems.some((it) => it.id === Number(params.poItemId))) {
      document.getElementById('g-po').value = String(params.poItemId);
      applyPoLine();
    }
    recalcAll();

    document.getElementById('g-po').addEventListener('change', () => {
      applyPoLine();
      recalcAll();
    });

    document.getElementById('g-mat').addEventListener('change', () => {
      const poSelect = document.getElementById('g-po');
      const poItem = openPoItems.find((it) => String(it.id) === poSelect.value);
      if (poItem && poItem.material !== document.getElementById('g-mat').value) {
        poSelect.value = '';
        clearPoRemark();
        App.toast('Material changed, so the receipt is no longer linked to the PO line.');
      }
      updateMaterialControls();
      recalcAll();
    });

    ['g-challan-qty', 'g-gross', 'g-tare', 'g-rate', 'g-freight', 'g-tax', 'g-tank'].forEach((id) => {
      const el = document.getElementById(id);
      el.addEventListener('input', recalcAll);
      el.addEventListener('change', recalcAll);
    });

    async function saveReceipt(isConfirm) {
      const mat = document.getElementById('g-mat').value;
      const supId = Number(document.getElementById('g-sup').value);
      const challanNo = document.getElementById('g-challan').value.trim();
      const vehicleNo = document.getElementById('g-vehicle').value.trim();
      const challanQty = parseFloat(document.getElementById('g-challan-qty').value) || 0;
      const grossKg = parseFloat(document.getElementById('g-gross').value) || 0;
      const tareKg = parseFloat(document.getElementById('g-tare').value) || 0;
      const rate = parseFloat(document.getElementById('g-rate').value) || 0;
      const freight = parseFloat(document.getElementById('g-freight').value) || 0;
      const tax = parseFloat(document.getElementById('g-tax').value) || 0;
      const grade = document.getElementById('g-grade').value;
      const temp = document.getElementById('g-temp').value;
      const tempC = temp === '' ? null : parseFloat(temp);
      const certInput = document.getElementById('g-cert');
      const certName = certInput.files && certInput.files[0] ? certInput.files[0].name : (draft && draft.test_cert_name) || '';
      const tankId = Number(document.getElementById('g-tank').value);
      const remarks = document.getElementById('g-remarks').value.trim();

      const calc = recalcAll();
      if (isConfirm && calc.netMt <= 0) {
        App.toast('Net received quantity must be greater than 0.', 'error');
        return;
      }

      let saved;
      try {
        saved = await window.DB.saveReceipt({
          isConfirm,
          draftId: draft ? draft.id : null,
          material: mat,
          supplierId: supId,
          challanNo,
          vehicleNo,
          challanQty,
          grossKg,
          tareKg,
          rate,
          freight,
          tax,
          grade,
          tempC,
          certName,
          receivedBy: App.getUser() ? App.getUser().name : 'Stores',
          tankId,
          remarks,
          poItemId: document.getElementById('g-po').value ? Number(document.getElementById('g-po').value) : null
        });
      } catch (err) {
        console.error('Receipt save failed:', err);
        App.toast(`Receipt was not saved: ${err.message}`, 'error');
        return;
      }

      App.toast(
        isConfirm
          ? `Receipt ${saved.grnNo} sent to QC (${saved.qcNo}). Stock is added once QC approves it.`
          : `Receipt ${saved.grnNo} saved as draft. Open it from Draft receipts to finish it.`,
        'success'
      );
      App.navigate('purchases', { tab: 'grn' });
    }

    container.querySelectorAll('[data-open-draft]').forEach((btn) => {
      btn.addEventListener('click', () => App.navigate('purchases', { tab: 'grn', draftId: Number(btn.dataset.openDraft) }));
    });
    if (draft) {
      document.getElementById('g-new-btn').addEventListener('click', () => App.navigate('purchases', { tab: 'grn' }));
      document.getElementById('g-delete-btn').addEventListener('click', () => {
        if (!confirm(`Delete draft receipt ${draft.grn_no}? Stock is not affected.`)) return;
        try {
          window.DB.deleteReceiptDraft(draft.id);
          App.toast(`Draft ${draft.grn_no} deleted.`, 'success');
        } catch (err) {
          App.toast(err.message, 'error');
        }
        App.navigate('purchases', { tab: 'grn' });
      });
    }
    document.getElementById('g-draft-btn').addEventListener('click', () => saveReceipt(false));
    document.getElementById('grn-form').addEventListener('submit', (e) => {
      e.preventDefault();
      saveReceipt(true);
    });
  };
})();
