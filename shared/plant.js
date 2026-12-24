// Facts and sums the screens and the server must agree on. No database and no browser code in here.

export const COMPANY_STATE = 'Maharashtra';
export const GST_RATE = 0.18;
// Tag on goods receipts, raw material lots and production batches that are waiting for QC.
export const QC_TAG = 'Under QC';

export const MATERIALS = [
  { name: 'Bitumen', code: 'BIT', unit: 'MT', purchasable: true, supplierId: 1, defaultRate: 48500 },
  { name: 'Water', code: 'WAT', unit: 'L', purchasable: false, supplierId: null, defaultRate: 0.25 },
  { name: 'Emulsifier', code: 'EMU', unit: 'kg', purchasable: true, supplierId: 4, defaultRate: 185 },
  { name: 'Acid', code: 'ACD', unit: 'kg', purchasable: true, supplierId: 5, defaultRate: 42 },
  { name: 'Latex', code: 'LTX', unit: 'kg', purchasable: true, supplierId: 5, defaultRate: 210 },
  { name: 'Polymer', code: 'POL', unit: 'kg', purchasable: true, supplierId: 3, defaultRate: 245 },
  { name: 'Extender oil', code: 'OIL', unit: 'kg', purchasable: true, supplierId: 2, defaultRate: 95 },
  { name: 'Stabiliser', code: 'STB', unit: 'kg', purchasable: true, supplierId: 4, defaultRate: 310 }
];

export function materialInfo(name) {
  return MATERIALS.find((m) => m.name.toLowerCase() === String(name).toLowerCase())
    || { name, code: 'MAT', unit: 'kg', purchasable: true, supplierId: null, defaultRate: 0 };
}

// toPrecision removes the binary dust (5198.985 is stored as 5198.98499…), so half a paisa rounds up.
export const roundTo = (n, factor) => Math.round(Number(((Number(n) || 0) * factor).toPrecision(14))) / factor;
export const round2 = (n) => roundTo(n, 100); // rupees
export const round3 = (n) => roundTo(n, 1000); // MT, to the kilogram
export const qtyText = (n) => String(round3(n));

// The total is always the sum of the rounded lines, so a document adds up as printed.
export const lineAmount = (it) => round2((Number(it.qty) || 0) * (Number(it.rate) || 0));

export function computeTotals(items, customerState) {
  const subtotal = round2((items || []).reduce((s, it) => s + lineAmount(it), 0));
  const intra = customerState === COMPANY_STATE;
  const cgst = intra ? round2(subtotal * GST_RATE / 2) : 0;
  const sgst = intra ? round2(subtotal * GST_RATE / 2) : 0;
  const igst = intra ? 0 : round2(subtotal * GST_RATE);
  return { subtotal, cgst, sgst, igst, taxTotal: round2(cgst + sgst + igst), total: round2(subtotal + cgst + sgst + igst), intra };
}

export const IST_OFFSET_MS = 330 * 60000; // the plant runs on Indian time, UTC+5:30

export function addDays(iso, days) {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + Number(days || 0));
  return date.toISOString().slice(0, 10);
}

// LOT-BIT-261225-512: material, receipt date with the year, and the end of the receipt number.
export const lotNumber = (material, grnNo, date) => `LOT-${materialInfo(material).code}-${date.slice(2, 10).replace(/-/g, '')}-${grnNo.slice(-3)}`;
