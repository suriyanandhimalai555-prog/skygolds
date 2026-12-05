import { query, queryOne } from "../db/query";
import { TxClient } from "../db/tx";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type KycDocStatus = "pending" | "approved" | "rejected";

export interface KycDocRow {
  id: string;
  user_id: string;
  full_name: string;
  email: string;
  doc_type: string;
  status: KycDocStatus;
  review_reason: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  original_name: string;
  stored_name: string;
  mime: string;
  created_at: string;
  // Populated by the route layer after presigning
  file_url?: string | null;
}

// ── Read ───────────────────────────────────────────────────────────────────────

export async function listKycDocuments(params: {
  status?: KycDocStatus;
  limit: number;
  offset: number;
}): Promise<{ rows: KycDocRow[]; total: number }> {
  const conditions: string[] = [];
  const values: unknown[] = [];
  let i = 1;

  if (params.status) {
    conditions.push(`k.status = $${i++}`);
    values.push(params.status);
  }

  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

  const [rows, countRow] = await Promise.all([
    query<KycDocRow>(
      `SELECT
         k.id, k.user_id, k.doc_type, k.status, k.review_reason,
         k.reviewed_by, k.reviewed_at, k.created_at,
         u.full_name, COALESCE(u.email::text, u.username::text, u.phone) AS email,
         f.original_name, f.stored_name, f.mime
       FROM kyc_documents k
       JOIN users u ON u.id = k.user_id AND u.deleted_at IS NULL
       JOIN uploaded_files f ON f.id = k.file_id
       ${where}
       ORDER BY k.created_at ASC
       LIMIT $${i} OFFSET $${i + 1}`,
      [...values, params.limit, params.offset]
    ),
    queryOne<{ total: string }>(
      `SELECT COUNT(*) AS total
       FROM kyc_documents k
       JOIN users u ON u.id = k.user_id AND u.deleted_at IS NULL
       ${where}`,
      values
    ),
  ]);

  return { rows: rows.rows, total: parseInt(countRow?.total ?? "0", 10) };
}

/** List a single user's own KYC documents (newest first), scoped to that user. */
export async function listUserKycDocuments(params: {
  userId: string;
  limit: number;
  offset: number;
}): Promise<{ rows: KycDocRow[]; total: number }> {
  const [rows, countRow] = await Promise.all([
    query<KycDocRow>(
      `SELECT
         k.id, k.user_id, k.doc_type, k.status, k.review_reason,
         k.reviewed_by, k.reviewed_at, k.created_at,
         u.full_name, COALESCE(u.email::text, u.username::text, u.phone) AS email,
         f.original_name, f.stored_name, f.mime
       FROM kyc_documents k
       JOIN users u ON u.id = k.user_id AND u.deleted_at IS NULL
       JOIN uploaded_files f ON f.id = k.file_id
       WHERE k.user_id = $1
       ORDER BY k.created_at DESC
       LIMIT $2 OFFSET $3`,
      [params.userId, params.limit, params.offset]
    ),
    queryOne<{ total: string }>(
      `SELECT COUNT(*) AS total FROM kyc_documents WHERE user_id = $1`,
      [params.userId]
    ),
  ]);

  return { rows: rows.rows, total: parseInt(countRow?.total ?? "0", 10) };
}

/**
 * Return the most recent non-rejected (pending or approved) KYC document of a
 * given type for a user, or null. Used to guard re-submission: a user may only
 * re-submit a doc_type that was previously rejected or never submitted.
 */
export async function findActiveKycDocByType(
  client: TxClient,
  userId: string,
  docType: string
): Promise<{ id: string; status: KycDocStatus } | null> {
  return client.queryOne<{ id: string; status: KycDocStatus }>(
    `SELECT id, status
     FROM kyc_documents
     WHERE user_id = $1 AND doc_type = $2 AND status IN ('pending', 'approved')
     ORDER BY created_at DESC
     LIMIT 1`,
    [userId, docType]
  );
}

export async function insertKycDocument(
  client: TxClient,
  params: { userId: string; docType: string; fileId: string }
): Promise<KycDocRow> {
  const row = await client.queryOne<KycDocRow>(
    `INSERT INTO kyc_documents (user_id, doc_type, file_id)
     VALUES ($1, $2, $3)
     RETURNING id, user_id, doc_type, status, review_reason, reviewed_by, reviewed_at, created_at`,
    [params.userId, params.docType, params.fileId]
  );
  if (!row) throw new Error("insertKycDocument: no row returned");
  return row;
}

export async function findKycDocById(id: string): Promise<KycDocRow | null> {
  if (!UUID_RE.test(id)) return null;
  return queryOne<KycDocRow>(
    `SELECT
       k.id, k.user_id, k.doc_type, k.status, k.review_reason,
       k.reviewed_by, k.reviewed_at, k.created_at,
       u.full_name, COALESCE(u.email::text, u.username::text, u.phone) AS email,
       f.original_name, f.stored_name, f.mime
     FROM kyc_documents k
     JOIN users u ON u.id = k.user_id AND u.deleted_at IS NULL
     JOIN uploaded_files f ON f.id = k.file_id
     WHERE k.id = $1`,
    [id]
  );
}

// ── Write (tx-scoped) ──────────────────────────────────────────────────────────

export async function reviewKycDocument(
  client: TxClient,
  params: {
    id: string;
    status: "approved" | "rejected";
    reason: string | null;
    reviewerId: string;
  }
): Promise<KycDocRow | null> {
  return client.queryOne<KycDocRow>(
    `UPDATE kyc_documents
     SET status       = $2,
         review_reason = $3,
         reviewed_by  = $4,
         reviewed_at  = now()
     WHERE id = $1 AND status = 'pending'
     RETURNING id, user_id, doc_type, status, review_reason, reviewed_by, reviewed_at, created_at`,
    [params.id, params.status, params.reason, params.reviewerId]
  );
}

/** Set user's kyc_verified_at when their first KYC doc is approved. */
export async function markUserKycVerified(
  client: TxClient,
  userId: string
): Promise<void> {
  await client.query(
    `UPDATE users SET kyc_verified_at = now()
     WHERE id = $1 AND kyc_verified_at IS NULL`,
    [userId]
  );
}
