import * as dashboards from '../models/dashboards.js';
import { getDashboardData, getInventory, getWidgetData } from '../models/overview.js';
import { qcPendingCounts } from '../models/qc.js';
import { overviewFor } from '../views/forRole.js';

export const overview = (req, res) => res.json(overviewFor(req.user, { ...getDashboardData(req.query.range || 'today'), qc: qcPendingCounts() }));
export const inventory = (req, res) => res.json(getInventory());
export const widgets = (req, res) => res.json(getWidgetData());

export const list = (req, res) => res.json(dashboards.getDashboards());
export const save = (req, res) => res.json(dashboards.saveDashboard({ ...req.body, createdBy: req.user.name }));
export const setDefault = (req, res) => res.json(dashboards.setDefaultDashboard(req.body.id));
export const remove = (req, res) => res.json(dashboards.deleteDashboard(req.params.id));
