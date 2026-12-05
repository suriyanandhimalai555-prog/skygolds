/**
 * Integration tests for member notifications (hits the real DB, price mocked).
 * Notifications are written inside the business transaction, so they must
 * appear exactly once per event and never on an idempotent replay.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { pool } from "../db/pool";
import { approveDeposit, rejectDeposit } from "../services/deposits/approvalService";
import { createPurchase } from "../services/purchases/purchaseService";
import { requestWithdrawal, rejectWithdrawal } from "../services/withdrawals/withdrawalService";
import {
  listNotifications,
  countNotifications,
  markNotificationRead,
  markAllNotificationsRead,
} from "../queries/notifications";
import type { NotificationRow, PriceBroadcast } from "../types";

vi.mock("../services/prices/priceService", () => ({ getLatestPrices: vi.fn() }));
import { getLatestPrices } from "../services/prices/priceService";

function freshPrices(): PriceBroadcast {
  const ts = new Date().toISOString();
  const snap = (metal: "gold" | "silver", buy: string, sell: string, raw: string) => ({
    metal, buy_price: buy, sell_price: sell, inr_per_gram_raw: raw,
    fetched_at: ts, source: "fake", is_stale: false,
  });
  return {
    gold: snap("gold", "6000.0000", "5880.0000", "5882.3529"),
    silver: snap("silver", "75.0000", "73.5000", "73.5294"),
    usdt: null, diamond: null, broadcast_at: ts,
  };
}

let seq = 0;
const userIds: string[] = [];

async function newUser(parentId: string | null = null, kyc = false): Promise<string> {
  const n = ++seq;
  const r = await pool.query<{ id: string }>(
    `INSERT INTO users (full_name, email, phone, password_hash, referral_code, role, is_active, parent_id, kyc_verified_at)
     VALUES ($1, $2, $3, '$argon2id$v=19$m=65536,t=3,p=4$test', $4, 'user', true, $5, $6)
     RETURNING id`,
    [`Notif User ${n}`, `notifuser_${n}_${Date.now()}@example.test`,
     `95${String(n).padStart(8, "0")}`, `NOTIFREF${n}T${Date.now()}`, parentId, kyc ? new Date() : null]
  );
  userIds.push(r.rows[0].id);
  return r.rows[0].id;
}

async function pendingDeposit(userId: string): Promise<string> {
  const r = await pool.query<{ id: string }>(
    `INSERT INTO deposits (user_id, kind, amount_inr, status, utr)
     VALUES ($1, 'topup', 10000.00, 'pending', $2) RETURNING id`,
    [userId, `UTR_NOTIF_${++seq}_${Date.now()}`]
  );
  return r.rows[0].id;
}

/** Put spendable INR in a member's wallet (balance row + matching ledger credit). */
async function fundWallet(userId: string, amountInr: string): Promise<void> {
  await pool.query(`INSERT INTO wallet_balances (user_id, balance_inr) VALUES ($1, $2::numeric)`, [userId, amountInr]);
  await pool.query(
    `INSERT INTO wallet_ledger (user_id, entry_type, direction, amount_inr, balance_after)
     VALUES ($1, 'adjustment', 'credit', $2::numeric, $2::numeric)`, [userId, amountInr]);
}

async function all(userId: string): Promise<NotificationRow[]> {
  return listNotifications(userId, 100, 0, false);
}

afterEach(async () => {
  await pool.query("ALTER TABLE wallet_ledger DISABLE TRIGGER USER");
  await pool.query("ALTER TABLE metal_ledger  DISABLE TRIGGER USER");
  try {
    // Deposits are removed by owner so purchase rows created by a test go too.
    const deps = `(SELECT id FROM deposits WHERE user_id = ANY($1::uuid[]))`;
    await pool.query(`DELETE FROM commissions            WHERE deposit_id IN ${deps}`, [userIds]);
    await pool.query(`DELETE FROM deposit_status_history WHERE deposit_id IN ${deps}`, [userIds]);
    await pool.query(`DELETE FROM audit_logs             WHERE entity_id  IN ${deps}`, [userIds]);
    await pool.query(`DELETE FROM deposits               WHERE user_id = ANY($1::uuid[])`, [userIds]);
    await pool.query(`DELETE FROM withdrawal_status_history WHERE withdrawal_id IN (SELECT id FROM withdrawals WHERE user_id = ANY($1::uuid[]))`, [userIds]);
    await pool.query(`DELETE FROM audit_logs   WHERE entity_type = 'withdrawal' AND entity_id IN (SELECT id FROM withdrawals WHERE user_id = ANY($1::uuid[]))`, [userIds]);
    await pool.query(`DELETE FROM withdrawals     WHERE user_id = ANY($1::uuid[])`, [userIds]);
    await pool.query(`DELETE FROM wallet_ledger   WHERE user_id = ANY($1::uuid[])`, [userIds]);
    await pool.query(`DELETE FROM metal_ledger    WHERE user_id = ANY($1::uuid[])`, [userIds]);
    await pool.query(`DELETE FROM holdings        WHERE user_id = ANY($1::uuid[])`, [userIds]);
    await pool.query(`DELETE FROM wallet_balances WHERE user_id = ANY($1::uuid[])`, [userIds]);
    await pool.query(`DELETE FROM notifications   WHERE user_id = ANY($1::uuid[])`, [userIds]);
    await pool.query(`DELETE FROM users           WHERE id      = ANY($1::uuid[])`, [userIds]);
  } finally {
    await pool.query("ALTER TABLE wallet_ledger ENABLE TRIGGER USER");
    await pool.query("ALTER TABLE metal_ledger  ENABLE TRIGGER USER");
  }
  userIds.length = 0;
});

beforeEach(() => {
  vi.mocked(getLatestPrices).mockReturnValue(freshPrices());
});

describe("deposit notifications", () => {
  it("approval notifies the depositor exactly once, says the wallet was credited, and pays no upline", async () => {
    const sponsor = await newUser();
    const depositor = await newUser(sponsor);
    const depId = await pendingDeposit(depositor);

    await approveDeposit(depId, sponsor);
    await approveDeposit(depId, sponsor); // idempotent replay — must not duplicate

    const mine = await all(depositor);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ type: "deposit_approved", ref_type: "deposit", ref_id: depId, read_at: null });
    // Indian grouping on the INR amount; a top-up credits the wallet, not metal
    expect(mine[0].body).toBe(
      "Your ₹10,000 deposit was approved and added to your wallet. You can now use it to buy or invest."
    );
    expect(mine[0].body).not.toContain("Gold");

    // A wallet top-up earns the upline nothing, so it notifies them of nothing.
    expect(await all(sponsor)).toHaveLength(0);
  });

  it("rejection notifies the depositor with the reason", async () => {
    const u = await newUser();
    const depId = await pendingDeposit(u);
    await rejectDeposit(depId, u, "UTR not found in bank statement.");
    const [n] = await all(u);
    expect(n.type).toBe("deposit_rejected");
    expect(n.body).toBe("Your ₹10,000 deposit was rejected. Reason: UTR not found in bank statement.");
  });
});

describe("purchase notifications", () => {
  it("a purchase notifies the buyer and every paid upline, exactly once", async () => {
    const sponsor = await newUser();
    const buyer = await newUser(sponsor);
    await fundWallet(buyer, "10000.00");

    const purchase = await createPurchase({
      userId: buyer, product: "investment", metal: "gold", amountInr: "10000.00",
    });

    const mine = await all(buyer);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({
      type: "purchase_completed", ref_type: "deposit", ref_id: purchase.id, read_at: null,
    });
    // floor6(10000 / 6000) = 1.666666; Indian grouping on the INR amount
    expect(mine[0].body).toContain("₹10,000");
    expect(mine[0].body).toContain("1.666666 g Gold");

    const paid = await pool.query(`SELECT 1 FROM commissions WHERE deposit_id = $1 AND earner_id = $2`, [purchase.id, sponsor]);
    const sponsorNotifs = (await all(sponsor)).filter((n) => n.type === "commission_earned");
    expect(sponsorNotifs).toHaveLength(paid.rowCount ?? 0);
    expect(paid.rowCount).toBe(1);
    expect(sponsorNotifs[0]).toMatchObject({ ref_type: "deposit", ref_id: purchase.id });
    // Upline never sees the buyer's identity
    expect(sponsorNotifs[0].body).not.toContain("Notif User");
    expect(sponsorNotifs[0].body).toContain("level 1");
    // 5% of ₹10,000
    expect(sponsorNotifs[0].body).toContain("₹500 has been credited to your wallet");
  });

  it("a failed purchase (stale price) rolls back and writes no notification", async () => {
    const sponsor = await newUser();
    const u = await newUser(sponsor);
    await fundWallet(u, "10000.00");
    const stale = freshPrices();
    stale.gold!.is_stale = true;
    vi.mocked(getLatestPrices).mockReturnValue(stale);
    await expect(
      createPurchase({ userId: u, product: "investment", metal: "gold", amountInr: "10000.00" })
    ).rejects.toMatchObject({ code: "PRICE_STALE" });
    expect(await all(u)).toHaveLength(0);
    expect(await all(sponsor)).toHaveLength(0);
  });

  it("a failed purchase (empty wallet) rolls back and writes no notification", async () => {
    const sponsor = await newUser();
    const u = await newUser(sponsor);
    await expect(
      createPurchase({ userId: u, product: "investment", metal: "gold", amountInr: "10000.00" })
    ).rejects.toMatchObject({ code: "INSUFFICIENT_WALLET_BALANCE" });
    expect(await all(u)).toHaveLength(0);
    expect(await all(sponsor)).toHaveLength(0);
  });
});

describe("withdrawal notifications", () => {
  it("rejection says the INR was returned to the wallet", async () => {
    const u = await newUser(null, true);
    await pool.query(`INSERT INTO wallet_balances (user_id, balance_inr) VALUES ($1, 5000.00)`, [u]);
    await pool.query(
      `INSERT INTO wallet_ledger (user_id, entry_type, direction, amount_inr, balance_after)
       VALUES ($1, 'adjustment', 'credit', 5000.00, 5000.00)`, [u]);
    const w = await requestWithdrawal({ userId: u, amountInr: "2500.00" });
    await rejectWithdrawal(w.id, u, "Bank details mismatch");
    const [n] = await all(u);
    expect(n).toMatchObject({ type: "withdrawal_rejected", ref_type: "withdrawal", ref_id: w.id });
    expect(n.body).toContain("₹2,500 has been returned to your wallet");
  });
});

describe("read state", () => {
  it("tracks unread count, scopes mark-read to the owner, and marks all read", async () => {
    const a = await newUser();
    const b = await newUser();
    for (let i = 0; i < 3; i++) {
      await pool.query(
        `INSERT INTO notifications (user_id, type, title) VALUES ($1, 'kyc_approved', 'x')`, [a]);
    }
    expect(await countNotifications(a, true)).toBe(3);

    const [first] = await all(a);
    expect(await markNotificationRead(b, first.id)).toBeNull(); // someone else's → not found
    expect(await countNotifications(a, true)).toBe(3);

    const read = await markNotificationRead(a, first.id);
    expect(read?.read_at).not.toBeNull();
    const again = await markNotificationRead(a, first.id); // idempotent, keeps first read time
    expect(again?.read_at).toEqual(read?.read_at);
    expect(await countNotifications(a, true)).toBe(2);
    expect(await listNotifications(a, 100, 0, true)).toHaveLength(2);

    expect(await markAllNotificationsRead(a)).toBe(2);
    expect(await countNotifications(a, true)).toBe(0);
    expect(await countNotifications(a, false)).toBe(3);
  });
});
