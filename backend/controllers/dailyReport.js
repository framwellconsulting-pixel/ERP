import { getDailyReport } from '../models/dailyReport.js';

export const show = (req, res) => res.json(getDailyReport(req.query.date || null));
