/**
 * Bill of Materials tab (Purchases page).
 *  - List of BOMs with estimated material cost per MT at the latest landed rates.
 *  - Raw material purchase planner: planned output per BOM -> requirement incl. scrap,
 *    compared against stock and open POs, with shortfalls converted into purchase orders.
 *  - New / edit BOM form modelled on the Zoho "New Bill of Materials" screen.
 */
(function () {
  // Planner state survives tab switches within the session.
  let planLines = null;
  let typed = {}; // rate and supplier typed per material, kept while the plan is being changed
  window.App.sessionResets.push(() => { planLines = null; typed = {}; });

  function defaultPlan(boms) {
    const pick = (grade, qty) => {
      const bom = boms.find((b) => b.grade === grade);
      return bom ? { bomId: bom.id, qty } : null;
    };
    const lines = [pick('RS', 80), pick('PMB 70', 100)].filter(Boolean);
    return lines.length ? lines : boms.slice(0, 1).map((b) => ({ bomId: b.id, qty: 50 }));
  }

  window.App.purchaseTabs = window.App.purchaseTabs || {};

  window.App.purchaseTabs.bom = async function (container, params = {}) {
    if (params.mode === 'new' || params.mode === 'edit') {
      return renderBomForm(container, params);
    }
    return renderBomList(container);
  };

  function renderBomList(container) {
    const App = window.App;
    const boms = window.DB.getBoms();
    const suppliers = window.DB.getSuppliers();
    if (!planLines) planLines = defaultPlan(boms);
    planLines = planLines.filter((l) => boms.some((b) => b.id === l.bomId));

    container.innerHTML = `
      <div class="card">
        <div class="list-toolbar">
          <h3 class="card-title" style="margin:0;">Bills of materials</h3>
          <button type="button" class="btn btn-primary btn-sm" id="bom-new-btn">+ New BOM</button>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>BOM no.</th>
                <th>Name</th>
                <th>Item to produce</th>
                <th class="num">Output qty</th>
                <th>Components</th>
                <th class="num">Est. material cost / MT</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              ${boms.length
                ? boms
                    .map((b) => `
                      <tr>
                        <td><strong>${App.esc(b.bom_no)}</strong></td>
                        <td>${App.esc(b.name)}${b.description ? `<div class="page-subtitle">${App.esc(b.description)}</div>` : ''}</td>
                        <td>${App.esc(b.product_name || '—')}<div class="page-subtitle">${App.esc(b.line || '')}</div></td>
                        <td class="num">${App.formatNum(b.output_qty, 2)} MT</td>
                        <td>${b.components
                          .map((c) => `<span class="comp-chip">${App.esc(c.material)} ${App.formatNum(c.qty, c.unit === 'MT' ? 2 : 0)} ${App.esc(c.unit)}${c.scrap_pct ? ` · ${App.formatNum(c.scrap_pct, 1)}% scrap` : ''}</span>`)
                          .join('')}</td>
                        <td class="num"><strong>${App.formatINR(b.costPerMt)}</strong></td>
                        <td class="row-actions">
                          <button type="button" class="btn btn-outline btn-sm" data-edit-bom="${b.id}">Edit</button>
                          <button type="button" class="btn btn-ghost btn-sm" data-archive-bom="${b.id}">Archive</button>
                        </td>
                      </tr>`)
                    .join('')
                : '<tr><td colspan="7" class="empty-cell">No bills of materials yet. Create one to start planning raw material purchases.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>

      <div class="card" style="margin-top:16px;">
        <h3 class="card-title">
          Raw material purchase planning
          <span class="page-subtitle" style="font-weight:400;">Required = BOM qty × planned output ÷ BOM output × (1 + scrap %)</span>
        </h3>
        <div class="plan-lines" id="plan-lines"></div>
        <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:14px;">
          <button type="button" class="btn btn-link" id="plan-add" ${boms.length ? '' : 'disabled'}>+ Add product to plan</button>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th></th>
                <th>Material</th>
                <th class="num">Required</th>
                <th class="num">In stock</th>
                <th class="num">On order</th>
                <th class="num">Shortfall</th>
                <th class="num">Order qty</th>
                <th class="num">Rate (₹)</th>
                <th>Supplier</th>
                <th class="num">Est. cost</th>
              </tr>
            </thead>
            <tbody id="plan-req"></tbody>
          </table>
        </div>
        <div class="plan-footer">
          <div class="form-group" style="max-width:200px;">
            <label for="plan-expected">Needed by</label>
            <input type="date" id="plan-expected" value="${App.addDaysISO(App.todayISO(), 5)}" />
          </div>
          <div class="plan-total">
            <span class="kpi-label">Selected order value</span>
            <strong id="plan-total">₹ 0</strong>
          </div>
          <button type="button" class="btn btn-primary" id="plan-create">Create purchase orders</button>
        </div>
      </div>
    `;

    const linesEl = document.getElementById('plan-lines');
    const reqEl = document.getElementById('plan-req');

    function renderPlanLines() {
      linesEl.innerHTML = planLines
        .map((line, idx) => `
          <div class="plan-line" data-idx="${idx}">
            <select class="plan-bom" aria-label="Bill of materials">
              ${boms.map((b) => `<option value="${b.id}" ${b.id === line.bomId ? 'selected' : ''}>${App.esc(b.bom_no)} · ${App.esc(b.name)}</option>`).join('')}
            </select>
            <div class="input-suffix">
              <input type="number" class="plan-qty" min="0" step="0.5" value="${line.qty}" aria-label="Planned output" />
              <span>MT planned</span>
            </div>
            <button type="button" class="icon-btn danger plan-del" aria-label="Remove from plan">✕</button>
          </div>`)
        .join('') || '<p class="page-subtitle">Add a product to see what raw material it needs.</p>';
    }

    let requirements = [];
    function renderRequirements() {
      requirements = window.DB.planRequirements(planLines);
      reqEl.innerHTML = requirements.length
        ? requirements
            .map((r, idx) => {
              const dec = r.unit === 'MT' ? 2 : 0;
              if (!r.purchasable) {
                return `
                  <tr class="muted-row">
                    <td></td>
                    <td>${App.esc(r.material)}</td>
                    <td class="num">${App.formatNum(r.required, dec)} ${App.esc(r.unit)}</td>
                    <td colspan="7" class="page-subtitle">Plant utility, not purchased</td>
                  </tr>`;
              }
              const short = r.shortfall > 0;
              return `
                <tr data-req="${idx}">
                  <td><input type="checkbox" class="req-pick" ${short ? 'checked' : ''} aria-label="Order ${App.esc(r.material)}" /></td>
                  <td><strong>${App.esc(r.material)}</strong></td>
                  <td class="num">${App.formatNum(r.required, dec)} ${App.esc(r.unit)}</td>
                  <td class="num">${App.formatNum(r.available, dec)}</td>
                  <td class="num">${App.formatNum(r.onOrder, dec)}${r.underQc > 0 ? `<div class="page-subtitle">+${App.formatNum(r.underQc, dec)} under QC</div>` : ''}</td>
                  <td class="num">${short ? `<span class="badge badge-danger">${App.formatNum(r.shortfall, dec)} ${App.esc(r.unit)}</span>` : '<span class="badge badge-success">Covered</span>'}</td>
                  <td class="num"><input type="number" class="req-qty compact" min="0" step="${r.unit === 'MT' ? '0.5' : '10'}" value="${short ? (r.unit === 'MT' ? Math.ceil(r.shortfall * 2) / 2 : Math.ceil(r.shortfall / 10) * 10) : 0}" /></td>
                  <td class="num"><input type="number" class="req-rate compact" min="0" step="0.01" value="${typed[r.material] && typed[r.material].rate !== undefined ? App.esc(typed[r.material].rate) : r.rate}" /></td>
                  <td>
                    <select class="req-sup compact">
                      ${suppliers.map((s) => `<option value="${s.id}" ${s.id === ((typed[r.material] && typed[r.material].supplierId) || r.supplierId) ? 'selected' : ''}>${App.esc(s.code)}</option>`).join('')}
                    </select>
                  </td>
                  <td class="num req-cost">₹ 0</td>
                </tr>`;
            })
            .join('')
        : '<tr><td colspan="10" class="empty-cell">Nothing planned yet.</td></tr>';
      recalcTotal();
    }

    function recalcTotal() {
      let total = 0;
      let picked = 0;
      reqEl.querySelectorAll('tr[data-req]').forEach((tr) => {
        const qty = parseFloat(tr.querySelector('.req-qty').value) || 0;
        const rate = parseFloat(tr.querySelector('.req-rate').value) || 0;
        tr.querySelector('.req-cost').textContent = App.formatINR(qty * rate);
        if (tr.querySelector('.req-pick').checked && qty > 0) {
          total += qty * rate;
          picked += 1;
        }
      });
      document.getElementById('plan-total').textContent = App.formatINR(total);
      const btn = document.getElementById('plan-create');
      btn.disabled = picked === 0;
      btn.textContent = picked ? `Create purchase orders (${picked} material${picked > 1 ? 's' : ''})` : 'Nothing selected to order';
    }

    renderPlanLines();
    renderRequirements();

    linesEl.addEventListener('change', (e) => {
      const lineEl = e.target.closest('.plan-line');
      if (!lineEl) return;
      const idx = Number(lineEl.dataset.idx);
      // Quantities are handled on input; redrawing again here would swallow the click that left the box.
      if (!e.target.classList.contains('plan-bom')) return;
      planLines[idx].bomId = Number(e.target.value);
      renderRequirements();
    });
    linesEl.addEventListener('input', (e) => {
      if (!e.target.classList.contains('plan-qty')) return;
      const idx = Number(e.target.closest('.plan-line').dataset.idx);
      planLines[idx].qty = Math.max(0, parseFloat(e.target.value) || 0);
      renderRequirements();
    });
    linesEl.addEventListener('click', (e) => {
      if (!e.target.classList.contains('plan-del')) return;
      planLines.splice(Number(e.target.closest('.plan-line').dataset.idx), 1);
      renderPlanLines();
      renderRequirements();
    });
    document.getElementById('plan-add').addEventListener('click', () => {
      const unused = boms.find((b) => !planLines.some((l) => l.bomId === b.id)) || boms[0];
      planLines.push({ bomId: unused.id, qty: unused.output_qty });
      renderPlanLines();
      renderRequirements();
    });
    reqEl.addEventListener('input', (e) => {
      const { material } = requirements[Number(e.target.closest('tr').dataset.req)];
      typed[material] = typed[material] || {};
      if (e.target.classList.contains('req-rate')) typed[material].rate = e.target.value;
      if (e.target.classList.contains('req-sup')) typed[material].supplierId = Number(e.target.value);
      recalcTotal();
    });
    reqEl.addEventListener('change', recalcTotal);

    document.getElementById('plan-create').addEventListener('click', () => {
      const lines = [];
      reqEl.querySelectorAll('tr[data-req]').forEach((tr) => {
        if (!tr.querySelector('.req-pick').checked) return;
        const r = requirements[Number(tr.dataset.req)];
        lines.push({
          material: r.material,
          qty: parseFloat(tr.querySelector('.req-qty').value) || 0,
          rate: parseFloat(tr.querySelector('.req-rate').value) || 0,
          supplierId: Number(tr.querySelector('.req-sup').value)
        });
      });
      const planText = planLines
        .map((l) => {
          const bom = boms.find((b) => b.id === l.bomId);
          return `${App.formatNum(l.qty, 1)} MT ${bom ? bom.grade : ''}`;
        })
        .join(' + ');
      try {
        const created = window.DB.createPurchaseOrders(lines, {
          expectedDate: document.getElementById('plan-expected').value,
          notes: `BOM plan: ${planText}`,
          source: 'BOM plan'
        });
        typed = {};
        App.toast(`Created ${created.map((c) => c.poNo).join(', ')}.`, 'success');
        App.navigate('purchases', { tab: 'orders' });
      } catch (err) {
        App.toast(err.message, 'error');
      }
    });

    document.getElementById('bom-new-btn').addEventListener('click', () => App.navigate('purchases', { tab: 'bom', mode: 'new' }));
    container.querySelectorAll('[data-edit-bom]').forEach((btn) => {
      btn.addEventListener('click', () => App.navigate('purchases', { tab: 'bom', mode: 'edit', bomId: Number(btn.dataset.editBom) }));
    });
    container.querySelectorAll('[data-archive-bom]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const bom = boms.find((b) => b.id === Number(btn.dataset.archiveBom));
        const modal = App.openModal(`Archive ${bom.bom_no}?`, `
          <p>${App.esc(bom.name)} will be removed from the BOM list and the purchase planner. Existing purchase orders are not affected.</p>
          <div class="modal-actions">
            <button type="button" class="btn btn-outline" id="bom-arch-no">Keep BOM</button>
            <button type="button" class="btn btn-danger" id="bom-arch-yes">Archive BOM</button>
          </div>`);
        modal.querySelector('#bom-arch-no').addEventListener('click', App.closeModal);
        modal.querySelector('#bom-arch-yes').addEventListener('click', () => {
          window.DB.deleteBom(bom.id);
          App.closeModal();
          App.toast(`${bom.bom_no} archived.`, 'success');
          App.navigate('purchases', { tab: 'bom' });
        });
      });
    });
  }

  function renderBomForm(container, params) {
    const App = window.App;
    const products = window.DB.getProducts();
    const materials = window.DB.MATERIALS;
    const existing = params.mode === 'edit' ? window.DB.getBoms().find((b) => b.id === Number(params.bomId)) : null;
    if (params.mode === 'edit' && !existing) {
      App.toast('That bill of materials no longer exists.', 'error');
      return App.navigate('purchases', { tab: 'bom' });
    }
    const bomNo = existing ? existing.bom_no : window.DB.nextBomNo();
    const components = existing
      ? existing.components.map((c) => ({ material: c.material, qty: c.qty, scrapPct: c.scrap_pct }))
      : [{ material: '', qty: 1, scrapPct: 0 }];

    container.innerHTML = `
      <div class="card bom-form-card">
        <div class="form-head">
          <h3>${existing ? `Edit ${App.esc(existing.bom_no)}` : 'New Bill of Materials'}</h3>
          <button type="button" class="icon-btn" id="bom-close" aria-label="Close">✕</button>
        </div>
        <form id="bom-form" novalidate>
          <div class="zoho-row highlight">
            <label for="bom-name" class="req">Name</label>
            <input type="text" id="bom-name" maxlength="80" value="${App.esc(existing ? existing.name : '')}" placeholder="e.g. RS-1 rapid setting emulsion" />
          </div>
          <div class="zoho-grid">
            <div class="zoho-row">
              <label for="bom-no" class="req">Bill of Material#</label>
              <input type="text" id="bom-no" value="${App.esc(bomNo)}" readonly />
            </div>
            <div class="zoho-row">
              <label for="bom-product" class="req">Item to Produce</label>
              <select id="bom-product">
                <option value="">Select an item to produce</option>
                ${products.map((p) => `<option value="${p.id}" ${existing && existing.product_id === p.id ? 'selected' : ''}>${App.esc(p.name)}</option>`).join('')}
              </select>
            </div>
            <div class="zoho-row">
              <label for="bom-qty" class="req">Quantity</label>
              <div class="input-suffix">
                <input type="number" id="bom-qty" min="0" step="0.1" value="${existing ? existing.output_qty : 10}" />
                <span>MT output</span>
              </div>
            </div>
            <div class="zoho-row"></div>
            <div class="zoho-row">
              <label for="bom-desc">Description</label>
              <textarea id="bom-desc" maxlength="500" rows="3" placeholder="Max. 500 characters">${App.esc(existing ? existing.description : '')}</textarea>
            </div>
          </div>

          <div class="subtabs small" style="margin-top:20px;"><button type="button" class="subtab active">Components</button></div>
          <h4 class="section-title req">Add Component</h4>
          <div class="table-wrap">
            <table class="edit-table">
              <thead>
                <tr><th style="width:40px;">#</th><th>Name</th><th class="num" style="width:140px;">Quantity</th><th class="num" style="width:150px;">Scrap percentage</th><th style="width:80px;">Unit</th><th class="num" style="width:140px;">Est. cost</th><th style="width:44px;"></th></tr>
              </thead>
              <tbody id="bom-comps"></tbody>
            </table>
          </div>
          <button type="button" class="btn btn-soft btn-sm" id="bom-add-comp" style="margin-top:10px;">⊕ Add Component</button>

          <div class="bom-summary">
            <div><span class="kpi-label">Material cost for this BOM</span><strong id="bom-cost">₹ 0</strong></div>
            <div><span class="kpi-label">Cost per MT of output</span><strong id="bom-cost-mt">₹ 0</strong></div>
            <p class="page-subtitle">Estimated at the latest accepted landed rate for each material, including scrap.</p>
          </div>
          <div id="bom-error" class="form-error hidden"></div>

          <div class="form-footer">
            <button type="submit" class="btn btn-primary">Save</button>
            <button type="button" class="btn btn-outline" id="bom-cancel">Cancel</button>
          </div>
        </form>
      </div>
    `;

    const tbody = document.getElementById('bom-comps');
    const compRow = (c, idx) => `
      <tr>
        <td class="row-num">${idx + 1}</td>
        <td>
          <select class="bc-mat" aria-label="Component">
            <option value="">Select or add a component</option>
            ${materials.map((m) => `<option value="${App.esc(m.name)}" ${m.name === c.material ? 'selected' : ''}>${App.esc(m.name)}</option>`).join('')}
          </select>
        </td>
        <td class="num"><input type="number" class="bc-qty" min="0" step="0.01" value="${c.qty}" aria-label="Quantity" /></td>
        <td class="num"><div class="input-suffix"><input type="number" class="bc-scrap" min="0" max="50" step="0.1" value="${c.scrapPct}" aria-label="Scrap percentage" /><span>%</span></div></td>
        <td class="bc-unit">${c.material ? App.esc(window.DB.materialInfo(c.material).unit) : ''}</td>
        <td class="num bc-cost">—</td>
        <td><button type="button" class="icon-btn danger bc-del" aria-label="Remove component">✕</button></td>
      </tr>`;

    function readComponents() {
      return [...tbody.querySelectorAll('tr')].map((tr) => ({
        material: tr.querySelector('.bc-mat').value,
        qty: parseFloat(tr.querySelector('.bc-qty').value) || 0,
        scrapPct: parseFloat(tr.querySelector('.bc-scrap').value) || 0
      }));
    }
    function renderComps(list) {
      tbody.innerHTML = list.map(compRow).join('');
      recalc();
    }
    function recalc() {
      let cost = 0;
      tbody.querySelectorAll('tr').forEach((tr, idx) => {
        tr.querySelector('.row-num').textContent = idx + 1;
        const mat = tr.querySelector('.bc-mat').value;
        tr.querySelector('.bc-unit').textContent = mat ? window.DB.materialInfo(mat).unit : '';
        if (!mat) {
          tr.querySelector('.bc-cost').textContent = '—';
          return;
        }
        const qty = parseFloat(tr.querySelector('.bc-qty').value) || 0;
        const scrap = parseFloat(tr.querySelector('.bc-scrap').value) || 0;
        const line = qty * (1 + scrap / 100) * window.DB.latestRate(mat);
        cost += line;
        tr.querySelector('.bc-cost').textContent = App.formatINR(line);
      });
      const out = parseFloat(document.getElementById('bom-qty').value) || 0;
      document.getElementById('bom-cost').textContent = App.formatINR(cost);
      document.getElementById('bom-cost-mt').textContent = out > 0 ? App.formatINR(cost / out) : '—';
    }

    renderComps(components);
    tbody.addEventListener('input', recalc);
    tbody.addEventListener('change', recalc);
    tbody.addEventListener('click', (e) => {
      if (!e.target.classList.contains('bc-del')) return;
      const list = readComponents();
      list.splice([...tbody.children].indexOf(e.target.closest('tr')), 1);
      renderComps(list.length ? list : [{ material: '', qty: 1, scrapPct: 0 }]);
    });
    document.getElementById('bom-qty').addEventListener('input', recalc);
    document.getElementById('bom-add-comp').addEventListener('click', () => {
      renderComps([...readComponents(), { material: '', qty: 1, scrapPct: 0 }]);
    });

    const back = () => App.navigate('purchases', { tab: 'bom' });
    document.getElementById('bom-close').addEventListener('click', back);
    document.getElementById('bom-cancel').addEventListener('click', back);

    document.getElementById('bom-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const errBox = document.getElementById('bom-error');
      try {
        const result = window.DB.saveBom({
          id: existing ? existing.id : null,
          bomNo,
          name: document.getElementById('bom-name').value,
          productId: Number(document.getElementById('bom-product').value),
          outputQty: parseFloat(document.getElementById('bom-qty').value) || 0,
          description: document.getElementById('bom-desc').value.trim(),
          components: readComponents()
        });
        App.toast(existing ? `${bomNo} updated.` : `${result.bomNo || bomNo} saved.`, 'success');
        back();
      } catch (err) {
        errBox.textContent = err.message;
        errBox.classList.remove('hidden');
      }
    });
  }
})();
