// DARK RITUAL TEST MODULE: Regression tests for URL syntax checks, private/reserved destination rejection and safe text validation.
// Security regression tests for URL syntax checks and text validation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePublicHttpsUrl, validateText } from '../src/core/policy.js';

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
