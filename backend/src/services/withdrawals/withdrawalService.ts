/**
 * Withdrawal service (INR wallet). Money model = debit-on-request (hold):
 * requesting immediately debits wallet_balances + writes a wallet_ledger
 * 'withdrawal' debit, so a balance can never be over-committed. approved/paid
 * are status-only transitions (the external bank transfer). Reject/cancel write
 * a 'reversal' credit to refund.
 *
 * Every state change runs in a tx with FOR UPDATE locks; the status assertions
 * under those locks prevent double-spend and double-refund.
 */
import { tx } from "../../db/tx";
import { AppError } from "../../middleware/errorHandler";
import { Decimal, toDecimal, formatINR, formatGrams, formatINRDisplay } from "../../lib/money";
import { getSettingNumber, getSettingDecimal, getSettingString } from "../../queries/settings";
import { findUserById, getUserWalletBalance, getUserHoldings } from "../../queries/users";
import {
  ensureAndLockWalletBalance,
  updateWalletBalance,
  insertWalletLedger,
  ensureAndLockHolding,
  insertMetalLedger,
  updateHolding,
} from "../../queries/ledger";
import {
  createWithdrawal,
  createSellBackWithdrawal,
  lockWithdrawal,
  insertWithdrawalStatusHistory,
  setWithdrawalApproved,
  setWithdrawalPaid,
  setWithdrawalRejected,
  setWithdrawalCancelled,
} from "../../queries/withdrawals";
import { getLockedUnits, getLockedUnitsByMetal } from "../../queries/deposits";
import { getLatestPrices } from "../prices/priceService";
import {
  notifyWithdrawalApproved,
  notifyWithdrawalPaid,
  notifyWithdrawalRejected,
} from "../notifications/notificationService";
import type { HoldingRow, Metal, WithdrawalRow } from "../../types";

const MIN_FALLBACK = "100";

async function auditLog(
  client: Parameters<typeof insertWithdrawalStatusHistory>[0],
  actorId: string,
  action: string,
  withdrawalId: string,
  oldValue: unknown,
  newValue: unknown,
  ip: string | undefined
): Promise<void> {
  await client.query(
    `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, old_value, new_value, ip)
     VALUES ($1, $2, 'withdrawal', $3, $4::jsonb, $5::jsonb, $6)`,
    [actorId, action, withdrawalId, JSON.stringify(oldValue), JSON.stringify(newValue), ip ?? null]
  );
}

// ── Config ────────────────────────────────────────────────────────────────────

export interface SellPriceInfo {
  sell_price: string;
  is_stale: boolean;
  /** Units still inside their lock-in window — these cannot be sold yet. */
  locked_units: string;
  /** When the earliest locked purchase becomes sellable. */
  next_unlock_at: string | null;
  /** Max INR a member can sell of this asset now = floor2(unlocked units * sell_rate). */
  max_sellable_inr: string;
}

export interface WithdrawalConfig {
  min_amount_inr: string;
  processing_notes: string;
  wallet_balance_inr: string;
  kyc_verified: boolean;
  holdings: Pick<HoldingRow, "metal" | "grams">[];
  sell_prices: {
    gold:     SellPriceInfo | null;
    silver:   SellPriceInfo | null;
    usdt:     SellPriceInfo | null;
    diamond:  SellPriceInfo | null;
  };
}

export async function getWithdrawalConfig(userId: string): Promise<WithdrawalConfig> {
  const [min, notes, balance, user, holdings, locked] = await Promise.all([
    getSettingDecimal("withdrawal.min_amount_inr", MIN_FALLBACK),
    getSettingString("withdrawal.processing_notes", ""),
    getUserWalletBalance(userId),
    findUserById(userId),
    getUserHoldings(userId),
    getLockedUnitsByMetal(userId),
  ]);

  const prices = getLatestPrices();
  const sellInfo = (metal: Metal): SellPriceInfo | null => {
    const snap = prices[metal];
    // A zero sell price means sell-back is not offered (e.g. diamond before the
    // admin sets a sell price).
    if (!snap || toDecimal(snap.sell_price).lte(0)) return null;
    const held = toDecimal(holdings.find((h) => h.metal === metal)?.grams ?? "0");
    const lock = locked.find((l) => l.metal === metal);
    const lockedUnits = Decimal.min(toDecimal(lock?.locked ?? "0"), held);
    const maxSellable = held
      .minus(lockedUnits)
      .times(snap.sell_price)
      .toDecimalPlaces(2, Decimal.ROUND_DOWN);
    return {
      sell_price: snap.sell_price,
      is_stale: snap.is_stale,
      locked_units: formatGrams(lockedUnits),
      next_unlock_at: lockedUnits.gt(0) ? lock?.next_unlock_at ?? null : null,
      max_sellable_inr: maxSellable.toFixed(2),
    };
  };

  return {
    min_amount_inr: min.toFixed(),
    processing_notes: notes,
    wallet_balance_inr: balance ?? "0.00",
    kyc_verified: !!user?.kyc_verified_at,
    holdings: holdings.map((h) => ({ metal: h.metal, grams: h.grams })),
    sell_prices: {
      gold:     sellInfo("gold"),
      silver:   sellInfo("silver"),
      usdt:     sellInfo("usdt"),
      diamond:  sellInfo("diamond"),
    },
  };
}

// ── Request (hold-debit) ────────────────────────────────────────────────────────

export async function requestWithdrawal(input: {
  userId: string;
  amountInr: string;
}): Promise<WithdrawalRow> {
  const amount = toDecimal(input.amountInr);
  const min = await getSettingDecimal("withdrawal.min_amount_inr", MIN_FALLBACK);
  if (amount.lessThan(min)) {
    throw new AppError(
      400,
      "AMOUNT_TOO_LOW",
      `Minimum withdrawal is ₹${formatINRDisplay(min)}`
    );
  }

  // Hard KYC gate — all withdrawals require verified KYC, regardless of amount.
  // Buying/deposits are not gated (checked pre-tx so no lock is needed).
  const user = await findUserById(input.userId);
  if (!user?.kyc_verified_at) {
    throw new AppError(403, "KYC_REQUIRED", "Complete KYC verification to withdraw.");
  }

  return tx(async (client) => {
    // Per-user lock: serializes this user's concurrent requests so the
    // balance check below reads a consistent, committed view.
    const bal = await ensureAndLockWalletBalance(client, input.userId);
    const balance = toDecimal(bal.balance_inr);

    if (balance.lessThan(amount)) {
      throw new AppError(400, "INSUFFICIENT_BALANCE", "Your wallet balance is insufficient.");
    }

    const amountStr = amount.toFixed(2);
    const withdrawal = await createWithdrawal(client, { userId: input.userId, amountInr: amountStr });

    await insertWalletLedger(client, {
      userId: input.userId,
      entryType: "withdrawal",
      direction: "debit",
      amountInr: amountStr,
      balanceAfter: formatINR(balance.minus(amount)),
      refType: "withdrawal",
      refId: withdrawal.id,
    });
    await updateWalletBalance(client, input.userId, amount.negated().toFixed(2));

    await insertWithdrawalStatusHistory(client, withdrawal.id, null, "pending", input.userId);
    await auditLog(client, input.userId, "request_withdrawal", withdrawal.id,
      {}, { status: "pending", amount_inr: amountStr }, undefined);

    return withdrawal;
  });
}

// ── Request sell-back (hold metal at the live price) ─────────────────────────────

export async function requestSellBack(input: {
  userId: string;
  metal: Metal;
  amountInr: string;
}): Promise<WithdrawalRow> {
  const amount = toDecimal(input.amountInr);
  const min = await getSettingDecimal("withdrawal.min_amount_inr", MIN_FALLBACK);
  if (amount.lessThan(min)) {
    throw new AppError(400, "AMOUNT_TOO_LOW", `Minimum withdrawal is ₹${formatINRDisplay(min)}`);
  }

  // Lock the rate at request time ("the price at that time"). Browser never sends it.
  const staleThresholdMinutes = await getSettingNumber("price.stale_threshold_minutes", 5);
  const snap = getLatestPrices()[input.metal];
  if (!snap) {
    throw new AppError(503, "PRICE_UNAVAILABLE", `No price available for ${input.metal}`);
  }
  if (snap.is_stale) {
    throw new AppError(
      503,
      "PRICE_STALE",
      `${input.metal} price is stale (older than ${staleThresholdMinutes} min). Try again shortly.`
    );
  }
  const sellRate = toDecimal(snap.sell_price);
  if (sellRate.lte(0)) {
    throw new AppError(503, "PRICE_UNAVAILABLE", `${input.metal} cannot be sold back right now`);
  }

  // Take at least enough metal to cover the payout — never over-pay the member.
  const grams = amount.dividedBy(sellRate).toDecimalPlaces(6, Decimal.ROUND_UP);
  if (grams.lessThanOrEqualTo(0)) {
    throw new AppError(400, "AMOUNT_TOO_LOW", "Amount is too small to sell any metal");
  }

  // Hard KYC gate — all sell-back withdrawals require verified KYC.
  const user = await findUserById(input.userId);
  if (!user?.kyc_verified_at) {
    throw new AppError(403, "KYC_REQUIRED", "Complete KYC verification to withdraw.");
  }

  return tx(async (client) => {
    // Lock order: wallet_balances THEN holdings (same everywhere → deadlock-safe).
    // Sell-back doesn't touch the wallet, but this lock serializes concurrent
    // requests from the same user across both withdrawal kinds.
    await ensureAndLockWalletBalance(client, input.userId);
    const holding = await ensureAndLockHolding(client, input.userId, input.metal);
    const held = toDecimal(holding.grams);

    // Lock-in: units bought within the lock-in window cannot be sold yet. Read
    // under the holding lock, so a concurrent purchase or sale cannot shift it.
    const lockedUnits = Decimal.min(
      toDecimal(await getLockedUnits(client, input.userId, input.metal)),
      held
    );
    const sellable = held.minus(lockedUnits);

    if (grams.greaterThan(sellable)) {
      const maxSellable = sellable.times(sellRate).toDecimalPlaces(2, Decimal.ROUND_DOWN);
      if (lockedUnits.gt(0)) {
        throw new AppError(
          400,
          "HOLDINGS_LOCKED",
          `Part of your ${input.metal} is still in its lock-in period. ` +
            `You can sell up to ₹${maxSellable.toFixed(2)} right now.`
        );
      }
      throw new AppError(
        400,
        "INSUFFICIENT_HOLDINGS",
        `You can sell up to ₹${maxSellable.toFixed(2)} of ${input.metal} right now.`
      );
    }

    const gramsStr = formatGrams(grams);
    const amountStr = amount.toFixed(2);

    const withdrawal = await createSellBackWithdrawal(client, {
      userId: input.userId,
      metal: input.metal,
      grams: gramsStr,
      sellRate: sellRate.toFixed(4),
      amountInr: amountStr,
    });

    await insertMetalLedger(client, {
      userId: input.userId,
      metal: input.metal,
      entryType: "sell_back",
      direction: "debit",
      grams: gramsStr,
      balanceAfter: formatGrams(held.minus(grams)),
      refType: "withdrawal",
      refId: withdrawal.id,
    });
    await updateHolding(client, input.userId, input.metal, grams.negated().toFixed(6), "0");

    await insertWithdrawalStatusHistory(client, withdrawal.id, null, "pending", input.userId);
    await auditLog(client, input.userId, "request_sell_back", withdrawal.id, {},
      { status: "pending", metal: input.metal, grams: gramsStr, sell_rate: sellRate.toFixed(4), amount_inr: amountStr },
      undefined);

    return withdrawal;
  });
}

// ── Cancel (member) ─────────────────────────────────────────────────────────────

export async function cancelWithdrawal(userId: string, withdrawalId: string): Promise<WithdrawalRow> {
  return tx(async (client) => {
    const w = await lockWithdrawal(client, withdrawalId);
    if (!w || w.user_id !== userId) throw new AppError(404, "NOT_FOUND", "Withdrawal not found");
    if (w.status === "cancelled") return w; // idempotent
    if (w.status !== "pending") {
      throw new AppError(409, "WITHDRAWAL_NOT_PENDING", `Withdrawal is ${w.status}`);
    }
    const updated = await refundAndSet(client, w, () => setWithdrawalCancelled(client, w.id));
    await insertWithdrawalStatusHistory(client, w.id, "pending", "cancelled", userId);
    await auditLog(client, userId, "cancel_withdrawal", w.id,
      { status: "pending" }, { status: "cancelled" }, undefined);
    return updated;
  });
}

// ── Admin: approve → mark paid → (or) reject ─────────────────────────────────────

export async function approveWithdrawal(id: string, actorId: string, ip?: string): Promise<WithdrawalRow> {
  return tx(async (client) => {
    const w = await lockWithdrawal(client, id);
    if (!w) throw new AppError(404, "NOT_FOUND", "Withdrawal not found");
    if (w.status !== "pending") throw new AppError(409, "WITHDRAWAL_NOT_PENDING", `Withdrawal is ${w.status}`);

    const updated = await setWithdrawalApproved(client, id, actorId);
    if (!updated) throw new Error("approveWithdrawal: no row returned");
    await insertWithdrawalStatusHistory(client, id, "pending", "approved", actorId);
    await notifyWithdrawalApproved(client, updated);
    await auditLog(client, actorId, "approve_withdrawal", id, { status: "pending" }, { status: "approved" }, ip);
    return updated;
  });
}

export async function markWithdrawalPaid(
  id: string,
  actorId: string,
  payoutRef: string | null,
  ip?: string
): Promise<WithdrawalRow> {
  return tx(async (client) => {
    const w = await lockWithdrawal(client, id);
    if (!w) throw new AppError(404, "NOT_FOUND", "Withdrawal not found");
    if (w.status !== "approved") throw new AppError(409, "WITHDRAWAL_NOT_APPROVED", `Withdrawal is ${w.status}`);

    const updated = await setWithdrawalPaid(client, id, payoutRef);
    if (!updated) throw new Error("markWithdrawalPaid: no row returned");
    await insertWithdrawalStatusHistory(client, id, "approved", "paid", actorId);
    await notifyWithdrawalPaid(client, updated, payoutRef);
    await auditLog(client, actorId, "mark_withdrawal_paid", id,
      { status: "approved" }, { status: "paid", payout_ref: payoutRef }, ip);
    return updated;
  });
}

export async function rejectWithdrawal(
  id: string,
  actorId: string,
  reason: string,
  ip?: string
): Promise<WithdrawalRow> {
  return tx(async (client) => {
    const w = await lockWithdrawal(client, id);
    if (!w) throw new AppError(404, "NOT_FOUND", "Withdrawal not found");
    if (w.status !== "pending" && w.status !== "approved") {
      throw new AppError(409, "WITHDRAWAL_NOT_REJECTABLE", `Withdrawal is ${w.status}`);
    }
    const prev = w.status;
    const updated = await refundAndSet(client, w, () => setWithdrawalRejected(client, w.id, actorId, reason));
    await insertWithdrawalStatusHistory(client, w.id, prev, "rejected", actorId, reason);
    await notifyWithdrawalRejected(client, updated, reason);
    await auditLog(client, actorId, "reject_withdrawal", w.id,
      { status: prev }, { status: "rejected", rejection_reason: reason }, ip);
    return updated;
  });
}

// ── Shared refund helper ─────────────────────────────────────────────────────────

/**
 * Refund the held amount then apply the terminal status update. Kind-aware:
 *   inr_wallet → credit INR back to the wallet (reversal).
 *   sell_back  → credit the sold grams back to holdings (reversal).
 * Caller has already locked the withdrawal and asserted a refundable status, so
 * this cannot double-refund.
 */
async function refundAndSet(
  client: Parameters<typeof lockWithdrawal>[0],
  w: WithdrawalRow,
  setStatus: () => Promise<WithdrawalRow | null>
): Promise<WithdrawalRow> {
  if (w.kind === "sell_back") {
    const grams = toDecimal(w.grams ?? "0");
    const metal = w.metal as Metal;
    const holding = await ensureAndLockHolding(client, w.user_id, metal);
    const held = toDecimal(holding.grams);
    await insertMetalLedger(client, {
      userId: w.user_id,
      metal,
      entryType: "reversal",
      direction: "credit",
      grams: formatGrams(grams),
      balanceAfter: formatGrams(held.plus(grams)),
      refType: "withdrawal",
      refId: w.id,
    });
    await updateHolding(client, w.user_id, metal, grams.toFixed(6), "0");
  } else {
    const amount = toDecimal(w.amount_inr ?? "0");
    const bal = await ensureAndLockWalletBalance(client, w.user_id);
    const balance = toDecimal(bal.balance_inr);
    await insertWalletLedger(client, {
      userId: w.user_id,
      entryType: "reversal",
      direction: "credit",
      amountInr: amount.toFixed(2),
      balanceAfter: formatINR(balance.plus(amount)),
      refType: "withdrawal",
      refId: w.id,
    });
    await updateWalletBalance(client, w.user_id, amount.toFixed(2));
  }

  const updated = await setStatus();
  if (!updated) throw new Error("refundAndSet: status update returned no row");
  return updated;
}
