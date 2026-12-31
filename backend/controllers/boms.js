import * as boms from '../models/boms.js';
import { MATERIALS } from '../models/common.js';
import { materialNames } from '../models/materials.js';
import { getProducts } from '../models/products.js';
import { latestRate } from '../models/stock.js';
import { getSuppliers } from '../models/suppliers.js';

export const list = (req, res) => res.json({
  materialList: materialNames(),
  boms: boms.getBoms(),
  products: getProducts(),
  suppliers: getSuppliers(),
  nextBomNo: boms.nextBomNo(),
  rates: Object.fromEntries(MATERIALS.map((m) => [m.name, latestRate(m.name)]))
});
export const save = (req, res) => res.json(boms.saveBom(req.body));
export const plan = (req, res) => res.json(boms.planRequirements(req.body.lines));
export const remove = (req, res) => res.json(boms.deleteBom(req.params.id));
