import { deleteMaterial, materialNames, saveMaterial } from '../models/materials.js';
import { deleteProduct, getProducts, saveProduct } from '../models/products.js';
import { deleteSupplier, getSuppliers, saveSupplier } from '../models/suppliers.js';
import { deleteTank, getTanks, saveTank } from '../models/tanks.js';

export const show = (req, res) => res.json({ tanks: getTanks(), products: getProducts(), materials: materialNames(), suppliers: getSuppliers() });
export const tank = (req, res) => res.json(saveTank(req.body));
export const product = (req, res) => res.json(saveProduct(req.body));
export const material = (req, res) => res.json(saveMaterial(req.body));
export const supplier = (req, res) => res.json(saveSupplier(req.body));
export const removeTank = (req, res) => res.json(deleteTank(req.params.id));
export const removeProduct = (req, res) => res.json(deleteProduct(req.params.id));
export const removeMaterial = (req, res) => res.json(deleteMaterial(req.params.id));
export const removeSupplier = (req, res) => res.json(deleteSupplier(req.params.id));
