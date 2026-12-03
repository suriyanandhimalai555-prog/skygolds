// Parameterized SQL only — no business logic.
import { query, queryOne } from "../db/query";
import type { TxClient } from "../db/tx";
import type { DepositRow } from "../types";

// ── Create ────────────────────────────────────────────────────────────────────

export interface CreateDepositInput {
  userId: string;
  metal: "gold" | "silver" | "platinum" | "usdt";
  amountInr: string;
  utr: string;
  /** Buy rate captured at submission when rate_lock_mode = 'at_submission'. */
  lockedRate?: string | null;
}

export async function createDeposit(
  client: TxClient,
  input: CreateDepositInput
): Promise<DepositRow> {
  // rate_locked_at is stamped only when a submission rate is actually captured,
  // so approval can tell a real lock apart from an absent one.
  const row = await client.queryOne<DepositRow>(
    `INSERT INTO deposits (user_id, metal, amount_inr, utr, locked_rate, rate_locked_at)
     VALUES ($1, $2, $3::numeric, $4, $5::numeric,
             CASE WHEN $5::numeric IS NULL THEN NULL ELSE now() END)
     RETURNING *`,
    [input.userId, input.metal, input.amountInr, input.utr, input.lockedRate ?? null]
  );
  if (!row) throw new Error("createDeposit: no row returned");
  return row;
}

export async function insertStatusHistory(
  client: TxClient,
  depositId: string,
  fromStatus: string | null,
  toStatus: string,
  actorId: string
): Promise<void> {
  await client.query(
    `INSERT INTO deposit_status_history (deposit_id, from_status, to_status, actor_id)
     VALUES ($1, $2, $3, $4)`,
    [depositId, fromStatus, toStatus, actorId]
  );
}

// ── Read ──────────────────────────────────────────────────────────────────────

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function findDepositById(id: string): Promise<DepositRow | null> {
  if (!UUID_RE.test(id)) return null;
  return queryOne<DepositRow>(
    `SELECT * FROM deposits WHERE id = $1`,
    [id]
  );
}

export async function findDepositByUtr(utr: string): Promise<DepositRow | null> {
  return queryOne<DepositRow>(`SELECT * FROM deposits WHERE utr = $1`, [utr]);
}

export async function listDepositsByUser(
  userId: string,
  limit: number,
  offset: number,
  status?: string
): Promise<DepositRow[]> {
  const res = await query<DepositRow>(
    `SELECT * FROM deposits
     WHERE user_id = $1 ${status ? "AND status = $4" : ""}
     ORDER BY submitted_at DESC
     LIMIT $2 OFFSET $3`,
    status ? [userId, limit, offset, status] : [userId, limit, offset]
  );
  return res.rows;
}

export async function countDepositsByUser(userId: string, status?: string): Promise<number> {
  const row = await queryOne<{ total: string }>(
    `SELECT COUNT(*)::int AS total FROM deposits
     WHERE user_id = $1 ${status ? "AND status = $2" : ""}`,
    status ? [userId, status] : [userId]
  );
  return Number(row?.total ?? 0);
}

// ── Proof attachment ──────────────────────────────────────────────────────────

export async function attachProofToDeposit(
  client: TxClient,
  depositId: string,
  fileId: string
): Promise<void> {
  await client.query(
    `UPDATE deposits
     SET proof_file_id = $1, screenshot_uploaded_at = now(), updated_at = now()
     WHERE id = $2`,
    [fileId, depositId]
  );
}
