/**
 * Query layer for password_reset_requests.
 * No business logic — parameterized SQL only.
 */
import { query, queryOne } from "../db/query";
import { TxClient } from "../db/tx";
import { AdminPasswordResetRow, PasswordResetRequestRow } from "../types";

// ── Write ──────────────────────────────────────────────────────────────────────

export async function insertPasswordResetRequest(data: {
  userId: string | null;
  email: string;
  note?: string;
  ip?: string;
}): Promise<PasswordResetRequestRow> {
  const row = await queryOne<PasswordResetRequestRow>(
    `INSERT INTO password_reset_requests (user_id, email, note, ip)
     VALUES ($1, $2, $3, $4)
     RETURNING *`,
    [data.userId ?? null, data.email, data.note ?? null, data.ip ?? null]
  );
  if (!row) throw new Error("Failed to insert password reset request");
  return row;
}

export async function lockPasswordResetRequest(
  client: TxClient,
  id: string
): Promise<PasswordResetRequestRow | null> {
  return client.queryOne<PasswordResetRequestRow>(
    `SELECT * FROM password_reset_requests WHERE id = $1 FOR UPDATE`,
    [id]
  );
}

export async function setPasswordResetResolved(
  client: TxClient,
  id: string,
  adminId: string
): Promise<PasswordResetRequestRow> {
  const row = await client.queryOne<PasswordResetRequestRow>(
    `UPDATE password_reset_requests
     SET status = 'resolved', resolved_by = $2, resolved_at = now()
     WHERE id = $1
     RETURNING *`,
    [id, adminId]
  );
  if (!row) throw new Error("setPasswordResetResolved: no row returned");
  return row;
}

export async function setPasswordResetRejected(
  client: TxClient,
  id: string,
  adminId: string
): Promise<PasswordResetRequestRow> {
  const row = await client.queryOne<PasswordResetRequestRow>(
    `UPDATE password_reset_requests
     SET status = 'rejected', resolved_by = $2, resolved_at = now()
     WHERE id = $1
     RETURNING *`,
    [id, adminId]
  );
  if (!row) throw new Error("setPasswordResetRejected: no row returned");
  return row;
}

// ── Read ───────────────────────────────────────────────────────────────────────

export async function listPasswordResetRequests(params: {
  status?: string;
  limit: number;
  offset: number;
}): Promise<AdminPasswordResetRow[]> {
  const where = params.status
    ? "WHERE r.status = $1"
    : "";
  const vals: unknown[] = params.status ? [params.status] : [];
  const i = vals.length + 1;
  const res = await query<AdminPasswordResetRow>(
    `SELECT
       r.*,
       u.full_name  AS user_full_name,
       u.username   AS user_username,
       u.phone      AS user_phone
     FROM password_reset_requests r
     LEFT JOIN users u ON u.id = r.user_id
     ${where}
     ORDER BY r.requested_at DESC
     LIMIT $${i} OFFSET $${i + 1}`,
    [...vals, params.limit, params.offset]
  );
  return res.rows;
}

export async function countPasswordResetRequests(params: {
  status?: string;
}): Promise<number> {
  const row = await queryOne<{ total: string }>(
    `SELECT COUNT(*)::int AS total FROM password_reset_requests
     ${params.status ? "WHERE status = $1" : ""}`,
    params.status ? [params.status] : []
  );
  return Number(row?.total ?? 0);
}
