import { IST_OFFSET_MS } from '../../shared/plant.js';

export const num = (value) => parseFloat(value) || 0;

export const formatINR = (val) => `₹ ${(Number(val) || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;

/** Rupees with paise, for invoices and payments, where the figures must add up. */
export const formatMoney = (val) => `₹ ${(Number(val) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** A rate: whole rupees, or with paise when it has them. */
export const formatRate = (val) => (Number.isInteger(Number(val) || 0) ? formatINR(val) : formatMoney(val));

export const formatNum = (val, decimals = 2) => (Number(val) || 0).toLocaleString('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });

/** Tonnes: 2 decimals, or 3 when the quantity has odd kilograms. */
export const mtDecimals = (n) => (Math.abs(n * 100 - Math.round(n * 100)) < 1e-6 ? 2 : 3);
export const formatMt = (val) => formatNum(val, mtDecimals(Number(val) || 0));

/** A quantity in its own unit: tonnes with 2 decimals, kilograms without, litres with one if they need it. */
export const formatQty = (value, unit) => (unit === 'L' ? `${(Number(value) || 0).toLocaleString('en-IN', { maximumFractionDigits: 1 })} L` : `${formatNum(value, unit === 'MT' ? 2 : 0)} ${unit}`);

/** A quantity exactly as entered, for documents: 1.125 MT, 150 kg, 12.5 L. */
export const exactQty = (value, unit) => (unit === 'MT' ? `${formatMt(value)} MT` : `${(Number(value) || 0).toLocaleString('en-IN', { maximumFractionDigits: 3 })} ${unit}`);
/** "40 × 200 kg + 5 × 1,000 kg". Breaks only at the +. Empty for a batch from before containers were counted. */
export const containersText = (containers) => containers.map((c) => `${c.count.toLocaleString('en-IN')} × ${exactQty(c.capacityKg, 'kg')}`.replaceAll(' ', '\u00a0')).join(' + ');

export function formatLakhs(val) {
  const n = Number(val) || 0;
  if (Math.abs(n) >= 1e7) return `₹ ${(n / 1e7).toFixed(2)} Cr`;
  if (Math.abs(n) >= 1e5) return `₹ ${(n / 1e5).toFixed(1)} L`;
  return formatINR(n);
}

export function formatDate(iso) {
  if (!iso) return '—';
  const date = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return String(iso);
  return date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).replace(/ /g, '\u00a0');
}

/** The plant's date and time (India), whatever this computer is set to. */
export const nowStamp = () => new Date(Date.now() + IST_OFFSET_MS).toISOString().slice(0, 16).replace('T', ' ');
export const today = () => nowStamp().slice(0, 10);

export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const clockTime = (date) => date.toLocaleTimeString('en-IN', { hour12: false, timeZone: 'Asia/Kolkata' });

/** Rupees in words, Indian system, for the tax invoice. */
export function amountInWords(amount) {
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve',
    'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const two = (n) => (n < 20 ? ones[n] : [tens[Math.floor(n / 10)], ones[n % 10]].filter(Boolean).join(' '));
  const words = (n) => [
    n >= 1e7 && `${words(Math.floor(n / 1e7))} Crore`,
    n % 1e7 >= 1e5 && `${two(Math.floor((n % 1e7) / 1e5))} Lakh`,
    n % 1e5 >= 1000 && `${two(Math.floor((n % 1e5) / 1000))} Thousand`,
    n % 1000 >= 100 && `${ones[Math.floor((n % 1000) / 100)]} Hundred`,
    two(n % 100)
  ].filter(Boolean).join(' ');
  const paise = Math.round(amount * 100);
  return `Rupees ${words(Math.floor(paise / 100)) || 'Zero'}${paise % 100 ? ` and ${two(paise % 100)} Paise` : ''} Only`;
}
