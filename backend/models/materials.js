// The raw materials: the built-in ones, then those added in Plant Setup.
import { rows, row, run, transaction } from '../storage/db.js';
import { BITUMEN_NAMES, MATERIALS, MATERIAL_STORES, builtInMaterials, fieldText, isInUse, refuseInUse, setMaterials } from './common.js';

const isSample = () => Boolean(row("SELECT 1 AS x FROM summary_stats WHERE key = 'seed_date'"));

/** Reads the list from the database. Needed when a database is opened, and after the list was changed. */
export function loadMaterials() {
  setMaterials([
    ...builtInMaterials(isSample()),
    ...rows('SELECT * FROM materials ORDER BY id').map(({ id, name, tank }) => ({
      id, name, tank, code: name.replace(/[^a-z0-9]/gi, '').slice(0, 3).toUpperCase(), unit: 'kg', purchasable: true, supplierId: null, defaultRate: 0
    }))
  ]);
}

/** The list for the screens, without any rate: the gate and the QC lab get it too. */
export const materialNames = () => MATERIALS.map(({ defaultRate, supplierId, ...m }) => m);

// Entries keep the name of the material, so a new name is written there as well.
const USES = ['raw_material_lots', 'goods_receipts', 'batch_materials', 'bom_components', 'po_items'].map((table) => [table, 'material']);

// Bitumen, water and diesel have rules of their own in the program, so they always stay in the list.
function ownMaterial(id) {
  const material = row('SELECT * FROM materials WHERE id = ?', [Number(id)]);
  if (!material) throw new Error('Material not found.');
  return material;
}

/** Adds a material, or changes the one with this id. */
export function saveMaterial(payload) {
  const saved = transaction(() => {
    const old = payload.id ? ownMaterial(payload.id) : null;
    const name = fieldText(payload.name, 'The material name', 60).replace(/\s+/g, ' ');
    if (!/[a-z0-9]/i.test(name)) throw new Error('Enter the name of the material.');
    const taken = [...MATERIALS.filter((m) => !old || m.id !== old.id).map((m) => m.name), ...BITUMEN_NAMES];
    if (taken.some((x) => x.toLowerCase() === name.toLowerCase())) throw new Error(`${name} is already in the material list.`);
    if (!MATERIAL_STORES.some((t) => t.id === payload.tank)) throw new Error('Select where the material is stored.');
    if (old) {
      if (old.tank !== payload.tank && isInUse(USES, old.name)) throw new Error(`${old.name} is already used, so where it is stored cannot be changed.`);
      run('UPDATE materials SET name = ?, tank = ? WHERE id = ?', [name, payload.tank, old.id]);
      USES.forEach(([table, column]) => run(`UPDATE ${table} SET ${column} = ? WHERE LOWER(${column}) = LOWER(?)`, [name, old.name]));
      return { materialId: old.id };
    }
    run('INSERT INTO materials (name, tank) VALUES (?, ?)', [name, payload.tank]);
    return { materialId: row('SELECT last_insert_rowid() AS id').id };
  });
  loadMaterials();
  return saved;
}

export function deleteMaterial(id) {
  const done = transaction(() => {
    const material = ownMaterial(id);
    if (isInUse(USES, material.name)) refuseInUse(material.name);
    run('DELETE FROM materials WHERE id = ?', [material.id]);
    return { ok: true };
  });
  loadMaterials();
  return done;
}
