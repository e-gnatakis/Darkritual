/**
 * DARK RITUAL MODULE
 * Fail-closed production HTTP host lifecycle.
 *
 * The PostgreSQL Pool constructor is injected so this module can be tested
 * without a network dependency. The executable adapter supplies the locked
 * node-postgres Pool implementation.
 */
import { createConfiguredWebServer } from '../../scripts/serve-web.js';
import { verifyPostgresMigrations } from '../core/postgres-migrations.js';
import {
  decodeProductionEncryptionKey,
  readProductionWebConfig
} from './production-config.js';

function listen(server, port, host) {
  return new Promise((resolve, reject) => {
    const onError = error => {
      server.off?.('listening', onListening);
      reject(error);
    };
    const onListening = () => {
      server.off?.('error', onError);
      resolve();
    };
    server.once?.('error', onError);
    server.once?.('listening', onListening);
    try {
      server.listen(port, host, () => {
        server.off?.('error', onError);
        resolve();
      });
    } catch (error) {
      server.off?.('error', onError);
      server.off?.('listening', onListening);
      reject(error);
    }
  });
}

function closeServer(server) {
  if (!server?.listening) return Promise.resolve();
  server.closeIdleConnections?.();
  return new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
  });
}

/**
 * Start the production host only after strict configuration, database health,
 * and read-only migration verification succeed. Migrations are deliberately
 * an operator-controlled release step, never an implicit startup side effect.
 */
export async function startProductionWebHost({
  env = process.env,
  Pool,
  createConfiguredWebServerImpl = createConfiguredWebServer,
  verifyMigrations = verifyPostgresMigrations,
  host = '127.0.0.1',
  rootDir
} = {}) {
  if (typeof host !== 'string' || !host.trim() || host.length > 255) {
    throw new TypeError('invalid_production_listen_host');
  }
  if (typeof Pool !== 'function') throw new TypeError('production_postgres_driver_required');
  if (typeof createConfiguredWebServerImpl !== 'function' || typeof verifyMigrations !== 'function') {
    throw new TypeError('invalid_production_host_dependencies');
  }
  const config = readProductionWebConfig(env);
  const sessionKey = decodeProductionEncryptionKey(config.sessionEncryptionKeyBase64Url, 'session');
  const eventKey = decodeProductionEncryptionKey(config.eventEncryptionKeyBase64Url, 'event');
  let pool;
  let server;
  let composition;
  let closed = false;

  try {
    pool = new Pool({
      connectionString: config.databaseUrl,
      max: 10,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 30000,
      application_name: 'dark-ritual-web'
    });
    if (typeof pool.query !== 'function' || typeof pool.connect !== 'function' ||
        typeof pool.end !== 'function') {
      throw new Error('invalid_production_postgres_pool');
    }
    await pool.query('SELECT 1');
    await verifyMigrations({ pool });
    const runtimeEnv = Object.freeze({
      ...env,
      DARK_RITUAL_REQUIRE_DURABLE_STORAGE: 'true'
    });
    composition = await createConfiguredWebServerImpl({
      env: runtimeEnv,
      pool,
      sessionEncryptionKey: sessionKey,
      eventEncryptionKey: eventKey,
      ...(rootDir ? { rootDir } : {})
    });
    server = composition?.server;
    if (!server || typeof server.listen !== 'function' || typeof server.close !== 'function') {
      throw new Error('invalid_production_http_server');
    }
    await listen(server, config.port, host);
  } catch (error) {
    try { await closeServer(server); } catch {}
    try { await composition?.close?.(); } catch {}
    try { await pool?.end(); } catch {}
    sessionKey.fill(0);
    eventKey.fill(0);
    throw error;
  }

  return Object.freeze({
    server,
    pool,
    async close() {
      if (closed) return;
      closed = true;
      let closeError;
      try { await closeServer(server); } catch (error) { closeError = error; }
      try { await composition?.close?.(); } catch (error) { closeError ??= error; }
      try { await pool.end(); } catch (error) { closeError ??= error; }
      sessionKey.fill(0);
      eventKey.fill(0);
      if (closeError) throw closeError;
    }
  });
}
