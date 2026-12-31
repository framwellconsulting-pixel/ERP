// The raw materials: the built-in ones, then those added in Plant Setup.
import { rows, row, run, transaction } from '../storage/db.js';
import { MATERIALS, MATERIAL_STORES, builtInMaterials, fieldText, setMaterials } from './common.js';

const isSample = () => Boolean(row("SELECT 1 AS x FROM summary_stats WHERE key = 'seed_date'"));

/** Reads the list from the database. Needed when a database is opened, and after a material was added. */
export function loadMaterials() {
  setMaterials([
    ...builtInMaterials(isSample()),
    ...rows('SELECT * FROM materials ORDER BY id').map(({ name, tank }) => ({
      name, tank, code: name.replace(/[^a-z0-9]/gi, '').slice(0, 3).toUpperCase(), unit: 'kg', purchasable: true, supplierId: null, defaultRate: 0
    }))
  ]);
}

/** The list for the screens, without any rate: the gate and the QC lab get it too. */
export const materialNames = () => MATERIALS.map(({ defaultRate, supplierId, ...m }) => m);

export function saveMaterial(payload) {
  const saved = transaction(() => {
    const name = fieldText(payload.name, 'The material name', 60).replace(/\s+/g, ' ');
    if (!/[a-z0-9]/i.test(name)) throw new Error('Enter the name of the material.');
    if (MATERIALS.some((m) => m.name.toLowerCase() === name.toLowerCase())) throw new Error(`${name} is already in the material list.`);
    if (!MATERIAL_STORES.some((t) => t.id === payload.tank)) throw new Error('Select where the material is stored.');
    run('INSERT INTO materials (name, tank) VALUES (?, ?)', [name, payload.tank]);
    return { materialId: row('SELECT last_insert_rowid() AS id').id };
  });
  loadMaterials();
  return saved;
}
