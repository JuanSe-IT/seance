/**
 * Status change flow routes
 */

import { Router } from 'express';
import type { NextFunction, Response } from 'express';
import { store } from '../store/store.js';
import type { CivilRecord } from '../store/store.js';
import { isStoreError } from '../store/errors.js';
import { validateStatusChange } from '../validation/validators.js';
import { renderPage } from './render-page.js';
import { field } from '../http/form-fields.js';

export const statusRouter = Router();

function renderNotFound(res: Response, next: NextFunction, documentNumber: string): void {
  res.status(404);
  renderPage(res, next, 'error', 'Not Found', {
    errors: [],
    message: `Record with document number "${documentNumber}" not found.`,
    backLink: '/records/search'
  });
}

/**
 * GET /records/:documentNumber/change-status - Show status change form
 */
statusRouter.get('/:documentNumber/change-status', (req, res, next) => {
  const record = store.findByDocumentNumber(req.params.documentNumber);

  if (!record) {
    renderNotFound(res, next, req.params.documentNumber);
    return;
  }

  renderPage(res, next, 'status-change-form', 'Change Status', { record });
});

/**
 * POST /records/:documentNumber/change-status - Submit status change (go to confirmation)
 */
statusRouter.post('/:documentNumber/change-status', (req, res, next) => {
  const submitted = field(req.body?.newStatus);
  const validation = validateStatusChange({ newStatus: submitted });

  if (!validation.valid) {
    res.status(400);
    renderPage(res, next, 'error', 'Error', {
      errors: validation.errors,
      backLink: `/records/${encodeURIComponent(req.params.documentNumber)}/change-status`
    });
    return;
  }

  const documentNumber = encodeURIComponent(req.params.documentNumber);
  const newStatus = encodeURIComponent(submitted);
  res.redirect(`/records/${documentNumber}/change-status/confirm?newStatus=${newStatus}`);
});

/**
 * GET /records/:documentNumber/change-status/confirm - Show confirmation page
 */
statusRouter.get('/:documentNumber/change-status/confirm', (req, res, next) => {
  const record = store.findByDocumentNumber(req.params.documentNumber);

  if (!record) {
    renderNotFound(res, next, req.params.documentNumber);
    return;
  }

  const newStatus = field(req.query.newStatus);
  const validation = validateStatusChange({ newStatus });

  if (!validation.valid) {
    res.status(400);
    renderPage(res, next, 'error', 'Error', {
      errors: validation.errors,
      backLink: `/records/${encodeURIComponent(req.params.documentNumber)}/change-status`
    });
    return;
  }

  renderPage(res, next, 'status-confirm', 'Confirm Status Change', { record, newStatus });
});

/**
 * POST /records/:documentNumber/change-status/confirm - Execute status change
 */
statusRouter.post('/:documentNumber/change-status/confirm', (req, res, next) => {
  const confirmed = field(req.body?.newStatus);
  const validation = validateStatusChange({ newStatus: confirmed });

  if (!validation.valid) {
    res.status(400);
    renderPage(res, next, 'error', 'Error', {
      errors: validation.errors,
      backLink: `/records/${encodeURIComponent(req.params.documentNumber)}/change-status`
    });
    return;
  }

  try {
    store.updateStatus(req.params.documentNumber, confirmed as CivilRecord['status']);
    res.redirect(`/records/${encodeURIComponent(req.params.documentNumber)}`);
  } catch (error) {
    if (!isStoreError(error, 'RECORD_NOT_FOUND')) {
      next(error);
      return;
    }
    res.status(404);
    renderPage(res, next, 'error', 'Error', {
      errors: [],
      message: error.message,
      backLink: '/records/search'
    });
  }
});
