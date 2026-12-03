/**
 * Integration tests for the INR-wallet withdrawal flow (hits the real DB).
 * Money model: debit-on-request hold; reject/cancel refund via reversal credit.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { pool } from "../db/pool";
import {
  requestWithdrawal,
  cancelWithdrawal,
  approveWithdrawal,
  markWithdrawalPaid,
  rejectWithdrawal,
} from "../services/withdrawals/withdrawalService";

let seq = 0;

async function insertUser(opts: { balance: string; kyc?: boolean }): Promise<string> {
  const n = ++seq;
  const r = await pool.query<{ id: string }>(
    `INSERT INTO users (full_name, email, phone, password_hash, referral_code, role, is_active, kyc_verified_at)
     VALUES ($1, $2, $3, '$argon2id$v=19$m=65536,t=3,p=4$test', $4, 'user', true, $5)
     RETURNING id`,
    [`WD User ${n}`, `wduser_${n}_${Date.now()}@example.test`,
     `96${String(n).padStart(8, "0")}`, `WDREF${n}T${Date.now()}`, opts.kyc ? new Date() : null]
  );
  const id = r.rows[0].id;
  // Seed wallet balance via a real adjustment ledger credit (keeps balance_after
  // honest). amount_inr has a CHECK (> 0), so only write a ledger row when funding.
  await pool.query(
    `INSERT INTO wallet_balances (user_id, balance_inr) VALUES ($1, $2::numeric)
     ON CONFLICT (user_id) DO UPDATE SET balance_inr = $2::numeric`,
    [id, opts.balance]
  );
  if (Number(opts.balance) > 0) {
    await pool.query(
      `INSERT INTO wallet_ledger (user_id, entry_type, direction, amount_inr, balance_after)
       VALUES ($1, 'adjustment', 'credit', $2::numeric, $2::numeric)`,
      [id, opts.balance]
    );
  }
  return id;
}

async function walletBalance(userId: string): Promise<string> {
  const r = await pool.query<{ balance_inr: string }>(
    `SELECT balance_inr FROM wallet_balances WHERE user_id = $1`, [userId]);
  return r.rows[0].balance_inr;
}

const userIds: string[] = [];
async function newUser(opts: { balance: string; kyc?: boolean }): Promise<string> {
  const id = await insertUser(opts);
  userIds.push(id);
  return id;
}

async function cleanup(): Promise<void> {
  if (userIds.length === 0) return;
  await pool.query("ALTER TABLE wallet_ledger DISABLE TRIGGER USER");
  try {
    await pool.query(`DELETE FROM withdrawal_status_history WHERE withdrawal_id IN (SELECT id FROM withdrawals WHERE user_id = ANY($1::uuid[]))`, [userIds]);
    await pool.query(`DELETE FROM audit_logs   WHERE entity_type = 'withdrawal' AND entity_id IN (SELECT id FROM withdrawals WHERE user_id = ANY($1::uuid[]))`, [userIds]);
    await pool.query(`DELETE FROM withdrawals   WHERE user_id = ANY($1::uuid[])`, [userIds]);
    await pool.query(`DELETE FROM wallet_ledger WHERE user_id = ANY($1::uuid[])`, [userIds]);
    await pool.query(`DELETE FROM wallet_balances WHERE user_id = ANY($1::uuid[])`, [userIds]);
    await pool.query(`DELETE FROM notifications WHERE user_id = ANY($1::uuid[])`, [userIds]);
    await pool.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [userIds]);
  } finally {
    await pool.query("ALTER TABLE wallet_ledger ENABLE TRIGGER USER");
  }
  userIds.length = 0;
}

afterEach(cleanup);

describe("requestWithdrawal", () => {
  it("debits the wallet, writes a ledger row + pending withdrawal + history", async () => {
    const u = await newUser({ balance: "10000.00", kyc: true });
    const w = await requestWithdrawal({ userId: u, amountInr: "3000.00" });

    expect(w.status).toBe("pending");
    expect(w.amount_inr).toBe("3000.00");
    expect(await walletBalance(u)).toBe("7000.00");

    const led = await pool.query(
      `SELECT entry_type, direction, amount_inr, balance_after FROM wallet_ledger
       WHERE user_id = $1 AND entry_type = 'withdrawal'`, [u]);
    expect(led.rows[0]).toMatchObject({ direction: "debit", amount_inr: "3000.00", balance_after: "7000.00" });

    const hist = await pool.query(
      `SELECT to_status FROM withdrawal_status_history WHERE withdrawal_id = $1`, [w.id]);
    expect(hist.rows.map((r) => r.to_status)).toContain("pending");
  });

  it("rejects below the minimum with 400 and does not debit", async () => {
    const u = await newUser({ balance: "10000.00" });
    await expect(requestWithdrawal({ userId: u, amountInr: "50.00" }))
      .rejects.toMatchObject({ statusCode: 400, code: "AMOUNT_TOO_LOW" });
    expect(await walletBalance(u)).toBe("10000.00");
  });

  it("rejects when balance is insufficient (400), no debit", async () => {
    const u = await newUser({ balance: "500.00", kyc: true });
    await expect(requestWithdrawal({ userId: u, amountInr: "1000.00" }))
      .rejects.toMatchObject({ statusCode: 400, code: "INSUFFICIENT_BALANCE" });
    expect(await walletBalance(u)).toBe("500.00");
  });

  it("blocks any unverified user from withdrawing (403); verified passes", async () => {
    const unverified = await newUser({ balance: "100000.00", kyc: false });
    await expect(requestWithdrawal({ userId: unverified, amountInr: "60000.00" }))
      .rejects.toMatchObject({ statusCode: 403, code: "KYC_REQUIRED" });
    expect(await walletBalance(unverified)).toBe("100000.00");

    const verified = await newUser({ balance: "100000.00", kyc: true });
    const w = await requestWithdrawal({ userId: verified, amountInr: "60000.00" });
    expect(w.status).toBe("pending");
    expect(await walletBalance(verified)).toBe("40000.00");
  });
});

describe("cancelWithdrawal", () => {
  it("refunds the held amount and sets cancelled", async () => {
    const u = await newUser({ balance: "10000.00", kyc: true });
    const w = await requestWithdrawal({ userId: u, amountInr: "4000.00" });
    expect(await walletBalance(u)).toBe("6000.00");

    const c = await cancelWithdrawal(u, w.id);
    expect(c.status).toBe("cancelled");
    expect(await walletBalance(u)).toBe("10000.00");

    const rev = await pool.query(
      `SELECT direction, amount_inr FROM wallet_ledger WHERE user_id = $1 AND entry_type = 'reversal'`, [u]);
    expect(rev.rows[0]).toMatchObject({ direction: "credit", amount_inr: "4000.00" });
  });

  it("409 on a non-pending withdrawal; 404 on another user's", async () => {
    const u = await newUser({ balance: "10000.00", kyc: true });
    const other = await newUser({ balance: "10000.00", kyc: true });
    const w = await requestWithdrawal({ userId: u, amountInr: "2000.00" });

    await approveWithdrawal(w.id, u); // now approved → not cancellable
    await expect(cancelWithdrawal(u, w.id)).rejects.toMatchObject({ statusCode: 409 });

    const w2 = await requestWithdrawal({ userId: u, amountInr: "1000.00" });
    await expect(cancelWithdrawal(other, w2.id)).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("admin approve → mark paid / reject", () => {
  it("approves then marks paid (no further balance change)", async () => {
    const u = await newUser({ balance: "10000.00", kyc: true });
    const admin = await newUser({ balance: "0.00" });
    const w = await requestWithdrawal({ userId: u, amountInr: "2500.00" });

    const appr = await approveWithdrawal(w.id, admin);
    expect(appr.status).toBe("approved");
    expect(await walletBalance(u)).toBe("7500.00"); // unchanged by approval

    const paid = await markWithdrawalPaid(w.id, admin, "UTR-PAYOUT-123");
    expect(paid.status).toBe("paid");
    expect(paid.payout_ref).toBe("UTR-PAYOUT-123");
    expect(await walletBalance(u)).toBe("7500.00"); // money already left at request
  });

  it("rejects an approved withdrawal with a refund, and cannot reject once paid", async () => {
    const u = await newUser({ balance: "10000.00", kyc: true });
    const admin = await newUser({ balance: "0.00" });
    const w = await requestWithdrawal({ userId: u, amountInr: "2000.00" });
    await approveWithdrawal(w.id, admin);

    const rej = await rejectWithdrawal(w.id, admin, "Bank details invalid");
    expect(rej.status).toBe("rejected");
    expect(await walletBalance(u)).toBe("10000.00"); // refunded

    // A second request that we pay out, then try to reject → 409
    const w2 = await requestWithdrawal({ userId: u, amountInr: "1000.00" });
    await approveWithdrawal(w2.id, admin);
    await markWithdrawalPaid(w2.id, admin, null);
    await expect(rejectWithdrawal(w2.id, admin, "too late"))
      .rejects.toMatchObject({ statusCode: 409 });
  });
});
