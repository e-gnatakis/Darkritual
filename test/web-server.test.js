import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWebServer } from '../scripts/serve-web.js';

test('serves static preview assets with restrictive browser security headers', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dark-ritual-web-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'index.html'), '<!doctype html><title>preview</title>');
  const server = createWebServer({ rootDir: root });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const address = server.address();
  const response = await fetch(`http://127.0.0.1:${address.port}/`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/html/);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.match(response.headers.get('content-security-policy'), /connect-src 'none'/);
  assert.match(response.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.match(await response.text(), /preview/);
});

test('rejects traversal outside the static asset root and non-read methods', async t => {
  const parent = await mkdtemp(join(tmpdir(), 'dark-ritual-web-boundary-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const root = join(parent, 'web');
  await mkdir(root);
  await writeFile(join(root, 'index.html'), 'safe');
  await writeFile(join(parent, 'secret.txt'), 'not for web');
  const server = createWebServer({ rootDir: root });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const traversal = await fetch(base + '/..%2fsecret.txt');
  assert.equal(traversal.status, 403);
  const post = await fetch(base + '/', { method: 'POST' });
  assert.equal(post.status, 405);
  assert.equal(post.headers.get('allow'), 'GET, HEAD');
});
