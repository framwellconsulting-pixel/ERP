// The containers a batch was filled into. Batches from before these were counted have none.
import { rows, run } from '../storage/db.js';

export const containersOf = (batchId) => rows('SELECT capacity_kg AS capacityKg, count FROM batch_containers WHERE batch_id = ? ORDER BY id', [Number(batchId)]);
export const withContainers = (batch, id = batch.id) => ({ ...batch, containers: containersOf(id) });

// A draft also keeps half-filled rows, with a blank as null.
export function saveContainers(batchId, containers) {
  const value = (typed) => {
    const n = Number(String(typed ?? '').trim() || NaN);
    return Number.isFinite(n) ? n : null;
  };
  run('DELETE FROM batch_containers WHERE batch_id = ?', [batchId]);
  containers.map((c) => [value(c?.capacityKg), value(c?.count)]).filter(([capacity, count]) => capacity !== null || count !== null)
    .forEach(([capacity, count]) => run('INSERT INTO batch_containers (batch_id, capacity_kg, count) VALUES (?,?,?)', [batchId, capacity, count]));
}

// The sizes used most, to pick from on the form. A size filled only once ever is most likely a part-filled last container.
export const usedSizes = () => rows(
  `SELECT c.capacity_kg FROM batch_containers c JOIN production_batches b ON b.id = c.batch_id
    WHERE b.status != 'Draft' GROUP BY c.capacity_kg HAVING SUM(c.count) > 1 ORDER BY COUNT(*) DESC, c.capacity_kg LIMIT 6`
).map((s) => s.capacity_kg).sort((a, b) => b - a);
