// Who may use an address. Every route except signing in starts with one of these.
import express from 'express';
import { COST_ROLES, MANAGERS, PURCHASE_ROLES, ROLE_NAMES } from '../../shared/plant.js';
import { userOf } from './session.js';

export const readJson = express.json({ limit: '1mb' });

export function allow(...roles) {
  return (req, res, next) => {
    req.user = userOf(req);
    if (!req.user) res.status(401).json({ error: 'Please sign in again.' });
    else if (!roles.includes(req.user.role)) res.status(403).json({ error: 'Your login does not have access to this.' });
    else next();
  };
}

// Set by the server only. Without this, a request could back-date a document or mark an invoice as paid.
function cleanBody(req, res, next) {
  const { createdAt, amountPaid, ...rest } = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  req.body = rest;
  next();
}

const only = (...roles) => [allow(...roles), readJson, cleanBody];

export const everyone = only(...Object.keys(ROLE_NAMES));
export const manager = only(...MANAGERS); // and the Owner
export const accounts = only(...COST_ROLES);
export const plantStaff = only('Operator', ...MANAGERS);
export const overviewStaff = only('Operator', ...COST_ROLES);
export const purchaseStaff = only(...PURCHASE_ROLES);
export const receivingStaff = only('Gatekeeper', ...PURCHASE_ROLES);
export const qcRoles = ['QC', ...MANAGERS];
export const qcStaff = only(...qcRoles);
export const batchReaders = only('Operator', 'QC', ...COST_ROLES); // everyone who sees batches in a list
