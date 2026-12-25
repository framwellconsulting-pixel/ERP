import * as quotes from '../models/quotes.js';

export const save = (req, res) => res.json(quotes.saveQuote(req.body));
export const setStatus = (req, res) => res.json(quotes.setQuoteStatus(req.params.id, req.body.status));
export const convert = (req, res) => res.json(quotes.convertQuoteToOrder(req.params.id, req.user.name));
