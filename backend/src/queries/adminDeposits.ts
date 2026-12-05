// Parameterized SQL only — no business logic.
import { query, queryOne } from "../db/query";
import type { TxClient } from "../db/tx";
import type { DepositKind, DepositRow, DepositStatus, Metal } from "../types";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ── Admin deposit list ─────────────────────────────────────────────────────────

export interface AdminDepositRow extends DepositRow {
  user_full_name: string;
  user_email: string | null;
  user_username: string | null;
  user_phone: string | null;
  proof_stored_name: string | null;
  proof_mime_type: string | null;
}

export interface ListDepositsAdminOpts {
  /** Defaults to wallet top-ups — the only kind that needs review. */
  kind?: DepositKind;
  status?: DepositStatus;
  metal?: Metal;
  userId?: string;
  limit: number;
  offset: number;
}

export async function listDepositsAdmin(
  opts: ListDepositsAdminOpts
): Promise<AdminDepositRow[]> {
  const conditions: string[] = [`d.kind = $1`];
  const params: unknown[] = [opts.kind ?? "topup"];
  let idx = 2;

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
            COALESCE(u.email::text, u.username::text, u.phone)      AS user_email,
            u.username   AS user_username,
            u.phone      AS user_phone,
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
  const conditions: string[] = [`d.kind = $1`];
  const params: unknown[] = [opts.kind ?? "topup"];
  let idx = 2;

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
            COALESCE(u.email::text, u.username::text, u.phone)       AS user_email,
            u.username    AS user_username,
            u.phone       AS user_phone,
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

/** Mark a wallet top-up approved. The wallet credit is written by the caller. */
export async function approveDepositRow(
  client: TxClient,
  id: string,
  reviewedBy: string
): Promise<DepositRow> {
  const row = await client.queryOne<DepositRow>(
    `UPDATE deposits
     SET status      = 'approved',
         reviewed_by = $1,
         reviewed_at = now(),
         credited_at = now(),
         updated_at  = now()
     WHERE id = $2
     RETURNING *`,
    [reviewedBy, id]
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
