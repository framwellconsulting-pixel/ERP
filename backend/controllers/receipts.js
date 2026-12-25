import * as receipts from '../models/receipts.js';

export const form = (req, res) => res.json(receipts.getGrnContext(req.query.draftId || null));
export const save = (req, res) => res.json(receipts.saveReceipt({ ...req.body, receivedBy: req.user.name }));
export const removeDraft = (req, res) => res.json(receipts.deleteReceiptDraft(req.params.id));
