/**
 * Deposit approval (and rejection) service.
 *
 * approveDeposit() runs entirely inside a single PostgreSQL transaction:
 *   1. FOR UPDATE lock on the deposit row (prevent double-approve)
 *   2. Idempotency guard: if already approved, return existing row
 *   3. Staleness check on the in-memory price cache
 *   4. Rate resolution + grams calculation
 *   5. Lock ALL affected balance rows in ascending user_id order (deadlock-safe)
 *   6. INSERT metal_ledger for depositor
 *   7. UPDATE holdings for depositor
 *   8. Referral engine (commissions for eligible ancestors)
 *   9. UPDATE deposit, INSERT status_history, INSERT audit_log
 *
 * See CLAUDE.md §"Deposit approval transaction" for the authoritative spec.
 */

import Decimal from "decimal.js";
import { tx } from "../../db/tx";
import { AppError } from "../../middleware/errorHandler";
import { getLatestPrices } from "../prices/priceService";
import { getSettingNumber, getSettingString } from "../../queries/settings";
import {
  notifyDepositApproved,
  notifyDepositRejected,
  notifyCommissionEarned,
} from "../notifications/notificationService";
import {
  lockDepositForApproval,
  approveDepositRow,
  rejectDepositRow,
  findLatestPriceId,
} from "../../queries/adminDeposits";
import { insertStatusHistory } from "../../queries/deposits";
import {
  ensureAndLockHolding,
  ensureAndLockWalletBalance,
  insertMetalLedger,
  updateHolding,
  insertWalletLedger,
  updateWalletBalance,
} from "../../queries/ledger";
import {
  getAncestorChain,
  getActiveReferralRule,
  getReferralRuleLevels,
  getAncestorApprovedDepositCount,
  getAncestorApprovedDepositTotal,
  getCommissionSumInrForPeriod,
  getCommissionSumGramsForPeriod,
  insertCommission,
} from "../../queries/referrals";
import { toDecimal, calcGrams, formatGrams, formatINR } from "../../lib/money";
import type { DepositRow, Metal } from "../../types";

// ── Approve ────────────────────────────────────────────────────────────────────

export async function approveDeposit(
  depositId: string,
  actorId: string,
  actorIp?: string
): Promise<DepositRow> {
  // --- Read config BEFORE entering tx (read-only, no locking needed) ---
  const staleThresholdMinutes = await getSettingNumber("price.stale_threshold_minutes", 5);
  const rateLockMode = await getSettingString("deposit.rate_lock_mode", "at_approval");
  const rateLockWindowMinutes = await getSettingNumber("deposit.rate_lock_window_minutes", 60);
  const maxDepthSetting = await getSettingNumber("referral.max_depth", 10);

  // Fetch the active referral rule before entering the tx so we can use its
  // max_depth to bound the ancestor walk (fix: global referral.max_depth was
  // used instead of the rule's own max_depth, silently skipping deep levels).
  const creditedAt = new Date();
  const rule = await getActiveReferralRule(creditedAt);
  // Use rule.max_depth as the authoritative depth bound, capped at 50 (the hard
  // ceiling enforced by rule validation).  Fall back to the global setting when
  // there is no active rule (no commissions will be paid, but we still need to
  // lock all affected balance rows).
  const ancestorWalkDepth = rule
    ? Math.min(rule.max_depth, 50)
    : maxDepthSetting > 0 ? maxDepthSetting : 10;

  return tx(async (client) => {
    // ── 1. Lock deposit row ───────────────────────────────────────────────────
    const dep = await lockDepositForApproval(client, depositId);
    if (!dep) throw new AppError(404, "NOT_FOUND", "Deposit not found");

    // ── 2. Idempotency ────────────────────────────────────────────────────────
    if (dep.status === "approved") return dep;
    if (dep.status !== "pending") {
      throw new AppError(409, "DEPOSIT_NOT_PENDING", `Deposit is ${dep.status}`);
    }

    // ── 3. Price staleness check ──────────────────────────────────────────────
    // Read the price snapshot INSIDE the tx, after the deposit row is locked,
    // so the staleness assertion is as close as possible to the actual credit
    // (fix: snapshot was captured before tx() opened, allowing a stale rate
    // to slip through if the tx was queued behind a contended lock).
    const prices = getLatestPrices();
    const metal = dep.metal as Metal;
    const priceSnap = prices[metal];
    if (!priceSnap) {
      throw new AppError(503, "PRICE_UNAVAILABLE", "No price available for this metal");
    }
    if (priceSnap.is_stale) {
      const ageMinutes = (Date.now() - new Date(priceSnap.fetched_at).getTime()) / 60_000;
      throw new AppError(
        503,
        "PRICE_STALE",
        `Price is stale (${ageMinutes.toFixed(1)} min old, threshold ${staleThresholdMinutes} min)`
      );
    }

    // ── 4. Resolve locked_rate and compute grams ──────────────────────────────
    let lockedRate: string;
    if (rateLockMode === "at_submission" && dep.locked_rate && dep.rate_locked_at) {
      // Honour the rate captured at submission, but only within the configured
      // window.  An expired lock is failed closed (never silently re-priced):
      // the user was quoted that rate, so approval must be re-initiated.
      const lockAgeMinutes =
        (Date.now() - new Date(dep.rate_locked_at).getTime()) / 60_000;
      if (lockAgeMinutes > rateLockWindowMinutes) {
        throw new AppError(
          422,
          "RATE_LOCK_EXPIRED",
          `Submission-locked rate expired (${lockAgeMinutes.toFixed(1)} min old, ` +
            `window ${rateLockWindowMinutes} min). Ask the user to resubmit.`
        );
      }
      lockedRate = dep.locked_rate;
    } else {
      // at_approval, or at_submission with no rate captured at creation time:
      // use the current buy_price from the cache.
      lockedRate = priceSnap.buy_price;
    }

    const grams = calcGrams(dep.amount_inr, lockedRate);
    if (grams.isZero()) {
      throw new AppError(422, "AMOUNT_TOO_SMALL", "Amount is too small to credit any grams");
    }
    const gramsStr = formatGrams(grams);

    // ── 5. Collect all affected users, lock in ascending user_id order ────────
    const ancestors = await getAncestorChain(dep.user_id, ancestorWalkDepth);

    // Build the deduplicated sorted user list for locking
    const allUserIds = Array.from(
      new Set([dep.user_id, ...ancestors.map((a) => a.user_id)])
    ).sort();

    for (const uid of allUserIds) {
      await ensureAndLockHolding(client, uid, metal);
      await ensureAndLockWalletBalance(client, uid);
    }
    // --- All balance rows are now locked; no further locks after this point ---

    // ── 6. Credit depositor with metal ───────────────────────────────────────
    const depositHolding = await client.queryOne<{ grams: string }>(
      `SELECT grams FROM holdings WHERE user_id = $1 AND metal = $2`,
      [dep.user_id, metal]
    );
    const prevGrams = toDecimal(depositHolding?.grams ?? "0");
    const newGrams = prevGrams.plus(grams);

    await insertMetalLedger(client, {
      userId: dep.user_id,
      metal,
      entryType: "deposit_credit",
      direction: "credit",
      grams: gramsStr,
      balanceAfter: formatGrams(newGrams),
      refType: "deposit",
      refId: dep.id,
    });

    await updateHolding(client, dep.user_id, metal, gramsStr, formatINR(dep.amount_inr));

    // ── 7. Referral engine ────────────────────────────────────────────────────
    // `rule` and `creditedAt` were fetched before the tx opened (above) so the
    // rule's max_depth could be used to bound the ancestor walk.
    if (rule && ancestors.length > 0) {
      // Guard: the commission basis unit must match the payout unit.  There is
      // no INR<->grams conversion path, so a mismatched rule (e.g. amount_inr
      // basis paid out as metal_grams) would credit an INR figure as grams —
      // a catastrophic over-credit — or a grams figure as rupees.  Fail closed:
      // block the approval so an admin fixes the rule, never miscredit.
      const basisMatchesPayout =
        (rule.commission_basis === "amount_inr" && rule.payout_form === "inr_wallet") ||
        (rule.commission_basis === "grams" && rule.payout_form === "metal_grams");
      if (!basisMatchesPayout) {
        throw new AppError(
          422,
          "REFERRAL_RULE_UNIT_MISMATCH",
          `Referral rule "${rule.name}" pays ${rule.payout_form} from a ${rule.commission_basis} basis; ` +
            `no INR<->grams conversion is defined. Fix the rule before approving.`
        );
      }

      const ruleLevels = await getReferralRuleLevels(rule.id);
      const levelMap = new Map(ruleLevels.map((l) => [l.level, l]));

      // Check deposit-level qualification (applies to all ancestors equally)
      const minQualify = toDecimal(rule.min_deposit_to_qualify);
      const depositAmount = toDecimal(dep.amount_inr);
      const depositQualifies = depositAmount.gte(minQualify);

      // 'first_only': commissions only on the depositor's first approved deposit
      let depositorApprovedCount = 0;
      if (rule.qualifying_purchases === "first_only") {
        depositorApprovedCount = await getAncestorApprovedDepositCount(client, dep.user_id);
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
            dep.id,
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
            dep.id,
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
            refId: dep.id,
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
            refId: dep.id,
          });
          metalCommLedgerId = mlRow.id;
          await updateHolding(client, ancestor.user_id, metal, commGramsStr, "0");
        }

        await insertCommission(client, {
          depositId: dep.id,
          earnerId: ancestor.user_id,
          sourceUserId: dep.user_id,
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
          depositId: dep.id,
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

    // ── 8. Finalise deposit ───────────────────────────────────────────────────
    // Resolve the latest stored price row id so the deposit records which price
    // snapshot drove the approval.  Nullable: if the price store write failed
    // (storePriceRow catches and warns) this is null rather than blocking approval.
    const priceId = await findLatestPriceId(client, metal);
    // Pass rate_locked_at = now() only when the rate was resolved at approval
    // time.  For at_submission, preserve the timestamp captured when the user
    // submitted the deposit (fixes: at_approval timestamp was overwriting the
    // submission lock timestamp, corrupting the audit trail).
    const rateLockedAt = rateLockMode === "at_approval" ? new Date() : null;
    const approved = await approveDepositRow(client, dep.id, lockedRate, gramsStr, actorId, rateLockedAt, priceId);

    await insertStatusHistory(client, dep.id, dep.status, "approved", actorId);
    await notifyDepositApproved(client, { ...dep, metal }, gramsStr);

    await client.query(
      `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, old_value, new_value, ip)
       VALUES ($1, 'approve_deposit', 'deposit', $2, $3::jsonb, $4::jsonb, $5)`,
      [
        actorId,
        dep.id,
        JSON.stringify({ status: dep.status }),
        JSON.stringify({ status: "approved", locked_rate: lockedRate, grams_credited: gramsStr }),
        actorIp ?? null,
      ]
    );

    return approved;
  });
}

// ── Reject ─────────────────────────────────────────────────────────────────────

export async function rejectDeposit(
  depositId: string,
  actorId: string,
  reason: string,
  actorIp?: string
): Promise<DepositRow> {
  return tx(async (client) => {
    const dep = await lockDepositForApproval(client, depositId);
    if (!dep) throw new AppError(404, "NOT_FOUND", "Deposit not found");
    if (dep.status !== "pending") {
      throw new AppError(409, "DEPOSIT_NOT_PENDING", `Deposit is ${dep.status}`);
    }

    const rejected = await rejectDepositRow(client, dep.id, reason, actorId);

    await insertStatusHistory(client, dep.id, dep.status, "rejected", actorId);
    await notifyDepositRejected(client, dep, reason);

    await client.query(
      `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, old_value, new_value, ip)
       VALUES ($1, 'reject_deposit', 'deposit', $2, $3::jsonb, $4::jsonb, $5)`,
      [
        actorId,
        dep.id,
        JSON.stringify({ status: dep.status }),
        JSON.stringify({ status: "rejected", rejection_reason: reason }),
        actorIp ?? null,
      ]
    );

    return rejected;
  });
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
