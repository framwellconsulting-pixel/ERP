// Who may use an address. Every route except signing in starts with one of these.
import express from 'express';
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

export const everyone = only('Manager', 'Operator', 'QC');
export const plantStaff = only('Manager', 'Operator');
export const qcStaff = only('Manager', 'QC');
export const manager = only('Manager');
