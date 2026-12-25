import * as subscriptions from '../models/subscriptions.js';

export const save = (req, res) => res.json(subscriptions.saveSubscription(req.body));
export const setStatus = (req, res) => res.json(subscriptions.setSubscriptionStatus(req.params.id, req.body.status));
export const invoice = (req, res) => res.json(subscriptions.generateSubscriptionInvoice(req.params.id));
