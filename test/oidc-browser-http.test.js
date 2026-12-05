import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWebServer } from '../scripts/serve-web.js';

async function serverFixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'dark-ritual-oidc-http-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'index.html'), 'workbench');
  const seen = [];
  const session = {
    async startLogin() { return { url: 'https://identity.example.test/authorize?state=secure-state', cookie: 'dr_oidc_state=browser-binding; Path=/; HttpOnly; SameSite=Lax; Max-Age=600; Secure' }; },
    async completeCallback({ url, cookieHeader }) {
      seen.push(['callback', url, cookieHeader]);
      if (!url.includes('code=good-code')) throw new Error('invalid_callback');
      return { cookies: ['dr_session=opaque-session; Path=/; HttpOnly; SameSite=Lax; Max-Age=600; Secure', 'dr_oidc_state=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure'], redirect: '/' };
    },
    authorizationHeaderFromCookie(cookie) {
      seen.push(['session', cookie]);
      return cookie?.includes('dr_session=opaque-session') ? 'Bearer verified-access-token' : null;
    },
    endSession(cookie) {
      seen.push(['logout', cookie]);
      return ['dr_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure', 'dr_oidc_state=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure'];
    }
  };
  const server = createWebServer({
    rootDir: root,
    oidcBrowserSession: session,
    browserOrigin: 'https://app.example.test',
    browserApiHandler: async request => {
      seen.push(['api', request.headers.authorization, request.headers.cookie]);
      return { status: 200, body: { authenticated: request.headers.authorization === 'Bearer verified-access-token' } };
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return { base: `http://127.0.0.1:${server.address().port}`, seen };
}

test('starts provider-hosted login and sets only the opaque HttpOnly session cookie on callback', async t => {
  const f = await serverFixture(t);
  const login = await fetch(f.base + '/auth/login', { redirect: 'manual' });
  assert.equal(login.status, 302);
  assert.equal(login.headers.get('location'), 'https://identity.example.test/authorize?state=secure-state');
  assert.equal(login.headers.get('cache-control'), 'no-store');

  const callback = await fetch(f.base + '/auth/callback?code=good-code&state=secure-state', { redirect: 'manual', headers: { Cookie: 'dr_oidc_state=browser-binding' } });
  assert.equal(callback.status, 302);
  assert.equal(callback.headers.get('location'), '/');
  assert.match(callback.headers.get('set-cookie'), /HttpOnly; SameSite=Lax/);
  assert.match(callback.headers.get('set-cookie'), /dr_oidc_state=/);
  assert.match(callback.headers.get('set-cookie'), /Secure/);
  assert.equal(callback.headers.get('cache-control'), 'no-store');
});

test('uses the server-side access token from the HttpOnly cookie for authenticated browser API requests', async t => {
  const f = await serverFixture(t);
  const response = await fetch(f.base + '/api/tenants', {
    headers: { Cookie: 'dr_session=opaque-session; dr_oidc_state=browser-binding' }
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { authenticated: true });
  assert.deepEqual(f.seen.find(item => item[0] === 'api'), [
    'api', 'Bearer verified-access-token', 'dr_session=opaque-session; dr_oidc_state=browser-binding'
  ]);
});

test('rejects callback failures and logout requests without same-origin validation', async t => {
  const f = await serverFixture(t);
  const callback = await fetch(f.base + '/auth/callback?code=bad-code&state=wrong', { redirect: 'manual' });
  assert.equal(callback.status, 400);
  assert.equal(callback.headers.get('set-cookie'), null);

  const rejectedLogout = await fetch(f.base + '/auth/logout', {
    method: 'POST', headers: { Cookie: 'dr_session=opaque-session', Origin: 'https://attacker.example' }
  });
  assert.equal(rejectedLogout.status, 403);
  const acceptedLogout = await fetch(f.base + '/auth/logout', {
    method: 'POST', headers: { Cookie: 'dr_session=opaque-session', Origin: 'https://app.example.test' }
  });
  assert.equal(acceptedLogout.status, 204);
  assert.match(acceptedLogout.headers.get('set-cookie'), /dr_session=/);
  assert.match(acceptedLogout.headers.get('set-cookie'), /dr_oidc_state=/);
});

test('requires exact same-origin validation for cookie-authenticated state-changing API requests', async t => {
  const f = await serverFixture(t);
  const denied = await fetch(f.base + '/api/tenants', {
    method: 'POST',
    headers: {
      Cookie: 'dr_session=opaque-session',
      Origin: 'https://attacker.example',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ name: 'forged' })
  });
  assert.equal(denied.status, 403);
  assert.deepEqual(await denied.json(), { error: 'same_origin_required' });

  const allowed = await fetch(f.base + '/api/tenants', {
    method: 'POST',
    headers: {
      Cookie: 'dr_session=opaque-session',
      Origin: 'https://app.example.test',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ name: 'trusted' })
  });
  assert.equal(allowed.status, 200);
});
