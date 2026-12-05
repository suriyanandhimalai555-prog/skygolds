/**
 * Deposit approval (and rejection) service.
 *
 * A deposit is a wallet top-up: the member sends money, submits the UTR and a
 * proof screenshot, and an admin approves it. Approval credits the member's
 * INR wallet — it does not buy any metal and pays no commission. Buying
 * happens later, from wallet money, in purchaseService.
 *
 * approveDeposit() runs entirely inside a single PostgreSQL transaction:
 *   1. FOR UPDATE lock on the deposit row (prevent double-approve)
 *   2. Idempotency guard: if already approved, return the existing row
 *   3. FOR UPDATE lock on the member's wallet_balances row
 *   4. INSERT wallet_ledger ('deposit' credit) + UPDATE wallet_balances
 *   5. UPDATE deposit, INSERT status_history, notification, audit_log
 */

import { tx } from "../../db/tx";
import { AppError } from "../../middleware/errorHandler";
import {
  notifyDepositApproved,
  notifyDepositRejected,
} from "../notifications/notificationService";
import {
  lockDepositForApproval,
  approveDepositRow,
  rejectDepositRow,
} from "../../queries/adminDeposits";
import { insertStatusHistory } from "../../queries/deposits";
import {
  ensureAndLockWalletBalance,
  insertWalletLedger,
  updateWalletBalance,
} from "../../queries/ledger";
import { toDecimal, formatINR } from "../../lib/money";
import type { DepositRow } from "../../types";

// ── Approve ────────────────────────────────────────────────────────────────────

export async function approveDeposit(
  depositId: string,
  actorId: string,
  actorIp?: string
): Promise<DepositRow> {
  return tx(async (client) => {
    // ── 1. Lock deposit row ───────────────────────────────────────────────────
    const dep = await lockDepositForApproval(client, depositId);
    if (!dep || dep.kind !== "topup") throw new AppError(404, "NOT_FOUND", "Deposit not found");

    // ── 2. Idempotency ────────────────────────────────────────────────────────
    if (dep.status === "approved") return dep;
    if (dep.status !== "pending") {
      throw new AppError(409, "DEPOSIT_NOT_PENDING", `Deposit is ${dep.status}`);
    }

    // ── 3. Lock the wallet row, then credit it ────────────────────────────────
    const wallet = await ensureAndLockWalletBalance(client, dep.user_id);
    const amount = toDecimal(dep.amount_inr);
    const amountStr = formatINR(amount);

    await insertWalletLedger(client, {
      userId: dep.user_id,
      entryType: "deposit",
      direction: "credit",
      amountInr: amountStr,
      balanceAfter: formatINR(toDecimal(wallet.balance_inr).plus(amount)),
      refType: "deposit",
      refId: dep.id,
    });
    await updateWalletBalance(client, dep.user_id, amountStr);

    // ── 4. Finalise deposit ───────────────────────────────────────────────────
    const approved = await approveDepositRow(client, dep.id, actorId);

    await insertStatusHistory(client, dep.id, dep.status, "approved", actorId);
    await notifyDepositApproved(client, dep);

    await client.query(
      `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, old_value, new_value, ip)
       VALUES ($1, 'approve_deposit', 'deposit', $2, $3::jsonb, $4::jsonb, $5)`,
      [
        actorId,
        dep.id,
        JSON.stringify({ status: dep.status }),
        JSON.stringify({ status: "approved", wallet_credit_inr: amountStr }),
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
    if (!dep || dep.kind !== "topup") throw new AppError(404, "NOT_FOUND", "Deposit not found");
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
