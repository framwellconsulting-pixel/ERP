import * as salesOrders from '../models/salesOrders.js';

export const save = (req, res) => res.json(salesOrders.saveSalesOrder({ ...req.body, createdBy: req.user.name }));
export const setStatus = (req, res) => res.json(salesOrders.setSalesOrderStatus(req.params.id, req.body.status));
