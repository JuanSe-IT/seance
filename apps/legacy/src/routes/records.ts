/**
 * Record CRUD routes
 *
 * Registration order matters: the fixed paths /create and /search must be
 * registered before /:documentNumber, or the parameter route would capture them.
 */

import { Router } from 'express';
import { store } from '../store/store.js';
import { isStoreError } from '../store/errors.js';
import { BIRTHPLACE_CODES } from '../store/seed-data.js';
import { validateCreateInput, validateSearchInput } from '../validation/validators.js';
import { renderPage } from './render-page.js';

export const recordsRouter = Router();

/**
 * GET /records/create - Show create form
 */
recordsRouter.get('/create', (req, res, next) => {
  renderPage(res, next, 'create-form', 'Create Record');
});

/**
 * POST /records/create - Create new record
 */
recordsRouter.post('/create', (req, res, next) => {
  const validation = validateCreateInput(req.body);

  if (!validation.valid) {
    res.status(400);
    renderPage(res, next, 'error', 'Error', {
      errors: validation.errors,
      values: req.body,
      backLink: '/records/create'
    });
    return;
  }

  try {
    const record = store.create({
      documentNumber: req.body.documentNumber,
      fullName: req.body.fullName,
      birthDate: req.body.birthDate,
      birthplace: req.body.birthplace,
      status: req.body.status
    });

    res.redirect(`/records/${encodeURIComponent(record.documentNumber)}`);
  } catch (error) {
    if (!isStoreError(error, 'DUPLICATE_DOCUMENT_NUMBER')) {
      next(error);
      return;
    }
    res.status(409);
    renderPage(res, next, 'error', 'Error', {
      errors: [],
      message: error.message,
      values: req.body,
      backLink: '/records/create'
    });
  }
});

/**
 * GET /records/search - Show search form
 */
recordsRouter.get('/search', (req, res, next) => {
  renderPage(res, next, 'search-form', 'Search Records');
});

/**
 * POST /records/search - Execute search
 */
recordsRouter.post('/search', (req, res, next) => {
  const validation = validateSearchInput(req.body);

  if (!validation.valid) {
    res.status(400);
    renderPage(res, next, 'error', 'Error', {
      errors: validation.errors,
      backLink: '/records/search'
    });
    return;
  }

  let results: ReturnType<typeof store.findByNameSubstring> = [];

  if (req.body.documentNumber && req.body.documentNumber.trim() !== '') {
    const record = store.findByDocumentNumber(req.body.documentNumber.trim());
    results = record ? [record] : [];
  } else if (req.body.nameSubstring && req.body.nameSubstring.trim() !== '') {
    results = store.findByNameSubstring(req.body.nameSubstring.trim());
  }

  renderPage(res, next, 'search-results', 'Search Results', {
    results,
    birthplaceNames: BIRTHPLACE_CODES
  });
});

/**
 * GET /records/:documentNumber - Show record detail
 */
recordsRouter.get('/:documentNumber', (req, res, next) => {
  const record = store.findByDocumentNumber(req.params.documentNumber);

  if (!record) {
    res.status(404);
    renderPage(res, next, 'error', 'Not Found', {
      errors: [],
      message: `Record with document number "${req.params.documentNumber}" not found.`,
      backLink: '/records/search'
    });
    return;
  }

  const birthplaceName = BIRTHPLACE_CODES[record.birthplace as keyof typeof BIRTHPLACE_CODES] || record.birthplace;

  renderPage(res, next, 'record-detail', `Record ${record.documentNumber}`, {
    record,
    birthplaceName
  });
});
