/**
 * Express application setup for Registro Civil 1999
 */

import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { indexRouter } from './routes/index.js';
import { recordsRouter } from './routes/records.js';
import { statusRouter } from './routes/status.js';
import { applySecurity } from './http/security.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const app = express();

// View engine setup
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// Security settings first, so they also cover static files (see http/security.ts)
applySecurity(app);

// Middleware
app.use(express.urlencoded({ extended: false }));
app.use(express.static(path.join(__dirname, '../public')));

// Set Content-Type for all HTML responses
app.use((req, res, next) => {
  res.type('html');
  next();
});

// Routes
app.use('/', indexRouter);
app.use('/records', recordsRouter);
app.use('/records', statusRouter);

// 404 handler
app.use((req, res) => {
  res.status(404);
  res.render('layout', {
    title: 'Not Found',
    body: `
      <div class="error-container">
        <h2 class="error-heading">Page Not Found</h2>
        <p>The requested page could not be found.</p>
        <p><a href="/">← Return to Home</a></p>
      </div>
    `
  });
});

// Error handler
app.use((err: Error, req: express.Request, res: express.Response, next: express.NextFunction) => {
  console.error('Server error:', err);
  res.status(500);
  res.render('layout', {
    title: 'Error',
    body: `
      <div class="error-container">
        <h2 class="error-heading">Internal Server Error</h2>
        <p>An unexpected error occurred. Please try again later.</p>
        <p><a href="/">← Return to Home</a></p>
      </div>
    `
  });
});
