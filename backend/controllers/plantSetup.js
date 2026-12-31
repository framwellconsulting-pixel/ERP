import { materialNames, saveMaterial } from '../models/materials.js';
import { getProducts, saveProduct } from '../models/products.js';
import { getSuppliers, saveSupplier } from '../models/suppliers.js';
import { getTanks, saveTank } from '../models/tanks.js';

export const show = (req, res) => res.json({ tanks: getTanks(), products: getProducts(), materials: materialNames(), suppliers: getSuppliers() });
export const tank = (req, res) => res.json(saveTank(req.body));
export const product = (req, res) => res.json(saveProduct(req.body));
export const material = (req, res) => res.json(saveMaterial(req.body));
export const supplier = (req, res) => res.json(saveSupplier(req.body));
