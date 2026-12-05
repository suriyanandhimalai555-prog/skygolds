// Parameterized SQL only — no business logic.
import { query, queryOne } from "../db/query";
import type { TxClient } from "../db/tx";
import type { Metal } from "../types";

// ── Ancestor chain ─────────────────────────────────────────────────────────────

export interface AncestorRow {
  user_id: string;
  full_name: string;
  is_active: boolean;
  level: number;
}

/**
 * Walk the parent_id tree from the given user's parent upward, limited to
 * maxDepth levels.  Level 1 = direct sponsor.  Called OUTSIDE the tx so the
 * lock-acquisition phase can use the result to sort user IDs.
 */
export async function getAncestorChain(
  userId: string,
  maxDepth: number
): Promise<AncestorRow[]> {
  const result = await query<AncestorRow>(
    `WITH RECURSIVE ancestors AS (
       SELECT u.id AS user_id, u.full_name, u.is_active, 1 AS level
       FROM users u
       WHERE u.id = (SELECT parent_id FROM users WHERE id = $1)
       UNION ALL
       SELECT u.id, u.full_name, u.is_active, a.level + 1
       FROM users u
       JOIN ancestors a ON u.id = (SELECT parent_id FROM users WHERE id = a.user_id)
       WHERE a.level < $2
     )
     SELECT * FROM ancestors ORDER BY level
     LIMIT $2`,
    [userId, maxDepth]
  );
  return result.rows;
}

// ── User-facing downline / earnings reads ───────────────────────────────────────

export interface DownlineChild {
  id: string;
  full_name: string;
  referral_code: string;
  is_active: boolean;
  created_at: string;
  child_count: number;
}

export interface CommissionRow {
  id: string;
  level: number;
  basis: "amount_inr" | "grams";
  amount_inr: string | null;
  grams: string | null;
  payout_form: "inr_wallet" | "metal_grams";
  status: string;
  earned_at: string;
  source_name: string;
  metal: Metal;
}

/** Count of a user's direct referrals (level-1 children). */
export async function getDirectReferralCount(userId: string): Promise<number> {
  const row = await queryOne<{ cnt: string }>(
    `SELECT COUNT(*)::text AS cnt FROM users
     WHERE parent_id = $1 AND deleted_at IS NULL`,
    [userId]
  );
  return Number(row?.cnt ?? 0);
}

/** Count of the user's entire downline, bounded to maxDepth levels. */
export async function getDownlineCount(userId: string, maxDepth: number): Promise<number> {
  const row = await queryOne<{ cnt: string }>(
    `WITH RECURSIVE descendants AS (
       SELECT id, 1 AS depth FROM users
       WHERE parent_id = $1 AND deleted_at IS NULL
       UNION ALL
       SELECT u.id, d.depth + 1 FROM users u
       JOIN descendants d ON u.parent_id = d.id
       WHERE d.depth < $2 AND u.deleted_at IS NULL
     )
     SELECT COUNT(*)::text AS cnt FROM descendants`,
    [userId, maxDepth]
  );
  return Number(row?.cnt ?? 0);
}

/** Lifetime referral earnings for a user: total INR + per-metal grams. */
export async function getReferralEarnings(
  userId: string
): Promise<{ inr: string; grams: { metal: Metal; grams: string }[] }> {
  const [inrRow, gramsRows] = await Promise.all([
    queryOne<{ total: string }>(
      `SELECT COALESCE(SUM(amount_inr), 0)::text AS total
       FROM commissions
       WHERE earner_id = $1 AND payout_form = 'inr_wallet' AND status <> 'reversed'`,
      [userId]
    ),
    query<{ metal: Metal; grams: string }>(
      `SELECT d.metal AS metal, COALESCE(SUM(c.grams), 0)::text AS grams
       FROM commissions c
       JOIN deposits d ON d.id = c.deposit_id
       WHERE c.earner_id = $1 AND c.payout_form = 'metal_grams' AND c.status <> 'reversed'
       GROUP BY d.metal`,
      [userId]
    ),
  ]);
  return { inr: inrRow?.total ?? "0", grams: gramsRows.rows };
}

/** Direct children of parentId, paginated, each annotated with its own child count. */
export async function getDirectChildren(params: {
  parentId: string;
  limit: number;
  offset: number;
}): Promise<{ rows: DownlineChild[]; total: number }> {
  const [rows, countRow] = await Promise.all([
    query<DownlineChild>(
      `SELECT u.id, u.full_name, u.referral_code, u.is_active, u.created_at,
         (SELECT COUNT(*) FROM users c WHERE c.parent_id = u.id AND c.deleted_at IS NULL)::int AS child_count
       FROM users u
       WHERE u.parent_id = $1 AND u.deleted_at IS NULL
       ORDER BY u.created_at DESC
       LIMIT $2 OFFSET $3`,
      [params.parentId, params.limit, params.offset]
    ),
    queryOne<{ total: string }>(
      `SELECT COUNT(*)::text AS total FROM users
       WHERE parent_id = $1 AND deleted_at IS NULL`,
      [params.parentId]
    ),
  ]);
  return { rows: rows.rows, total: Number(countRow?.total ?? 0) };
}

/**
 * True if `candidateId` is within `ancestorId`'s subtree (walking up from the
 * candidate, bounded to maxDepth). Used to authorise downline browsing: a user
 * may only view nodes beneath themselves.
 */
export async function isDescendantOf(
  ancestorId: string,
  candidateId: string,
  maxDepth: number
): Promise<boolean> {
  const row = await queryOne<{ ok: boolean }>(
    `WITH RECURSIVE up AS (
       SELECT parent_id AS id, 1 AS depth FROM users WHERE id = $2
       UNION ALL
       SELECT u.parent_id, up.depth + 1 FROM users u
       JOIN up ON u.id = up.id
       WHERE up.depth < $3 AND u.parent_id IS NOT NULL
     )
     SELECT EXISTS (SELECT 1 FROM up WHERE id = $1) AS ok`,
    [ancestorId, candidateId, maxDepth]
  );
  return row?.ok ?? false;
}

/** A user's earned commissions (as the earner), newest first, paginated. */
export async function listUserCommissions(params: {
  userId: string;
  limit: number;
  offset: number;
}): Promise<{ rows: CommissionRow[]; total: number }> {
  const [rows, countRow] = await Promise.all([
    query<CommissionRow>(
      `SELECT c.id, c.level, c.basis, c.amount_inr, c.grams, c.payout_form,
         c.status, c.earned_at, s.full_name AS source_name, d.metal
       FROM commissions c
       JOIN users s ON s.id = c.source_user_id
       JOIN deposits d ON d.id = c.deposit_id
       WHERE c.earner_id = $1
       ORDER BY c.earned_at DESC
       LIMIT $2 OFFSET $3`,
      [params.userId, params.limit, params.offset]
    ),
    queryOne<{ total: string }>(
      `SELECT COUNT(*)::text AS total FROM commissions WHERE earner_id = $1`,
      [params.userId]
    ),
  ]);
  return { rows: rows.rows, total: Number(countRow?.total ?? 0) };
}

// ── Referral rules ─────────────────────────────────────────────────────────────

export interface ReferralRule {
  id: string;
  name: string;
  commission_basis: "amount_inr" | "grams";
  payout_form: "inr_wallet" | "metal_grams";
  min_deposit_to_qualify: string;
  qualifying_purchases: "first_only" | "every";
  max_depth: number;
  sponsor_min_own_purchase: string;
  inactive_ancestor_behavior: "skip" | "roll_up";
  cap_per_deposit: string | null;
  cap_daily: string | null;
  cap_weekly: string | null;
  cap_monthly: string | null;
  effective_from: string;
  effective_to: string | null;
  is_active: boolean;
}

export interface ReferralRuleLevel {
  id: string;
  rule_id: string;
  level: number;
  percentage: string;
  enabled: boolean;
}

export async function getActiveReferralRule(
  creditedAt: Date
): Promise<ReferralRule | null> {
  return queryOne<ReferralRule>(
    `SELECT * FROM referral_rules
     WHERE is_active = true
       AND deleted_at IS NULL
       AND effective_from <= $1
       AND (effective_to IS NULL OR effective_to >= $1)
     ORDER BY effective_from DESC
     LIMIT 1`,
    [creditedAt.toISOString()]
  );
}

export async function getReferralRuleLevels(ruleId: string): Promise<ReferralRuleLevel[]> {
  const result = await query<ReferralRuleLevel>(
    `SELECT * FROM referral_rule_levels
     WHERE rule_id = $1 AND enabled = true
     ORDER BY level`,
    [ruleId]
  );
  return result.rows;
}

// ── Ancestor qualification checks ─────────────────────────────────────────────

/**
 * How many purchases the user has completed, not counting `excludeDepositId`
 * (the purchase currently being processed, which is already inserted).
 * Wallet top-ups are not purchases and never count.
 */
export async function getAncestorApprovedDepositCount(
  client: TxClient,
  userId: string,
  excludeDepositId?: string
): Promise<number> {
  const row = await client.queryOne<{ cnt: string }>(
    `SELECT COUNT(*)::text AS cnt FROM deposits
     WHERE user_id = $1 AND status = 'approved' AND kind = 'purchase'
       AND ($2::uuid IS NULL OR id <> $2::uuid)`,
    [userId, excludeDepositId ?? null]
  );
  return Number(row?.cnt ?? 0);
}

export async function getAncestorApprovedDepositTotal(
  client: TxClient,
  userId: string
): Promise<string> {
  const row = await client.queryOne<{ total: string }>(
    `SELECT COALESCE(SUM(amount_inr), 0)::text AS total FROM deposits
     WHERE user_id = $1 AND status = 'approved' AND kind = 'purchase'`,
    [userId]
  );
  return row?.total ?? "0";
}

// ── Commission sum for cap checks ──────────────────────────────────────────────

export async function getCommissionSumInrForPeriod(
  client: TxClient,
  earnerId: string,
  period: "deposit" | "day" | "week" | "month",
  depositId?: string
): Promise<string> {
  if (period === "deposit") {
    // Per-deposit cap: sum all INR commissions for this earner on this deposit,
    // excluding reversed entries (reversed = commission clawed back, not earned).
    const row = await client.queryOne<{ total: string }>(
      `SELECT COALESCE(SUM(amount_inr), 0)::text AS total
       FROM commissions
       WHERE earner_id = $1 AND deposit_id = $2 AND status <> 'reversed'`,
      [earnerId, depositId]
    );
    return row?.total ?? "0";
  }
  // Day / week / month caps are an attribute of the earner + time window, NOT of
  // a specific rule version.  Scoping by rule_id would reset accumulated totals
  // every time an admin publishes a new rule version (cap bypass → over-crediting).
  // IST boundaries: use AT TIME ZONE so daily/weekly/monthly windows align with
  // IST midnight regardless of the Postgres session timezone.
  const truncMap = { day: "day", week: "week", month: "month" } as const;
  const row = await client.queryOne<{ total: string }>(
    `SELECT COALESCE(SUM(amount_inr), 0)::text AS total
     FROM commissions
     WHERE earner_id = $1
       AND status <> 'reversed'
       AND earned_at >= (date_trunc($2, now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')`,
    [earnerId, truncMap[period]]
  );
  return row?.total ?? "0";
}

/**
 * Sum of grams commissions already credited to an earner under a rule, scoped to
 * a period AND to a single metal.
 *
 * Grams caps are per-metal: a `metal_grams` rule applies to both gold and silver
 * deposits, but gold grams and silver grams are not fungible, so a cap of "5"
 * means "5 g of that metal". The commissions table has no `metal` column — metal
 * is reached via deposit_id → deposits.metal.
 */
export async function getCommissionSumGramsForPeriod(
  client: TxClient,
  earnerId: string,
  metal: Metal,
  period: "deposit" | "day" | "week" | "month",
  depositId?: string
): Promise<string> {
  if (period === "deposit") {
    // Per-deposit cap: sum grams commissions for this earner on this deposit (this
    // metal), excluding reversed entries.
    const row = await client.queryOne<{ total: string }>(
      `SELECT COALESCE(SUM(c.grams), 0)::text AS total
       FROM commissions c
       JOIN deposits d ON d.id = c.deposit_id
       WHERE c.earner_id = $1 AND c.deposit_id = $2 AND c.status <> 'reversed' AND d.metal = $3`,
      [earnerId, depositId, metal]
    );
    return row?.total ?? "0";
  }
  // Day / week / month: no rule_id scope (see getCommissionSumInrForPeriod for
  // the rationale), exclude reversed entries, IST window boundaries.
  const truncMap = { day: "day", week: "week", month: "month" } as const;
  const row = await client.queryOne<{ total: string }>(
    `SELECT COALESCE(SUM(c.grams), 0)::text AS total
     FROM commissions c
     JOIN deposits d ON d.id = c.deposit_id
     WHERE c.earner_id = $1 AND d.metal = $2
       AND c.status <> 'reversed'
       AND c.earned_at >= (date_trunc($3, now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')`,
    [earnerId, metal, truncMap[period]]
  );
  return row?.total ?? "0";
}

// ── Insert commission ──────────────────────────────────────────────────────────

export interface InsertCommissionInput {
  depositId: string;
  earnerId: string;
  sourceUserId: string;
  level: number;
  ruleId: string;
  basis: "amount_inr" | "grams";
  amountInr: string | null;
  grams: string | null;
  payoutForm: "inr_wallet" | "metal_grams";
  walletLedgerId: string | null;
  metalLedgerId: string | null;
}

export async function insertCommission(
  client: TxClient,
  input: InsertCommissionInput
): Promise<void> {
  await client.query(
    `INSERT INTO commissions
       (deposit_id, earner_id, source_user_id, level, rule_id,
        basis, amount_inr, grams, payout_form, status,
        wallet_ledger_id, metal_ledger_id)
     VALUES ($1, $2, $3, $4, $5, $6,
             $7::numeric, $8::numeric, $9, 'earned', $10, $11)`,
    [
      input.depositId,
      input.earnerId,
      input.sourceUserId,
      input.level,
      input.ruleId,
      input.basis,
      input.amountInr,
      input.grams,
      input.payoutForm,
      input.walletLedgerId,
      input.metalLedgerId,
    ]
  );
}
