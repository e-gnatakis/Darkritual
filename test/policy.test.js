import test from 'node:test';
import assert from 'node:assert/strict';
import { authorizeAction, validatePublicHttpsUrl, validateText } from '../src/core/policy.js';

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

test('amounts and policy limits must be finite numbers, not coercible strings', () => {
  assert.equal(authorizeAction({ type: 'request_payment', amount: '2' }).reason, 'invalid_amount');
  assert.equal(authorizeAction({ type: 'request_payment', amount: 2 }, { maxPerAction: '10' }).reason, 'invalid_policy');
});

test('invalid and negative amounts fail closed', () => {
  assert.equal(authorizeAction({ type: 'request_payment', amount: -1 }).reason, 'invalid_amount');
  assert.equal(authorizeAction({ type: 'request_payment', amount: Number.NaN }).reason, 'invalid_amount');
});

test('HTTPS URLs are required and credentials are rejected', () => {
  assert.equal(validatePublicHttpsUrl('http://example.com').ok, false);
  assert.equal(validatePublicHttpsUrl('https://user:pass@example.com').ok, false);
  assert.equal(validatePublicHttpsUrl('https://example.com').ok, true);
});

test('common private and reserved IPv4 destinations are rejected', () => {
  for (const address of ['127.0.0.1', '10.0.0.1', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0']) {
    assert.equal(validatePublicHttpsUrl(`https://${address}/`).ok, false, address);
  }
});

test('private and special IPv6 destinations are rejected', () => {
  for (const address of ['[::1]', '[::]', '[fc00::1]', '[fd00::1]', '[fe80::1]', '[ff02::1]', '[::ffff:127.0.0.1]', '[2001:db8::1]']) {
    assert.equal(validatePublicHttpsUrl(`https://${address}/`).ok, false, address);
  }
});

test('localhost-like and internal hostnames are rejected', () => {
  for (const host of ['localhost', 'api.local', 'metadata.google.internal', 'service.internal', 'test.test']) {
    assert.equal(validatePublicHttpsUrl(`https://${host}/`).ok, false, host);
  }
});

test('malformed URLs and overlong values are rejected', () => {
  assert.equal(validatePublicHttpsUrl('not a url').ok, false);
  assert.equal(validatePublicHttpsUrl(`https://example.com/${'x'.repeat(2050)}`).ok, false);
});

test('text validation rejects blank strings', () => {
  assert.equal(validateText('   '), false);
  assert.equal(validateText('\n\t'), false);
  assert.equal(validateText(' a '), true);
});
