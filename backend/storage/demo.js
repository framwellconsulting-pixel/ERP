// Demo data: master records plus a simulated plant history that ends now.
import { rows, row, run, exec, setSeeding } from './db.js';
import { createSchema } from './schema.js';
import { QC_TAG, materialInfo, round2, clockMs, setClock, now, dateOffset } from '../models/common.js';
import { availableStock, tankSpace, onOrderQty, oldestLot } from '../models/stock.js';
import { nextGrnNo, saveReceipt } from '../models/receipts.js';
import { refreshPoStatus, createPurchaseOrders } from '../models/purchaseOrders.js';
import { insertBom } from '../models/boms.js';
import { saveBatch } from '../models/batches.js';
import { decideQc } from '../models/qc.js';
import { saveSubscription, setSubscriptionStatus, generateSubscriptionInvoice } from '../models/subscriptions.js';
import { soRemaining, saveSalesOrder } from '../models/salesOrders.js';
import { saveQuote, setQuoteStatus, convertQuoteToOrder } from '../models/quotes.js';
import { saveChallan } from '../models/challans.js';
import { createSalesReturn } from '../models/salesReturns.js';
import { createInvoice, issueInvoice, recordPayment } from '../models/invoices.js';
import { ensureChargeItems, getChargeItems } from '../models/products.js';
import { saveDiesel } from '../models/diesel.js';

// Nothing below writes stock, QC or money figures directly. The history is replayed through the same
// functions the screens use (receipt → QC → lot, batch → QC → tank, challan → invoice → payment), with
// the clock moved to the time each step happened. That keeps every screen in step: tank levels equal
// the accepted lots, the QC queue holds exactly what is not yet in stock, and receivables equal
// invoices minus payments.

const DEMO_PRODUCTION_DAYS = 45; // days of plant history, today included
const DAY_MS = 86400000;
const MIN_MS = 60000;
export const dayNumber = (iso) => Number(String(iso).replace(/-/g, ''));

export function statValue(key) {
  const found = row('SELECT value FROM summary_stats WHERE key = ?', [key]);
  return found ? found.value : null;
}

export function setStat(key, value) {
  run('INSERT OR REPLACE INTO summary_stats (key, value) VALUES (?, ?)', [key, value]);
}

function seedMasters() {
  exec(`
    INSERT INTO tanks (id, name, category, capacity_mt, current_mt, reorder_pct, unit) VALUES
      (1, 'Bitumen tank 1', 'bitumen', 100, 0, 25, 'MT'),
      (2, 'Bitumen tank 2', 'bitumen', 100, 0, 25, 'MT'),
      (3, 'Chemical store', 'chemical', 20, 0, 30, 'MT'),
      (4, 'Polymer store', 'polymer', 20, 0, 25, 'MT'),
      (5, 'Emulsion storage tank', 'finished_emulsion', 80, 0, 15, 'MT'),
      (6, 'PMB storage tank', 'finished_pmb', 80, 0, 15, 'MT');

    INSERT INTO suppliers (id, name, code) VALUES
      (1, 'IndianOil Bitumen Supply', 'IOCL'),
      (2, 'BPCL Petrochem Division', 'BPCL'),
      (3, 'Kraton Polymers India', 'KRATON'),
      (4, 'AkzoNobel Surfactants', 'AKZO'),
      (5, 'Reliance PetroSpecialities', 'RIL');

    INSERT INTO products (id, code, name, line, grade, tank_category, unit, rate, hsn) VALUES
      (1, 'EM-RS', 'Cationic Bitumen Emulsion RS-1', 'Line 1', 'RS', 'finished_emulsion', 'MT', 38500, '27150090'),
      (2, 'EM-MS', 'Cationic Bitumen Emulsion MS', 'Line 1', 'MS', 'finished_emulsion', 'MT', 39500, '27150090'),
      (3, 'EM-SS', 'Cationic Bitumen Emulsion SS-1', 'Line 1', 'SS', 'finished_emulsion', 'MT', 37800, '27150090'),
      (4, 'PMB-40', 'Polymer Modified Bitumen PMB 40', 'Line 2', 'PMB 40', 'finished_pmb', 'MT', 64000, '27150090'),
      (5, 'PMB-70', 'Polymer Modified Bitumen PMB 70', 'Line 2', 'PMB 70', 'finished_pmb', 'MT', 62000, '27150090'),
      (6, 'PMB-120', 'Polymer Modified Bitumen PMB 120', 'Line 2', 'PMB 120', 'finished_pmb', 'MT', 60500, '27150090');

    INSERT INTO customers (id, name, gstin, state, city, terms_days, phone) VALUES
      (1, 'Deccan Highways Infra Pvt. Ltd.', '27AABCD1234E1Z5', 'Maharashtra', 'Pune', 30, '+91 20 4000 1100'),
      (2, 'Sabarmati Roadways Construction', '24AAFCS5678K1Z2', 'Gujarat', 'Ahmedabad', 30, '+91 79 4000 2200'),
      (3, 'Konkan Expressway Builders LLP', '27AAKFK9012L1Z8', 'Maharashtra', 'Ratnagiri', 45, '+91 2352 400 330'),
      (4, 'Narmada Infra Projects Ltd.', '23AACCN3456M1Z1', 'Madhya Pradesh', 'Indore', 30, '+91 731 400 4400'),
      (5, 'Western Ghats Paving Co.', '27AAGFW7890N1Z4', 'Maharashtra', 'Kolhapur', 15, '+91 231 400 5500'),
      (6, 'Vidarbha Road Projects Pvt. Ltd.', '27AADCV2468P1Z6', 'Maharashtra', 'Nagpur', 30, '+91 712 400 6600'),
      (7, 'Goa Infra & Paving Works', '30AAHFG1357Q1Z9', 'Goa', 'Margao', 30, '+91 832 400 7700'),
      (8, 'Malwa Highway Constructions', '23AAECM8642R1Z3', 'Madhya Pradesh', 'Bhopal', 45, '+91 755 400 8800');

    INSERT INTO summary_stats (key, value) VALUES
      ('line1_target_mt', 40),
      ('line2_target_mt', 25),
      ('user_changes', 0);
  `);

  const boms = [
    { name: 'RS-1 rapid setting emulsion', productId: 1, outputQty: 10, description: 'Standard cationic RS-1 recipe for tack coat.', components: [
      { material: 'Bitumen', qty: 6.3, scrapPct: 1 }, { material: 'Water', qty: 3600, scrapPct: 0 },
      { material: 'Emulsifier', qty: 180, scrapPct: 2 }, { material: 'Acid', qty: 75, scrapPct: 1 }] },
    { name: 'MS medium setting emulsion', productId: 2, outputQty: 10, description: 'Latex-modified MS grade for premix carpet.', components: [
      { material: 'Bitumen', qty: 6.5, scrapPct: 1 }, { material: 'Water', qty: 3300, scrapPct: 0 },
      { material: 'Emulsifier', qty: 140, scrapPct: 2 }, { material: 'Acid', qty: 60, scrapPct: 1 },
      { material: 'Latex', qty: 100, scrapPct: 1.5 }] },
    { name: 'PMB 70 standard blend', productId: 5, outputQty: 10, description: 'SBS-modified PMB 70 for wearing course.', components: [
      { material: 'Bitumen', qty: 9.55, scrapPct: 0.5 }, { material: 'Polymer', qty: 320, scrapPct: 1.5 },
      { material: 'Extender oil', qty: 150, scrapPct: 1 }, { material: 'Stabiliser', qty: 20, scrapPct: 0 }] },
    { name: 'PMB 40 high-polymer blend', productId: 4, outputQty: 10, description: 'Higher SBS loading for heavy-traffic corridors.', components: [
      { material: 'Bitumen', qty: 9.4, scrapPct: 0.5 }, { material: 'Polymer', qty: 450, scrapPct: 1.5 },
      { material: 'Extender oil', qty: 150, scrapPct: 1 }, { material: 'Stabiliser', qty: 25, scrapPct: 0 }] }
  ];
  boms.forEach((bom, i) => insertBom({ ...bom, bomNo: `BOM-${String(i + 1).padStart(5, '0')}`, createdAt: `${dateOffset(-120 + i * 9)} 10:00` }));
}

// Deterministic random numbers, so the demo (and the tests) get the same plant every time.
function seededRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Returns the number of planned steps that could not be carried out (0 for a healthy history).
function simulatePlant() {
  const rand = seededRandom(20261220);
  const between = (a, b) => a + rand() * (b - a);
  const whole = (a, b) => Math.floor(between(a, b + 1));
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const chance = (p) => rand() < p;
  const weighted = (pairs) => {
    let r = rand() * pairs.reduce((s, [, w]) => s + w, 0);
    for (const [value, w] of pairs) {
      r -= w;
      if (r <= 0) return value;
    }
    return pairs[pairs.length - 1][0];
  };

  // ----- Time. Every day runs on plant hours; today is squeezed into the part of the day that has
  // passed, so the demo always shows a full working day so far and nothing in the future.
  // All times here are Indian wall-clock time, like now().
  const realNow = now().getTime();
  const todayStart = Math.floor(realNow / DAY_MS) * DAY_MS;
  const TODAY_LAST = 17 * 60;
  const squeeze = Math.max(0.02, Math.min(1, ((realNow - todayStart) / MIN_MS - 15) / TODAY_LAST));
  const hm = (h, m = 0) => h * 60 + m;
  const at = (day, minutes) => todayStart + day * DAY_MS + (day === 0 ? minutes * squeeze : minutes) * MIN_MS;
  const later = (t, minutes) => t + (t >= todayStart ? minutes * squeeze : minutes) * MIN_MS;
  const isoOf = (t) => new Date(t).toISOString().slice(0, 10);
  const timeOf = (t) => new Date(t).toISOString().slice(11, 16);
  const addDays = (iso, days) => isoOf(Date.parse(`${iso}T00:00:00Z`) + days * DAY_MS);
  const todayIso = isoOf(todayStart);
  const limit = realNow - MIN_MS;

  const FIRST_DAY = -(DEMO_PRODUCTION_DAYS + 2); // receipts start two days early to fill the tanks
  const PROD_FROM = -(DEMO_PRODUCTION_DAYS - 1);
  const SALES_FROM = PROD_FROM + 1;
  // Work handed in after this time today is still waiting for QC.
  const QC_CUTOFF_TODAY = hm(14);

  // ----- Event queue, processed in time order. Anything later than now never happens.
  const queue = [];
  let order = 0;
  let skipped = 0;
  const schedule = (t, fn) => {
    if (t <= limit) queue.push({ t, order: order++, fn });
  };
  const withClock = (t, fn) => {
    const saved = clockMs;
    setClock(t);
    try {
      return fn();
    } finally {
      setClock(saved);
    }
  };
  // A step that can wait for stock or tank space is tried again a little later.
  const retrying = (fn, tries = 5, gap = 90) => function attempt() {
    try {
      fn();
    } catch (err) {
      if (tries > 1) schedule(later(clockMs, gap), retrying(fn, tries - 1, gap));
      else skipped += 1;
    }
  };

  // ----- People
  const STORES = 'P. Gaikwad';
  const QC_STAFF = ['S. Kulkarni', 'S. Kulkarni', 'M. Iyer'];
  const SALES = 'V. Deshmukh';
  const OPERATORS = { 'Line 1': ['R. Sharma', 'K. Jadhav'], 'Line 2': ['A. Patel', 'S. Khan'] };
  const DRIVERS = ['S. Jadhav', 'R. Pawar', 'M. Shaikh', 'D. Yadav', 'B. Singh', 'K. Patil', 'A. Gawde', 'N. Chauhan'];
  const letters = () => String.fromCharCode(65 + whole(0, 25)) + String.fromCharCode(65 + whole(0, 25));
  const plate = (prefix) => `${prefix}-${letters()}-${whole(1000, 9999)}`;

  const decideLater = (submitT, day, nominal, delay, requestId, approve, remarks, fileName) => {
    if (day === 0 && nominal >= QC_CUTOFF_TODAY) return; // still in the lab
    schedule(later(submitT, delay), retrying(() => decideQc({
      role: 'QC', requestId, decision: approve ? 'Approved' : 'Rejected', remarks, fileName,
      fileType: 'application/pdf', fileSize: whole(80, 420) * 1024, decidedBy: pick(QC_STAFF)
    }), 6, 60));
  };

  // ----- Bitumen: a rate-contract PO per supplier per fortnight (prices are revised on the 1st and 16th)
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const fortnightOf = (iso) => {
    const [y, m, d] = iso.split('-').map(Number);
    const firstHalf = d <= 15;
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const ym = iso.slice(0, 7);
    return {
      key: `${ym}-${firstHalf ? 'A' : 'B'}`, index: y * 24 + (m - 1) * 2 + (firstHalf ? 0 : 1),
      start: `${ym}-${firstHalf ? '01' : '16'}`, end: `${ym}-${firstHalf ? '15' : String(lastDay).padStart(2, '0')}`,
      label: `${firstHalf ? 1 : 16}–${firstHalf ? 15 : lastDay} ${MONTHS[m - 1]}`
    };
  };
  const currentFortnight = fortnightOf(todayIso).index;
  const bitumenRate = (f, supplierId) => 48500 - (currentFortnight - f.index) * 420 + (supplierId === 2 ? 650 : 0);
  const bitumenPos = {};
  const openBitumenPos = (iso, t) => {
    const f = fortnightOf(iso);
    if (bitumenPos[f.key]) return;
    bitumenPos[f.key] = { f, items: {} };
    [1, 2].forEach((supplierId) => {
      const rate = bitumenRate(f, supplierId);
      const created = Math.min(limit, Date.parse(`${f.start}T07:30:00Z`) + (supplierId - 1) * 20 * MIN_MS);
      const [po] = withClock(created, () => createPurchaseOrders([{ material: 'Bitumen', qty: 1000, rate, supplierId }],
        { source: 'Manual', expectedDate: f.end, notes: `VG-30 rate contract, ${f.label}` }));
      bitumenPos[f.key].items[supplierId] = { poId: po.poId, rate, itemId: row('SELECT id FROM po_items WHERE po_id = ?', [po.poId]).id };
    });
  };
  const bitumenUnderQc = () => row(
    "SELECT COALESCE(SUM(net_mt), 0) AS q FROM goods_receipts WHERE material = 'Bitumen' AND status = 'Confirmed' AND qc_result = ?", [QC_TAG]).q;

  let tankerRejected = false;
  function receiveTanker(day, nominal) {
    const iso = isoOf(clockMs);
    const supplierId = chance(0.7) ? 1 : 2;
    const po = bitumenPos[fortnightOf(iso).key].items[supplierId];
    const tare = whole(12050, 13300);
    const gross = tare + whole(19600, 24200);
    const netMt = (gross - tare) / 1000;
    const tank = rows("SELECT * FROM tanks WHERE category = 'bitumen' ORDER BY id")
      .map((t) => ({ t, free: tankSpace(t).free })).sort((a, b) => b.free - a.free)[0];
    if (tank.free < netMt) return; // no room: the tanker waits at the gate for another day
    const grnNo = nextGrnNo();
    const challan = `${supplierId === 1 ? 'IOC' : 'BPC'}/${whole(40000, 99999)}`;
    const grade = supplierId === 2 && chance(0.25) ? 'VG-10' : 'VG-30';
    const reject = !tankerRejected && supplierId === 2 && day >= -19 && day < -2;
    const saved = saveReceipt({
      isConfirm: true, material: 'Bitumen', supplierId,
      challanNo: challan, vehicleNo: plate(supplierId === 1 ? 'GJ-06' : 'MH-43'),
      challanQty: round2(netMt + between(-0.12, 0.15)), grossKg: gross, tareKg: tare, rate: po.rate,
      freight: Math.round(between(15500, 23500) / 100) * 100, tax: Math.round(between(900, 2400) / 10) * 10,
      grade, tempC: whole(146, 166), certName: `coa_${grade.toLowerCase().replace('-', '')}_${challan.slice(4)}.pdf`,
      tankId: tank.t.id, remarks: pick(['Seal intact, COA attached', 'Heated line ready for unloading', 'Tanker weighed in and out at gate weighbridge', 'At temperature, no water seen in tanker dip sample']),
      receivedBy: STORES, poItemId: po.itemId
    });
    if (reject) tankerRejected = true;
    const pen = whole(60, 68);
    const remarks = reject
      ? `Penetration ${whole(76, 82)} dmm (VG-30 spec 50–70): off-grade, tanker returned to supplier.`
      : `Penetration ${grade === 'VG-10' ? whole(82, 96) : pen} dmm, softening point ${whole(grade === 'VG-10' ? 41 : 47, grade === 'VG-10' ? 45 : 52)} °C, absolute viscosity ${whole(grade === 'VG-10' ? 900 : 2600, grade === 'VG-10' ? 1150 : 3300)} P: within ${grade} spec (IS 73).`;
    decideLater(clockMs, day, nominal, whole(80, 170), saved.qcRequestId, !reject, remarks, `qc_${grnNo.toLowerCase()}.pdf`);
  }

  // ----- Chemicals and polymer: a PO is raised when stock plus what is on order falls below the reorder point
  const CHEMICALS = [
    { material: 'Emulsifier', supplierId: 4, q: 4000, rop: 3200, lead: 3, rate: 185, tank: 3, grade: 'Cationic amine', pack: (q) => `${q / 200} drums × 200 kg`,
      qc: () => `Amine value ${whole(232, 246)} mg KOH/g, appearance clear amber, moisture ${between(0.2, 0.6).toFixed(1)}%: matches supplier COA.` },
    { material: 'Acid', supplierId: 5, q: 2500, rop: 1100, lead: 2, rate: 42, tank: 3, grade: 'HCl 32%', pack: (q) => `${q / 50} carboys × 50 kg`,
      qc: () => `HCl assay ${between(31.4, 32.6).toFixed(1)}% w/w, iron below 10 ppm: within spec.` },
    { material: 'Latex', supplierId: 5, q: 1200, rop: 500, lead: 3, rate: 210, tank: 3, grade: 'SBR latex', pack: (q) => `${q / 200} drums × 200 kg`,
      qc: () => `Total solids ${between(63.5, 65.5).toFixed(1)}%, pH ${between(9.8, 10.6).toFixed(1)}: within spec.` },
    { material: 'Extender oil', supplierId: 2, q: 3000, rop: 2200, lead: 3, rate: 95, tank: 3, grade: 'Aromatic', pack: (q) => `${q / 200} drums × 200 kg`,
      qc: () => `Flash point ${whole(226, 240)} °C, aromatic content ${whole(74, 81)}%: within spec.` },
    { material: 'Polymer', supplierId: 3, q: 6000, rop: 5200, lead: 4, rate: 245, tank: 4, grade: 'SBS Linear', pack: (q) => `${q / 25} bags × 25 kg on ${q / 1000} pallets`,
      qc: () => `SBS linear, styrene ${whole(29, 32)}%, MFI ${between(0.6, 1.1).toFixed(1)} g/10 min: matches supplier COA.` },
    { material: 'Stabiliser', supplierId: 4, q: 800, rop: 300, lead: 3, rate: 310, tank: 3, grade: 'Sulphur based', pack: (q) => `${q / 25} bags × 25 kg`,
      qc: () => `Sulphur ${between(98.2, 99.4).toFixed(1)}%, passes 150 µm sieve: within spec.` }
  ];
  let oilRejected = false;

  function deliverChemical(c, poItemId, rate, day, nominal) {
    const item = row('SELECT * FROM po_items WHERE id = ?', [poItemId]);
    const qty = Math.max(0, item.qty - item.received_qty);
    if (!qty) return;
    const grnNo = nextGrnNo();
    const tare = whole(6200, 9800);
    const challan = `CH-${whole(20000, 89999)}`;
    const { code } = materialInfo(c.material);
    const reject = !oilRejected && c.material === 'Extender oil' && day >= -16 && day < -3;
    const saved = saveReceipt({
      isConfirm: true, material: c.material, supplierId: c.supplierId,
      challanNo: challan, vehicleNo: plate(pick(['MH-14', 'MH-12', 'MH-46'])), challanQty: qty / 1000, grossKg: tare + qty, tareKg: tare,
      rate, freight: Math.round(between(2500, 6500) / 100) * 100, tax: 0, grade: c.grade, tempC: whole(26, 34),
      certName: `coa_${code.toLowerCase()}_${challan.slice(3)}.pdf`, tankId: c.tank, remarks: `${c.pack(qty)} received for ${c.tank === 3 ? 'chemical' : 'polymer'} store`,
      receivedBy: STORES, poItemId
    });
    if (reject) {
      oilRejected = true;
      // The supplier replaces a rejected lot against the same PO line.
      schedule(at(day + 2, hm(11, whole(0, 50))), retrying(() => deliverChemical(c, poItemId, rate, day + 2, hm(11)), 3, 240));
    }
    const remarks = reject ? `Flash point ${whole(192, 204)} °C (min 220 °C): lot rejected and returned to supplier.` : c.qc();
    decideLater(clockMs, day, nominal, whole(110, 230), saved.qcRequestId, !reject, remarks, `qc_${grnNo.toLowerCase()}.pdf`);
  }

  function reorderChemicals(day) {
    CHEMICALS.forEach((c) => {
      if (availableStock(c.material) + onOrderQty(c.material) >= c.rop) return;
      // The first order is for opening stock, already delivered on the first day.
      const lead = day === FIRST_DAY ? 0 : c.lead;
      const rate = Math.round(c.rate * between(0.99, 1.025) * 2) / 2;
      const raisedAt = day === FIRST_DAY ? at(day - c.lead, hm(11)) : at(day, hm(9, whole(0, 50)));
      const [po] = withClock(raisedAt, () => createPurchaseOrders([{ material: c.material, qty: c.q, rate, supplierId: c.supplierId }], {
        source: chance(0.5) ? 'BOM plan' : 'Manual', expectedDate: isoOf(at(day + lead, 0)),
        notes: chance(0.5) ? `Reorder: ${c.material.toLowerCase()} below reorder level` : `Raised from BOM plan for next week's ${c.tank === 4 ? 'PMB' : 'emulsion'} runs`
      }));
      const itemId = row('SELECT id FROM po_items WHERE po_id = ?', [po.poId]).id;
      const arrives = day + lead + (lead && chance(0.12) ? 1 : 0); // now and then a day late
      const nominal = hm(10, 0) + whole(0, 330);
      schedule(at(arrives, nominal), retrying(() => deliverChemical(c, itemId, rate, arrives, nominal), 3, 240));
    });
  }

  // ----- Production
  const RECIPES = {
    RS: { line: 'Line 1', per: { Water: 571, Emulsifier: 28.6, Acid: 11.9 }, ph: [2.2, 2.5], label: 'RS-1' },
    SS: { line: 'Line 1', per: { Water: 633, Emulsifier: 20, Acid: 8.3 }, ph: [2.0, 2.4], label: 'SS-1' },
    MS: { line: 'Line 1', per: { Water: 508, Emulsifier: 21.5, Acid: 9.2, Latex: 15.4 }, ph: [2.4, 2.8], label: 'MS' },
    'PMB 40': { line: 'Line 2', per: { Polymer: 47.9, 'Extender oil': 16, Stabiliser: 2.66 }, sp: [62, 68], er: [74, 82], pen: [36, 44] },
    'PMB 70': { line: 'Line 2', per: { Polymer: 33.5, 'Extender oil': 15.7, Stabiliser: 2.1 }, sp: [57, 63], er: [66, 75], pen: [58, 72] },
    'PMB 120': { line: 'Line 2', per: { Polymer: 25, 'Extender oil': 12, Stabiliser: 1.6 }, sp: [52, 56], er: [55, 62], pen: [98, 120] }
  };
  // Batches that fail QC: [day, line, shift].
  const FAILS = {
    [`${PROD_FROM + 6}|Line 1|2`]: { grade: 'MS', remark: 'Sieve residue 0.14% (max 0.10%): batch held for re-milling.' },
    '-24|Line 2|1': { grade: 'PMB 40', remark: 'Elastic recovery 61% (min 70%): polymer not fully dispersed, sent back for re-milling.' },
    '-13|Line 1|1': { grade: 'RS', remark: 'Residue on evaporation 57.4% (min 60%): soap phase ratio high, batch to be reworked.' },
    '-6|Line 2|2': { grade: 'PMB 70', remark: 'Softening point 51 °C (min 55 °C): batch diverted for re-blending.' },
    '-2|Line 1|2': { grade: 'SS', remark: 'Particle charge test negative on 2 of 3 samples: emulsifier dosing off, batch to be reworked.' }
  };
  const BATCH_REMARKS = {
    'Line 1': ['Smooth run', 'Mill gap set to 0.4 mm', 'Soap solution pH re-checked before milling', 'Bitumen line flushed before start', 'Steady run, no stoppages'],
    'Line 2': ['Smooth run', 'Polymer swelled 40 min before milling', 'Mill outlet held at 182 °C', 'Stabiliser added after milling', 'Steady run, no stoppages']
  };
  // Submitted (line, shift) → nominal submit time; the shift-2 Line 1 batch today is still running.
  const SHIFTS = { 'Line 1': [hm(9, 20), hm(17, 20)], 'Line 2': [hm(10, 35), hm(16, 5)] };

  function runBatch(day, line, shift, nominal, { draft = false } = {}) {
    const fail = FAILS[`${day}|${line}|${shift}`];
    const grade = fail ? fail.grade : line === 'Line 1'
      ? weighted([['RS', 55], ['SS', 25], ['MS', 20]])
      : weighted([['PMB 70', 55], ['PMB 40', 37], ['PMB 120', 8]]);
    const recipe = RECIPES[grade];
    const bitTank = rows("SELECT * FROM tanks WHERE category = 'bitumen' ORDER BY current_mt DESC, id")[0];
    const bitQty = round2(line === 'Line 1' ? between(11.6, 13.2) : between(11.0, 12.6));
    const bitLot = oldestLot('Bitumen', bitTank.id);
    const items = Object.entries(recipe.per).map(([material, perMt]) => {
      const isWater = material === 'Water';
      const step = isWater ? 50 : perMt * bitQty > 200 ? 5 : 1;
      const qty = Math.round((perMt * bitQty * between(0.97, 1.03)) / step) * step;
      const lot = isWater ? { lot_no: '—', landed_rate: materialInfo('Water').defaultRate } : oldestLot(material);
      const rate = lot.landed_rate || materialInfo(material).defaultRate;
      return { material, lotNo: lot.lot_no, qty, unit: isWater ? 'L' : 'kg', rate, cost: round2(qty * rate) };
    });
    const inputKg = bitQty * 1000 + items.reduce((s, it) => s + it.qty, 0);
    const targetYield = fail ? between(95.6, 96.9) : line === 'Line 1' ? between(97.8, 99.3) : between(98.6, 99.6);
    const finished = draft ? 0 : round2((inputKg * targetYield) / 100000);
    const duration = line === 'Line 1' ? whole(165, 200) : whole(195, 230);
    const bitumenCost = round2(bitQty * bitLot.landed_rate);
    const totalCost = round2(bitumenCost + items.reduce((s, it) => s + it.cost, 0));
    const isL1 = line === 'Line 1';
    const result = saveBatch({
      isSubmit: !draft, line, grade, outputTankId: isL1 ? 5 : 6, bitumenTankId: bitTank.id,
      bitumenQty: bitQty, bitumenTemp: isL1 ? whole(135, 145) : whole(170, 180),
      soapPh: isL1 ? round2(between(recipe.ph[0], recipe.ph[1])) : 0, blendTemp: isL1 ? 0 : whole(178, 186),
      mixTime: isL1 ? 0 : whole(85, 110), finishedQty: finished,
      startTime: timeOf(later(clockMs, -(duration + 5))), endTime: draft ? '' : timeOf(later(clockMs, -5)),
      totalCost, costPerMt: finished > 0 ? round2(totalCost / finished) : 0,
      operatorName: OPERATORS[line][shift - 1],
      remarks: draft ? 'Milling in progress on the afternoon shift' : pick(BATCH_REMARKS[line]),
      bitumenLotNo: bitLot.lot_no, bitumenRate: bitLot.landed_rate, bitumenCost, items
    });
    if (draft) return;
    const { batchNo } = result;
    const remarks = fail ? fail.remark : isL1
      ? `Residue ${between(60.5, 64.5).toFixed(1)}%, Saybolt viscosity ${whole(22, 48)} s, sieve ${between(0.01, 0.05).toFixed(2)}%: within IS 8887 ${recipe.label} limits.`
      : `Softening point ${whole(recipe.sp[0], recipe.sp[1])} °C, elastic recovery ${whole(recipe.er[0], recipe.er[1])}%, penetration ${whole(recipe.pen[0], recipe.pen[1])} dmm: within IS 15462 ${grade} limits.`;
    decideLater(clockMs, day, nominal, isL1 ? whole(100, 160) : whole(130, 200), result.qcRequestId, !fail, remarks, `qc_${batchNo.toLowerCase()}.pdf`);
  }

  // ----- Sales: orders are called off tanker by tanker; each load goes out on a challan and is invoiced
  const products = {};
  rows('SELECT * FROM products').forEach((p) => { products[p.id] = p; });
  const customers = {};
  rows('SELECT * FROM customers').forEach((c) => { customers[c.id] = c; });
  const EMULSION_BUYERS = [[1, 30], [3, 15], [5, 20], [6, 20], [7, 15]];
  const PMB_BUYERS = [[2, 35], [4, 25], [8, 25], [1, 15]];
  const GRADES_BOUGHT = {
    finished_emulsion: { 1: [[1, 70], [3, 20], [2, 10]], 3: [[3, 55], [1, 45]], 5: [[2, 50], [1, 50]], 6: [[1, 60], [3, 40]], 7: [[1, 60], [2, 40]] },
    finished_pmb: { 1: [[5, 100]], 2: [[5, 80], [6, 20]], 4: [[4, 70], [5, 30]], 8: [[4, 55], [5, 45]] }
  };
  const RATE_FACTOR = { 1: 1, 2: 0.99, 3: 1, 4: 1, 5: 1.005, 6: 0.995, 7: 1.01, 8: 0.99 };
  const PLATES = { 1: 'MH-12', 2: 'GJ-01', 3: 'MH-08', 4: 'MP-09', 5: 'MH-09', 6: 'MH-40', 7: 'GA-08', 8: 'MP-04' };
  const PROJECTS = {
    1: ['Pune ring road package 4', 'Pune–Satara NH-48 widening'], 2: ['Ahmedabad–Vadodara expressway overlay', 'SG Highway resurfacing'],
    3: ['Mumbai–Goa NH-66, Ratnagiri stretch'], 4: ['Indore bypass resurfacing', 'Ujjain road package 3'], 5: ['Kolhapur ring road package 2'],
    6: ['Nagpur outer ring road, phase 1', 'Wardha road widening'], 7: ['Margao–Panaji highway tack coat'], 8: ['Bhopal–Jabalpur NH-45 wearing course']
  };
  // Days from invoice to payment: [from, to, share paid at first (1 = in full)].
  const PAYS = { 1: [24, 33, 1], 2: [20, 29, 1], 3: [47, 58, 1], 4: [29, 36, 0.5], 5: [12, 19, 1], 6: [27, 36, 1], 7: [18, 26, 1], 8: [38, 47, 1] };
  const utrs = {};

  function schedulePayment(invoiceId, customerId, invoiceDay) {
    const [from, to, share] = PAYS[customerId];
    const firstPart = share < 1 ? share : chance(0.12) ? 0.5 : 1;
    const payOn = (day, part) => schedule(at(day, hm(13, whole(0, 200))), () => {
      const inv = row('SELECT * FROM invoices WHERE id = ?', [invoiceId]);
      if (!inv || !['Unpaid', 'Partially paid'].includes(inv.status)) return;
      const balance = round2(inv.total - inv.amount_paid);
      const amount = part < 1 ? Math.min(balance, Math.round((inv.total * part) / 1000) * 1000) : balance;
      // One bank transfer can settle several invoices of the same customer on the same day.
      const key = `${customerId}|${day}`;
      utrs[key] = utrs[key] || `UTR${whole(100000000, 999999999)}${customerId}`;
      recordPayment({ invoiceId, amount, mode: amount >= 200000 ? 'RTGS' : 'NEFT', reference: utrs[key], date: isoOf(clockMs) });
      if (part < 1) payOn(day + whole(18, 28), 1);
    });
    payOn(invoiceDay + whole(from, to), firstPart);
  }

  function openOrderFor(customerId, productId) {
    const order = rows("SELECT * FROM sales_orders WHERE customer_id = ? AND status IN ('Confirmed', 'Partially invoiced') ORDER BY id", [customerId])
      .find((o) => soRemaining(o.id).some((r) => r.productId === productId && r.remaining >= 4));
    if (!order) return null;
    const line = soRemaining(order.id).find((r) => r.productId === productId);
    return { soId: order.id, remaining: line.remaining, rate: line.rate };
  }

  function dispatchLoad(day, category, inTransitOnly) {
    const tank = row('SELECT * FROM tanks WHERE category = ? ORDER BY current_mt DESC LIMIT 1', [category]);
    const isEmulsion = category === 'finished_emulsion';
    const load = isEmulsion ? pick([16, 17, 18, 18, 19, 20]) : pick([10, 12, 12, 14, 15]);
    if (tank.current_mt - load < (isEmulsion ? 22 : 14)) return; // keep a working buffer in the tank
    const customerId = weighted(isEmulsion ? EMULSION_BUYERS : PMB_BUYERS);
    const productId = weighted(GRADES_BOUGHT[category][customerId]);
    let order = openOrderFor(customerId, productId);
    if (!order) {
      const orderDay = day - whole(0, 3);
      const rate = Math.round((products[productId].rate * RATE_FACTOR[customerId]) / 100) * 100;
      const orderedAt = Math.min(clockMs - 60 * MIN_MS, at(orderDay, hm(10, whole(0, 90))));
      withClock(orderedAt, () => saveSalesOrder({
        customerId, orderDate: isoOf(orderedAt), expectedDate: addDays(isoOf(orderedAt), 7), status: 'Confirmed',
        items: [{ productId, qty: load * pick([2, 3, 3, 4]), rate }], notes: pick(PROJECTS[customerId]), createdBy: SALES
      }));
      order = openOrderFor(customerId, productId);
    }
    // The last tanker on an order takes whatever is left, so orders close instead of leaving a few MT open.
    const qty = order.remaining <= load + 4 ? order.remaining : load;
    if (tank.current_mt < qty) return;
    const vehicleNo = plate(PLATES[customerId]);
    const dc = saveChallan({
      customerId, soId: order.soId, dcDate: isoOf(clockMs), vehicleNo, driver: pick(DRIVERS), dispatch: true,
      items: [{ productId, qty, rate: order.rate }], notes: inTransitOnly ? 'Invoice to follow on delivery' : ''
    });
    if (inTransitOnly) return;
    schedule(later(clockMs, whole(20, 35)), () => {
      const invoiceDate = isoOf(clockMs);
      const inv = createInvoice({
        customerId, dcId: dc.dcId, invoiceDate, dueDate: addDays(invoiceDate, customers[customerId].terms_days), items: [], issue: true, vehicleNo
      });
      schedulePayment(inv.invoiceId, customerId, day);
    });
  }

  // ----- One day at the plant
  const EMULSION_SLOTS = [hm(7, 30), hm(10, 45), hm(13, 30), hm(16), hm(19, 30)];
  const PMB_SLOTS = [hm(9, 15), hm(12, 15), hm(15, 15), hm(18, 45)];
  const jitter = (m, spread = 15) => m + whole(-spread, spread);

  function planDay(day) {
    const iso = isoOf(at(day, 0));
    if (fortnightOf(iso).start === iso || day === FIRST_DAY) openBitumenPos(iso, clockMs);
    reorderChemicals(day);

    let plannedBitumen = 0;
    if (day >= PROD_FROM) {
      [['Line 1', 1], ['Line 1', 2], ['Line 2', 1], ['Line 2', 2]].forEach(([line, shift]) => {
        if (line === 'Line 2' && day === -17) return; // Line 2 down for colloid mill maintenance
        if (line === 'Line 1' && shift === 2 && day === -9) return; // pump seal replaced, second shift stopped
        const draft = day === 0 && line === 'Line 1' && shift === 2;
        const nominal = draft ? hm(14, 40) : jitter(SHIFTS[line][shift - 1]);
        plannedBitumen += 12.3;
        schedule(at(day, nominal), retrying(() => runBatch(day, line, shift, nominal, { draft }), 3, 45));
      });
    }

    // Tankers to bring bitumen stock back to about 130 MT by the end of the day.
    let tankers = Math.round((130 - (availableStock('Bitumen') + bitumenUnderQc() - plannedBitumen)) / 21.5);
    tankers = Math.max(day === 0 ? 2 : 0, Math.min(4, tankers));
    [hm(8, 30), hm(16, 30), hm(11, 45), hm(14, 15)].slice(0, tankers).forEach((m) => {
      const nominal = day === 0 ? m : jitter(m, 25);
      schedule(at(day, nominal), () => receiveTanker(day, nominal));
    });

    if (day >= SALES_FROM) {
      const lastToday = (slots) => slots.filter((m) => day !== 0 || m <= hm(16, 45));
      const emulsionSlots = lastToday(EMULSION_SLOTS);
      emulsionSlots.forEach((m, i) => schedule(at(day, jitter(m)),
        () => dispatchLoad(day, 'finished_emulsion', day === 0 && i === emulsionSlots.length - 1)));
      lastToday(PMB_SLOTS).forEach((m) => schedule(at(day, jitter(m)), () => dispatchLoad(day, 'finished_pmb', false)));
    }
  }

  for (let day = FIRST_DAY; day <= 0; day += 1) schedule(at(day, hm(4)), () => planDay(day));

  // ----- Subscriptions, quotes, open orders and a sales return
  const subscription = (day, payload, billDays, pausedOn) => schedule(at(day, hm(9)), () => {
    const { subscriptionId } = saveSubscription({ ...payload, startDate: isoOf(clockMs) });
    billDays.forEach((billDay) => schedule(at(billDay, hm(9, 30)), () => {
      const inv = generateSubscriptionInvoice(subscriptionId);
      run('UPDATE invoices SET vehicle_no = ? WHERE id = ?', [plate(PLATES[payload.customerId]), inv.invoiceId]);
      schedule(later(clockMs, 30), retrying(() => {
        issueInvoice(inv.invoiceId);
        schedulePayment(inv.invoiceId, payload.customerId, billDay);
      }, 6, 120));
    }));
    if (pausedOn) schedule(at(pausedOn, hm(12)), () => setSubscriptionStatus(subscriptionId, 'Paused'));
  });
  subscription(-40, { customerId: 5, productId: 5, qty: 15, rate: 61500, frequency: 'Quarterly',
    notes: 'Ring road PMB call-off; paused while the site waits for land handover' }, [-40], -10);
  subscription(-26, { customerId: 1, productId: 1, qty: 20, rate: 38000, frequency: 'Monthly', notes: 'Annual RS-1 contract, 20 MT a month' }, [-26]);
  subscription(-21, { customerId: 3, productId: 2, qty: 8, rate: 39500, frequency: 'Weekly', notes: 'Patching crew, weekly top-up' }, [-21, -14, -7]);

  const quote = (day, minutes, payload, then = []) => schedule(at(day, minutes), () => {
    const { quoteId } = saveQuote({ ...payload, quoteDate: isoOf(clockMs), expiryDate: addDays(isoOf(clockMs), 15) });
    then.forEach(([thenDay, thenMinutes, action]) => schedule(at(thenDay, thenMinutes), () => action(quoteId)));
  });
  quote(-36, hm(11), { customerId: 3, status: 'Sent', items: [{ productId: 3, qty: 30, rate: 39200 }], notes: 'NH-66 shoulder sealing' }, [
    [-30, hm(15), (id) => {
      setQuoteStatus(id, 'Declined');
      run('UPDATE quotes SET notes = ? WHERE id = ?', ['NH-66 shoulder sealing; lost on price to a local supplier', id]);
    }]]);
  quote(-25, hm(12), { customerId: 7, status: 'Sent', items: [{ productId: 2, qty: 10, rate: 39800 }], notes: 'Panaji city roads tack coat' });
  quote(-22, hm(11, 30), { customerId: 8, status: 'Sent', items: [{ productId: 4, qty: 40, rate: 63200 }], notes: 'Bhopal–Jabalpur NH-45, 40 MT PMB 40' }, [
    [-20, hm(15), (id) => setQuoteStatus(id, 'Accepted')],
    [-19, hm(10), (id) => convertQuoteToOrder(id, SALES)]]);
  quote(-4, hm(16), { customerId: 1, status: 'Sent', items: [{ productId: 5, qty: 30, rate: 62000 }], notes: 'Pune bypass resurfacing, phase 2' });
  quote(-2, hm(11), { customerId: 2, status: 'Sent', items: [{ productId: 1, qty: 25, rate: 38200 }], notes: 'Volume rate for 25 MT' }, [
    [-1, hm(16, 30), (id) => setQuoteStatus(id, 'Accepted')]]);
  quote(0, hm(12, 30), { customerId: 4, status: 'Draft', items: [{ productId: 4, qty: 12, rate: 64000 }, { productId: 6, qty: 8, rate: 60500 }], notes: '' });

  schedule(at(-1, hm(15)), () => saveSalesOrder({
    customerId: 3, orderDate: isoOf(clockMs), expectedDate: addDays(isoOf(clockMs), 4), status: 'Confirmed', createdBy: SALES,
    items: [{ productId: 1, qty: 20, rate: 38500 }, { productId: 3, qty: 6, rate: 37800 }], notes: 'Two tankers, staggered delivery'
  }));
  schedule(at(0, hm(11)), () => saveSalesOrder({
    customerId: 4, orderDate: isoOf(clockMs), expectedDate: addDays(isoOf(clockMs), 6), status: 'Draft', createdBy: SALES,
    items: [{ productId: 5, qty: 10, rate: 62000 }], notes: 'Awaiting customer PO copy'
  }));
  schedule(at(-8, hm(16)), () => {
    const inv = row(
      `SELECT i.id FROM invoices i JOIN invoice_items it ON it.invoice_id = i.id
        WHERE i.customer_id = 1 AND it.product_id = 1 AND i.status != 'Draft' AND i.invoice_date BETWEEN ? AND ? ORDER BY i.id DESC LIMIT 1`,
      [isoOf(at(-14, 0)), isoOf(at(-9, 0))]);
    if (inv) {
      createSalesReturn({ invoiceId: inv.id, date: isoOf(clockMs), reason: 'Part load rejected at site: breaking time out of spec', restock: false, items: [{ productId: 1, qty: 1.2 }] });
    }
  });

  // ----- Run the history
  while (queue.length) {
    let next = 0;
    for (let i = 1; i < queue.length; i += 1) {
      const a = queue[i];
      const b = queue[next];
      if (a.t < b.t || (a.t === b.t && a.order < b.order)) next = i;
    }
    const event = queue.splice(next, 1)[0];
    setClock(event.t);
    try {
      event.fn();
    } catch (err) {
      skipped += 1;
    }
  }
  setClock(null);

  // Bitumen rate contracts: past fortnights are closed at what was delivered; the current one is
  // sized for the rest of the fortnight.
  Object.values(bitumenPos).forEach(({ f, items }) => {
    Object.entries(items).forEach(([supplierId, it]) => {
      const item = row('SELECT * FROM po_items WHERE id = ?', [it.itemId]);
      const daysLeft = Math.max(0, (Date.parse(`${f.end}T00:00:00Z`) - todayStart) / DAY_MS);
      const qty = f.end < todayIso
        ? Math.max(5, Math.round(item.received_qty / 5) * 5)
        : Math.round((item.received_qty + daysLeft * 48 * (supplierId === '1' ? 0.7 : 0.3)) / 10) * 10;
      run('UPDATE po_items SET qty = ?, amount = ? WHERE id = ?', [qty, round2(qty * item.rate), item.id]);
      run('UPDATE purchase_orders SET total = (SELECT COALESCE(SUM(amount), 0) FROM po_items WHERE po_id = ?) WHERE id = ?', [it.poId, it.poId]);
      if (f.end < todayIso && item.received_qty <= 0) run("UPDATE purchase_orders SET status = 'Cancelled' WHERE id = ?", [it.poId]);
      else refreshPoStatus(it.poId);
    });
  });
  return skipped;
}

// HCl and water billed on separate invoices for the latest trucks: one paid, one part paid, one open.
function seedCharges() {
  const today = dateOffset(0);
  const [hcl, water] = getChargeItems();
  rows("SELECT id, customer_id, vehicle_no FROM delivery_challans WHERE status = 'Invoiced' ORDER BY id DESC LIMIT 3").reverse().forEach((dc, i) => {
    const { invoiceId, totals } = createInvoice({
      customerId: dc.customer_id, forDcId: dc.id, vehicleNo: dc.vehicle_no, invoiceDate: today, dueDate: today, issue: true,
      items: [{ productId: hcl.id, qty: 120 + i * 15, rate: 45 }, { productId: water.id, qty: 5000 + i * 1000, rate: 0.35 }]
    });
    const paid = [totals.total, 3000, 0][i];
    if (paid) recordPayment({ invoiceId, amount: paid, mode: 'UPI', reference: `UPI${4400 + i}`, date: today });
  });
}

// About 300 L a day, and a 4,000 L tanker every twelve days.
function seedDiesel() {
  for (let day = -(DEMO_PRODUCTION_DAYS - 1); day <= 0; day += 1) {
    const n = day + DEMO_PRODUCTION_DAYS - 1;
    const enter = (hour, entry) => {
      if (day < 0) setClock(Math.floor(now().getTime() / DAY_MS) * DAY_MS + day * DAY_MS + hour * 60 * MIN_MS);
      saveDiesel({ date: dateOffset(0), ...entry });
      setClock(null);
    };
    if (n % 12 === 0) enter(9, { kind: 'Received', litres: 4000, details: `HP Fuels, bill HPF-${2210 + n}`, enteredBy: 'P. Gaikwad' });
    enter(11, { kind: 'Used', litres: 190 + ((n * 37) % 50), details: 'Hot oil heater', enteredBy: 'A. Patel' });
    if (n % 3 !== 1) enter(16, { kind: 'Used', litres: 60 + ((n * 23) % 45), details: n % 2 ? 'Wheel loader' : 'Generator', enteredBy: 'A. Patel' });
  }
}

function seedDemo() {
  setSeeding(true);
  try {
    seedMasters();
    ensureChargeItems();
    setStat('seed_skipped', simulatePlant());
    seedCharges();
    seedDiesel();
  } finally {
    setSeeding(false);
    setClock(null);
  }
  setStat('seed_date', dayNumber(dateOffset(0)));
  setStat('user_changes', 0);
}

const ALL_TABLES = [
  'diesel_log', 'qc_requests', 'dashboards', 'subscriptions', 'credit_notes', 'sr_items', 'sales_returns', 'dc_items', 'delivery_challans',
  'quote_items', 'quotes', 'payments', 'invoice_items', 'invoices', 'so_items', 'sales_orders', 'customers', 'po_items',
  'purchase_orders', 'bom_components', 'boms', 'products', 'batch_materials', 'production_batches', 'goods_receipts',
  'raw_material_lots', 'suppliers', 'tanks', 'daily_metrics', 'summary_stats'
];

export function rebuildDemo() {
  exec(ALL_TABLES.map((t) => `DROP TABLE IF EXISTS ${t};`).join('\n'));
  createSchema();
  seedDemo();
}
