/**
 * Integration tests for the deposit approval / rejection flow.
 *
 * These tests hit the real Postgres database (DATABASE_URL from .env).
 * Run them with:
 *   cd backend && npm test
 * A migrated DB is required (npm run migrate:up first).
 *
 * The price service is mocked so we don't need a running price poller.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { pool } from "../db/pool";
import { approveDeposit, rejectDeposit } from "../services/deposits/approvalService";
import type { PriceBroadcast } from "../types";

// ── Mock price service ─────────────────────────────────────────────────────────
// Hoisted by vitest before imports; approvalService receives the mock when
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
    platinum: null,
    usdt:     null,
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

/** Insert a pending gold deposit for `userId`.  Returns the deposit UUID. */
async function insertPendingDeposit(userId: string): Promise<string> {
  const n = ++seq;
  const r = await pool.query<{ id: string }>(
    `INSERT INTO deposits (user_id, metal, amount_inr, status, utr)
     VALUES ($1, 'gold', 10000.00, 'pending', $2)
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

// ── Suite ──────────────────────────────────────────────────────────────────────

describe("depositApproval", () => {
  let depositorId: string;
  let l1Id: string;   // direct sponsor (level 1)
  let l2Id: string;   // level 2
  let l3Id: string;   // level 3
  let actorId: string;  // the reviewing admin (reuse l1Id)
  let depositId: string;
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
    // because their immutability triggers also fire on DELETE.
    await disableLedgerTriggers();
    try {
      await pool.query(`DELETE FROM commissions          WHERE deposit_id = $1`,            [depositId]);
      await pool.query(`DELETE FROM deposit_status_history WHERE deposit_id = $1`,          [depositId]);
      await pool.query(`DELETE FROM audit_logs           WHERE entity_id   = $1::uuid`,     [depositId]);
      await pool.query(`DELETE FROM deposits             WHERE id          = $1`,            [depositId]);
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

  it("credits depositor grams and pays L1/L2/L3 commissions on approval", async () => {
    const result = await approveDeposit(depositId, actorId);

    // ── Deposit row ────────────────────────────────────────────────────────────
    expect(result.status).toBe("approved");
    // grams = floor6(10000 / 6000) = 1.666666
    expect(result.grams_credited).toBe("1.666666");
    expect(result.locked_rate).toBe("6000.0000");
    // New fields populated by this change
    expect(result.rate_locked_at).not.toBeNull();
    // price_id may be null when no prices table row exists in a fresh dev DB;
    // we assert its type rather than a specific value.
    expect(typeof result.price_id === "string" || result.price_id === null).toBe(true);

    // ── metal_ledger: exactly one deposit_credit row for the depositor ─────────
    const mlRows = await pool.query<{ entry_type: string; direction: string; grams: string }>(
      `SELECT entry_type, direction, grams
       FROM metal_ledger
       WHERE user_id = $1 AND ref_id = $2`,
      [depositorId, depositId]
    );
    expect(mlRows.rows).toHaveLength(1);
    expect(mlRows.rows[0].entry_type).toBe("deposit_credit");
    expect(mlRows.rows[0].direction).toBe("credit");
    expect(mlRows.rows[0].grams).toBe("1.666666");

    // ── holdings: depositor holds exactly the credited grams ───────────────────
    const holding = await pool.query<{ grams: string }>(
      `SELECT grams FROM holdings WHERE user_id = $1 AND metal = 'gold'`,
      [depositorId]
    );
    expect(holding.rows[0].grams).toBe("1.666666");

    // ── commissions: L1 = 5%, L2 = 2%, L3 = 1% of 10000 ─────────────────────
    const comms = await pool.query<{ earner_id: string; level: number; amount_inr: string }>(
      `SELECT earner_id, level, amount_inr
       FROM commissions
       WHERE deposit_id = $1
       ORDER BY level`,
      [depositId]
    );
    expect(comms.rows).toHaveLength(3);
    expect(comms.rows[0]).toMatchObject({ earner_id: l1Id,  level: 1, amount_inr: "500.00" });
    expect(comms.rows[1]).toMatchObject({ earner_id: l2Id,  level: 2, amount_inr: "200.00" });
    expect(comms.rows[2]).toMatchObject({ earner_id: l3Id,  level: 3, amount_inr: "100.00" });

    // ── wallet_balances: each ancestor's running balance equals their commission
    const wb = async (userId: string) => {
      const r = await pool.query<{ balance_inr: string }>(
        `SELECT balance_inr FROM wallet_balances WHERE user_id = $1`,
        [userId]
      );
      return r.rows[0]?.balance_inr;
    };
    expect(await wb(l1Id)).toBe("500.00");
    expect(await wb(l2Id)).toBe("200.00");
    expect(await wb(l3Id)).toBe("100.00");
  });

  // ── 2. Idempotency ───────────────────────────────────────────────────────────

  it("returns the existing row on double-approve without creating new ledger/commission rows", async () => {
    const first = await approveDeposit(depositId, actorId);
    expect(first.status).toBe("approved");

    const countRows = async (table: string, col: string, val: string) => {
      const r = await pool.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt FROM ${table} WHERE ${col} = $1`,
        [val]
      );
      return r.rows[0].cnt;
    };

    const mlBefore   = await countRows("metal_ledger", "user_id", depositorId);
    const commBefore = await countRows("commissions",  "deposit_id", depositId);

    const second = await approveDeposit(depositId, actorId);

    // Same returned row
    expect(second.id).toBe(first.id);
    expect(second.grams_credited).toBe(first.grams_credited);

    // Absolutely no new rows written
    expect(await countRows("metal_ledger", "user_id",  depositorId)).toBe(mlBefore);
    expect(await countRows("commissions",  "deposit_id", depositId)).toBe(commBefore);
  });

  // ── 3. Stale price blocks approval ──────────────────────────────────────────

  it("throws PRICE_STALE (503) and leaves the deposit pending when price is stale", async () => {
    vi.mocked(getLatestPrices).mockReturnValue(freshPrices(true));

    await expect(approveDeposit(depositId, actorId)).rejects.toMatchObject({
      statusCode: 503,
      code: "PRICE_STALE",
    });

    // Deposit remains untouched
    const dep = await pool.query<{ status: string }>(
      `SELECT status FROM deposits WHERE id = $1`,
      [depositId]
    );
    expect(dep.rows[0].status).toBe("pending");

    // No ledger rows written
    const ml = await pool.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM metal_ledger WHERE user_id = $1`,
      [depositorId]
    );
    expect(Number(ml.rows[0].cnt)).toBe(0);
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
    expect(Number(al.rows[0].cnt)).toBe(1);

    // No commissions paid
    const comms = await pool.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM commissions WHERE deposit_id = $1`,
      [depositId]
    );
    expect(Number(comms.rows[0].cnt)).toBe(0);

    // No ledger entries
    const ml = await pool.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM metal_ledger WHERE user_id = $1`,
      [depositorId]
    );
    expect(Number(ml.rows[0].cnt)).toBe(0);
  });

  // ── 5. Balance-after correctness ─────────────────────────────────────────────

  it("balance_after in each ledger row matches the maintained balance table", async () => {
    await approveDeposit(depositId, actorId);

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
    expect(mlRow.rows[0].balance_after).toBe(holding.rows[0].grams);

    // wallet_ledger.balance_after must match wallet_balances.balance_inr for L1
    const wlRow = await pool.query<{ balance_after: string }>(
      `SELECT balance_after FROM wallet_ledger
       WHERE user_id = $1
       ORDER BY posted_at DESC LIMIT 1`,
      [l1Id]
    );
    const wb = await pool.query<{ balance_inr: string }>(
      `SELECT balance_inr FROM wallet_balances WHERE user_id = $1`,
      [l1Id]
    );
    expect(wlRow.rows[0].balance_after).toBe(wb.rows[0].balance_inr);
  });
});
