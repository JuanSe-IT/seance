/**
 * Home and utility routes
 */

import { Router } from 'express';
import { store } from '../store/store.js';
import { renderPage } from './render-page.js';

export const indexRouter = Router();

/**
 * Home page
 */
indexRouter.get('/', (req, res, next) => {
  renderPage(res, next, 'home', 'Home');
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
