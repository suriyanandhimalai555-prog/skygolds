// Parameterized SQL only — no business logic.
import { query, queryOne } from "../db/query";
import type { TxClient } from "../db/tx";
import type { ReferralRule, ReferralRuleLevel } from "./referrals";

export interface ReferralRuleWithLevels extends ReferralRule {
  levels: ReferralRuleLevel[];
}

export interface ReferralRuleFields {
  name: string;
  mode: "unilevel" | "binary";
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
  effective_from: string; // ISO
}

// ── Reads ────────────────────────────────────────────────────────────────────────

/** All non-deleted rules (newest effective_from first) with their levels. */
export async function listReferralRulesWithLevels(): Promise<ReferralRuleWithLevels[]> {
  const rules = await query<ReferralRule>(
    `SELECT * FROM referral_rules
     WHERE deleted_at IS NULL
     ORDER BY effective_from DESC, created_at DESC`
  );
  if (rules.rows.length === 0) return [];

  const ids = rules.rows.map((r) => r.id);
  const levels = await query<ReferralRuleLevel>(
    `SELECT * FROM referral_rule_levels WHERE rule_id = ANY($1::uuid[]) ORDER BY level`,
    [ids]
  );
  const byRule = new Map<string, ReferralRuleLevel[]>();
  for (const lvl of levels.rows) {
    const arr = byRule.get(lvl.rule_id) ?? [];
    arr.push(lvl);
    byRule.set(lvl.rule_id, arr);
  }
  return rules.rows.map((r) => ({ ...r, levels: byRule.get(r.id) ?? [] }));
}

export async function getReferralRuleWithLevels(
  id: string
): Promise<ReferralRuleWithLevels | null> {
  const rule = await queryOne<ReferralRule>(
    `SELECT * FROM referral_rules WHERE id = $1 AND deleted_at IS NULL`,
    [id]
  );
  if (!rule) return null;
  const levels = await query<ReferralRuleLevel>(
    `SELECT * FROM referral_rule_levels WHERE rule_id = $1 ORDER BY level`,
    [id]
  );
  return { ...rule, levels: levels.rows };
}

/** The current open-ended active rule (if any), newest first. tx-scoped. */
export async function getCurrentOpenActiveRule(client: TxClient): Promise<ReferralRule | null> {
  return client.queryOne<ReferralRule>(
    `SELECT * FROM referral_rules
     WHERE is_active = true AND deleted_at IS NULL AND effective_to IS NULL
     ORDER BY effective_from DESC
     LIMIT 1`
  );
}

// ── Writes (tx-scoped) ───────────────────────────────────────────────────────────

/** Close every open-ended active rule by stamping effective_to. Returns count. */
export async function closeOpenEndedActiveRules(
  client: TxClient,
  effectiveTo: string
): Promise<number> {
  const res = await client.query(
    `UPDATE referral_rules
       SET effective_to = $1
     WHERE is_active = true AND deleted_at IS NULL AND effective_to IS NULL`,
    [effectiveTo]
  );
  return res.rowCount ?? 0;
}

export async function insertReferralRule(
  client: TxClient,
  f: ReferralRuleFields
): Promise<ReferralRule> {
  const row = await client.queryOne<ReferralRule>(
    `INSERT INTO referral_rules
       (name, mode, commission_basis, payout_form, min_deposit_to_qualify,
        qualifying_purchases, max_depth, sponsor_min_own_purchase,
        inactive_ancestor_behavior, cap_per_deposit, cap_daily, cap_weekly,
        cap_monthly, effective_from, effective_to, is_active)
     VALUES ($1,$2,$3,$4,$5::numeric,$6,$7,$8::numeric,$9,
             $10::numeric,$11::numeric,$12::numeric,$13::numeric,$14,NULL,true)
     RETURNING *`,
    [
      f.name,
      f.mode,
      f.commission_basis,
      f.payout_form,
      f.min_deposit_to_qualify,
      f.qualifying_purchases,
      f.max_depth,
      f.sponsor_min_own_purchase,
      f.inactive_ancestor_behavior,
      f.cap_per_deposit,
      f.cap_daily,
      f.cap_weekly,
      f.cap_monthly,
      f.effective_from,
    ]
  );
  if (!row) throw new Error("insertReferralRule: no row returned");
  return row;
}

export async function insertRuleLevels(
  client: TxClient,
  ruleId: string,
  levels: { level: number; percentage: string }[]
): Promise<ReferralRuleLevel[]> {
  const inserted: ReferralRuleLevel[] = [];
  for (const lvl of levels) {
    const row = await client.queryOne<ReferralRuleLevel>(
      `INSERT INTO referral_rule_levels (rule_id, level, percentage, enabled)
       VALUES ($1, $2, $3::numeric, true)
       RETURNING *`,
      [ruleId, lvl.level, lvl.percentage]
    );
    if (row) inserted.push(row);
  }
  return inserted;
}

/** tx-scoped read of a rule's levels (sees uncommitted writes in the same tx). */
export async function getRuleLevelsTx(
  client: TxClient,
  ruleId: string
): Promise<ReferralRuleLevel[]> {
  const res = await client.query<ReferralRuleLevel>(
    `SELECT * FROM referral_rule_levels WHERE rule_id = $1 ORDER BY level`,
    [ruleId]
  );
  return res.rows;
}

export async function setRuleActive(
  client: TxClient,
  id: string,
  isActive: boolean
): Promise<ReferralRule | null> {
  return client.queryOne<ReferralRule>(
    `UPDATE referral_rules SET is_active = $2
     WHERE id = $1 AND deleted_at IS NULL
     RETURNING *`,
    [id, isActive]
  );
}
