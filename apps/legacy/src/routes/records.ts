/**
 * Record CRUD routes
 */

import { Router } from 'express';
import { store } from '../store/store.js';
import { BIRTHPLACE_CODES } from '../store/seed-data.js';
import { validateCreateInput, validateSearchInput } from '../validation/validators.js';

export const recordsRouter = Router();

/**
 * GET /records/create - Show create form
 */
recordsRouter.get('/create', (req, res) => {
  res.render('layout', {
    title: 'Create Record',
    body: res.render('create-form', {}, (err, html) => html || '')
  });
});

/**
 * POST /records/create - Create new record
 */
recordsRouter.post('/create', (req, res) => {
  const validation = validateCreateInput(req.body);

  if (!validation.valid) {
    res.status(400);
    res.render('layout', {
      title: 'Error',
      body: res.render('error', {
        errors: validation.errors,
        values: req.body,
        backLink: '/records/create'
      }, (err, html) => html || '')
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

    res.redirect(`/records/${record.documentNumber}`);
  } catch (error) {
    res.status(409);
    res.render('layout', {
      title: 'Error',
      body: res.render('error', {
        errors: [],
        message: error instanceof Error ? error.message : 'Failed to create record',
        values: req.body,
        backLink: '/records/create'
      }, (err, html) => html || '')
    });
  }
});

/**
 * GET /records/search - Show search form
 */
recordsRouter.get('/search', (req, res) => {
  res.render('layout', {
    title: 'Search Records',
    body: res.render('search-form', {}, (err, html) => html || '')
  });
});

/**
 * POST /records/search - Execute search
 */
recordsRouter.post('/search', (req, res) => {
  const validation = validateSearchInput(req.body);

  if (!validation.valid) {
    res.status(400);
    res.render('layout', {
      title: 'Error',
      body: res.render('error', {
        errors: validation.errors,
        backLink: '/records/search'
      }, (err, html) => html || '')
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

  res.render('layout', {
    title: 'Search Results',
    body: res.render('search-results', {
      results,
      birthplaceNames: BIRTHPLACE_CODES
    }, (err, html) => html || '')
  });
});

/**
 * GET /records/:documentNumber - Show record detail
 */
recordsRouter.get('/:documentNumber', (req, res) => {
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

  const birthplaceName = BIRTHPLACE_CODES[record.birthplace as keyof typeof BIRTHPLACE_CODES] || record.birthplace;

  res.render('layout', {
    title: `Record ${record.documentNumber}`,
    body: res.render('record-detail', {
      record,
      birthplaceName
    }, (err, html) => html || '')
  });
});
