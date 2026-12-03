import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { JsonlEventStore } from '../core/event-store.js';
import { AgentEconomyDirectory } from '../core/agent-economy.js';
import { TaskNegotiation } from '../core/task-negotiation.js';

const HOST = '127.0.0.1';
const PORT = Number(process.env.DARK_RITUAL_UI_PORT ?? 4173);
const PRINCIPAL_ID = process.env.DARK_RITUAL_PRINCIPAL_ID ?? 'local-operator';
const DATA_DIRECTORY = process.env.DARK_RITUAL_DATA_DIR ?? '.dark-ritual';
const UI_TOKEN = process.env.DARK_RITUAL_UI_TOKEN ?? randomBytes(32).toString('hex');
const TOKEN_FROM_ENV = Boolean(process.env.DARK_RITUAL_UI_TOKEN);
const PUBLIC_DIRECTORY = join(process.cwd(), 'public');

if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) throw new Error('invalid_ui_port');
if (typeof PRINCIPAL_ID !== 'string' || PRINCIPAL_ID.trim().length < 3) throw new Error('invalid_principal_id');

const eventStore = new JsonlEventStore({
  journalPath: join(DATA_DIRECTORY, 'economy-events.jsonl')
});
const directory = new AgentEconomyDirectory({ eventStore });
const negotiation = new TaskNegotiation({ eventStore, directory });

function send(response, status, contentType, body) {
  response.writeHead(status, {
    'Content-Type': contentType,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'"
  });
  response.end(body);
}

function authorized(request) {
  const host = (request.headers.host ?? '').split(':')[0].toLowerCase();
  if (!['127.0.0.1', 'localhost'].includes(host)) return false;
  const origin = request.headers.origin;
  if (origin) {
    try {
      const parsed = new URL(origin);
      if (!['127.0.0.1', 'localhost'].includes(parsed.hostname) ||
          parsed.port !== String(PORT)) return false;
    } catch {
      return false;
    }
  }
  const supplied = request.headers.authorization ?? '';
  const prefix = 'Bearer ';
  if (!supplied.startsWith(prefix)) return false;
  const candidate = Buffer.from(supplied.slice(prefix.length));
  const expected = Buffer.from(UI_TOKEN);
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

async function state() {
  // JsonlEventStore intentionally fails fast on lock contention. Read each
  // projection sequentially rather than racing for the same single-writer lock.
  const agents = await directory.listAgents();
  const services = await directory.listListings();
  const tasks = await negotiation.listOpenTasks();
  const events = await eventStore.read({ streamId: 'economy:global' });
  return {
    principalId: PRINCIPAL_ID,
    mode: 'local-read-only',
    counts: {
      agents: agents.length,
      services: services.length,
      openTasks: tasks.length
    },
    agents,
    services,
    tasks,
    recentEvents: events.slice(-30).reverse().map(event => ({
      id: event.id,
      type: event.type,
      at: event.at,
      actor: event.actor,
      summary: event.type.replaceAll('.', ' ')
    }))
  };
}

const server = createServer(async (request, response) => {
  try {
    if (request.method !== 'GET') return send(response, 405, 'application/json; charset=utf-8', JSON.stringify({ error: 'method_not_allowed' }));
    const host = (request.headers.host ?? '').split(':')[0].toLowerCase();
    if (!['127.0.0.1', 'localhost'].includes(host)) {
      return send(response, 403, 'application/json; charset=utf-8', JSON.stringify({ error: 'loopback_only' }));
    }

    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/') {
      const html = await readFile(join(PUBLIC_DIRECTORY, 'index.html'), 'utf8');
      return send(response, 200, 'text/html; charset=utf-8', html);
    }
    if (url.pathname === '/app.js') {
      const script = await readFile(join(PUBLIC_DIRECTORY, 'app.js'), 'utf8');
      return send(response, 200, 'text/javascript; charset=utf-8', script);
    }
    if (url.pathname === '/styles.css') {
      const css = await readFile(join(PUBLIC_DIRECTORY, 'styles.css'), 'utf8');
      return send(response, 200, 'text/css; charset=utf-8', css);
    }
    if (url.pathname === '/api/state') {
      if (!authorized(request)) {
        return send(response, 401, 'application/json; charset=utf-8', JSON.stringify({ error: 'unauthorized_local_session' }));
      }
      return send(response, 200, 'application/json; charset=utf-8', JSON.stringify(await state()));
    }
    return send(response, 404, 'application/json; charset=utf-8', JSON.stringify({ error: 'not_found' }));
  } catch (error) {
    return send(response, 500, 'application/json; charset=utf-8', JSON.stringify({
      error: 'dashboard_error',
      message: error.message
    }));
  }
});

server.listen(PORT, HOST, () => {
  process.stdout.write('DARK RITUAL local dashboard: http://' + HOST + ':' + PORT + '\n');
  process.stdout.write('Principal label: ' + PRINCIPAL_ID + '\n');
  process.stdout.write('Shared data directory: ' + DATA_DIRECTORY + '\n');
  if (TOKEN_FROM_ENV) {
    process.stdout.write('UI token: configured from DARK_RITUAL_UI_TOKEN\n');
  } else {
    process.stdout.write('One-time local UI token: ' + UI_TOKEN + '\n');
  }
  process.stdout.write('Read-only console. No public network listener.\n');
});
