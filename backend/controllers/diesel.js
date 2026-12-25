import * as diesel from '../models/diesel.js';

export const show = (req, res) => res.json(diesel.getDiesel(req.query.month || null));
export const save = (req, res) => res.json(diesel.saveDiesel({ ...req.body, enteredBy: req.user.name }));
export const remove = (req, res) => res.json(diesel.deleteDiesel(req.params.id));
