import * as creditNotes from '../models/creditNotes.js';
import { createSalesReturn } from '../models/salesReturns.js';

export const returnGoods = (req, res) => res.json(createSalesReturn(req.body));
export const save = (req, res) => res.json(creditNotes.saveCreditNote(req.body));
export const apply = (req, res) => res.json(creditNotes.applyCreditNote({ ...req.body, cnId: req.params.id }));
export const refund = (req, res) => res.json(creditNotes.refundCreditNote({ ...req.body, cnId: req.params.id }));
