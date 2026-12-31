// Shared by every model: the plant clock and document numbers.
import { row } from '../storage/db.js';
import { IST_OFFSET_MS } from '../../shared/plant.js';

export * from '../../shared/plant.js';

// The plant runs on Indian time (UTC+5:30) whatever the computer is set to. now() is that wall clock,
// held in the UTC fields of a Date: read it only with the UTC getters or toISOString().
// While the demo history is being written, clockMs moves through it so every record gets the time it
// "happened". Outside seeding it is the real clock.
export let clockMs = null;
export const setClock = (ms) => { clockMs = ms; };
export const now = () => new Date(clockMs === null ? Date.now() + IST_OFFSET_MS : clockMs);

export function dateOffset(days) {
  const date = now();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function nowStamp() {
  return now().toISOString().slice(0, 16).replace('T', ' ');
}

// Numbers run on from the last one used with the same prefix. They are given out only while saving, so
// two open forms can never hold the same number. `base` is where the demo history starts counting; a real plant starts
// after `start`, the last number it used before the ERP.
export function nextDocNo(table, col, prefix, base, pad = 6, start = 0) {
  const last = row(`SELECT MAX(CAST(SUBSTR(${col}, ?) AS INTEGER)) AS no FROM ${table} WHERE ${col} GLOB ?`, [prefix.length + 1, `${prefix}[0-9]*`]).no;
  const isEmpty = !row(`SELECT 1 AS x FROM ${table} LIMIT 1`);
  const n = (last ?? (!isEmpty ? 0 : clockMs === null ? start : base)) + 1;
  return prefix + String(n).padStart(pad, '0');
}

// SO-2026-, SO-2027-, …: each series starts again on 1 January.
export const yearly = (series) => `${series}-${dateOffset(0).slice(0, 4)}-`;

// PSBPL/26-27/: a series that starts again on 1 April, the way the plant numbers its invoices.
export function financialYearly(series, date = dateOffset(0)) {
  const [year, month] = date.split('-').map(Number);
  const start = month >= 4 ? year : year - 1;
  return `${series}/${start % 100}-${String((start + 1) % 100).padStart(2, '0')}/`;
}

// A real day, at most 5 years back and 10 years ahead: anything else is a slip in the year.
export function checkDate(value, label) {
  const iso = String(value || '');
  const date = /^20\d{2}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T00:00:00Z`) : null;
  if (!date || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso) throw new Error(`Enter a valid ${label}.`);
  const years = date.getUTCFullYear() - now().getUTCFullYear();
  if (years < -5 || years > 10) throw new Error(`Check the year of the ${label}: ${iso} is too far from today.`);
}

/** The same, for something that has already happened. */
export function checkPastDate(value, label) {
  checkDate(value, label);
  if (value > dateOffset(0)) throw new Error(`The ${label} cannot be in the future.`);
}

/** What was typed as a number, from 0 to max. A blank is 0. Text, a negative or an impossibly large figure is refused. */
export function checkNumber(value, label, max) {
  const typed = typeof value === 'string' ? value.trim() : value ?? '';
  const n = Number(typed === '' ? 0 : typed);
  if (!['string', 'number'].includes(typeof typed) || !Number.isFinite(n)) throw new Error(`${label} must be a number.`);
  if (n < 0) throw new Error(`${label} cannot be negative.`);
  if (n > max) throw new Error(`${label} can be at most ${max.toLocaleString('en-IN')}. Check the figure.`);
  return n;
}

/** What was typed in a field, without the spaces around it. Anything but text or a number is refused, and so is text that is too long. */
export function fieldText(value, what, max = Infinity) {
  if (value !== undefined && value !== null && !['string', 'number'].includes(typeof value)) throw new Error(`${what} must be plain text.`);
  const text = String(value ?? '').trim();
  if (text.length > max) throw new Error(`${what} can have at most ${max} characters.`);
  return text;
}

/** Is this value in one of these columns? uses: [[table, column], …]. What an entry uses cannot be deleted. */
export const isInUse = (uses, value) => uses.some(([table, column]) => row(`SELECT 1 AS x FROM ${table} WHERE ${column} = ? COLLATE NOCASE LIMIT 1`, [value]));
export const refuseInUse = (name) => { throw new Error(`${name} is used in entries already saved, so it cannot be deleted. You can rename it with Edit.`); };
