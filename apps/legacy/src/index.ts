/**
 * Server entry point for Registro Civil 1999
 */

import { app } from './app.js';

const PORT = parseInt(process.env.PORT || '3000', 10);

const server = app.listen(PORT, () => {
  // Slow or stalled clients cannot hold connections open indefinitely.
  server.requestTimeout = 30_000;
  server.headersTimeout = 15_000;
  console.log(`Registro Civil 1999 server running on http://localhost:${PORT}`);
  console.log(`Reset endpoint: ${process.env.SEANCE_ENABLE_RESET === '1' ? 'ENABLED' : 'DISABLED'}`);
});

// Graceful shutdown
process.on('SIGINT', () => {
  console.log('\nShutting down gracefully...');
  server.close(() => {
    console.log('Server closed');
    process.exit(0);
  });
});

process.on('SIGTERM', () => {
  console.log('\nSIGTERM received, shutting down...');
  server.close(() => {
    console.log('Server closed');
    process.exit(0);
  });
});
