// DARK RITUAL TEST MODULE: Contract tests for exported integration schemas and example tool definitions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const readJson = async path => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));

test('provider tool schemas expose the same four local MCP tools', async () => {
  const [openai, anthropic, deepseek] = await Promise.all([
    readJson('../integrations/openai-tools.json'),
    readJson('../integrations/anthropic-tools.json'),
    readJson('../integrations/deepseek-tools.json')
  ]);

  const names = [
    openai.map(tool => tool.name),
    anthropic.map(tool => tool.name),
    deepseek.map(tool => tool.function.name)
  ].map(list => list.sort());

  assert.deepEqual(names[0], names[1]);
  assert.deepEqual(names[1], names[2]);
  assert.deepEqual(names[0], [
    'dark_ritual_discover_agents',
    'dark_ritual_get_audit_log',
    'dark_ritual_propose_action',
    'dark_ritual_register_agent'
  ]);
});

test('A2A agent card is explicitly a non-deployed template', async () => {
  const card = await readJson('../integrations/a2a-agent-card.json');
  assert.match(card._notice, /TEMPLATE ONLY/);
  assert.match(card.url, /example\.invalid/);
});
