// Facts and sums the screens and the server must agree on. No database and no browser code in here.

export const COMPANY_STATE = 'Uttar Pradesh';
export const GST_RATE = 0.18;
export const PAYMENT_MODES = ['NEFT', 'RTGS', 'UPI', 'Cheque', 'Cash'];
// The most one entry can hold. Far above anything the plant does: a larger figure is a typing mistake.
export const MAX = {
  rate: 1e7, // ₹ per MT, kg, L, …
  charges: 1e8, // ₹ freight or tax on one load
  amount: 1e9, // ₹ on one credit note
  goodsMt: 1000, // MT on one line of a sales document, or in one batch
  otherQty: 1e6, // kg, L, … of an item that is only billed
  orderMt: 1e4, // MT on one line of a purchase order or recipe
  orderQty: 1e7, // the same for kg and litres
  tankMt: 1e5, // MT, or thousands of litres, in one tank
  truckKg: 2e5, // weight on the weighbridge, or litres in a tanker
  tempC: 400, ph: 14, minutes: 2880
};
// What an item that is only billed (HCl, water, …) can be counted in.
export const ITEM_UNITS = ['kg', 'L', 'MT', 'KL', 'Nos', 'Hour', 'Trip'];
// The first two digits of a GSTIN are the state code.
// All states and union territories, in alphabetical order.
export const GST_STATE_CODES = {
  'Andaman and Nicobar Islands': '35', 'Andhra Pradesh': '37', 'Arunachal Pradesh': '12', Assam: '18',
  Bihar: '10', Chandigarh: '04', Chhattisgarh: '22', 'Dadra and Nagar Haveli and Daman and Diu': '26',
  Delhi: '07', Goa: '30', Gujarat: '24', Haryana: '06',
  'Himachal Pradesh': '02', 'Jammu and Kashmir': '01', Jharkhand: '20', Karnataka: '29',
  Kerala: '32', Ladakh: '38', Lakshadweep: '31', 'Madhya Pradesh': '23',
  Maharashtra: '27', Manipur: '14', Meghalaya: '17', Mizoram: '15',
  Nagaland: '13', Odisha: '21', Puducherry: '34', Punjab: '03',
  Rajasthan: '08', Sikkim: '11', 'Tamil Nadu': '33', Telangana: '36',
  Tripura: '16', 'Uttar Pradesh': '09', Uttarakhand: '05', 'West Bengal': '19'
};
// The production lines. output: the kind of tank the line fills. targetMt: per day, unless summary_stats has its own under targetKey.
// soap: made with a soap solution, so its pH is recorded; the others are blended at a temperature for a time.
// The grades of a line are its products in the database.
export const LINES = [
  { id: 'Line 1', name: 'Emulsion', title: 'Bitumen Emulsion', output: 'finished_emulsion', targetKey: 'line1_target_mt', targetMt: 40, soap: true },
  { id: 'Line 2', name: 'PMB', title: 'PMB', output: 'finished_pmb', targetKey: 'line2_target_mt', targetMt: 25 },
  { id: 'Line 3', name: 'Polymer Bitumen', title: 'Polymer Bitumen', output: 'finished_polymer', targetKey: 'line3_target_mt', targetMt: 12 }
];
// What a tank can hold: raw material, or the output of one line.
export const TANK_TYPES = [
  { id: 'bitumen', name: 'Bitumen (main)' },
  { id: 'bitumen_other', name: 'Other bitumen (VG30, …)' },
  { id: 'chemical', name: 'Chemicals and additives' },
  { id: 'polymer', name: 'Polymer' },
  { id: 'diesel', name: 'Diesel' },
  ...LINES.map((l) => ({ id: l.output, name: `Finished ${l.name} (${l.id})` }))
];
// Where a material added in Plant Setup can be stored. All of them are weighed in kg.
export const MATERIAL_STORES = TANK_TYPES.filter((t) => ['chemical', 'polymer', 'bitumen_other'].includes(t.id));
export const lineInfo = (id) => LINES.find((l) => l.id === id);
export const lineName = (id) => lineInfo(id)?.name || id;

const MAX_CAPACITY_KG = 50000; // more than the largest road tanker
const MAX_CONTAINERS = 100000;

// The output of a batch is counted in containers. Each row is a container size and how many were filled: { capacityKg, count }.
// Gives the good rows, their total in MT, and what is wrong with the first bad row. A fully blank row counts as no row.
// The form and the server both use this. It adds whole grams, so nothing drifts, and rounds the total to the kilogram.
export function readOutput(rows) {
  const number = (typed) => (/^(\d+\.?\d*|\.\d+)$/.test(typed) ? Number(typed) : NaN);
  const containers = [];
  let error = '';
  let grams = 0;
  rows.forEach((r, i) => {
    const [capacity, count] = [r?.capacityKg, r?.count].map((v) => (typeof v === 'object' && v ? '?' : String(v ?? '').trim()));
    if (!capacity && !count) return;
    const capacityKg = round3(number(capacity));
    const n = number(count);
    if (!(number(capacity) > 0) || !(capacityKg > 0 && capacityKg <= MAX_CAPACITY_KG)) {
      error = error || `Output row ${i + 1}: enter the container capacity in kg, more than 0 and at most ${MAX_CAPACITY_KG.toLocaleString('en-IN')}.`;
    } else if (!(Number.isInteger(n) && n > 0 && n <= MAX_CONTAINERS)) {
      error = error || `Output row ${i + 1}: enter the number of containers, a whole number from 1 to ${MAX_CONTAINERS.toLocaleString('en-IN')}.`;
    } else {
      containers.push({ capacityKg, count: n });
      grams += Math.round(capacityKg * 1000) * n;
    }
  });
  if (!containers.length) error = error || 'Enter the output: at least one container capacity and how many were filled.';
  return { containers, finishedQty: round3(grams / 1e6), error };
}

// Tag on goods receipts, raw material lots and production batches that are waiting for QC.
export const QC_TAG = 'Under QC';

// The roles, and how the screens name them. The Owner has exactly the Manager's rights.
export const ROLE_NAMES = {
  Operator: 'Supervisor / Operator', QC: 'QC lab operator', Gatekeeper: 'Gatekeeper / Warehouse', Accountant: 'Accountant', Manager: 'Manager / GM', Owner: 'Owner'
};
export const MANAGERS = ['Manager', 'Owner'];
export const COST_ROLES = ['Accountant', ...MANAGERS]; // see all costs and the sales figures
export const PURCHASE_ROLES = ['Operator', ...COST_ROLES]; // work with all of purchases; the gate has only the goods receipt

// The raw materials of the sample plant.
const SAMPLE_MATERIALS = [
  { name: 'Bitumen', tank: 'bitumen', code: 'BIT', unit: 'MT', purchasable: true, supplierId: 1, defaultRate: 48500 },
  { name: 'Water', code: 'WAT', unit: 'L', purchasable: false, supplierId: null, defaultRate: 0.25 },
  { name: 'Emulsifier', tank: 'chemical', code: 'EMU', unit: 'kg', purchasable: true, supplierId: 4, defaultRate: 185 },
  { name: 'Acid', tank: 'chemical', code: 'ACD', unit: 'kg', purchasable: true, supplierId: 5, defaultRate: 42 },
  { name: 'Latex', tank: 'chemical', code: 'LTX', unit: 'kg', purchasable: true, supplierId: 5, defaultRate: 210 },
  { name: 'Polymer', tank: 'polymer', code: 'POL', unit: 'kg', purchasable: true, supplierId: 3, defaultRate: 245 },
  { name: 'Extender oil', tank: 'chemical', code: 'OIL', unit: 'kg', purchasable: true, supplierId: 2, defaultRate: 95 },
  { name: 'Stabiliser', tank: 'chemical', code: 'STB', unit: 'kg', purchasable: true, supplierId: 4, defaultRate: 310 },
  // fuel: used up on a batch and part of its cost, but not of its weight.
  { name: 'Diesel', tank: 'diesel', code: 'DSL', unit: 'L', purchasable: true, supplierId: 2, defaultRate: 90, fuel: true }
];
// Every real plant has these. The others are added in Plant Setup and kept in the database.
const BASIC_MATERIALS = [
  { name: 'Bitumen VG10', tank: 'bitumen', code: 'BIT', unit: 'MT', purchasable: true, supplierId: null, defaultRate: 0 },
  { name: 'Water', code: 'WAT', unit: 'L', purchasable: false, supplierId: null, defaultRate: 0 },
  { name: 'Diesel', tank: 'diesel', code: 'DSL', unit: 'L', purchasable: true, supplierId: null, defaultRate: 0, fuel: true }
];
/** The main bitumen under every name it can have. It is the only material kept in MT. */
export const BITUMEN_NAMES = [SAMPLE_MATERIALS[0].name, BASIC_MATERIALS[0].name];
export const builtInMaterials = (sample) => (sample ? SAMPLE_MATERIALS : BASIC_MATERIALS);
// The list in use, and the name of the main bitumen in it. The server sets them from the database, the screens from the server.
export let MATERIALS = SAMPLE_MATERIALS;
export let BITUMEN = SAMPLE_MATERIALS[0].name;
export function setMaterials(list) {
  MATERIALS = list;
  BITUMEN = list.find((m) => m.tank === 'bitumen').name;
}

export function materialInfo(name) {
  return MATERIALS.find((m) => m.name.toLowerCase() === String(name).toLowerCase())
    || { name, code: 'MAT', unit: 'kg', purchasable: true, supplierId: null, defaultRate: 0 };
}

// Goods receipts and tanks hold their quantity in tonnes. Diesel is bought in litres and never weighed: the same columns
// hold thousands of litres for it. These helpers are the only way to read such a figure, so litres never show or add up as tonnes.
export const isInLitres = (material) => materialInfo(material).unit === 'L';
/** A stored quantity in the material's own unit: MT, kg or L. */
export const ownQty = (material, stored) => (materialInfo(material).unit === 'MT' ? stored : round3(stored * 1000));
const storedText = (litres, stored, decimals) => (litres
  ? `${(stored * 1000).toLocaleString('en-IN', { maximumFractionDigits: 1 })} L`
  : `${(Number(stored) || 0).toLocaleString('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })} MT`);
/** "12.50 MT", or "4,000 L" for Diesel. */
export const loadText = (material, stored, decimals = 2) => storedText(isInLitres(material), stored, decimals);
/** "61.3 MT", or "2,400 L" for the diesel tank. */
export const tankText = (tank, stored, decimals = 1) => storedText(tank.category === 'diesel', stored, decimals);
/** The weight that goes into a batch, for its yield and percentages. 1 L of water = 1 kg; fuel does not end up in the product. */
export const batchInputKg = (bitumenMt, items) => bitumenMt * 1000 + items.filter((it) => !materialInfo(it.material).fuel).reduce((s, it) => s + it.qty, 0);

// toPrecision removes the binary dust (5198.985 is stored as 5198.98499…), so half a paisa rounds up.
export const roundTo = (n, factor) => Math.round(Number(((Number(n) || 0) * factor).toPrecision(14))) / factor;
export const round2 = (n) => roundTo(n, 100); // rupees
export const round3 = (n) => roundTo(n, 1000); // MT, to the kilogram
export const qtyText = (n) => String(round3(n));

// The total is always the sum of the rounded lines, so a document adds up as printed.
export const lineAmount = (it) => round2((Number(it.qty) || 0) * (Number(it.rate) || 0));

// GST follows the state the document is billed to, not where the goods go.
export function computeTotals(items, billToState) {
  const subtotal = round2((items || []).reduce((s, it) => s + lineAmount(it), 0));
  const intra = billToState === COMPANY_STATE;
  const cgst = intra ? round2(subtotal * GST_RATE / 2) : 0;
  const sgst = intra ? round2(subtotal * GST_RATE / 2) : 0;
  const igst = intra ? 0 : round2(subtotal * GST_RATE);
  return { subtotal, cgst, sgst, igst, taxTotal: round2(cgst + sgst + igst), total: round2(subtotal + cgst + sgst + igst), intra };
}

// The state that gives a credit note the same kind of GST as its invoice was charged.
export const taxStateOf = (inv) => (inv.cgst > 0 ? COMPANY_STATE : inv.igst > 0 ? '' : inv.bill_to.state);

export const IST_OFFSET_MS = 330 * 60000; // the plant runs on Indian time, UTC+5:30

export function addDays(iso, days) {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + Number(days || 0));
  return date.toISOString().slice(0, 10);
}

// LOT-BIT-261225-512: material, receipt date with the year, and the end of the receipt number.
export const lotNumber = (material, grnNo, date) => `LOT-${materialInfo(material).code}-${date.slice(2, 10).replace(/-/g, '')}-${grnNo.slice(-3)}`;
