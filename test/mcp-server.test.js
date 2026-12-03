// DARK RITUAL TEST MODULE: Tests for local MCP tool registration, configured principal boundaries and local-development-only switches.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

function waitForMessage(messages, predicate, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('mcp_response_timeout')), timeoutMs);
    const check = message => {
      if (!predicate(message)) return;
      clearTimeout(timeout);
      messages.delete(check);
      resolve(message);
    };
    messages.add(check);
  });
}

test('local MCP server starts and exposes the economic workflow without dev-only credit tools', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'dark-ritual-mcp-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const child = spawn(process.execPath, ['src/mcp/server.js'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      DARK_RITUAL_DATA_DIR: directory,
      DARK_RITUAL_PRINCIPAL_ID: 'mcp-smoke-principal',
      DARK_RITUAL_LOCAL_DEV_MODE: 'false',
      DARK_RITUAL_ENABLE_SIMULATED_CREDITS: 'false'
    },
    stdio: ['pipe', 'pipe', 'pipe']
  });
  t.after(() => {
    if (!child.killed) child.kill('SIGTERM');
  });

  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', chunk => { stderr += chunk; });

  const waiters = new Set();
  const lines = createInterface({ input: child.stdout });
  lines.on('line', line => {
    try {
      const message = JSON.parse(line);
      for (const waiter of [...waiters]) waiter(message);
    } catch {
      // Ignore non-JSON lines; MCP protocol responses are JSON-RPC messages.
    }
  });

  const initializeResponse = waitForMessage(waiters, message => message.id === 1);
  child.stdin.write(JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'dark-ritual-smoke-test', version: '1.0.0' }
    }
  }) + '\n');

  const initialized = await initializeResponse;
  assert.ok(initialized.result, stderr || 'MCP initialization failed');

  const toolsResponse = waitForMessage(waiters, message => message.id === 2);
  child.stdin.write(JSON.stringify({
    jsonrpc: '2.0',
    method: 'notifications/initialized'
  }) + '\n');
  child.stdin.write(JSON.stringify({
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/list',
    params: {}
  }) + '\n');

  const listed = await toolsResponse;
  const names = listed.result.tools.map(tool => tool.name);
  assert.ok(names.includes('dark_ritual_register_agent'));
  assert.ok(names.includes('dark_ritual_create_task'));
  assert.ok(names.includes('dark_ritual_fund_contract'));
  assert.ok(names.includes('dark_ritual_settle_contract'));
  assert.ok(!names.includes('dark_ritual_simulate_credit'));
  assert.ok(!names.includes('dark_ritual_activate_agent'));
});
