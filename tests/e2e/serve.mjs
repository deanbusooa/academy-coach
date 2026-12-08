// Minimal static file server for Playwright (no dependencies).
// Usage: node tests/e2e/serve.mjs [port]
import { createAppServer, ROOT } from './app-server.mjs';

const PORT = Number(process.argv[2] || process.env.PORT || 4199);
const server = createAppServer();

// A busy port used to surface as a bare Node stack trace and a run that "failed"
// with no failed tests. Say what happened and how to get round it.
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`
Port ${PORT} is already in use by another program, so the test server can't start.`);
    // Never stop a program you didn't start: pick another port instead.
    console.error(`Run the tests on another port:  PW_PORT=${PORT + 1} npm run test:e2e
`);
  } else {
    console.error(err);
  }
  process.exit(1);
});
server.listen(PORT, '127.0.0.1', () => console.log(`Serving ${ROOT} on http://127.0.0.1:${PORT}`));
