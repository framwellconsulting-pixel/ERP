// The diesel log: litres received and used. Diesel is not a raw material, so it has no lots, QC or cost.
import { rows, row, run, transaction } from '../storage/db.js';
import { addDays, checkDate, dateOffset, nowStamp, round2 } from './common.js';

const KINDS = ['Received', 'Used'];

function total(kind, from, to) {
  return round2(row('SELECT COALESCE(SUM(litres), 0) AS q FROM diesel_log WHERE kind = ? AND log_date BETWEEN ? AND ?', [kind, from, to]).q);
}
const stockAfter = (date) => round2(total('Received', '', date) - total('Used', '', date));

function period(from, to) {
  const opening = stockAfter(addDays(from, -1));
  const [received, used] = KINDS.map((kind) => total(kind, from, to));
  return {
    opening, received, used, closing: round2(opening + received - used),
    entries: rows('SELECT * FROM diesel_log WHERE log_date BETWEEN ? AND ? ORDER BY log_date DESC, id DESC', [from, to])
  };
}

export const dieselOn = (date) => period(date, date);

export function dieselSummary() {
  const today = dateOffset(0);
  const first = row('SELECT MIN(log_date) AS d FROM diesel_log').d;
  // The usual use per day comes from the 30 days before today, or from the first entry if the log is younger.
  const from = [first || today, dateOffset(-30)].sort()[1];
  const days = Math.round((new Date(today) - new Date(from)) / 86400000);
  const perDay = days > 0 ? total('Used', from, dateOffset(-1)) / days : 0;
  const stock = stockAfter(today);
  return { stock, receivedToday: total('Received', today, today), usedToday: total('Used', today, today), daysLeft: perDay > 0 ? Math.floor(stock / perDay) : null };
}

/** One month of the log. month: '2026-12'; without it, this month. */
export function getDiesel(month) {
  const today = dateOffset(0);
  const shown = month || today.slice(0, 7);
  checkDate(`${shown}-01`, 'month');
  const months = rows('SELECT DISTINCT substr(log_date, 1, 7) AS m FROM diesel_log').map((r) => r.m);
  return { today, month: shown, months: [...new Set([today.slice(0, 7), shown, ...months])].sort().reverse(), summary: dieselSummary(), ...period(`${shown}-01`, `${shown}-31`) };
}

// An entry may carry an earlier date, so the stock has to be enough on every day since, not only today.
function checkStock() {
  let stock = 0;
  rows("SELECT log_date, SUM(CASE kind WHEN 'Received' THEN litres ELSE -litres END) AS q FROM diesel_log GROUP BY log_date ORDER BY log_date").forEach((d) => {
    stock = round2(stock + d.q);
    if (stock < 0) throw new Error(`There was not enough diesel on ${d.log_date}: the stock would be ${-stock} L short. Enter the diesel received first.`);
  });
}

export function saveDiesel(payload) {
  return transaction(() => {
    if (!KINDS.includes(payload.kind)) throw new Error('Choose whether the diesel was received or used.');
    const litres = round2(payload.litres);
    if (!(litres > 0)) throw new Error('Enter the litres, above 0.');
    checkDate(payload.date, 'date');
    if (payload.date > dateOffset(0)) throw new Error('The date cannot be in the future.');
    const details = String(payload.details || '').trim();
    if (!details) throw new Error(payload.kind === 'Used' ? 'Enter what the diesel was used for.' : 'Enter the supplier or bill number.');
    run('INSERT INTO diesel_log (log_date, kind, litres, details, entered_by, created_at) VALUES (?,?,?,?,?,?)',
      [payload.date, payload.kind, litres, details, payload.enteredBy || '', nowStamp()]);
    checkStock();
    return { stock: stockAfter(dateOffset(0)) };
  });
}

export function deleteDiesel(id) {
  return transaction(() => {
    if (!row('SELECT 1 AS x FROM diesel_log WHERE id = ?', [Number(id)])) throw new Error('That entry no longer exists.');
    run('DELETE FROM diesel_log WHERE id = ?', [Number(id)]);
    checkStock();
    return { ok: true };
  });
}
