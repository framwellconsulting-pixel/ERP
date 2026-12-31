import * as batches from '../models/batches.js';
import { reopenBatch } from '../models/corrections.js';
import { materialNames } from '../models/materials.js';
import { forRole } from '../views/forRole.js';

export const form = (req, res) => res.json({ materialList: materialNames(), ...batches.getBatchContext(req.query.line || 'Line 1', req.query.draftId || null) });
export const show = (req, res) => res.json(forRole(req.user, batches.getBatchDetails(req.params.id)));
export const save = (req, res) => res.json(batches.saveBatch({ ...req.body, operatorName: req.user.name, role: req.user.role }));
export const reopen = (req, res) => res.json(reopenBatch(req.params.id, req.user.name));
