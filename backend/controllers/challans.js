import * as challans from '../models/challans.js';

export const save = (req, res) => res.json(challans.saveChallan(req.body));
export const setStatus = (req, res) => res.json(challans.setChallanStatus(req.params.id, req.body.status, { vehicleNo: req.body.vehicleNo }));
