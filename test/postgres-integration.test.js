import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  applyPostgresMigrations,
  verifyPostgresMigrations
} from "../src/core/postgres-migrations.js";
import {
  createNodePostgresTransaction,
  createPostgresEventStore
} from "../src/core/postgres-event-store.js";
import { createPostgresOidcSessionStore } from "../src/web/postgres-oidc-session-store.js";
import { TaskDelivery } from "../src/core/task-delivery.js";

const databaseUrl = process.env.DARK_RITUAL_TEST_DATABASE_URL;

function digest(kind, token) {
  return createHash("sha256").update(kind + "\0" + token, "utf8").digest();
}

async function waitForAdvisoryWaiters(pool, expected) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const result = await pool.query(
      `SELECT COUNT(*)::int AS count
       FROM pg_stat_activity
       WHERE datname = current_database()
         AND application_name = $1
         AND pid <> pg_backend_pid()
         AND wait_event_type = 'Lock'
         AND wait_event = 'advisory'
         AND query LIKE 'SELECT pg_advisory_xact_lock%'`,
      ["dark-ritual-integration-test"]
    );
    if (Number(result.rows[0]?.count ?? 0) >= expected) return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error("postgres_advisory_lock_waiters_not_observed");
}

test("real PostgreSQL migrations, encrypted stores and concurrent event appends", {
  skip: !databaseUrl
}, async t => {
  const { Pool } = await import("pg");
  const pool = new Pool({
    connectionString: databaseUrl,
    max: 8,
    application_name: "dark-ritual-integration-test"
  });
  const sessionKey = randomBytes(32);
  const eventKey = randomBytes(32);
  const sessionToken = "session_" + randomUUID();
  const pendingToken = "pending_" + randomUUID();
  const nonce = randomBytes(24).toString("base64url");
  const nonceHash = createHash("sha256")
    .update("dark-ritual:agent-admission:v1\0" + nonce, "utf8")
    .digest();
  const eventStream = "integration:" + randomUUID();
  const concurrentStream = "integration-concurrent:" + randomUUID();

  t.after(async () => {
    await pool.query("DELETE FROM dark_ritual_events WHERE stream_id = ANY($1::text[])", [
      [eventStream, concurrentStream, "economy:global"]
    ]).catch(() => {});
    await pool.query("DELETE FROM dark_ritual_oidc_sessions WHERE token_hash = $1", [
      digest("session", sessionToken)
    ]).catch(() => {});
    await pool.query("DELETE FROM dark_ritual_oidc_sessions WHERE token_hash = $1", [
      digest("pending", pendingToken)
    ]).catch(() => {});
    await pool.query("DELETE FROM dark_ritual_admission_nonces WHERE nonce_hash = $1", [
      nonceHash
    ]).catch(() => {});
    await pool.end();
  });

  const firstMigrationRun = await applyPostgresMigrations({ pool });
  assert.deepEqual(firstMigrationRun.applied, [
    "002_oidc_browser_sessions.sql",
    "003_postgres_event_store.sql"
  ]);
  const secondMigrationRun = await applyPostgresMigrations({ pool });
  assert.deepEqual(secondMigrationRun.applied, []);
  assert.deepEqual(secondMigrationRun.skipped, firstMigrationRun.applied);

  const verifiedMigrations = await verifyPostgresMigrations({ pool });
  assert.deepEqual(verifiedMigrations.verified, firstMigrationRun.applied);

  const migrationRecord = await pool.query(
    "SELECT name, checksum FROM dark_ritual_schema_migrations WHERE name = $1",
    [firstMigrationRun.applied[0]]
  );
  const originalChecksum = migrationRecord.rows[0].checksum;
  try {
    await pool.query(
      "UPDATE dark_ritual_schema_migrations SET checksum = $1 WHERE name = $2",
      ["0".repeat(64), firstMigrationRun.applied[0]]
    );
    await assert.rejects(
      verifyPostgresMigrations({ pool }),
      /migration_checksum_mismatch/
    );
  } finally {
    await pool.query(
      "UPDATE dark_ritual_schema_migrations SET checksum = $1 WHERE name = $2",
      [originalChecksum, firstMigrationRun.applied[0]]
    );
  }

  try {
    await pool.query(
      "INSERT INTO dark_ritual_schema_migrations (name, checksum) VALUES ($1, $2)",
      ["999_future_schema.sql", "f".repeat(64)]
    );
    await assert.rejects(
      verifyPostgresMigrations({ pool }),
      /database_migration_ahead_of_application/
    );
  } finally {
    await pool.query(
      "DELETE FROM dark_ritual_schema_migrations WHERE name = $1",
      ["999_future_schema.sql"]
    );
  }

  const oidcA = createPostgresOidcSessionStore({
    query: pool.query.bind(pool),
    encryptionKey: sessionKey
  });
  const oidcB = createPostgresOidcSessionStore({
    query: pool.query.bind(pool),
    encryptionKey: sessionKey
  });
  const session = {
    accessToken: "integration-access-token-123456789",
    principalId: "prn_integration_test",
    expiresAt: Date.now() + 120_000
  };
  await oidcA.putSession(sessionToken, session);
  assert.deepEqual(await oidcB.getSession(sessionToken), session);
  const encryptedSession = await pool.query(
    "SELECT encrypted_payload FROM dark_ritual_oidc_sessions WHERE token_hash = $1",
    [digest("session", sessionToken)]
  );
  assert.equal(encryptedSession.rows.length, 1);
  assert.equal(encryptedSession.rows[0].encrypted_payload.includes(session.accessToken), false);

  const pending = {
    nonce: "private-integration-nonce",
    verifier: "private-integration-pkce-verifier",
    browserBinding: "private-integration-browser-binding",
    expiresAt: Date.now() + 120_000
  };
  await oidcA.putPending(pendingToken, pending);
  const pendingResults = await Promise.all([
    oidcA.consumePending(pendingToken),
    oidcB.consumePending(pendingToken)
  ]);
  assert.equal(pendingResults.filter(Boolean).length, 1);
  assert.deepEqual(pendingResults.find(Boolean), pending);

  const nonceExpiry = Date.now() + 120_000;
  const nonceResults = await Promise.all([
    oidcA.consumeNonce(nonce, nonceExpiry),
    oidcB.consumeNonce(nonce, nonceExpiry)
  ]);
  assert.deepEqual([...nonceResults].sort(), [false, true]);
  const storedNonce = await pool.query(
    "SELECT nonce_hash FROM dark_ritual_admission_nonces WHERE nonce_hash = $1",
    [nonceHash]
  );
  assert.equal(storedNonce.rows.length, 1);

  const eventStore = createPostgresEventStore({
    transaction: createNodePostgresTransaction(pool),
    encryptionKey: eventKey
  });
  await eventStore.append({
    streamId: eventStream,
    expectedVersion: 0,
    type: "integration.created",
    actor: { type: "test", id: "postgres-integration" },
    payload: { privateValue: "private-postgres-payload" }
  });
  assert.equal(await eventStore.streamVersion(eventStream), 1);
  const events = await eventStore.read({ streamId: eventStream });
  assert.equal(events.length, 1);
  assert.equal(events[0].payload.privateValue, "private-postgres-payload");
  const rawEvent = await pool.query(
    "SELECT encrypted_event FROM dark_ritual_events WHERE stream_id = $1",
    [eventStream]
  );
  assert.equal(rawEvent.rows.length, 1);
  assert.equal(rawEvent.rows[0].encrypted_event.includes("private-postgres-payload"), false);

  // Exercise the real delivery lifecycle through PostgreSQL's atomic event transaction.
  const deliveryTaskId = "drt_" + randomUUID();
  const deliveryContractId = "drc_" + randomUUID();
  const customer = { type: "principal", id: "customer-postgres-integration" };
  const provider = { type: "principal", id: "provider-postgres-integration" };
  let economyVersion = await eventStore.streamVersion("economy:global");
  await eventStore.append({
    streamId: "economy:global",
    expectedVersion: economyVersion++,
    type: "task.created",
    actor: customer,
    payload: {
      task: {
        id: deliveryTaskId,
        title: "PostgreSQL delivery race",
        description: "Integration-only task",
        capability: "research",
        acceptanceCriteria: ["A verifiable report"],
        budgetMinor: 1000,
        currency: "USD",
        customerPrincipalId: customer.id,
        status: "open"
      }
    }
  });
  await eventStore.append({
    streamId: "economy:global",
    expectedVersion: economyVersion++,
    type: "task.contract_formed",
    actor: customer,
    payload: {
      taskId: deliveryTaskId,
      contract: {
        id: deliveryContractId,
        taskId: deliveryTaskId,
        customerPrincipalId: customer.id,
        providerPrincipalId: provider.id,
        terms: { priceMinor: 1000, currency: "USD" },
        status: "accepted_pending_funding"
      }
    }
  });
  await eventStore.append({
    streamId: "economy:global",
    expectedVersion: economyVersion,
    type: "escrow.funded",
    actor: customer,
    payload: { contractId: deliveryContractId }
  });
  const delivery = new TaskDelivery({ eventStore });
  await delivery.submitDelivery(provider, deliveryTaskId, {
    idempotencyKey: "postgres-delivery-submit-0001",
    summary: "Integration delivery",
    evidenceRefs: ["sha256:postgres-delivery"]
  });
  const deliveryDecisions = await Promise.allSettled([
    delivery.acceptDelivery(customer, deliveryTaskId, "postgres-delivery-accept-0001"),
    delivery.requestRevision(customer, deliveryTaskId, "Clarify the method.", "postgres-delivery-revision-0001")
  ]);
  assert.equal(deliveryDecisions.filter(result => result.status === "fulfilled").length, 1);
  assert.equal(deliveryDecisions.filter(result => result.status === "rejected").length, 1);
  const deliveryEvents = await eventStore.read({ streamId: "economy:global" });
  assert.equal(deliveryEvents.filter(event =>
    ["task.delivery_accepted", "task.delivery_revision_requested"].includes(event.type) &&
    event.payload.taskId === deliveryTaskId
  ).length, 1);

  // Hold the stream lock while both writers issue their first READ COMMITTED
  // lock statement. Their subsequent stream reads must use fresh snapshots and
  // observe the preceding writer's commit after the advisory lock is released.
  const holder = await pool.connect();
  let holderCommitted = false;
  let outcomes;
  try {
    await holder.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    await holder.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
      [concurrentStream]
    );
    const writes = [1, 2].map(index => eventStore.append({
      streamId: concurrentStream,
      expectedVersion: 0,
      type: "integration.concurrent",
      actor: { type: "test", id: "writer-" + index },
      payload: { writer: index }
    }));
    let waiterError = null;
    try {
      await waitForAdvisoryWaiters(pool, 2);
    } catch (error) {
      waiterError = error;
    }
    await holder.query("COMMIT");
    holderCommitted = true;
    outcomes = await Promise.allSettled(writes);
    if (waiterError) throw waiterError;
  } finally {
    if (!holderCommitted) await holder.query("ROLLBACK").catch(() => {});
    holder.release();
  }

  const succeeded = outcomes.filter(result => result.status === "fulfilled");
  const rejected = outcomes.filter(result => result.status === "rejected");
  assert.equal(succeeded.length, 1);
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].reason.message, "event_stream_version_conflict");
  assert.equal(await eventStore.streamVersion(concurrentStream), 1);
});
