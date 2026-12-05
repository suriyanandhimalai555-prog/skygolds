// Parameterized SQL only — no business logic.
// Lists cover BOTH kinds (inr_wallet + sell_back); the KYC cumulative counts
// all cash-out regardless of kind.
import { query, queryOne } from "../db/query";
import type { TxClient } from "../db/tx";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
import type { Metal, WithdrawalRow } from "../types";

// ── Create ──────────────────────────────────────────────────────────────────────

export async function createWithdrawal(
  client: TxClient,
  input: { userId: string; amountInr: string }
): Promise<WithdrawalRow> {
  const row = await client.queryOne<WithdrawalRow>(
    `INSERT INTO withdrawals (user_id, kind, amount_inr, status)
     VALUES ($1, 'inr_wallet', $2::numeric, 'pending')
     RETURNING *`,
    [input.userId, input.amountInr]
  );
  if (!row) throw new Error("createWithdrawal: no row returned");
  return row;
}

/** Sell-back withdrawal: metal sold at a locked rate for a cash payout. */
export async function createSellBackWithdrawal(
  client: TxClient,
  input: { userId: string; metal: Metal; grams: string; sellRate: string; amountInr: string }
): Promise<WithdrawalRow> {
  const row = await client.queryOne<WithdrawalRow>(
    `INSERT INTO withdrawals (user_id, kind, metal, grams, sell_rate, amount_inr, status)
     VALUES ($1, 'sell_back', $2, $3::numeric, $4::numeric, $5::numeric, 'pending')
     RETURNING *`,
    [input.userId, input.metal, input.grams, input.sellRate, input.amountInr]
  );
  if (!row) throw new Error("createSellBackWithdrawal: no row returned");
  return row;
}

export async function insertWithdrawalStatusHistory(
  client: TxClient,
  withdrawalId: string,
  fromStatus: string | null,
  toStatus: string,
  actorId: string,
  reason: string | null = null
): Promise<void> {
  await client.query(
    `INSERT INTO withdrawal_status_history (withdrawal_id, from_status, to_status, actor_id, reason)
     VALUES ($1, $2, $3, $4, $5)`,
    [withdrawalId, fromStatus, toStatus, actorId, reason]
  );
}

// ── Read ──────────────────────────────────────────────────────────────────────

export async function findWithdrawalById(id: string): Promise<WithdrawalRow | null> {
  if (!UUID_RE.test(id)) return null;
  return queryOne<WithdrawalRow>(`SELECT * FROM withdrawals WHERE id = $1`, [id]);
}

/** Lock a withdrawal row for a state transition. Must run inside a tx. */
export async function lockWithdrawal(client: TxClient, id: string): Promise<WithdrawalRow | null> {
  return client.queryOne<WithdrawalRow>(
    `SELECT * FROM withdrawals WHERE id = $1 FOR UPDATE`,
    [id]
  );
}

export async function listUserWithdrawals(
  userId: string,
  limit: number,
  offset: number,
  status?: string
): Promise<WithdrawalRow[]> {
  const res = await query<WithdrawalRow>(
    `SELECT * FROM withdrawals
     WHERE user_id = $1 ${status ? "AND status = $4" : ""}
     ORDER BY requested_at DESC
     LIMIT $2 OFFSET $3`,
    status ? [userId, limit, offset, status] : [userId, limit, offset]
  );
  return res.rows;
}

export async function countUserWithdrawals(userId: string, status?: string): Promise<number> {
  const row = await queryOne<{ total: string }>(
    `SELECT COUNT(*)::int AS total FROM withdrawals
     WHERE user_id = $1 ${status ? "AND status = $2" : ""}`,
    status ? [userId, status] : [userId]
  );
  return Number(row?.total ?? 0);
}

/**
 * Sum of a user's "active" cash-out (not rejected/cancelled), across BOTH kinds
 * (inr_wallet + sell_back). Tx-scoped — run it under the wallet_balances FOR
 * UPDATE lock so the KYC-threshold gate can't be bypassed by concurrent requests
 * (both withdrawal paths take that same lock first).
 */
export async function sumActiveWithdrawals(client: TxClient, userId: string): Promise<string> {
  const row = await client.queryOne<{ total: string }>(
    `SELECT COALESCE(SUM(amount_inr), 0)::text AS total FROM withdrawals
     WHERE user_id = $1 AND status NOT IN ('rejected', 'cancelled')`,
    [userId]
  );
  return row?.total ?? "0";
}

// ── Status updaters (tx-scoped) ─────────────────────────────────────────────────

export async function setWithdrawalApproved(
  client: TxClient,
  id: string,
  reviewerId: string
): Promise<WithdrawalRow | null> {
  return client.queryOne<WithdrawalRow>(
    `UPDATE withdrawals SET status = 'approved', approved_at = now(), reviewed_by = $2
     WHERE id = $1 RETURNING *`,
    [id, reviewerId]
  );
}

export async function setWithdrawalPaid(
  client: TxClient,
  id: string,
  payoutRef: string | null
): Promise<WithdrawalRow | null> {
  return client.queryOne<WithdrawalRow>(
    `UPDATE withdrawals SET status = 'paid', paid_at = now(), payout_ref = $2
     WHERE id = $1 RETURNING *`,
    [id, payoutRef]
  );
}

export async function setWithdrawalRejected(
  client: TxClient,
  id: string,
  reviewerId: string,
  reason: string
): Promise<WithdrawalRow | null> {
  return client.queryOne<WithdrawalRow>(
    `UPDATE withdrawals SET status = 'rejected', rejected_at = now(),
       reviewed_by = $2, rejection_reason = $3
     WHERE id = $1 RETURNING *`,
    [id, reviewerId, reason]
  );
}

export async function setWithdrawalCancelled(
  client: TxClient,
  id: string
): Promise<WithdrawalRow | null> {
  return client.queryOne<WithdrawalRow>(
    `UPDATE withdrawals SET status = 'cancelled' WHERE id = $1 RETURNING *`,
    [id]
  );
}

// ── Admin reads ─────────────────────────────────────────────────────────────────

export interface AdminWithdrawalRow extends WithdrawalRow {
  user_full_name: string;
  user_email: string;
}

export async function listWithdrawalsAdmin(params: {
  status?: string;
  limit: number;
  offset: number;
}): Promise<AdminWithdrawalRow[]> {
  const where = params.status ? "WHERE w.status = $1" : "";
  const vals: unknown[] = params.status ? [params.status] : [];
  const i = vals.length + 1;
  const res = await query<AdminWithdrawalRow>(
    `SELECT w.*, u.full_name AS user_full_name, COALESCE(u.email::text, u.username::text, u.phone) AS user_email
     FROM withdrawals w
     JOIN users u ON u.id = w.user_id
     ${where}
     ORDER BY w.requested_at DESC
     LIMIT $${i} OFFSET $${i + 1}`,
    [...vals, params.limit, params.offset]
  );
  return res.rows;
}

export async function countWithdrawalsAdmin(params: { status?: string }): Promise<number> {
  const row = await queryOne<{ total: string }>(
    `SELECT COUNT(*)::int AS total FROM withdrawals ${params.status ? "WHERE status = $1" : ""}`,
    params.status ? [params.status] : []
  );
  return Number(row?.total ?? 0);
}

export async function findAdminWithdrawalById(id: string): Promise<AdminWithdrawalRow | null> {
  if (!UUID_RE.test(id)) return null;
  return queryOne<AdminWithdrawalRow>(
    `SELECT w.*, u.full_name AS user_full_name, COALESCE(u.email::text, u.username::text, u.phone) AS user_email
     FROM withdrawals w
     JOIN users u ON u.id = w.user_id
     WHERE w.id = $1`,
    [id]
  );
}
