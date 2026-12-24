/**
 * New Production Batch View (PDF Page 1: Line 1 Emulsion & Page 6: Line 2 PMB).
 */
(function () {
  let activeLine = 'Line 1';
  let editingDraftId = null;
  window.App.sessionResets.push(() => { activeLine = 'Line 1'; editingDraftId = null; });

  const LINE_DEFAULTS = {
    'Line 1': [
      { material: 'Water', qty: 0, unit: 'L' },
      { material: 'Emulsifier', qty: 0, unit: 'kg' },
      { material: 'Acid', qty: 0, unit: 'kg' },
      { material: 'Latex', qty: 0, unit: 'kg' }
    ],
    'Line 2': [
      { material: 'Polymer', qty: 0, unit: 'kg' },
      { material: 'Extender oil', qty: 0, unit: 'kg' },
      { material: 'Stabiliser', qty: 0, unit: 'kg' }
    ]
  };

  window.App.views['production-batch'] = async function (container) {
    const App = window.App;
    const ctx = await window.DB.getBatchContext(activeLine, editingDraftId);
    const { tanks, recentEntries, nextBatchNo, fifoRates, bitumenTankLots, draft, draftMaterials } = ctx;

    if (draft) activeLine = draft.line;
    else editingDraftId = null; // submitted or removed meanwhile, e.g. in another tab: start a new batch
    const materials = window.DB.MATERIALS.filter((m) => m.name !== 'Bitumen');
    const rateText = (rate) => (rate > 0 && rate < 1 ? App.formatMoney(rate) : App.formatINR(rate)); // water costs ₹ 0.25 per litre

    function getLotAndRate(material, tankId) {
      if (material === 'Bitumen' && tankId && bitumenTankLots[tankId]) {
        return { lotNo: bitumenTankLots[tankId].lot_no, rate: bitumenTankLots[tankId].landed_rate };
      }
      const key = Object.keys(fifoRates).find((k) => k.toLowerCase() === material.toLowerCase());
      if (key) {
        return { lotNo: fifoRates[key].lot_no, rate: fifoRates[key].landed_rate };
      }
      return { lotNo: 'Auto', rate: 0 };
    }

    const bitumenTanks = tanks.filter((t) => t.category === 'bitumen');
    const outputTanks = tanks.filter((t) =>
      activeLine === 'Line 1' ? t.category === 'finished_emulsion' : t.category === 'finished_pmb'
    );

    const sideTanks = tanks.filter((t) => {
      if (t.category === 'bitumen') return true;
      if (activeLine === 'Line 1') return t.category === 'chemical' || t.category === 'finished_emulsion';
      return t.category === 'polymer' || t.category === 'finished_pmb';
    });

    const batchNo = draft ? draft.batch_no : nextBatchNo;
    const inputRows = draftMaterials.length
      ? draftMaterials.map((m) => ({ material: m.material, qty: m.qty, unit: m.unit }))
      : LINE_DEFAULTS[activeLine].map((x) => ({ ...x }));

    const grades = activeLine === 'Line 1' ? ['RS', 'MS', 'SS'] : ['PMB 40', 'PMB 70', 'PMB 120'];

    container.innerHTML = `
      <div class="page-header">
        <div>
          <h2>New production batch</h2>
          <p class="page-subtitle">Fields adapt to the selected production line. Tablet-friendly.</p>
        </div>
      </div>

      <div class="tab-bar">
        <button class="tab-btn ${activeLine === 'Line 1' ? 'active' : ''}" data-line="Line 1">
          Line 1 · Bitumen Emulsion
        </button>
        <button class="tab-btn ${activeLine === 'Line 2' ? 'active' : ''}" data-line="Line 2">
          Line 2 · PMB
        </button>
      </div>

      <div class="workspace-split">
        <!-- Main Form -->
        <div class="card">
          <form id="batch-form">
            <div class="form-section">
              <h3 class="section-title">1. Batch details</h3>
              <div class="form-grid-3">
                <div class="form-group">
                  <label>Batch no. (auto)</label>
                  <input type="text" id="b-no" value="${App.esc(batchNo)}" readonly />
                </div>
                <div class="form-group">
                  <label>${activeLine === 'Line 1' ? 'Emulsion grade' : 'PMB grade'}</label>
                  <select id="b-grade" required>
                    <option value="">Select grade</option>
                    ${grades
                      .map((g) => `<option value="${g}" ${draft && draft.grade === g ? 'selected' : ''}>${g}</option>`)
                      .join('')}
                  </select>
                </div>
                <div class="form-group">
                  <label>Output tank</label>
                  <select id="b-out-tank" required>
                    ${outputTanks
                      .map(
                        (t) =>
                          `<option value="${t.id}" ${draft && draft.output_tank_id === t.id ? 'selected' : ''}>${App.esc(t.name)} (${Math.round((t.current_mt / t.capacity_mt) * 100)}%)</option>`
                      )
                      .join('')}
                  </select>
                </div>
              </div>
            </div>

            <div class="form-section">
              <h3 class="section-title">2. Raw material used</h3>
              <div class="form-grid-3">
                <div class="form-group">
                  <label>Bitumen source tank</label>
                  <select id="b-bit-tank" required>
                    ${bitumenTanks
                      .map(
                        (t) =>
                          `<option value="${t.id}" ${draft && draft.bitumen_tank_id === t.id ? 'selected' : ''}>${App.esc(t.name)} (${App.formatNum(t.current_mt, 1)} MT)</option>`
                      )
                      .join('')}
                  </select>
                </div>
                <div class="form-group">
                  <label>Bitumen qty (MT)</label>
                  <input type="number" step="0.01" min="0" id="b-bit-qty" value="${(draft && draft.bitumen_qty_mt) || ''}" placeholder="0.00" required />
                </div>
                <div class="form-group">
                  <label>Bitumen temp (°C)</label>
                  <input type="number" step="1" id="b-bit-temp" value="${draft ? draft.bitumen_temp_c : activeLine === 'Line 1' ? '142' : '175'}" />
                </div>
              </div>

              ${
                activeLine === 'Line 1'
                  ? `
                  <div class="form-grid-3" style="margin-top:12px;">
                    <div class="form-group">
                      <label>Soap solution pH</label>
                      <input type="number" step="0.1" id="b-soap-ph" value="${draft ? draft.soap_ph : '2.4'}" />
                    </div>
                  </div>`
                  : `
                  <div class="form-grid-2" style="margin-top:12px;">
                    <div class="form-group">
                      <label>Blending temp (°C)</label>
                      <input type="number" step="1" id="b-blend-temp" value="${draft ? draft.blending_temp_c : '180'}" />
                    </div>
                    <div class="form-group">
                      <label>Mixing time (min)</label>
                      <input type="number" step="1" id="b-mix-time" value="${draft ? draft.mixing_time_min : '90'}" />
                    </div>
                  </div>`
              }
            </div>

            <div class="form-section">
              <h3 class="section-title">3. ${activeLine === 'Line 1' ? 'Water, emulsifier & chemicals' : 'Polymer & additives'}</h3>
              <div class="table-wrap">
                <table id="inputs-table">
                  <thead>
                    <tr>
                      <th>Input</th>
                      <th style="width:110px;">Qty</th>
                      <th style="width:70px;">Unit</th>
                      <th>Lot (FIFO)</th>
                      <th>Rate (₹)</th>
                      <th>Cost (₹)</th>
                    </tr>
                  </thead>
                  <tbody id="inputs-tbody"></tbody>
                </table>
              </div>
              <div style="display:flex;justify-content:space-between;align-items:center;margin-top:10px;flex-wrap:wrap;gap:8px;">
                <button type="button" class="btn btn-outline btn-sm" id="add-chem-btn">
                  + Add ${activeLine === 'Line 1' ? 'chemical' : 'additive'}
                </button>
                <span class="page-subtitle" id="auto-pct-label">Bitumen %: 0.0%</span>
              </div>
            </div>

            <div class="form-section">
              <h3 class="section-title">4. Output</h3>
              <div class="form-grid-3">
                <div class="form-group">
                  <label>Finished qty (MT)</label>
                  <input type="number" step="0.01" min="0" id="b-fin-qty" value="${(draft && draft.finished_qty_mt) || ''}" placeholder="0.00" required />
                </div>
                <div class="form-group">
                  <label>Start – End time</label>
                  <input type="text" id="b-time" placeholder="hh:mm – hh:mm" value="${draft ? App.esc((draft.start_time || '') + (draft.end_time ? ' – ' + draft.end_time : '')) : ''}" />
                </div>
                <div class="form-group">
                  <label for="b-qc-note">${activeLine === 'Line 1' ? 'QC (residue, viscosity, sieve)' : 'QC (softening pt, elastic recovery)'}</label>
                  <input type="text" id="b-qc-note" value="Sent to QC on submit" readonly />
                </div>
              </div>
              <div class="form-group" style="margin-top:12px;">
                <label>Remarks</label>
                <textarea id="b-remarks" rows="2" placeholder="Optional shift / process remarks">${draft ? App.esc(draft.remarks || '') : ''}</textarea>
              </div>
            </div>

            <div style="display:flex;gap:10px;flex-wrap:wrap;">
              <button type="button" class="btn btn-outline" id="save-draft-btn" data-once>Save draft</button>
              <button type="submit" class="btn btn-primary" id="submit-batch-btn">Submit batch &amp; send to QC</button>
              ${editingDraftId ? '<button type="button" class="btn btn-outline" id="cancel-draft-btn">New Blank</button>' : ''}
            </div>
          </form>
        </div>

        <!-- Right Side Live Panels -->
        <div class="side-stack">
          <div class="card">
            <h3 class="card-title">Live tank levels</h3>
            ${sideTanks
              .map((t) => {
                const pct = Math.min(100, Math.round((t.current_mt / t.capacity_mt) * 100));
                const isLow = pct <= t.reorder_pct;
                return `
                  <div class="tank-item">
                    <div class="tank-row">
                      <span>${App.esc(t.name)}</span>
                      <span class="${isLow ? 'low-flag' : ''}">${pct}%${isLow ? ' · LOW' : ''}</span>
                    </div>
                    <div class="progress-track">
                      <div class="progress-fill ${isLow ? 'low' : ''}" style="width:${pct}%"></div>
                    </div>
                  </div>`;
              })
              .join('')}
          </div>

          <div class="card">
            <h3 class="card-title">Batch cost (auto)</h3>
            <div class="cost-row">
              <span>Bitumen</span>
              <strong id="cost-bitumen">₹ 0</strong>
            </div>
            <div class="cost-row">
              <span>${activeLine === 'Line 1' ? 'Water, emulsifier, chemicals' : 'Polymer, additives'}</span>
              <strong id="cost-additives">₹ 0</strong>
            </div>
            <div class="cost-row total">
              <span>Total raw material</span>
              <span id="cost-total">₹ 0</span>
            </div>
            <div class="cost-row" style="border-bottom:none;">
              <span>Cost per MT output</span>
              <strong id="cost-per-mt">₹ 0</strong>
            </div>
            <p class="page-subtitle" style="margin-top:8px;">Rates come automatically from oldest available lots (FIFO).</p>
            <p class="page-subtitle" style="margin-top:6px;">On submit, raw material is taken from stock and the batch goes to QC. Finished output is added to the output tank only after QC approves it.</p>
          </div>

          <div class="card">
            <h3 class="card-title">My last entries (${activeLine})</h3>
            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Batch</th>
                    <th>Grade</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  ${recentEntries
                    .map(
                      (r) => `
                      <tr class="clickable-row" data-draft-id="${r.id}" data-status="${r.status}">
                        <td><strong>${App.esc(r.batch_no.slice(-6))}</strong></td>
                        <td>${App.esc(r.grade || '—')}</td>
                        <td><span class="badge ${r.status === 'Done' ? 'badge-success' : r.status === 'Draft' ? 'badge-neutral' : r.status === 'QC fail' ? 'badge-danger' : 'badge-warning'}">${App.esc(r.status)}</span></td>
                      </tr>`
                    )
                    .join('')}
                </tbody>
              </table>
            </div>
            <p class="page-subtitle" style="margin-top:8px;">Click a Draft row to resume editing.</p>
          </div>
        </div>
      </div>
    `;

    const tbody = document.getElementById('inputs-tbody');

    function renderInputRow(item) {
      const { lotNo, rate } = getLotAndRate(item.material);
      // Older drafts may hold a name that is not in the list: keep it visible so it can be corrected.
      const known = !item.material || materials.some((m) => m.name === item.material);
      const unitOf = (name) => (name ? window.DB.materialInfo(name).unit : '');
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td><select class="inp-mat" aria-label="Material" style="min-height:40px;">
          <option value="">Choose material</option>
          ${known ? '' : `<option selected>${App.esc(item.material)}</option>`}
          ${materials.map((m) => `<option ${m.name === item.material ? 'selected' : ''}>${App.esc(m.name)}</option>`).join('')}
        </select></td>
        <td><input type="number" step="0.01" min="0" class="inp-qty" value="${item.qty}" style="min-height:40px;" /></td>
        <td class="inp-unit">${App.esc(unitOf(item.material))}</td>
        <td><code class="inp-lot">${App.esc(lotNo)}</code></td>
        <td class="inp-rate" data-rate="${rate}">${rateText(rate)}</td>
        <td class="inp-cost">₹ 0</td>
      `;
      tbody.appendChild(tr);

      const matInput = tr.querySelector('.inp-mat');
      const qtyInput = tr.querySelector('.inp-qty');
      matInput.addEventListener('change', () => {
        const info = getLotAndRate(matInput.value.trim());
        tr.querySelector('.inp-lot').textContent = info.lotNo;
        tr.querySelector('.inp-unit').textContent = unitOf(matInput.value);
        const rateEl = tr.querySelector('.inp-rate');
        rateEl.dataset.rate = info.rate;
        rateEl.textContent = rateText(info.rate);
        recalcCosts();
      });
      qtyInput.addEventListener('input', recalcCosts);
    }

    inputRows.forEach(renderInputRow);

    function recalcCosts() {
      const bitTankId = document.getElementById('b-bit-tank').value;
      const bitQty = parseFloat(document.getElementById('b-bit-qty').value) || 0;
      const finQty = parseFloat(document.getElementById('b-fin-qty').value) || 0;
      const bitInfo = getLotAndRate('Bitumen', bitTankId);
      const bitCost = bitQty * bitInfo.rate;

      let addCost = 0;
      let polymerKg = 0;
      let totalInputKg = bitQty * 1000;

      tbody.querySelectorAll('tr').forEach((tr) => {
        const mat = tr.querySelector('.inp-mat').value.trim();
        const qty = parseFloat(tr.querySelector('.inp-qty').value) || 0;
        const rate = parseFloat(tr.querySelector('.inp-rate').dataset.rate) || 0;
        const cost = qty * rate;
        tr.querySelector('.inp-cost').textContent = App.formatINR(cost);
        addCost += cost;
        totalInputKg += qty;
        if (mat.toLowerCase().includes('polymer')) polymerKg += qty;
      });

      const totalCost = bitCost + addCost;
      const costPerMt = finQty > 0 ? totalCost / finQty : 0;

      document.getElementById('cost-bitumen').textContent = App.formatINR(bitCost);
      document.getElementById('cost-additives').textContent = App.formatINR(addCost);
      document.getElementById('cost-total').textContent = App.formatINR(totalCost);
      document.getElementById('cost-per-mt').textContent = App.formatINR(costPerMt);

      const pctLabel = document.getElementById('auto-pct-label');
      if (activeLine === 'Line 1') {
        const bitPct = totalInputKg > 0 ? ((bitQty * 1000) / totalInputKg) * 100 : 0;
        pctLabel.textContent = `Bitumen % in emulsion: ${bitPct.toFixed(1)}%`;
      } else {
        const polyPct = totalInputKg > 0 ? (polymerKg / totalInputKg) * 100 : 0;
        pctLabel.textContent = `Polymer % in PMB: ${polyPct.toFixed(2)}%`;
      }

      return { bitCost, addCost, totalCost, costPerMt, bitInfo, totalInputKg };
    }

    recalcCosts();

    container.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeLine = btn.dataset.line;
        editingDraftId = null;
        App.navigate('production-batch');
      });
    });

    document.getElementById('b-bit-tank').addEventListener('change', recalcCosts);
    document.getElementById('b-bit-qty').addEventListener('input', recalcCosts);
    document.getElementById('b-fin-qty').addEventListener('input', recalcCosts);

    document.getElementById('add-chem-btn').addEventListener('click', () => {
      renderInputRow({ material: '', qty: 0 });
      recalcCosts();
    });

    if (document.getElementById('cancel-draft-btn')) {
      document.getElementById('cancel-draft-btn').addEventListener('click', () => {
        editingDraftId = null;
        App.navigate('production-batch');
      });
    }

    container.querySelectorAll('tr[data-draft-id]').forEach((row) => {
      row.addEventListener('click', () => {
        if (row.dataset.status === 'Draft') {
          editingDraftId = Number(row.dataset.draftId);
          App.navigate('production-batch');
        }
      });
    });

    async function saveBatch(isSubmit) {
      const grade = document.getElementById('b-grade').value;
      const outTankId = Number(document.getElementById('b-out-tank').value);
      const bitTankId = Number(document.getElementById('b-bit-tank').value);
      const bitQty = parseFloat(document.getElementById('b-bit-qty').value) || 0;
      const bitTemp = parseFloat(document.getElementById('b-bit-temp').value) || 0;
      const finQty = parseFloat(document.getElementById('b-fin-qty').value) || 0;
      const remarks = document.getElementById('b-remarks').value.trim();
      const timeStr = document.getElementById('b-time').value;
      const [startTime = '', endTime = ''] = timeStr.split(/[-–]/).map((s) => s.trim());

      if (isSubmit && (!grade || bitQty <= 0 || finQty <= 0)) {
        App.toast('Please select a grade and enter Bitumen & Finished quantities > 0.', 'error');
        return;
      }

      const soapPh = activeLine === 'Line 1' ? parseFloat(document.getElementById('b-soap-ph').value) || 0 : 0;
      const blendTemp = activeLine === 'Line 2' ? parseFloat(document.getElementById('b-blend-temp').value) || 0 : 0;
      const mixTime = activeLine === 'Line 2' ? parseFloat(document.getElementById('b-mix-time').value) || 0 : 0;

      const calc = recalcCosts();
      const user = App.getUser();

      const items = [];
      tbody.querySelectorAll('tr').forEach((tr) => {
        const mat = tr.querySelector('.inp-mat').value.trim();
        const qty = parseFloat(tr.querySelector('.inp-qty').value) || 0;
        const unit = tr.querySelector('.inp-unit').textContent;
        const lotNo = tr.querySelector('.inp-lot').textContent;
        const rate = parseFloat(tr.querySelector('.inp-rate').dataset.rate) || 0;
        if (qty > 0) items.push({ material: mat, lotNo, qty, unit, rate, cost: qty * rate });
      });
      if (items.some((it) => !it.material)) {
        App.toast('One row has a quantity but no material. Choose the material or clear the quantity.', 'error');
        return;
      }

      let saved;
      try {
        saved = await window.DB.saveBatch({
          isSubmit,
          draftId: editingDraftId,
          line: activeLine,
          grade,
          outputTankId: outTankId,
          bitumenTankId: bitTankId,
          bitumenQty: bitQty,
          bitumenTemp: bitTemp,
          soapPh,
          blendTemp,
          mixTime,
          finishedQty: finQty,
          startTime,
          endTime,
          totalCost: calc.totalCost,
          costPerMt: calc.costPerMt,
          operatorName: user ? user.name : 'Operator',
          remarks,
          bitumenLotNo: calc.bitInfo.lotNo,
          bitumenRate: calc.bitInfo.rate,
          bitumenCost: calc.bitCost,
          items
        });
      } catch (err) {
        console.error('Batch save failed:', err);
        App.toast(`Batch was not saved: ${err.message}`, 'error');
        return;
      }

      editingDraftId = null;
      App.toast(isSubmit
        ? `${saved.batchNo} sent to QC (${saved.qcNo}). Raw material is deducted; finished stock is added once QC approves.`
        : `${saved.batchNo} saved as draft.`, 'success');
      App.navigate('production-batch');
    }

    document.getElementById('save-draft-btn').addEventListener('click', () => saveBatch(false));
    document.getElementById('batch-form').addEventListener('submit', (e) => {
      e.preventDefault();
      saveBatch(true);
    });
  };
})();
