/**
 * Status change flow routes
 */

import { Router } from 'express';
import { store } from '../store/store.js';
import { validateStatusChange } from '../validation/validators.js';

export const statusRouter = Router();

/**
 * GET /records/:documentNumber/change-status - Show status change form
 */
statusRouter.get('/:documentNumber/change-status', (req, res) => {
  const record = store.findByDocumentNumber(req.params.documentNumber);

  if (!record) {
    res.status(404);
    res.render('layout', {
      title: 'Not Found',
      body: res.render('error', {
        errors: [],
        message: `Record with document number "${req.params.documentNumber}" not found.`,
        backLink: '/records/search'
      }, (err, html) => html || '')
    });
    return;
  }

  res.render('layout', {
    title: 'Change Status',
    body: res.render('status-change-form', { record }, (err, html) => html || '')
  });
});

/**
 * POST /records/:documentNumber/change-status - Submit status change (go to confirmation)
 */
statusRouter.post('/:documentNumber/change-status', (req, res) => {
  const validation = validateStatusChange(req.body);

  if (!validation.valid) {
    res.status(400);
    res.render('layout', {
      title: 'Error',
      body: res.render('error', {
        errors: validation.errors,
        backLink: `/records/${req.params.documentNumber}/change-status`
      }, (err, html) => html || '')
    });
    return;
  }

  res.redirect(`/records/${req.params.documentNumber}/change-status/confirm?newStatus=${req.body.newStatus}`);
});

/**
 * GET /records/:documentNumber/change-status/confirm - Show confirmation page
 */
statusRouter.get('/:documentNumber/change-status/confirm', (req, res) => {
  const record = store.findByDocumentNumber(req.params.documentNumber);

  if (!record) {
    res.status(404);
    res.render('layout', {
      title: 'Not Found',
      body: res.render('error', {
        errors: [],
        message: `Record with document number "${req.params.documentNumber}" not found.`,
        backLink: '/records/search'
      }, (err, html) => html || '')
    });
    return;
  }

  const newStatus = req.query.newStatus as string;
  const validation = validateStatusChange({ newStatus });

  if (!validation.valid) {
    res.status(400);
    res.render('layout', {
      title: 'Error',
      body: res.render('error', {
        errors: validation.errors,
        backLink: `/records/${req.params.documentNumber}/change-status`
      }, (err, html) => html || '')
    });
    return;
  }

  res.render('layout', {
    title: 'Confirm Status Change',
    body: res.render('status-confirm', {
      record,
      newStatus
    }, (err, html) => html || '')
  });
});

/**
 * POST /records/:documentNumber/change-status/confirm - Execute status change
 */
statusRouter.post('/:documentNumber/change-status/confirm', (req, res) => {
  const validation = validateStatusChange(req.body);

  if (!validation.valid) {
    res.status(400);
    res.render('layout', {
      title: 'Error',
      body: res.render('error', {
        errors: validation.errors,
        backLink: `/records/${req.params.documentNumber}/change-status`
      }, (err, html) => html || '')
    });
    return;
  }

  try {
    store.updateStatus(req.params.documentNumber, req.body.newStatus);
    res.redirect(`/records/${req.params.documentNumber}`);
  } catch (error) {
    res.status(404);
    res.render('layout', {
      title: 'Error',
      body: res.render('error', {
        errors: [],
        message: error instanceof Error ? error.message : 'Failed to update status',
        backLink: `/records/${req.params.documentNumber}`
      }, (err, html) => html || '')
    });
  }
});
