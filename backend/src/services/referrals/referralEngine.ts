/**
 * Referral engine — pays upline commissions for one purchase.
 *
 * Runs INSIDE the purchase transaction, after the caller has locked the
 * holdings and wallet rows of the buyer and every ancestor (ascending user_id).
 * It takes no locks of its own.
 *
 * See CLAUDE.md §"Referral engine" for the authoritative spec.
 */
import Decimal from "decimal.js";
import type { TxClient } from "../../db/tx";
import { AppError } from "../../middleware/errorHandler";
import { notifyCommissionEarned } from "../notifications/notificationService";
import {
  insertMetalLedger,
  updateHolding,
  insertWalletLedger,
  updateWalletBalance,
} from "../../queries/ledger";
import {
  getReferralRuleLevels,
  getAncestorApprovedDepositCount,
  getAncestorApprovedDepositTotal,
  getCommissionSumInrForPeriod,
  getCommissionSumGramsForPeriod,
  insertCommission,
} from "../../queries/referrals";
import type { getAncestorChain, getActiveReferralRule } from "../../queries/referrals";
import { toDecimal, formatGrams, formatINR } from "../../lib/money";
import type { Metal } from "../../types";

export interface ReferralEngineInput {
  /** The purchase row (deposits.id, kind = 'purchase') commissions hang off. */
  depositId: string;
  /** The buyer. */
  userId: string;
  metal: Metal;
  /** INR paid for the purchase (2dp string). */
  amountInr: string;
  /** Units credited to the buyer (grams / carats / USDT). */
  grams: Decimal;
  rule: Awaited<ReturnType<typeof getActiveReferralRule>>;
  ancestors: Awaited<ReturnType<typeof getAncestorChain>>;
}

export async function runReferralEngine(client: TxClient, p: ReferralEngineInput): Promise<void> {
  const { rule, ancestors, metal, grams } = p;
  if (rule && ancestors.length > 0) {
    // Guard: the commission basis unit must match the payout unit.  There is
    // no INR<->grams conversion path, so a mismatched rule (e.g. amount_inr
    // basis paid out as metal_grams) would credit an INR figure as grams —
    // a catastrophic over-credit — or a grams figure as rupees.  Fail closed:
    // block the purchase so an admin fixes the rule, never miscredit.
    const basisMatchesPayout =
      (rule.commission_basis === "amount_inr" && rule.payout_form === "inr_wallet") ||
      (rule.commission_basis === "grams" && rule.payout_form === "metal_grams");
    if (!basisMatchesPayout) {
      throw new AppError(
        422,
        "REFERRAL_RULE_UNIT_MISMATCH",
        `Referral rule "${rule.name}" pays ${rule.payout_form} from a ${rule.commission_basis} basis; ` +
          `no INR<->grams conversion is defined. An administrator must fix the rule.`
      );
    }

    const ruleLevels = await getReferralRuleLevels(rule.id);
    const levelMap = new Map(ruleLevels.map((l) => [l.level, l]));

    // Check deposit-level qualification (applies to all ancestors equally)
    const minQualify = toDecimal(rule.min_deposit_to_qualify);
    const depositAmount = toDecimal(p.amountInr);
    const depositQualifies = depositAmount.gte(minQualify);

    // 'first_only': commissions only on the buyer's first purchase
    let depositorApprovedCount = 0;
    if (rule.qualifying_purchases === "first_only") {
      depositorApprovedCount = await getAncestorApprovedDepositCount(client, p.userId, p.depositId);
    }

    // Level resolution honours the rule's inactive_ancestor_behavior:
    //   - 'skip':    an inactive ancestor burns its level slot; each active
    //                ancestor keeps its actual tree level.
    //   - 'roll_up': inactive ancestors are removed and the chain compresses,
    //                so active ancestors move up to fill the vacated slots.
    // Commissions are paid against this "effective level": for roll_up it
    // counts only active ancestors; for skip it is the ancestor's tree level.
    let rollupLevel = 0;

    for (const ancestor of ancestors) {
      if (!ancestor.is_active) continue; // inactive earns nothing either way

      const effectiveLevel =
        rule.inactive_ancestor_behavior === "roll_up" ? ++rollupLevel : ancestor.level;

      const levelCfg = levelMap.get(effectiveLevel);
      if (!levelCfg) continue;

      if (!depositQualifies) continue;
      if (rule.qualifying_purchases === "first_only" && depositorApprovedCount > 0) continue;

      // Sponsor own-purchase check
      if (toDecimal(rule.sponsor_min_own_purchase).gt(0)) {
        const sponsorTotal = await getAncestorApprovedDepositTotal(client, ancestor.user_id);
        if (toDecimal(sponsorTotal).lt(toDecimal(rule.sponsor_min_own_purchase))) continue;
      }

      // Compute raw commission
      let commissionAmount: Decimal;
      if (rule.commission_basis === "amount_inr") {
        commissionAmount = depositAmount
          .times(toDecimal(levelCfg.percentage))
          .dividedBy(100)
          .toDecimalPlaces(2, Decimal.ROUND_DOWN);
      } else {
        // grams basis — floor to 6dp
        commissionAmount = grams
          .times(toDecimal(levelCfg.percentage))
          .dividedBy(100)
          .toDecimalPlaces(6, Decimal.ROUND_DOWN);
      }
      if (commissionAmount.isZero()) continue;

      // Apply caps.  The unit guard above guarantees inr_wallet⇔amount_inr and
      // metal_grams⇔grams, so each payout form caps against a comparable figure:
      // INR caps for wallet payouts, per-metal grams caps for metal payouts.
      if (rule.payout_form === "inr_wallet") {
        commissionAmount = await applyInrCaps(
          client,
          ancestor.user_id,
          p.depositId,
          rule.cap_per_deposit,
          rule.cap_daily,
          rule.cap_weekly,
          rule.cap_monthly,
          commissionAmount
        );
        if (commissionAmount.isZero()) continue;
      } else {
        // metal_grams — caps are interpreted as grams of THIS metal
        commissionAmount = await applyGramsCaps(
          client,
          ancestor.user_id,
          p.depositId,
          metal,
          rule.cap_per_deposit,
          rule.cap_daily,
          rule.cap_weekly,
          rule.cap_monthly,
          commissionAmount
        );
        if (commissionAmount.isZero()) continue;
      }

      // Write commission ledger entry and update balance
      let walletLedgerId: string | null = null;
      let metalCommLedgerId: string | null = null;

      if (rule.payout_form === "inr_wallet") {
        const walletBal = await client.queryOne<{ balance_inr: string }>(
          `SELECT balance_inr FROM wallet_balances WHERE user_id = $1`,
          [ancestor.user_id]
        );
        const prevWallet = toDecimal(walletBal?.balance_inr ?? "0");
        const commAmtStr = formatINR(commissionAmount);

        const wlRow = await insertWalletLedger(client, {
          userId: ancestor.user_id,
          entryType: "commission",
          direction: "credit",
          amountInr: commAmtStr,
          balanceAfter: formatINR(prevWallet.plus(commissionAmount)),
          refType: "deposit",
          refId: p.depositId,
        });
        walletLedgerId = wlRow.id;
        await updateWalletBalance(client, ancestor.user_id, commAmtStr);
      } else {
        // metal_grams payout
        const ancestorHolding = await client.queryOne<{ grams: string }>(
          `SELECT grams FROM holdings WHERE user_id = $1 AND metal = $2`,
          [ancestor.user_id, metal]
        );
        const prevAncGrams = toDecimal(ancestorHolding?.grams ?? "0");
        const commGramsStr = formatGrams(commissionAmount);

        const mlRow = await insertMetalLedger(client, {
          userId: ancestor.user_id,
          metal,
          entryType: "commission",
          direction: "credit",
          grams: commGramsStr,
          balanceAfter: formatGrams(prevAncGrams.plus(commissionAmount)),
          refType: "deposit",
          refId: p.depositId,
        });
        metalCommLedgerId = mlRow.id;
        await updateHolding(client, ancestor.user_id, metal, commGramsStr, "0");
      }

      await insertCommission(client, {
        depositId: p.depositId,
        earnerId: ancestor.user_id,
        sourceUserId: p.userId,
        level: effectiveLevel,
        ruleId: rule.id,
        basis: rule.commission_basis,
        amountInr:
          rule.payout_form === "inr_wallet" ? formatINR(commissionAmount) : null,
        grams:
          rule.payout_form === "metal_grams" ? formatGrams(commissionAmount) : null,
        payoutForm: rule.payout_form,
        walletLedgerId,
        metalLedgerId: metalCommLedgerId,
      });

      await notifyCommissionEarned(client, {
        earnerId: ancestor.user_id,
        depositId: p.depositId,
        level: effectiveLevel,
        payoutForm: rule.payout_form,
        amount:
          rule.payout_form === "inr_wallet"
            ? formatINR(commissionAmount)
            : formatGrams(commissionAmount),
        metal,
      });
    }
  }
}

// ── Helpers ────────────────────────────────────────────────────────────────────

async function applyInrCaps(
  client: Parameters<typeof getCommissionSumInrForPeriod>[0],
  earnerId: string,
  depositId: string,
  capPerDeposit: string | null,
  capDaily: string | null,
  capWeekly: string | null,
  capMonthly: string | null,
  amount: Decimal
): Promise<Decimal> {
  let remaining = amount;

  if (capPerDeposit !== null) {
    const used = toDecimal(
      await getCommissionSumInrForPeriod(client, earnerId, "deposit", depositId)
    );
    const cap = toDecimal(capPerDeposit);
    const left = cap.minus(used);
    if (left.lte(0)) return new Decimal(0);
    remaining = Decimal.min(remaining, left);
  }

  if (capDaily !== null) {
    const used = toDecimal(
      await getCommissionSumInrForPeriod(client, earnerId, "day")
    );
    const cap = toDecimal(capDaily);
    const left = cap.minus(used);
    if (left.lte(0)) return new Decimal(0);
    remaining = Decimal.min(remaining, left);
  }

  if (capWeekly !== null) {
    const used = toDecimal(
      await getCommissionSumInrForPeriod(client, earnerId, "week")
    );
    const cap = toDecimal(capWeekly);
    const left = cap.minus(used);
    if (left.lte(0)) return new Decimal(0);
    remaining = Decimal.min(remaining, left);
  }

  if (capMonthly !== null) {
    const used = toDecimal(
      await getCommissionSumInrForPeriod(client, earnerId, "month")
    );
    const cap = toDecimal(capMonthly);
    const left = cap.minus(used);
    if (left.lte(0)) return new Decimal(0);
    remaining = Decimal.min(remaining, left);
  }

  return remaining.toDecimalPlaces(2, Decimal.ROUND_DOWN);
}

/**
 * Per-metal grams-cap application for metal_grams payouts. Mirrors applyInrCaps
 * but sums grams (scoped to `metal`) and floors the result to 6dp — the user is
 * never over-credited.
 */
async function applyGramsCaps(
  client: Parameters<typeof getCommissionSumGramsForPeriod>[0],
  earnerId: string,
  depositId: string,
  metal: Metal,
  capPerDeposit: string | null,
  capDaily: string | null,
  capWeekly: string | null,
  capMonthly: string | null,
  amount: Decimal
): Promise<Decimal> {
  let remaining = amount;

  const clamp = async (
    cap: string | null,
    period: "deposit" | "day" | "week" | "month"
  ): Promise<boolean> => {
    if (cap === null) return true;
    const used = toDecimal(
      await getCommissionSumGramsForPeriod(
        client,
        earnerId,
        metal,
        period,
        period === "deposit" ? depositId : undefined
      )
    );
    const left = toDecimal(cap).minus(used);
    if (left.lte(0)) {
      remaining = new Decimal(0);
      return false;
    }
    remaining = Decimal.min(remaining, left);
    return true;
  };

  if (!(await clamp(capPerDeposit, "deposit"))) return remaining;
  if (!(await clamp(capDaily, "day"))) return remaining;
  if (!(await clamp(capWeekly, "week"))) return remaining;
  if (!(await clamp(capMonthly, "month"))) return remaining;

  return remaining.toDecimalPlaces(6, Decimal.ROUND_DOWN);
}
