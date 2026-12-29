import * as invoices from '../models/invoices.js';

export const show = (req, res) => res.json(invoices.getInvoice(req.params.id));
export const create = (req, res) => res.json(invoices.createInvoice(req.body));
export const issue = (req, res) => res.json(invoices.issueInvoice(req.params.id));
export const pay = (req, res) => res.json(invoices.recordPayment(req.body));
export const setAddresses = (req, res) => res.json(invoices.setInvoiceAddresses(req.params.id, req.body));
