import { query, queryOne } from "../db/query";
import type { ReportMetalGrams, ReportRoleCount, ReportStatusBucket } from "../types";

export interface RangeParams {
  from?: string;
  to?: string;
}

/**
 * Build a `created_at BETWEEN` fragment and push its params. Returns the SQL
 * fragment (without WHERE/AND) plus the values pushed, so callers can splice it
 * into their own WHERE chain. `col` is caller-controlled (never user input).
 */
function rangeParts(col: string, range: RangeParams): { conds: string[]; values: unknown[] } {
  const conds: string[] = [];
  const values: unknown[] = [];
  if (range.from) {
    values.push(range.from);
    conds.push(`${col} >= $${values.length}`);
  }
  if (range.to) {
    values.push(range.to);
    conds.push(`${col} <= $${values.length}`);
  }
  return { conds, values };
}

function whereFrom(conds: string[]): string {
  return conds.length ? `WHERE ${conds.join(" AND ")}` : "";
}

// ── Deposits ───────────────────────────────────────────────────────────────────

export async function getDepositTotals(range: RangeParams): Promise<{
  by_status: ReportStatusBucket[];
  total_count: number;
  total_amount_inr: string;
  approved_grams: ReportMetalGrams[];
}> {
  // Deposit figures are wallet top-ups; units bought come from purchases.
  const { conds, values } = rangeParts("created_at", range);
  const where = whereFrom([...conds, "kind = 'topup'"]);
  const purchaseWhere = whereFrom([...conds, "kind = 'purchase'", "status = 'approved'"]);

  const [byStatus, total, grams] = await Promise.all([
    query<ReportStatusBucket>(
      `SELECT status, COUNT(*)::int AS count, COALESCE(SUM(amount_inr), 0)::text AS amount_inr
       FROM deposits ${where} GROUP BY status ORDER BY status`,
      values
    ),
    queryOne<{ count: number; amount_inr: string }>(
      `SELECT COUNT(*)::int AS count, COALESCE(SUM(amount_inr), 0)::text AS amount_inr
       FROM deposits ${where}`,
      values
    ),
    query<ReportMetalGrams>(
      `SELECT metal, COALESCE(SUM(grams_credited), 0)::text AS grams
       FROM deposits ${purchaseWhere}
       GROUP BY metal ORDER BY metal`,
      values
    ),
  ]);

  return {
    by_status: byStatus.rows,
    total_count: total?.count ?? 0,
    total_amount_inr: total?.amount_inr ?? "0",
    approved_grams: grams.rows,
  };
}

// ── Withdrawals ──────────────────────────────────────────────────────────────

export async function getWithdrawalTotals(range: RangeParams): Promise<{
  by_status: ReportStatusBucket[];
  total_count: number;
  total_amount_inr: string;
}> {
  const { conds, values } = rangeParts("created_at", range);
  const where = whereFrom(conds);

  const [byStatus, total] = await Promise.all([
    query<ReportStatusBucket>(
      `SELECT status, COUNT(*)::int AS count, COALESCE(SUM(amount_inr), 0)::text AS amount_inr
       FROM withdrawals ${where} GROUP BY status ORDER BY status`,
      values
    ),
    queryOne<{ count: number; amount_inr: string }>(
      `SELECT COUNT(*)::int AS count, COALESCE(SUM(amount_inr), 0)::text AS amount_inr
       FROM withdrawals ${where}`,
      values
    ),
  ]);

  return {
    by_status: byStatus.rows,
    total_count: total?.count ?? 0,
    total_amount_inr: total?.amount_inr ?? "0",
  };
}

// ── Commissions (exclude reversed, matching queries/referrals.ts) ──────────────

export async function getCommissionTotals(range: RangeParams): Promise<{
  count: number;
  total_amount_inr: string;
}> {
  const { conds, values } = rangeParts("created_at", range);
  conds.push("status <> 'reversed'");
  const where = whereFrom(conds);

  const row = await queryOne<{ count: number; amount_inr: string }>(
    `SELECT COUNT(*)::int AS count, COALESCE(SUM(amount_inr), 0)::text AS amount_inr
     FROM commissions ${where}`,
    values
  );
  return { count: row?.count ?? 0, total_amount_inr: row?.amount_inr ?? "0" };
}

// ── Users ────────────────────────────────────────────────────────────────────

export async function getUserTotals(range: RangeParams): Promise<{
  total: number;
  active: number;
  by_role: ReportRoleCount[];
  new_signups: number;
}> {
  // total / active / by_role are platform snapshots (not range-filtered).
  const { conds, values } = rangeParts("created_at", range);
  const signupWhere = whereFrom([...conds, "deleted_at IS NULL"]);

  const [snapshot, byRole, signups] = await Promise.all([
    queryOne<{ total: number; active: number }>(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE is_active)::int AS active
       FROM users WHERE deleted_at IS NULL`
    ),
    query<ReportRoleCount>(
      `SELECT role, COUNT(*)::int AS count
       FROM users WHERE deleted_at IS NULL GROUP BY role ORDER BY role`
    ),
    queryOne<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM users ${signupWhere}`,
      values
    ),
  ]);

  return {
    total: snapshot?.total ?? 0,
    active: snapshot?.active ?? 0,
    by_role: byRole.rows,
    new_signups: signups?.count ?? 0,
  };
}

// ── Holdings (current snapshot — no date range) ────────────────────────────────

export async function getHoldingsTotals(): Promise<{
  by_metal: ReportMetalGrams[];
  total_invested_inr: string;
}> {
  const [byMetal, invested] = await Promise.all([
    query<ReportMetalGrams>(
      `SELECT metal, COALESCE(SUM(grams), 0)::text AS grams
       FROM holdings GROUP BY metal ORDER BY metal`
    ),
    queryOne<{ invested: string }>(
      `SELECT COALESCE(SUM(invested_inr), 0)::text AS invested FROM holdings`
    ),
  ]);
  return { by_metal: byMetal.rows, total_invested_inr: invested?.invested ?? "0" };
}

// ── Export row sets (flat, capped — for CSV) ───────────────────────────────────

export interface ExportRow {
  [key: string]: string | number | null;
}

export async function listDepositExportRows(range: RangeParams, cap: number): Promise<ExportRow[]> {
  const { conds, values } = rangeParts("d.created_at", range);
  const where = whereFrom(conds);
  values.push(cap);
  const r = await query<ExportRow>(
    `SELECT d.id, COALESCE(u.email::text, u.username::text, u.phone) AS user_email,
            CASE WHEN d.kind = 'topup' THEN 'wallet' ELSE d.metal END AS metal, d.amount_inr::text AS amount_inr,
            d.status, COALESCE(d.grams_credited::text, '') AS grams_credited,
            COALESCE(d.utr, '') AS utr, d.created_at
     FROM deposits d LEFT JOIN users u ON u.id = d.user_id
     ${where} ORDER BY d.created_at DESC LIMIT $${values.length}`,
    values
  );
  return r.rows;
}

export async function listWithdrawalExportRows(range: RangeParams, cap: number): Promise<ExportRow[]> {
  const { conds, values } = rangeParts("w.created_at", range);
  const where = whereFrom(conds);
  values.push(cap);
  const r = await query<ExportRow>(
    `SELECT w.id, COALESCE(u.email::text, u.username::text, u.phone) AS user_email, w.kind, COALESCE(w.metal, '') AS metal,
            w.amount_inr::text AS amount_inr, COALESCE(w.grams::text, '') AS grams,
            w.status, COALESCE(w.payout_ref, '') AS payout_ref, w.created_at
     FROM withdrawals w LEFT JOIN users u ON u.id = w.user_id
     ${where} ORDER BY w.created_at DESC LIMIT $${values.length}`,
    values
  );
  return r.rows;
}

export async function listCommissionExportRows(range: RangeParams, cap: number): Promise<ExportRow[]> {
  const { conds, values } = rangeParts("c.created_at", range);
  const where = whereFrom(conds);
  values.push(cap);
  const r = await query<ExportRow>(
    `SELECT c.id, earner.email AS earner_email, src.email AS source_email,
            c.level, c.basis, COALESCE(c.amount_inr::text, '') AS amount_inr,
            COALESCE(c.grams::text, '') AS grams, c.payout_form, c.status, c.created_at
     FROM commissions c
     LEFT JOIN users earner ON earner.id = c.earner_id
     LEFT JOIN users src ON src.id = c.source_user_id
     ${where} ORDER BY c.created_at DESC LIMIT $${values.length}`,
    values
  );
  return r.rows;
}
