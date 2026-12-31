import { getBoms } from '../models/boms.js';
import { MATERIALS } from '../models/common.js';
import { materialNames } from '../models/materials.js';
import * as purchaseOrders from '../models/purchaseOrders.js';
import { latestPurchaseRate } from '../models/stock.js';
import { getSuppliers } from '../models/suppliers.js';

export const list = (req, res) => res.json({
  orders: purchaseOrders.getPurchaseOrders(),
  materialList: materialNames(),
  boms: getBoms(),
  suppliers: getSuppliers(),
  rates: Object.fromEntries(MATERIALS.map((m) => [m.name, latestPurchaseRate(m.name)]))
});
export const create = (req, res) => res.json(purchaseOrders.createPurchaseOrders(req.body.lines, req.body.meta));
export const cancel = (req, res) => res.json(purchaseOrders.cancelPurchaseOrder(req.params.id));
