// Parameterized SQL only — no business logic.
import { query, queryOne } from "../db/query";
import type { TxClient } from "../db/tx";
import type { DepositKind, DepositRow, Metal, PurchaseProduct } from "../types";

// ── Create ────────────────────────────────────────────────────────────────────

export interface CreateDepositInput {
  userId: string;
  amountInr: string;
  utr: string;
}

/** A wallet top-up request: pending until an admin approves it. */
export async function createDeposit(
  client: TxClient,
  input: CreateDepositInput
): Promise<DepositRow> {
  const row = await client.queryOne<DepositRow>(
    `INSERT INTO deposits (user_id, kind, amount_inr, utr)
     VALUES ($1, 'topup', $2::numeric, $3)
     RETURNING *`,
    [input.userId, input.amountInr, input.utr]
  );
  if (!row) throw new Error("createDeposit: no row returned");
  return row;
}

export interface CreatePurchaseInput {
  userId: string;
  product: PurchaseProduct;
  metal: Metal;
  quantity: number | null;
  unitWeight: string | null;
  amountInr: string;
  rate: string;
  units: string;
  priceId: string | null;
  lockInDays: number;
}

/**
 * A purchase paid from the wallet. Inserted already 'approved' — the caller
 * debits the wallet and credits the holding in the same transaction.
 */
export async function createPurchase(
  client: TxClient,
  input: CreatePurchaseInput
): Promise<DepositRow> {
  const row = await client.queryOne<DepositRow>(
    `INSERT INTO deposits
       (user_id, kind, product, metal, quantity, unit_weight, amount_inr,
        status, locked_rate, grams_credited, price_id,
        rate_locked_at, reviewed_at, credited_at, locked_until)
     VALUES ($1, 'purchase', $2, $3, $4, $5::numeric, $6::numeric,
             'approved', $7::numeric, $8::numeric, $9,
             now(), now(), now(), now() + make_interval(days => $10::int))
     RETURNING *`,
    [
      input.userId,
      input.product,
      input.metal,
      input.quantity,
      input.unitWeight,
      input.amountInr,
      input.rate,
      input.units,
      input.priceId,
      input.lockInDays,
    ]
  );
  if (!row) throw new Error("createPurchase: no row returned");
  return row;
}

/**
 * Units of `metal` the user bought that are still inside their lock-in window.
 * Call with the holding row already locked so the figure cannot move.
 */
export async function getLockedUnits(
  client: TxClient,
  userId: string,
  metal: Metal
): Promise<string> {
  const row = await client.queryOne<{ locked: string }>(
    `SELECT COALESCE(SUM(grams_credited), 0)::text AS locked
     FROM deposits
     WHERE user_id = $1 AND metal = $2 AND kind = 'purchase'
       AND status = 'approved' AND locked_until > now()`,
    [userId, metal]
  );
  return row?.locked ?? "0";
}

/** Locked units per asset, for display. */
export async function getLockedUnitsByMetal(
  userId: string
): Promise<{ metal: Metal; locked: string; next_unlock_at: string | null }[]> {
  const res = await query<{ metal: Metal; locked: string; next_unlock_at: string | null }>(
    `SELECT metal, COALESCE(SUM(grams_credited), 0)::text AS locked, MIN(locked_until) AS next_unlock_at
     FROM deposits
     WHERE user_id = $1 AND kind = 'purchase' AND status = 'approved' AND locked_until > now()
     GROUP BY metal`,
    [userId]
  );
  return res.rows;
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
  kind: DepositKind,
  limit: number,
  offset: number,
  status?: string
): Promise<DepositRow[]> {
  const res = await query<DepositRow>(
    `SELECT * FROM deposits
     WHERE user_id = $1 AND kind = $2 ${status ? "AND status = $5" : ""}
     ORDER BY submitted_at DESC
     LIMIT $3 OFFSET $4`,
    status ? [userId, kind, limit, offset, status] : [userId, kind, limit, offset]
  );
  return res.rows;
}

export async function countDepositsByUser(
  userId: string,
  kind: DepositKind,
  status?: string
): Promise<number> {
  const row = await queryOne<{ total: string }>(
    `SELECT COUNT(*)::int AS total FROM deposits
     WHERE user_id = $1 AND kind = $2 ${status ? "AND status = $3" : ""}`,
    status ? [userId, kind, status] : [userId, kind]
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
