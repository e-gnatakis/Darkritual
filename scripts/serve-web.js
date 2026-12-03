/** DARK RITUAL MODULE
 * Local static workbench preview, path confinement, browser headers and optional on-demand read-only Ritual status. It binds to loopback in its executable entry point and is not a production web server.
 */
import { createServer } from 'node:http';
import { readFile, realpath, stat } from 'node:fs/promises';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RitualReadOnlyClient } from '../src/ritual/read-only-client.js';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const defaultRoot = resolve(projectRoot, 'web');
// Keep the preview server from buffering unexpectedly large files into memory.
const MAX_STATIC_ASSET_BYTES = 5 * 1024 * 1024;
const MIME = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.svg', 'image/svg+xml']
]);

/**
 * Create a local preview HTTP server with static-root confinement and safe defaults.
 * The caller controls the listening interface; the executable entry point binds only to loopback.
 */
export function createWebServer({ rootDir = defaultRoot, ritualReadOnlyClient = null } = {}) {
  if (ritualReadOnlyClient !== null && typeof ritualReadOnlyClient.getNetworkStatus !== 'function') {
    throw new TypeError('invalid_ritual_read_only_client');
  }
  // Resolve once and convert setup failure into a controlled unavailable response.
  const rootPromise = realpath(rootDir).catch(() => null);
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

    if (pathname === '/api/ritual/status') {
      if (request.method !== 'GET') {
        response.writeHead(405, { 'Allow': 'GET', 'Cache-Control': 'no-store' });
        response.end();
        return;
      }

      let statusCode = 200;
      let payload;
      if (!ritualReadOnlyClient) {
        payload = { enabled: false, state: 'disabled', readOnly: true };
      } else {
        try {
          const network = await ritualReadOnlyClient.getNetworkStatus();
          payload = { enabled: true, state: 'available', ...network };
        } catch (error) {
          statusCode = 503;
          const errorCode = typeof error?.code === 'string' && /^[a-z0-9_]{1,64}$/.test(error.code)
            ? error.code
            : 'ritual_rpc_unavailable';
          payload = { enabled: true, state: 'unavailable', readOnly: true, errorCode };
        }
      }

      const body = JSON.stringify(payload);
      response.writeHead(statusCode, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(body),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer',
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
        'Content-Security-Policy': "default-src 'none'; connect-src 'self'; frame-ancestors 'none'"
      });
      response.end(body);
      return;
    }

    if (pathname === '/') pathname = '/index.html';
    // Hidden files are never public web assets, even when accidentally placed in web/.
    if (pathname.split('/').some(segment => segment.startsWith('.') && segment !== '.' && segment !== '..')) {
      response.writeHead(404, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      response.end();
      return;
    }
    const root = await rootPromise;
    if (!root) {
      response.writeHead(503, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      response.end();
      return;
    }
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
      if (info.size > MAX_STATIC_ASSET_BYTES) {
        response.writeHead(413, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        response.end();
        return;
      }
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
        'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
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
  const ritualReadOnlyClient = process.env.DARK_RITUAL_ENABLE_RITUAL_READ_ONLY === 'true'
    ? new RitualReadOnlyClient()
    : null;
  const server = createWebServer({ ritualReadOnlyClient });
  server.listen(port, '127.0.0.1', () => {
    process.stdout.write(`DARK RITUAL preview listening on http://127.0.0.1:${port}\n`);
  });
}
