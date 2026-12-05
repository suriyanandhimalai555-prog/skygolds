/**
 * Integration tests for the wallet-first money flow:
 *
 *   deposit (kind = 'topup')  → admin approval credits the INR wallet only
 *   purchase (kind = 'purchase') → wallet debited, metal credited, commissions paid
 *
 * Before migration 010 a single approveDeposit() call did both. Each test below
 * keeps its original intent, moved to whichever half of the flow now owns it.
 *
 * These tests hit the real Postgres database (DATABASE_URL).
 * Run them with:
 *   cd backend && npm test
 * A migrated DB is required (npm run migrate:up first).
 *
 * The price service is mocked so we don't need a running price poller.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { pool } from "../db/pool";
import { approveDeposit, rejectDeposit } from "../services/deposits/approvalService";
import { createPurchase } from "../services/purchases/purchaseService";
import type { PriceBroadcast } from "../types";

// ── Mock price service ─────────────────────────────────────────────────────────
// Hoisted by vitest before imports; purchaseService receives the mock when
// it imports getLatestPrices from this module path.

vi.mock("../services/prices/priceService", () => ({
  getLatestPrices: vi.fn(),
}));

// After the mock declaration, the import below receives the mocked version.
import { getLatestPrices } from "../services/prices/priceService";

// ── Price helpers ──────────────────────────────────────────────────────────────

/** A fixed buy price used in all test assertions. */
const MOCK_BUY_PRICE = "6000.0000";

function freshPrices(stale = false): PriceBroadcast {
  const ts = new Date().toISOString();
  const snap = (metal: "gold" | "silver", buy: string, sell: string, raw: string) => ({
    metal,
    buy_price: buy,
    sell_price: sell,
    inr_per_gram_raw: raw,
    fetched_at: ts,
    source: "fake",
    is_stale: stale,
  });
  return {
    gold:     snap("gold",   MOCK_BUY_PRICE, "5880.0000", "5882.3529"),
    silver:   snap("silver", "75.0000",      "73.5000",   "73.5294"),
    usdt:     null,
    diamond:  null,
    broadcast_at: ts,
  };
}

// ── Fixture helpers ────────────────────────────────────────────────────────────

/** Monotonic counter — prevents email / referral_code collisions within a run. */
let seq = 0;

/** Insert a minimal active user.  Returns the new user's UUID. */
async function insertUser(parentId: string | null = null): Promise<string> {
  const n = ++seq;
  const r = await pool.query<{ id: string }>(
    `INSERT INTO users
       (full_name, email, phone, password_hash, referral_code, role, is_active, parent_id)
     VALUES ($1, $2, $3, '$argon2id$v=19$m=65536,t=3,p=4$test', $4, 'user', true, $5)
     RETURNING id`,
    [
      `Test User ${n}`,
      `testuser_${n}_${Date.now()}@example.test`,
      `99${String(n).padStart(8, "0")}`,
      `TESTREF${n}T${Date.now()}`,
      parentId,
    ]
  );
  return r.rows[0].id;
}

/** Insert a pending ₹10,000 wallet top-up for `userId`.  Returns the deposit UUID. */
async function insertPendingDeposit(userId: string): Promise<string> {
  const n = ++seq;
  const r = await pool.query<{ id: string }>(
    `INSERT INTO deposits (user_id, kind, amount_inr, status, utr)
     VALUES ($1, 'topup', 10000.00, 'pending', $2)
     RETURNING id`,
    [userId, `UTR_TEST_${n}_${Date.now()}`]
  );
  return r.rows[0].id;
}

/**
 * Disable user-defined triggers on ledger tables so test teardown can DELETE
 * rows.  "TRIGGER USER" disables only user-defined triggers (no superuser
 * privilege required), which is exactly the immutability guard we need to skip
 * during cleanup.  System FK constraint triggers are unaffected.
 */
async function disableLedgerTriggers(): Promise<void> {
  await pool.query("ALTER TABLE wallet_ledger DISABLE TRIGGER USER");
  await pool.query("ALTER TABLE metal_ledger  DISABLE TRIGGER USER");
}

async function enableLedgerTriggers(): Promise<void> {
  await pool.query("ALTER TABLE wallet_ledger ENABLE TRIGGER USER");
  await pool.query("ALTER TABLE metal_ledger  ENABLE TRIGGER USER");
}

const countRows = async (table: string, col: string, val: string, extra = "") => {
  const r = await pool.query<{ cnt: string }>(
    `SELECT COUNT(*)::text AS cnt FROM ${table} WHERE ${col} = $1 ${extra}`,
    [val]
  );
  return r.rows[0].cnt;
};

const walletBalance = async (userId: string) => {
  const r = await pool.query<{ balance_inr: string }>(
    `SELECT balance_inr FROM wallet_balances WHERE user_id = $1`,
    [userId]
  );
  return r.rows[0]?.balance_inr;
};

// ── Suite ──────────────────────────────────────────────────────────────────────

describe("depositApproval", () => {
  let depositorId: string;
  let l1Id: string;   // direct sponsor (level 1)
  let l2Id: string;   // level 2
  let l3Id: string;   // level 3
  let actorId: string;  // the reviewing admin (reuse l1Id)
  let depositId: string;  // the pending wallet top-up
  let testUserIds: string[];

  beforeEach(async () => {
    // Build a 3-level chain: L3 (root) → L2 → L1 → depositor
    l3Id       = await insertUser(null);
    l2Id       = await insertUser(l3Id);
    l1Id       = await insertUser(l2Id);
    depositorId = await insertUser(l1Id);
    actorId    = l1Id;
    testUserIds = [depositorId, l1Id, l2Id, l3Id];

    depositId = await insertPendingDeposit(depositorId);

    vi.mocked(getLatestPrices).mockReturnValue(freshPrices(false));
  });

  afterEach(async () => {
    // Clean up in FK-safe order.  Ledger tables require triggers to be disabled
    // because their immutability triggers also fire on DELETE.  Deposits are
    // removed by owner so purchase rows created by the test go too.
    await disableLedgerTriggers();
    try {
      const deps = `(SELECT id FROM deposits WHERE user_id = ANY($1::uuid[]))`;
      await pool.query(`DELETE FROM commissions            WHERE deposit_id IN ${deps}`,     [testUserIds]);
      await pool.query(`DELETE FROM deposit_status_history WHERE deposit_id IN ${deps}`,     [testUserIds]);
      await pool.query(`DELETE FROM audit_logs           WHERE entity_id   IN ${deps}`,      [testUserIds]);
      await pool.query(`DELETE FROM deposits             WHERE user_id = ANY($1::uuid[])`,  [testUserIds]);
      await pool.query(`DELETE FROM wallet_ledger        WHERE user_id = ANY($1::uuid[])`,  [testUserIds]);
      await pool.query(`DELETE FROM metal_ledger         WHERE user_id = ANY($1::uuid[])`,  [testUserIds]);
      await pool.query(`DELETE FROM holdings             WHERE user_id = ANY($1::uuid[])`,  [testUserIds]);
      await pool.query(`DELETE FROM wallet_balances      WHERE user_id = ANY($1::uuid[])`,  [testUserIds]);
      await pool.query(`DELETE FROM notifications WHERE user_id      = ANY($1::uuid[])`, [testUserIds]);
      await pool.query(`DELETE FROM users                WHERE id      = ANY($1::uuid[])`,  [testUserIds]);
    } finally {
      await enableLedgerTriggers();
    }
  });

  // ── 1. Happy path ────────────────────────────────────────────────────────────

  it("approval credits the wallet; the purchase credits grams and pays L1/L2/L3 commissions", async () => {
    // ── Step 1: admin approves the top-up → wallet only ───────────────────────
    const topup = await approveDeposit(depositId, actorId);

    expect(topup.status).toBe("approved");
    expect(topup.kind).toBe("topup");
    expect(topup.metal).toBeNull();
    expect(topup.grams_credited).toBeNull();
    expect(topup.locked_rate).toBeNull();
    expect(await walletBalance(depositorId)).toBe("10000.00");

    // Approval buys nothing and pays nobody.
    expect(await countRows("metal_ledger", "user_id", depositorId)).toBe("0");
    expect(await countRows("commissions", "deposit_id", depositId)).toBe("0");
    expect(await countRows("commissions", "source_user_id", depositorId)).toBe("0");

    // ── Step 2: member spends the wallet money on gold ────────────────────────
    const result = await createPurchase({
      userId: depositorId,
      product: "investment",
      metal: "gold",
      amountInr: "10000.00",
    });

    // ── Purchase row ───────────────────────────────────────────────────────────
    expect(result.kind).toBe("purchase");
    expect(result.status).toBe("approved");
    expect(result.amount_inr).toBe("10000.00");
    // grams = floor6(10000 / 6000) = 1.666666
    expect(result.grams_credited).toBe("1.666666");
    expect(result.locked_rate).toBe("6000.0000");
    expect(result.rate_locked_at).not.toBeNull();
    // price_id may be null when no prices table row exists in a fresh dev DB;
    // we assert its type rather than a specific value.
    expect(typeof result.price_id === "string" || result.price_id === null).toBe(true);

    // ── metal_ledger: exactly one purchase row for the depositor ───────────────
    const mlRows = await pool.query<{ entry_type: string; direction: string; grams: string }>(
      `SELECT entry_type, direction, grams
       FROM metal_ledger
       WHERE user_id = $1 AND ref_id = $2`,
      [depositorId, result.id]
    );
    expect(mlRows.rows).toHaveLength(1);
    expect(mlRows.rows[0].entry_type).toBe("purchase");
    expect(mlRows.rows[0].direction).toBe("credit");
    expect(mlRows.rows[0].grams).toBe("1.666666");

    // ── holdings: depositor holds exactly the credited grams ───────────────────
    const holding = await pool.query<{ grams: string }>(
      `SELECT grams FROM holdings WHERE user_id = $1 AND metal = 'gold'`,
      [depositorId]
    );
    expect(holding.rows[0].grams).toBe("1.666666");

    // ── wallet: the whole top-up was spent ─────────────────────────────────────
    expect(await walletBalance(depositorId)).toBe("0.00");

    // ── commissions: L1 = 5%, L2 = 2%, L3 = 1% of 10000, on the PURCHASE row ──
    const comms = await pool.query<{ earner_id: string; level: number; amount_inr: string }>(
      `SELECT earner_id, level, amount_inr
       FROM commissions
       WHERE deposit_id = $1
       ORDER BY level`,
      [result.id]
    );
    expect(comms.rows).toHaveLength(3);
    expect(comms.rows[0]).toMatchObject({ earner_id: l1Id,  level: 1, amount_inr: "500.00" });
    expect(comms.rows[1]).toMatchObject({ earner_id: l2Id,  level: 2, amount_inr: "200.00" });
    expect(comms.rows[2]).toMatchObject({ earner_id: l3Id,  level: 3, amount_inr: "100.00" });
    // Still nothing hanging off the top-up.
    expect(await countRows("commissions", "deposit_id", depositId)).toBe("0");

    // ── wallet_balances: each ancestor's running balance equals their commission
    expect(await walletBalance(l1Id)).toBe("500.00");
    expect(await walletBalance(l2Id)).toBe("200.00");
    expect(await walletBalance(l3Id)).toBe("100.00");
  });

  // ── 2. Idempotency ───────────────────────────────────────────────────────────

  it("returns the existing row on double-approve without creating new ledger/commission rows", async () => {
    const first = await approveDeposit(depositId, actorId);
    expect(first.status).toBe("approved");

    const wlBefore   = await countRows("wallet_ledger", "user_id", depositorId);
    const mlBefore   = await countRows("metal_ledger", "user_id", depositorId);
    const commBefore = await countRows("commissions",  "deposit_id", depositId);
    expect(wlBefore).toBe("1");

    const second = await approveDeposit(depositId, actorId);

    // Same returned row
    expect(second.id).toBe(first.id);
    expect(second.status).toBe("approved");
    expect(second.amount_inr).toBe(first.amount_inr);

    // Absolutely no new rows written, and the wallet was credited exactly once
    expect(await countRows("wallet_ledger", "user_id",  depositorId)).toBe(wlBefore);
    expect(await countRows("metal_ledger", "user_id",  depositorId)).toBe(mlBefore);
    expect(await countRows("commissions",  "deposit_id", depositId)).toBe(commBefore);
    expect(await walletBalance(depositorId)).toBe("10000.00");
  });

  // ── 3. Stale price blocks the purchase (approval no longer reads a price) ────

  it("throws PRICE_STALE (503) on a purchase and writes nothing when price is stale", async () => {
    vi.mocked(getLatestPrices).mockReturnValue(freshPrices(true));

    // A top-up has no rate, so a stale price must NOT block its approval.
    const topup = await approveDeposit(depositId, actorId);
    expect(topup.status).toBe("approved");
    expect(await walletBalance(depositorId)).toBe("10000.00");

    await expect(
      createPurchase({ userId: depositorId, product: "investment", metal: "gold", amountInr: "10000.00" })
    ).rejects.toMatchObject({
      statusCode: 503,
      code: "PRICE_STALE",
    });

    // No purchase row, wallet untouched
    expect(await countRows("deposits", "user_id", depositorId, "AND kind = 'purchase'")).toBe("0");
    expect(await walletBalance(depositorId)).toBe("10000.00");
    expect(await countRows("wallet_ledger", "user_id", depositorId)).toBe("1"); // the top-up credit only

    // No ledger rows written
    const ml = await pool.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM metal_ledger WHERE user_id = $1`,
      [depositorId]
    );
    expect(ml.rows[0].cnt).toBe("0");
    expect(await countRows("commissions", "source_user_id", depositorId)).toBe("0");
  });

  // ── 4. Reject flow ───────────────────────────────────────────────────────────

  it("rejects the deposit, records the reason and status history, pays no commissions", async () => {
    const result = await rejectDeposit(depositId, actorId, "Payment not received");

    expect(result.status).toBe("rejected");
    expect(result.rejection_reason).toBe("Payment not received");
    expect(result.reviewed_at).not.toBeNull();
    expect(result.rejected_at).not.toBeNull();

    // Status history: exactly one pending → rejected row
    const hist = await pool.query<{ from_status: string; to_status: string }>(
      `SELECT from_status, to_status FROM deposit_status_history WHERE deposit_id = $1`,
      [depositId]
    );
    expect(hist.rows).toHaveLength(1);
    expect(hist.rows[0]).toMatchObject({ from_status: "pending", to_status: "rejected" });

    // Audit log written
    const al = await pool.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM audit_logs WHERE entity_id = $1::uuid AND action = 'reject_deposit'`,
      [depositId]
    );
    expect(al.rows[0].cnt).toBe("1");

    // No commissions paid
    expect(await countRows("commissions", "deposit_id", depositId)).toBe("0");

    // No ledger entries, and the wallet was never credited
    expect(await countRows("metal_ledger", "user_id", depositorId)).toBe("0");
    expect(await countRows("wallet_ledger", "user_id", depositorId)).toBe("0");
    expect((await walletBalance(depositorId)) ?? "0.00").toBe("0.00");

    // A rejected deposit cannot then be approved
    await expect(approveDeposit(depositId, actorId)).rejects.toMatchObject({
      statusCode: 409,
      code: "DEPOSIT_NOT_PENDING",
    });
  });

  // ── 5. Balance-after correctness ─────────────────────────────────────────────

  it("balance_after in each ledger row matches the maintained balance table", async () => {
    await approveDeposit(depositId, actorId);

    // Top-up credit: balance_after equals the wallet right after approval
    const topupRow = await pool.query<{ entry_type: string; direction: string; amount_inr: string; balance_after: string }>(
      `SELECT entry_type, direction, amount_inr, balance_after FROM wallet_ledger
       WHERE user_id = $1 AND ref_id = $2`,
      [depositorId, depositId]
    );
    expect(topupRow.rows).toHaveLength(1);
    expect(topupRow.rows[0]).toMatchObject({
      entry_type: "deposit", direction: "credit", amount_inr: "10000.00", balance_after: "10000.00",
    });
    expect(await walletBalance(depositorId)).toBe("10000.00");

    // Spend part of it so the debit's balance_after is a non-trivial figure
    const purchase = await createPurchase({
      userId: depositorId, product: "investment", metal: "gold", amountInr: "4000.00",
    });

    // metal_ledger.balance_after must match holdings.grams for the depositor
    const mlRow = await pool.query<{ balance_after: string }>(
      `SELECT balance_after FROM metal_ledger
       WHERE user_id = $1 AND metal = 'gold'
       ORDER BY posted_at DESC LIMIT 1`,
      [depositorId]
    );
    const holding = await pool.query<{ grams: string }>(
      `SELECT grams FROM holdings WHERE user_id = $1 AND metal = 'gold'`,
      [depositorId]
    );
    // floor6(4000 / 6000) = 0.666666
    expect(holding.rows[0].grams).toBe("0.666666");
    expect(mlRow.rows[0].balance_after).toBe(holding.rows[0].grams);

    // Purchase debit: balance_after must match the depositor's wallet (10000 − 4000)
    const debitRow = await pool.query<{ entry_type: string; direction: string; amount_inr: string; balance_after: string }>(
      `SELECT entry_type, direction, amount_inr, balance_after FROM wallet_ledger
       WHERE user_id = $1 AND ref_id = $2`,
      [depositorId, purchase.id]
    );
    expect(debitRow.rows).toHaveLength(1);
    expect(debitRow.rows[0]).toMatchObject({
      entry_type: "purchase", direction: "debit", amount_inr: "4000.00", balance_after: "6000.00",
    });
    expect(await walletBalance(depositorId)).toBe("6000.00");

    // wallet_ledger.balance_after must match wallet_balances.balance_inr for L1
    const wlRow = await pool.query<{ balance_after: string }>(
      `SELECT balance_after FROM wallet_ledger
       WHERE user_id = $1
       ORDER BY posted_at DESC LIMIT 1`,
      [l1Id]
    );
    // 5% of 4000
    expect(wlRow.rows[0].balance_after).toBe("200.00");
    expect(wlRow.rows[0].balance_after).toBe(await walletBalance(l1Id));
  });
});
