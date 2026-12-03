import { createServer } from 'node:http';
import { readFile, realpath, stat } from 'node:fs/promises';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const defaultRoot = resolve(projectRoot, 'web');
const MIME = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.svg', 'image/svg+xml']
]);

export function createWebServer({ rootDir = defaultRoot } = {}) {
  const rootPromise = realpath(rootDir);
  return createServer(async (request, response) => {
    if (!['GET', 'HEAD'].includes(request.method ?? '')) {
      response.writeHead(405, { 'Allow': 'GET, HEAD', 'Cache-Control': 'no-store' });
      response.end();
      return;
    }

    let pathname;
    try {
      pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://127.0.0.1').pathname);
    } catch {
      response.writeHead(400, { 'Cache-Control': 'no-store' });
      response.end();
      return;
    }

    if (pathname === '/') pathname = '/index.html';
    const root = await rootPromise;
    const candidate = resolve(root, '.' + pathname);
    if (candidate !== root && !candidate.startsWith(root + sep)) {
      response.writeHead(403, { 'Cache-Control': 'no-store' });
      response.end();
      return;
    }

    try {
      const actualPath = await realpath(candidate);
      if (actualPath !== root && !actualPath.startsWith(root + sep)) {
        response.writeHead(403, { 'Cache-Control': 'no-store' });
        response.end();
        return;
      }
      const info = await stat(actualPath);
      if (!info.isFile()) throw new Error('not_a_file');
      const body = await readFile(actualPath);
      response.writeHead(200, {
        'Content-Type': MIME.get(extname(actualPath)) ?? 'application/octet-stream',
        'Content-Length': body.length,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer',
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
        'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
      });
      response.end(request.method === 'HEAD' ? undefined : body);
    } catch {
      response.writeHead(404, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      response.end();
    }
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 4173);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('invalid_port');
  const server = createWebServer();
  server.listen(port, '127.0.0.1', () => {
    process.stdout.write(`DARK RITUAL preview listening on http://127.0.0.1:${port}\n`);
  });
}
