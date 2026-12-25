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
// two open forms can never hold the same number. `base` is where the demo history starts counting.
export function nextDocNo(table, col, prefix, base, pad = 6) {
  const last = row(`SELECT MAX(${col}) AS no FROM ${table} WHERE ${col} GLOB ?`, [`${prefix}[0-9]*`]).no;
  const isEmpty = !row(`SELECT 1 AS x FROM ${table} LIMIT 1`);
  const n = last ? Number(last.slice(prefix.length)) + 1 : (isEmpty ? base : 0) + 1;
  return prefix + String(n).padStart(pad, '0');
}

// SO-2026-, SO-2027-, …: each series starts again on 1 January.
export const yearly = (series) => `${series}-${dateOffset(0).slice(0, 4)}-`;

export function checkDate(value, label) {
  const iso = String(value || '');
  const date = /^20\d{2}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T00:00:00Z`) : null;
  if (!date || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso) throw new Error(`Enter a valid ${label}.`);
}
