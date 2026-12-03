import { PoolClient, QueryResult, QueryResultRow } from "pg";
import { pool } from "./pool";

export type TxClient = {
  query<R extends QueryResultRow = Record<string, unknown>>(
    sql: string,
    params?: unknown[]
  ): Promise<QueryResult<R>>;
  queryOne<R extends QueryResultRow = Record<string, unknown>>(
    sql: string,
    params?: unknown[]
  ): Promise<R | null>;
};

function makeTxClient(client: PoolClient): TxClient {
  return {
    // Use explicit function declarations (not arrow shorthand) to satisfy the
    // generic method signatures in TxClient without variance errors.
    query: function <R extends QueryResultRow = Record<string, unknown>>(
      sql: string,
      params?: unknown[]
    ): Promise<QueryResult<R>> {
      return client.query(sql, params) as Promise<QueryResult<R>>;
    },
    queryOne: function <R extends QueryResultRow = Record<string, unknown>>(
      sql: string,
      params?: unknown[]
    ): Promise<R | null> {
      return (client.query(sql, params) as Promise<QueryResult<R>>).then(
        (r) => r.rows[0] ?? null
      );
    },
  };
}

/**
 * Run a callback inside a database transaction.
 * Any thrown error causes a ROLLBACK. The return value of the callback is
 * returned on COMMIT.
 *
 * All money mutations MUST use this function.
 */
export async function tx<T>(callback: (client: TxClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await callback(makeTxClient(client));
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
