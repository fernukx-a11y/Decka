import { attachDatabasePool } from "@vercel/functions";
import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from "pg";

declare global {
  var d3ckaPool: Pool | undefined;
}

export function getPool() {
  if (globalThis.d3ckaPool) return globalThis.d3ckaPool;

  const testMode = process.env.NODE_ENV === "test";
  const connectionString = testMode
    ? process.env.TEST_DATABASE_URL
    : process.env.DATABASE_URL;
  if (
    testMode &&
    connectionString &&
    process.env.DATABASE_URL &&
    connectionString === process.env.DATABASE_URL
  ) {
    throw new Error(
      "TEST_DATABASE_URL must not equal production DATABASE_URL.",
    );
  }
  if (!connectionString) {
    throw new Error(
      process.env.NODE_ENV === "test"
        ? "TEST_DATABASE_URL is not configured."
        : "DATABASE_URL is not configured.",
    );
  }

  const pool = new Pool({
    connectionString,
    max: 5,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
  });

  if (process.env.VERCEL) attachDatabasePool(pool);
  globalThis.d3ckaPool = pool;
  return pool;
}

export function query<Row extends QueryResultRow = QueryResultRow>(
  text: string,
  values?: unknown[],
): Promise<QueryResult<Row>> {
  return getPool().query<Row>(text, values);
}

export async function closeDatabasePool() {
  if (!globalThis.d3ckaPool) return;
  await globalThis.d3ckaPool.end();
  globalThis.d3ckaPool = undefined;
}

export async function inTransaction<T>(
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      throw new AggregateError(
        [error, rollbackError],
        "Database operation failed and its transaction could not be rolled back.",
      );
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function inTransactionWithRetry<T>(
  work: (client: PoolClient) => Promise<T>,
  maxAttempts = 3,
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await inTransaction(work);
    } catch (error) {
      const code =
        typeof error === "object" && error !== null && "code" in error
          ? error.code
          : null;
      if (
        (code !== "40P01" && code !== "40001") ||
        attempt >= maxAttempts
      ) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, attempt * 25));
    }
  }
}
