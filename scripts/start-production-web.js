/** DARK RITUAL MODULE
 * Executable PostgreSQL-backed production web host.
 *
 * The listener defaults to loopback. Set HOST explicitly only when a trusted
 * ingress/reverse proxy and network policy are already configured.
 */
import pg from 'pg';
import { startProductionWebHost } from '../src/web/production-host.js';

const { Pool } = pg;
const listenHost = process.env.HOST ?? '127.0.0.1';

let host;
let startPromise;
let stopPromise;

function requestShutdown(signal) {
  if (!stopPromise) {
    stopPromise = (async () => {
      try {
        const runningHost = host ?? await startPromise;
        await runningHost.close();
        process.stdout.write(`DARK RITUAL production host stopped after ${signal}\n`);
      } catch {
        process.stderr.write('DARK RITUAL production host shutdown failed\n');
        process.exitCode = 1;
      }
    })();
  }
  return stopPromise;
}

process.once('SIGINT', () => { void requestShutdown('SIGINT'); });
process.once('SIGTERM', () => { void requestShutdown('SIGTERM'); });

try {
  startPromise = startProductionWebHost({ Pool, host: listenHost });
  host = await startPromise;
  if (stopPromise) {
    await stopPromise;
  } else {
    process.stdout.write(`DARK RITUAL production host listening on ${listenHost}:${process.env.PORT ?? '4173'}\n`);
  }
} catch {
  process.stderr.write('DARK RITUAL production host failed to start; verify configuration, migrations and database access\n');
  process.exitCode = 1;
}
