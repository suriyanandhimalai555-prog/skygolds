/**
 * Admin referral-rule management — the supersede model.
 *
 * Rules are never mutated once they may have paid commissions. To change
 * commission behaviour an admin creates a NEW effective-dated version; the
 * previous open-ended rule is closed (its effective_to is stamped) so the
 * timeline stays unambiguous and past approvals keep the rule they ran under.
 * The engine's getActiveReferralRule() already picks the rule valid at each
 * deposit's credited_at.
 */
import Decimal from "decimal.js";
import { tx } from "../../db/tx";
import { AppError } from "../../middleware/errorHandler";
import {
  insertReferralRule,
  insertRuleLevels,
  closeOpenEndedActiveRules,
  getCurrentOpenActiveRule,
  getRuleLevelsTx,
  setRuleActive,
  type ReferralRuleFields,
  type ReferralRuleWithLevels,
} from "../../queries/referralRules";

export interface CreateRuleInput extends ReferralRuleFields {
  levels: { level: number; percentage: string }[];
}

export async function createRuleVersion(
  input: CreateRuleInput,
  actorId: string,
  actorIp: string | undefined
): Promise<ReferralRuleWithLevels> {
  // 1. Unit pairing — there is no INR<->grams conversion, so basis must match
  //    payout. (Same invariant the approval engine enforces at pay time.)
  const paired =
    (input.commission_basis === "amount_inr" && input.payout_form === "inr_wallet") ||
    (input.commission_basis === "grams" && input.payout_form === "metal_grams");
  if (!paired) {
    throw new AppError(
      422,
      "REFERRAL_RULE_UNIT_MISMATCH",
      "commission_basis must pair with payout_form: amount_inr↔inr_wallet or grams↔metal_grams."
    );
  }

  // 2. effective_from must not be in the past (backdating would rewrite history
  //    that already paid out under the current open-ended rule).
  const effFrom = new Date(input.effective_from);
  if (isNaN(effFrom.getTime())) {
    throw new AppError(422, "INVALID_EFFECTIVE_FROM", "effective_from is not a valid date");
  }
  // Allow a small clock-skew grace so "now" from the client isn't rejected.
  const GRACE_MS = 60_000;
  if (effFrom.getTime() < Date.now() - GRACE_MS) {
    throw new AppError(
      422,
      "EFFECTIVE_FROM_IN_PAST",
      "effective_from cannot be in the past — a new version may only take effect from now onward."
    );
  }

  // 3. Validate levels against the rule's OWN max_depth (not the global setting).
  if (!Number.isInteger(input.max_depth) || input.max_depth < 1 || input.max_depth > 50) {
    throw new AppError(422, "INVALID_MAX_DEPTH", "max_depth must be an integer between 1 and 50");
  }
  validateLevels(input.levels, input.max_depth);

  return tx(async (client) => {
    // 2b. effective_from must also be >= the current active rule's effective_from
    //     so versions move forward in time, never behind an existing one.
    const current = await getCurrentOpenActiveRule(client);
    if (current && effFrom.getTime() < new Date(current.effective_from).getTime()) {
      throw new AppError(
        422,
        "EFFECTIVE_FROM_BEFORE_CURRENT",
        "effective_from cannot precede the currently active rule's effective_from."
      );
    }

    // 4. Supersede: close ALL open-ended active rules at the new rule's start.
    await closeOpenEndedActiveRules(client, input.effective_from);

    // 5. Insert the new version + its levels.
    const rule = await insertReferralRule(client, input);
    const levels = await insertRuleLevels(client, rule.id, input.levels);

    // 6. Audit.
    await client.query(
      `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, old_value, new_value, ip)
       VALUES ($1, 'create_referral_rule', 'referral_rule', $2, $3::jsonb, $4::jsonb, $5)`,
      [
        actorId,
        rule.id,
        JSON.stringify(current ? { superseded_rule_id: current.id } : {}),
        JSON.stringify({
          name: rule.name,
          commission_basis: rule.commission_basis,
          payout_form: rule.payout_form,
          effective_from: rule.effective_from,
          levels: input.levels,
        }),
        actorIp ?? null,
      ]
    );

    return { ...rule, levels };
  });
}

export async function deactivateRule(
  id: string,
  actorId: string,
  actorIp: string | undefined
): Promise<ReferralRuleWithLevels> {
  return tx(async (client) => {
    const updated = await setRuleActive(client, id, false);
    if (!updated) throw new AppError(404, "NOT_FOUND", "Referral rule not found");

    await client.query(
      `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, old_value, new_value, ip)
       VALUES ($1, 'deactivate_referral_rule', 'referral_rule', $2, $3::jsonb, $4::jsonb, $5)`,
      [
        actorId,
        id,
        JSON.stringify({ is_active: true }),
        JSON.stringify({ is_active: false }),
        actorIp ?? null,
      ]
    );

    const levels = await getRuleLevelsTx(client, id);
    return { ...updated, levels };
  });
}

// ── Helpers ────────────────────────────────────────────────────────────────────

function validateLevels(
  levels: { level: number; percentage: string }[],
  maxDepth: number
): void {
  if (!Array.isArray(levels) || levels.length === 0) {
    throw new AppError(422, "NO_LEVELS", "At least one level is required");
  }
  if (levels.length > maxDepth) {
    throw new AppError(
      422,
      "TOO_MANY_LEVELS",
      `Levels (${levels.length}) exceed the rule's max_depth (${maxDepth})`
    );
  }
  const sorted = [...levels].sort((a, b) => a.level - b.level);
  sorted.forEach((lvl, i) => {
    // Contiguous from 1
    if (lvl.level !== i + 1) {
      throw new AppError(
        422,
        "NON_CONTIGUOUS_LEVELS",
        `Levels must be contiguous starting at 1 (got a gap near level ${lvl.level})`
      );
    }
    let pct: Decimal;
    try {
      pct = new Decimal(lvl.percentage);
    } catch {
      throw new AppError(422, "INVALID_PERCENTAGE", `Level ${lvl.level} percentage is not numeric`);
    }
    if (pct.lt(0) || pct.gt(100)) {
      throw new AppError(
        422,
        "INVALID_PERCENTAGE",
        `Level ${lvl.level} percentage must be between 0 and 100`
      );
    }
  });
}
