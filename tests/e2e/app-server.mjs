// Static file server for the e2e tests (no dependencies).
// serve.mjs runs it for the whole suite; tests that need their own server
// (e.g. to simulate a new deploy) start one with startAppServer().
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};
const TEXT = new Set(['.html', '.js', '.mjs', '.css', '.json', '.webmanifest', '.svg']);

/**
 * @param {{ transform?: (relPath: string, text: string) => string }} [opts]
 *   transform: rewrite text files as served (tests use it to fake a deploy).
 * @returns {import('node:http').Server}
 */
export function createAppServer({ transform } = {}) {
  return http.createServer((req, res) => {
    let rel;
    try {
      rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    } catch {
      res.writeHead(400).end();
      return;
    }
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.join(ROOT, rel);
    if (
      !file.startsWith(ROOT + path.sep) ||
      rel.includes('node_modules') ||
      !fs.existsSync(file) ||
      fs.statSync(file).isDirectory()
    ) {
      res.writeHead(404).end('Not found');
      return;
    }
    const ext = path.extname(file);
    res.writeHead(200, { 'content-type': TYPES[ext] || 'application/octet-stream', 'cache-control': 'no-store' });
    if (transform && TEXT.has(ext)) res.end(transform(rel, fs.readFileSync(file, 'utf8')));
    else fs.createReadStream(file).pipe(res);
  });
}

/** Start a server on a free port (port 0) and resolve with it and its base URL. */
export function startAppServer(opts) {
  const server = createAppServer(opts);
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}/` }));
  });
}
