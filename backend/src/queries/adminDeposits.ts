// Parameterized SQL only — no business logic.
import { query, queryOne } from "../db/query";
import type { TxClient } from "../db/tx";
import type { DepositRow, DepositStatus, Metal } from "../types";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ── Admin deposit list ─────────────────────────────────────────────────────────

export interface AdminDepositRow extends DepositRow {
  user_full_name: string;
  user_email: string;
  proof_stored_name: string | null;
  proof_mime_type: string | null;
}

export interface ListDepositsAdminOpts {
  status?: DepositStatus;
  metal?: Metal;
  userId?: string;
  limit: number;
  offset: number;
}

export async function listDepositsAdmin(
  opts: ListDepositsAdminOpts
): Promise<AdminDepositRow[]> {
  const conditions: string[] = [];
  const params: unknown[] = [];
  let idx = 1;

  if (opts.status) {
    conditions.push(`d.status = $${idx++}`);
    params.push(opts.status);
  }
  if (opts.metal) {
    conditions.push(`d.metal = $${idx++}`);
    params.push(opts.metal);
  }
  if (opts.userId) {
    conditions.push(`d.user_id = $${idx++}`);
    params.push(opts.userId);
  }

  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  params.push(opts.limit, opts.offset);

  const result = await query<AdminDepositRow>(
    `SELECT d.*,
            u.full_name  AS user_full_name,
            u.email      AS user_email,
            f.stored_name AS proof_stored_name,
            f.mime        AS proof_mime_type
     FROM deposits d
     JOIN users u ON u.id = d.user_id
     LEFT JOIN uploaded_files f ON f.id = d.proof_file_id
     ${where}
     ORDER BY d.submitted_at DESC
     LIMIT $${idx++} OFFSET $${idx++}`,
    params
  );
  return result.rows;
}

export async function countDepositsAdmin(
  opts: Omit<ListDepositsAdminOpts, "limit" | "offset">
): Promise<number> {
  const conditions: string[] = [];
  const params: unknown[] = [];
  let idx = 1;

  if (opts.status) {
    conditions.push(`d.status = $${idx++}`);
    params.push(opts.status);
  }
  if (opts.metal) {
    conditions.push(`d.metal = $${idx++}`);
    params.push(opts.metal);
  }
  if (opts.userId) {
    conditions.push(`d.user_id = $${idx++}`);
    params.push(opts.userId);
  }

  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const row = await queryOne<{ total: string }>(
    `SELECT COUNT(*)::text AS total
     FROM deposits d
     JOIN users u ON u.id = d.user_id
     ${where}`,
    params
  );
  return Number(row?.total ?? 0);
}

// ── Single deposit with proof info ────────────────────────────────────────────

export async function findAdminDepositById(id: string): Promise<AdminDepositRow | null> {
  if (!UUID_RE.test(id)) return null;
  return queryOne<AdminDepositRow>(
    `SELECT d.*,
            u.full_name   AS user_full_name,
            u.email       AS user_email,
            f.stored_name AS proof_stored_name,
            f.mime        AS proof_mime_type
     FROM deposits d
     JOIN users u ON u.id = d.user_id
     LEFT JOIN uploaded_files f ON f.id = d.proof_file_id
     WHERE d.id = $1`,
    [id]
  );
}

// ── Latest price id (used to populate deposits.price_id on approval) ─────────

/**
 * Return the id of the most-recently stored price row for the given metal.
 * Called inside the approval transaction so the FK is always referencing a
 * row that was committed before the transaction began.  Returns null if no
 * price row exists yet (e.g. fresh dev environment before the first tick).
 */
export async function findLatestPriceId(
  client: TxClient,
  metal: Metal
): Promise<string | null> {
  const row = await client.queryOne<{ id: string }>(
    `SELECT id FROM prices WHERE metal = $1 ORDER BY fetched_at DESC LIMIT 1`,
    [metal]
  );
  return row?.id ?? null;
}

// ── Lock deposit for approval (FOR UPDATE) ────────────────────────────────────

export async function lockDepositForApproval(
  client: TxClient,
  id: string
): Promise<DepositRow | null> {
  return client.queryOne<DepositRow>(
    `SELECT * FROM deposits WHERE id = $1 FOR UPDATE`,
    [id]
  );
}

// ── Update deposit status ─────────────────────────────────────────────────────

export async function approveDepositRow(
  client: TxClient,
  id: string,
  lockedRate: string,
  gramsCredited: string,
  reviewedBy: string,
  /** Pass a Date when the rate is resolved at_approval; pass null for
   *  at_submission to preserve the rate_locked_at stamped at submission. */
  rateLockedAt: Date | null,
  priceId: string | null
): Promise<DepositRow> {
  const row = await client.queryOne<DepositRow>(
    `UPDATE deposits
     SET status          = 'approved',
         locked_rate     = $1::numeric,
         grams_credited  = $2::numeric,
         reviewed_by     = $3,
         reviewed_at     = now(),
         credited_at     = now(),
         rate_locked_at  = COALESCE($4::timestamptz, rate_locked_at),
         price_id        = $5,
         updated_at      = now()
     WHERE id = $6
     RETURNING *`,
    [lockedRate, gramsCredited, reviewedBy, rateLockedAt, priceId, id]
  );
  if (!row) throw new Error("approveDepositRow: no row returned");
  return row;
}

export async function rejectDepositRow(
  client: TxClient,
  id: string,
  reason: string,
  reviewedBy: string
): Promise<DepositRow> {
  const row = await client.queryOne<DepositRow>(
    `UPDATE deposits
     SET status           = 'rejected',
         rejection_reason = $1,
         reviewed_by      = $2,
         reviewed_at      = now(),
         rejected_at      = now(),
         updated_at       = now()
     WHERE id = $3
     RETURNING *`,
    [reason, reviewedBy, id]
  );
  if (!row) throw new Error("rejectDepositRow: no row returned");
  return row;
}
