// The storage tanks. Their stock is changed only by receipts, batches and sales.
import { rows, row, run, transaction } from '../storage/db.js';
import { MAX, TANK_TYPES, checkNumber, fieldText, isInUse, refuseInUse, tankText } from './common.js';
import { tankSpace } from './stock.js';

export const getTanks = () => rows('SELECT * FROM tanks ORDER BY id');

const USES = [['raw_material_lots', 'tank_id'], ['goods_receipts', 'tank_id'], ['production_batches', 'output_tank_id'], ['production_batches', 'bitumen_tank_id']];

export function deleteTank(id) {
  return transaction(() => {
    const tank = row('SELECT * FROM tanks WHERE id = ?', [Number(id)]);
    if (!tank) throw new Error('Tank not found.');
    if (tank.current_mt > 1e-9) throw new Error(`${tank.name} still holds ${tankText(tank, tank.current_mt, 2)}, so it cannot be deleted.`);
    if (isInUse(USES, tank.id)) refuseInUse(tank.name);
    run('DELETE FROM tanks WHERE id = ?', [tank.id]);
    return { ok: true };
  });
}

/** Adds an empty tank, or changes the one with this id; what a tank holds stays as it is. The capacity is in MT, for diesel in litres. */
export function saveTank(payload) {
  return transaction(() => {
    const old = payload.id ? row('SELECT * FROM tanks WHERE id = ?', [Number(payload.id)]) : null;
    if (payload.id && !old) throw new Error('Tank not found.');
    const name = fieldText(payload.name, 'The tank name', 60).replace(/\s+/g, ' ');
    if (!name) throw new Error('Enter the name of the tank.');
    if (getTanks().some((t) => t.id !== old?.id && t.name.toLowerCase() === name.toLowerCase())) throw new Error(`There is already a tank called ${name}.`);
    const category = old ? old.category : payload.category;
    if (!TANK_TYPES.some((t) => t.id === category)) throw new Error('Select what the tank holds.');
    const litres = category === 'diesel'; // the database keeps thousands of litres
    const typed = checkNumber(payload.capacity, 'The capacity', litres ? MAX.tankMt * 1000 : MAX.tankMt);
    if (!(typed > 0)) throw new Error('Enter the capacity of the tank; it must be more than 0.');
    const capacity = litres ? typed / 1000 : typed;
    const reorderPct = checkNumber(payload.reorderPct, 'The low-stock level', 100);
    if (old) {
      const held = old.current_mt + tankSpace(old).reserved;
      if (capacity + 1e-9 < held) throw new Error(`${old.name} holds ${tankText(old, held, 2)}, with what waits for QC. The capacity cannot be less.`);
      run('UPDATE tanks SET name = ?, capacity_mt = ?, reorder_pct = ? WHERE id = ?', [name, capacity, reorderPct, old.id]);
      return { tankId: old.id };
    }
    run('INSERT INTO tanks (name, category, capacity_mt, current_mt, reorder_pct, unit) VALUES (?, ?, ?, 0, ?, ?)', [name, category, capacity, reorderPct, litres ? 'L' : 'MT']);
    return { tankId: row('SELECT last_insert_rowid() AS id').id };
  });
}
