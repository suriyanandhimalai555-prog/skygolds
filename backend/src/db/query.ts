import { pool } from "./pool";
import { QueryResult, QueryResultRow } from "pg";

/**
 * Run a parameterized query and return all rows.
 * Use this for SELECT queries.
 */
export async function query<R extends QueryResultRow = Record<string, unknown>>(
  sql: string,
  params?: unknown[]
): Promise<QueryResult<R>> {
  return pool.query<R>(sql, params);
}

/**
 * Run a parameterized query and return the first row (or null).
 */
export async function queryOne<R extends QueryResultRow = Record<string, unknown>>(
  sql: string,
  params?: unknown[]
): Promise<R | null> {
  const result = await pool.query<R>(sql, params);
  return result.rows[0] ?? null;
}
