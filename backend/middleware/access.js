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
  const { createdAt, amountPaid, atGate, ...rest } = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  req.body = checkShape(rest);
  next();
}

// What a form may send: lists of rows, address blocks, ticks, and otherwise plain text and numbers. So a rule never meets
// a list where it expects a number. Whether a value makes sense is for the models.
const LISTS = ['items', 'lines', 'containers', 'components', 'widgets'];
const BLOCKS = ['billTo', 'shipTo', 'meta'];
const TICKS = ['issue', 'dispatch', 'isConfirm', 'isSubmit', 'restock'];
const MAX_ROWS = 200;
const MAX_TEXT = 2000;
const isBlock = (value) => value && typeof value === 'object' && !Array.isArray(value);

function checkShape(block, top = true) {
  return Object.fromEntries(Object.entries(block).map(([field, value]) => {
    const refuse = (why) => { throw new Error(`The field "${field.slice(0, 40)}" ${why}.`); };
    if (value === null || value === undefined) return [field, value];
    if (top && LISTS.includes(field)) {
      if (!Array.isArray(value) || !value.every(isBlock)) refuse('must be a list of rows');
      if (value.length > MAX_ROWS) refuse(`can have at most ${MAX_ROWS} rows`);
      return [field, value.map((r) => checkShape(r, false))];
    }
    if (top && BLOCKS.includes(field)) return isBlock(value) ? [field, checkShape(value, false)] : refuse('is not filled in correctly');
    if (TICKS.includes(field) !== (typeof value === 'boolean') || typeof value === 'object') refuse('is not filled in correctly');
    if (typeof value === 'number' && !Number.isFinite(value)) refuse('is too large');
    if (typeof value !== 'string') return [field, value];
    if (value.length > MAX_TEXT) refuse(`can have at most ${MAX_TEXT} characters`);
    return [field, value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')]; // characters nobody can see or type
  }));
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
