/**
 * notificationService — builds member-facing notification text for business
 * events and writes it on the CALLER's transaction client.
 *
 * Every notify* function must be called inside the same tx as the event it
 * describes (and after that flow's idempotency early-return), so:
 *   - a rolled-back approval leaves no orphan notification, and
 *   - a repeated admin click never produces a duplicate.
 *
 * Money/grams are formatted from strings/Decimals only — never Number().
 */
import type { TxClient } from "../../db/tx";
import { insertNotification } from "../../queries/notifications";
import { formatINRDisplay, formatGrams } from "../../lib/money";
import type { Metal, WithdrawalRow } from "../../types";

const METAL_LABEL: Record<Metal, string> = {
  gold: "Gold",
  silver: "Silver",
  usdt: "USDT",
  diamond: "Diamond",
};

/** "1.234500 g Gold", "12.500000 units USDT" or "0.850000 ct Diamond". */
function quantity(metal: Metal, grams: string): string {
  const unit = metal === "usdt" ? "units" : metal === "diamond" ? "ct" : "g";
  return `${formatGrams(grams)} ${unit} ${METAL_LABEL[metal] ?? metal}`;
}

const inr = (amount: string) => `₹${formatINRDisplay(amount)}`;

/** Admin-typed reason without trailing dots/space, so "Reason: x." never reads "x..". */
const clean = (reason: string) => reason.trim().replace(/[.\s]+$/, "");

// ── Deposits ────────────────────────────────────────────────────────────────

export async function notifyDepositApproved(
  client: TxClient,
  dep: { id: string; user_id: string; amount_inr: string }
): Promise<void> {
  await insertNotification(client, {
    userId: dep.user_id,
    type: "deposit_approved",
    title: "Deposit approved",
    body: `Your ${inr(dep.amount_inr)} deposit was approved and added to your wallet. You can now use it to buy or invest.`,
    refType: "deposit",
    refId: dep.id,
  });
}

/** Sent to the buyer when a wallet purchase completes. */
export async function notifyPurchaseCompleted(
  client: TxClient,
  p: { id: string; user_id: string; metal: Metal; amount_inr: string; units: string; lockInDays: number }
): Promise<void> {
  const lock = p.lockInDays > 0 ? ` It can be sold back after ${p.lockInDays} days.` : "";
  await insertNotification(client, {
    userId: p.user_id,
    type: "purchase_completed",
    title: "Purchase completed",
    body: `You bought ${quantity(p.metal, p.units)} for ${inr(p.amount_inr)} from your wallet.${lock}`,
    refType: "deposit",
    refId: p.id,
  });
}

export async function notifyDepositRejected(
  client: TxClient,
  dep: { id: string; user_id: string; amount_inr: string },
  reason: string
): Promise<void> {
  await insertNotification(client, {
    userId: dep.user_id,
    type: "deposit_rejected",
    title: "Deposit rejected",
    body: `Your ${inr(dep.amount_inr)} deposit was rejected. Reason: ${clean(reason)}.`,
    refType: "deposit",
    refId: dep.id,
  });
}

// ── Referral commissions ────────────────────────────────────────────────────

/**
 * Sent to an upline earner. Deliberately does NOT name the depositor —
 * the referral area masks downline identities; the level is enough context.
 */
export async function notifyCommissionEarned(
  client: TxClient,
  input: {
    earnerId: string;
    depositId: string;
    level: number;
    payoutForm: "inr_wallet" | "metal_grams";
    amount: string; // INR (2dp) or grams (6dp) string, already floored
    metal: Metal;
  }
): Promise<void> {
  const what =
    input.payoutForm === "inr_wallet"
      ? `${inr(input.amount)} has been credited to your wallet`
      : `${quantity(input.metal, input.amount)} has been added to your holdings`;
  await insertNotification(client, {
    userId: input.earnerId,
    type: "commission_earned",
    title: "Referral commission earned",
    body: `You earned a commission from a level ${input.level} referral purchase. ${what}.`,
    refType: "deposit",
    refId: input.depositId,
  });
}

// ── Withdrawals ─────────────────────────────────────────────────────────────

function withdrawalLabel(w: WithdrawalRow): string {
  if (w.kind === "sell_back" && w.metal) {
    return `sell-back of ${quantity(w.metal, w.grams ?? "0")}`;
  }
  return `withdrawal of ${inr(w.amount_inr ?? "0")}`;
}

export async function notifyWithdrawalApproved(client: TxClient, w: WithdrawalRow): Promise<void> {
  await insertNotification(client, {
    userId: w.user_id,
    type: "withdrawal_approved",
    title: "Withdrawal approved",
    body: `Your ${withdrawalLabel(w)} was approved and is being processed for payment.`,
    refType: "withdrawal",
    refId: w.id,
  });
}

export async function notifyWithdrawalPaid(
  client: TxClient,
  w: WithdrawalRow,
  payoutRef: string | null
): Promise<void> {
  const ref = payoutRef ? ` Payment reference: ${payoutRef}.` : "";
  await insertNotification(client, {
    userId: w.user_id,
    type: "withdrawal_paid",
    title: "Withdrawal paid",
    body: `Your ${withdrawalLabel(w)} has been paid.${ref}`,
    refType: "withdrawal",
    refId: w.id,
  });
}

export async function notifyWithdrawalRejected(
  client: TxClient,
  w: WithdrawalRow,
  reason: string
): Promise<void> {
  const refund =
    w.kind === "sell_back" && w.metal
      ? `${quantity(w.metal, w.grams ?? "0")} has been returned to your holdings`
      : `${inr(w.amount_inr ?? "0")} has been returned to your wallet`;
  await insertNotification(client, {
    userId: w.user_id,
    type: "withdrawal_rejected",
    title: "Withdrawal rejected",
    body: `Your ${withdrawalLabel(w)} was rejected. Reason: ${clean(reason)}. ${refund}.`,
    refType: "withdrawal",
    refId: w.id,
  });
}

// ── KYC ─────────────────────────────────────────────────────────────────────

export async function notifyKycReviewed(
  client: TxClient,
  doc: { id: string; user_id: string },
  decision: "approved" | "rejected",
  reason: string | null
): Promise<void> {
  if (decision === "approved") {
    await insertNotification(client, {
      userId: doc.user_id,
      type: "kyc_approved",
      title: "KYC verified",
      body: "Your identity documents were verified. You can now request withdrawals.",
      refType: "kyc_document",
      refId: doc.id,
    });
    return;
  }
  await insertNotification(client, {
    userId: doc.user_id,
    type: "kyc_rejected",
    title: "KYC document rejected",
    body: reason
      ? `Your KYC document was rejected. Reason: ${clean(reason)}. Please upload a new document from your profile.`
      : "Your KYC document was rejected. Please upload a new document from your profile.",
    refType: "kyc_document",
    refId: doc.id,
  });
}
