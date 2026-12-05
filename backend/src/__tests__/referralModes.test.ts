/**
 * Integration tests for referral-engine modes, exercised through a wallet
 * purchase (commissions are earned on purchases, not on wallet top-ups):
 *
 *   1. referral_rules.inactive_ancestor_behavior = "roll_up" → inactive ancestors
 *      are compressed out and active uplines move up to fill the level slots.
 *   2. metal_grams payout honours cap_per_deposit as a grams cap.
 *
 * (The old deposit.rate_lock_mode = "at_submission" tests were removed with the
 * mode itself: a purchase is instant, always at the current server-side price.)
 *
 * Hits the real Postgres DB (DATABASE_URL), price service mocked.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { pool } from "../db/pool";
import { createPurchase } from "../services/purchases/purchaseService";
import type { PriceBroadcast } from "../types";

vi.mock("../services/prices/priceService", () => ({
  getLatestPrices: vi.fn(),
}));
import { getLatestPrices } from "../services/prices/priceService";

const MOCK_BUY_PRICE = "6000.0000";

function freshPrices(stale = false): PriceBroadcast {
  const ts = new Date().toISOString();
  const snap = (metal: "gold" | "silver", buy: string, sell: string, raw: string) => ({
    metal, buy_price: buy, sell_price: sell, inr_per_gram_raw: raw,
    fetched_at: ts, source: "fake", is_stale: stale,
  });
  return {
    gold:     snap("gold",   MOCK_BUY_PRICE, "5880.0000", "5882.3529"),
    silver:   snap("silver", "75.0000",      "73.5000",   "73.5294"),
    usdt:     null,
    diamond:  null,
    broadcast_at: ts,
  };
}

let seq = 0;
async function insertUser(parentId: string | null, isActive = true): Promise<string> {
  const n = ++seq;
  const r = await pool.query<{ id: string }>(
    `INSERT INTO users (full_name, email, phone, password_hash, referral_code, role, is_active, parent_id)
     VALUES ($1, $2, $3, '$argon2id$v=19$m=65536,t=3,p=4$test', $4, 'user', $5, $6)
     RETURNING id`,
    [`Mode User ${n}`, `modeuser_${n}_${Date.now()}@example.test`,
     `98${String(n).padStart(8, "0")}`, `MODEREF${n}T${Date.now()}`, isActive, parentId]
  );
  return r.rows[0].id;
}

/** Put spendable INR in a member's wallet (balance row + matching ledger credit). */
async function fundWallet(userId: string, amountInr: string): Promise<void> {
  await pool.query(
    `INSERT INTO wallet_balances (user_id, balance_inr) VALUES ($1, $2::numeric)
     ON CONFLICT (user_id) DO UPDATE SET balance_inr = wallet_balances.balance_inr + $2::numeric`,
    [userId, amountInr]
  );
  await pool.query(
    `INSERT INTO wallet_ledger (user_id, entry_type, direction, amount_inr, balance_after)
     VALUES ($1, 'adjustment', 'credit', $2::numeric,
             (SELECT balance_inr FROM wallet_balances WHERE user_id = $1))`,
    [userId, amountInr]
  );
}

/** Buy ₹10,000 of gold from the wallet (@ 6000 → 1.666666 g). Returns the purchase row id. */
async function buyGold(userId: string): Promise<string> {
  const purchase = await createPurchase({
    userId, product: "investment", metal: "gold", amountInr: "10000.00",
  });
  return purchase.id;
}
async function setRuleBehavior(behavior: string): Promise<void> {
  await pool.query(
    `UPDATE referral_rules SET inactive_ancestor_behavior = $1 WHERE name = 'Default Unilevel'`,
    [behavior]
  );
}
/** Switch the seeded rule between INR and grams payout + optional per-deposit cap. */
async function setRulePayout(
  basis: "amount_inr" | "grams",
  payout: "inr_wallet" | "metal_grams",
  capPerDeposit: string | null
): Promise<void> {
  await pool.query(
    `UPDATE referral_rules
       SET commission_basis = $1, payout_form = $2, cap_per_deposit = $3::numeric
     WHERE name = 'Default Unilevel'`,
    [basis, payout, capPerDeposit]
  );
}

async function cleanupUsers(ids: string[]): Promise<void> {
  await pool.query("ALTER TABLE wallet_ledger DISABLE TRIGGER USER");
  await pool.query("ALTER TABLE metal_ledger  DISABLE TRIGGER USER");
  try {
    const deps = `(SELECT id FROM deposits WHERE user_id = ANY($1::uuid[]))`;
    await pool.query(`DELETE FROM commissions            WHERE deposit_id IN ${deps}`, [ids]);
    await pool.query(`DELETE FROM deposit_status_history WHERE deposit_id IN ${deps}`, [ids]);
    await pool.query(`DELETE FROM audit_logs             WHERE entity_id  IN ${deps}`, [ids]);
    await pool.query(`DELETE FROM deposits               WHERE user_id = ANY($1::uuid[])`, [ids]);
    await pool.query(`DELETE FROM wallet_ledger          WHERE user_id = ANY($1::uuid[])`, [ids]);
    await pool.query(`DELETE FROM metal_ledger           WHERE user_id = ANY($1::uuid[])`, [ids]);
    await pool.query(`DELETE FROM holdings               WHERE user_id = ANY($1::uuid[])`, [ids]);
    await pool.query(`DELETE FROM wallet_balances        WHERE user_id = ANY($1::uuid[])`, [ids]);
    await pool.query(`DELETE FROM notifications WHERE user_id      = ANY($1::uuid[])`, [ids]);
    await pool.query(`DELETE FROM users                  WHERE id      = ANY($1::uuid[])`, [ids]);
  } finally {
    await pool.query("ALTER TABLE wallet_ledger ENABLE TRIGGER USER");
    await pool.query("ALTER TABLE metal_ledger  ENABLE TRIGGER USER");
  }
}

// ── roll_up compression ──────────────────────────────────────────────────────

describe("inactive_ancestor_behavior = roll_up", () => {
  let l3: string, l2: string, l1: string, depositor: string;

  beforeEach(async () => {
    vi.mocked(getLatestPrices).mockReturnValue(freshPrices(false));
    // Chain: L3 (root) → L2 (INACTIVE) → L1 → depositor
    l3 = await insertUser(null, true);
    l2 = await insertUser(l3, false); // inactive middle ancestor
    l1 = await insertUser(l2, true);
    depositor = await insertUser(l1, true);
    await fundWallet(depositor, "10000.00");
  });
  afterEach(async () => {
    await setRuleBehavior("skip"); // restore seeded default
    await cleanupUsers([depositor, l1, l2, l3]);
  });

  it("compresses out the inactive ancestor so active uplines move up a level", async () => {
    await setRuleBehavior("roll_up");
    const depositId = await buyGold(depositor);

    const comms = await pool.query<{ earner_id: string; level: number; amount_inr: string }>(
      `SELECT earner_id, level, amount_inr FROM commissions WHERE deposit_id = $1 ORDER BY level`,
      [depositId]
    );
    // L1 → effective level 1 (5% = 500); L2 inactive (skipped, no slot burned);
    // L3 → effective level 2 (2% = 200), NOT level 3 (1% = 100).
    expect(comms.rows).toHaveLength(2);
    expect(comms.rows[0]).toMatchObject({ earner_id: l1, level: 1, amount_inr: "500.00" });
    expect(comms.rows[1]).toMatchObject({ earner_id: l3, level: 2, amount_inr: "200.00" });
    // The inactive ancestor earned nothing
    const l2Wallet = await pool.query(`SELECT 1 FROM wallet_ledger WHERE user_id = $1`, [l2]);
    expect(l2Wallet.rowCount).toBe(0);
  });

  it("under skip, the inactive ancestor burns its slot (active uplines keep tree level)", async () => {
    await setRuleBehavior("skip");
    const depositId = await buyGold(depositor);

    const comms = await pool.query<{ earner_id: string; level: number; amount_inr: string }>(
      `SELECT earner_id, level, amount_inr FROM commissions WHERE deposit_id = $1 ORDER BY level`,
      [depositId]
    );
    // L1 → level 1 (500); L2 inactive (skipped); L3 keeps tree level 3 (1% = 100).
    expect(comms.rows).toHaveLength(2);
    expect(comms.rows[0]).toMatchObject({ earner_id: l1, level: 1, amount_inr: "500.00" });
    expect(comms.rows[1]).toMatchObject({ earner_id: l3, level: 3, amount_inr: "100.00" });
  });
});

// ── grams-basis per-deposit cap ────────────────────────────────────────────────

describe("metal_grams payout respects cap_per_deposit (grams cap)", () => {
  let sponsor: string, depositor: string;

  beforeEach(async () => {
    vi.mocked(getLatestPrices).mockReturnValue(freshPrices(false));
    sponsor = await insertUser(null, true);
    depositor = await insertUser(sponsor, true);
    await fundWallet(depositor, "10000.00"); // spent on 10000 INR gold @ 6000
  });
  afterEach(async () => {
    // restore seeded defaults: amount_inr basis, inr_wallet payout, no cap
    await setRulePayout("amount_inr", "inr_wallet", null);
    await cleanupUsers([depositor, sponsor]);
  });

  it("clamps the L1 grams commission to the per-deposit cap", async () => {
    // grams credited = floor6(10000 / 6000) = 1.666666 g
    // L1 raw commission (5% grams) = floor6(1.666666 * 0.05) = 0.083333 g
    // cap_per_deposit = 0.05 g  →  credited commission clamped to 0.050000 g
    await setRulePayout("grams", "metal_grams", "0.05");
    const depositId = await buyGold(depositor);

    const comm = await pool.query<{ grams: string; amount_inr: string | null; payout_form: string }>(
      `SELECT grams, amount_inr, payout_form FROM commissions
       WHERE deposit_id = $1 AND earner_id = $2`,
      [depositId, sponsor]
    );
    expect(comm.rows).toHaveLength(1);
    expect(comm.rows[0].payout_form).toBe("metal_grams");
    expect(comm.rows[0].grams).toBe("0.050000");
    expect(comm.rows[0].amount_inr).toBeNull();

    // And the sponsor's holdings reflect exactly the capped grams
    const holding = await pool.query<{ grams: string }>(
      `SELECT grams FROM holdings WHERE user_id = $1 AND metal = 'gold'`,
      [sponsor]
    );
    expect(holding.rows[0].grams).toBe("0.050000");
  });
});
