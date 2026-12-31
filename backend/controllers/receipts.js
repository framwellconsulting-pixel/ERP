import * as receipts from '../models/receipts.js';
import { reopenReceipt } from '../models/corrections.js';
import { materialNames } from '../models/materials.js';
import { receiptFormFor } from '../views/forRole.js';

export const form = (req, res) => res.json({ materialList: materialNames(), ...receiptFormFor(req.user, receipts.getGrnContext(req.query.draftId || null)) });
export const save = (req, res) => res.json(receipts.saveReceipt({ ...req.body, receivedBy: req.user.name, role: req.user.role }));
export const correctCosts = (req, res) => res.json(receipts.correctReceiptCosts(req.params.id, req.body));
export const removeDraft = (req, res) => res.json(receipts.deleteReceiptDraft(req.params.id, req.user.role));
export const reopen = (req, res) => res.json(reopenReceipt(req.params.id, req.user.name));
