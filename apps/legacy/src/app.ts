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

// Middleware (form bodies are small; anything larger than 16 KB is rejected with 413)
app.use(express.urlencoded({ extended: false, limit: '16kb' }));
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

/**
 * Client errors raised by middleware (for example 413 for an oversized body or 400
 * for a malformed one) carry an HTTP status; they keep it instead of becoming 500.
 */
function clientErrorStatus(err: unknown): number | null {
  const status = (err as { status?: unknown; statusCode?: unknown })?.status ??
    (err as { statusCode?: unknown })?.statusCode;
  return typeof status === 'number' && status >= 400 && status < 500 ? status : null;
}

// Error handler
app.use((err: Error, req: express.Request, res: express.Response, next: express.NextFunction) => {
  const clientStatus = clientErrorStatus(err);
  if (clientStatus !== null) {
    // Log the error code only: the request content is not logged.
    console.error(`Client error ${clientStatus}: ${(err as { type?: string }).type ?? err.name}`);
    res.status(clientStatus);
    res.render('layout', {
      title: 'Error',
      body: `
      <div class="error-container">
        <h2 class="error-heading">Request Rejected</h2>
        <p>The request could not be processed.</p>
        <p><a href="/">← Return to Home</a></p>
      </div>
    `
    });
    return;
  }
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
