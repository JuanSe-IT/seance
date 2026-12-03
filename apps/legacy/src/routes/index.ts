/**
 * Home and utility routes
 */

import { Router } from 'express';
import { store } from '../store/store.js';

export const indexRouter = Router();

/**
 * Home page
 */
indexRouter.get('/', (req, res) => {
  res.render('layout', {
    title: 'Home',
    body: res.render('home', {}, (err, html) => html || '')
  });
});

/**
 * Reset endpoint (test support)
 * Only available when SEANCE_ENABLE_RESET=1
 */
indexRouter.post('/__reset', (req, res) => {
  if (process.env.SEANCE_ENABLE_RESET !== '1') {
    res.status(404).send('Not Found');
    return;
  }

  store.reset();
  res.type('text/plain');
  res.send('Reset complete');
});
