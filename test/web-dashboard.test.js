import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';

async function freePort() {
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise((resolve, reject) => probe.close(error => error ? reject(error) : resolve()));
  return port;
}

async function waitForServer(url, child) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (child.exitCode !== null) throw new Error('dashboard_process_exited_' + child.exitCode);
    try {
      const response = await fetch(url);
      if (response.ok) return response;
    } catch {
      await new Promise(resolve => setTimeout(resolve, 75));
    }
  }
  throw new Error('dashboard_start_timeout');
}

test('local dashboard serves a read-only UI and protects state API with a local token', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'dark-ritual-dashboard-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const port = await freePort();
  const token = 'dashboard-test-token-123456';
  const child = spawn(process.execPath, ['src/web/server.js'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      DARK_RITUAL_UI_PORT: String(port),
      DARK_RITUAL_UI_TOKEN: token,
      DARK_RITUAL_DATA_DIR: directory,
      DARK_RITUAL_PRINCIPAL_ID: 'dashboard-test-principal'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  t.after(async () => {
    if (child.exitCode === null) {
      child.kill('SIGTERM');
      await once(child, 'exit').catch(() => {});
    }
  });

  const base = 'http://127.0.0.1:' + port;
  const page = await waitForServer(base + '/', child);
  const html = await page.text();
  assert.match(html, /DARK RITUAL/);
  assert.match(html, /READ-ONLY CONSOLE/);

  const unauthorized = await fetch(base + '/api/state');
  assert.equal(unauthorized.status, 401);

  const authorized = await fetch(base + '/api/state', {
    headers: { Authorization: 'Bearer ' + token }
  });
  assert.equal(authorized.status, 200);
  const state = await authorized.json();
  assert.equal(state.principalId, 'dashboard-test-principal');
  assert.equal(state.mode, 'local-read-only');
  assert.deepEqual(state.counts, { agents: 0, services: 0, openTasks: 0 });

  const crossOrigin = await fetch(base + '/api/state', {
    headers: {
      Authorization: 'Bearer ' + token,
      Origin: 'https://untrusted.example'
    }
  });
  assert.equal(crossOrigin.status, 401);
});
