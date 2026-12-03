import test from 'node:test';
import assert from 'node:assert/strict';
import { authorizeAction, validatePublicHttpsUrl } from '../src/core/policy.js';

test('asset transfers always require principal approval', () => {
  assert.equal(authorizeAction({ type: 'transfer_asset', amount: 0.01 }).decision, 'approval_required');
});

test('unknown action types fail closed', () => {
  assert.equal(authorizeAction({ type: 'execute_shell', amount: 0 }).decision, 'deny');
});

test('per-action and daily caps are enforced', () => {
  assert.equal(authorizeAction({ type: 'request_payment', amount: 11 }).reason, 'per_action_limit_exceeded');
  assert.equal(authorizeAction({ type: 'request_payment', amount: 3 }, { spentToday: 24, maxDaily: 25 }).reason, 'daily_limit_exceeded');
});

test('HTTPS URLs are required and private hosts are rejected', () => {
  assert.equal(validatePublicHttpsUrl('http://example.com').ok, false);
  assert.equal(validatePublicHttpsUrl('https://127.0.0.1/admin').ok, false);
  assert.equal(validatePublicHttpsUrl('https://example.com').ok, true);
});
