/**
 * Regression tests for fixes to commission cap and depth logic.
 *
 * Commissions are earned on wallet purchases (createPurchase), so each test
 * funds the buyer's wallet and buys ₹10,000 of gold; commissions hang off the
 * purchase row id.
 *
 * Fix #1: Cap bypass via rule supersede — cap sums must span all rule versions
 * Fix #2: IST timezone for cap windows — windows must use IST midnight, not UTC
 * Fix #3: Reversed commissions restore cap headroom
 * Fix #6: Rule max_depth governs ancestor walk depth, not global setting
 *
 * (Fix #7 — rate_locked_at preserved in at_submission mode — was removed: the
 * at_submission rate lock no longer exists; purchases are instant.)
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { pool } from "../db/pool";
import { createPurchase } from "../services/purchases/purchaseService";
import type { PriceBroadcast } from "../types";

vi.mock("../services/prices/priceService", () => ({
  getLatestPrices: vi.fn(),
}));
import { getLatestPrices } from "../services/prices/priceService";

// ── Shared helpers ─────────────────────────────────────────────────────────────

const MOCK_BUY_PRICE = "6000.0000"; // floor6(10000 / 6000) = 1.666666 g; L1 5% = ₹500

function freshPrices(): PriceBroadcast {
  const ts = new Date().toISOString();
  const snap = (m: "gold" | "silver", buy: string, sell: string, raw: string) => ({
    metal: m, buy_price: buy, sell_price: sell, inr_per_gram_raw: raw,
    fetched_at: ts, source: "fake", is_stale: false,
  });
  return {
    gold:     snap("gold",   MOCK_BUY_PRICE, "5880.0000", "5882.3529"),
    silver:   snap("silver", "75.0000",      "73.5000",   "73.5294"),
    usdt: null, diamond: null, broadcast_at: ts,
  };
}

let seq = 0;

async function insertUser(parentId: string | null = null, isActive = true): Promise<string> {
  const n = ++seq;
  const r = await pool.query<{ id: string }>(
    `INSERT INTO users
       (full_name, email, phone, password_hash, referral_code, role, is_active, parent_id)
     VALUES ($1, $2, $3, '$argon2id$v=19$m=65536,t=3,p=4$test', $4, 'user', $5, $6)
     RETURNING id`,
    [`Fix User ${n}`, `fixuser_${n}_${Date.now()}@test.fix`,
     `77${String(n).padStart(8, "0")}`, `FIXREF${n}T${Date.now()}`, isActive, parentId]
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

/**
 * Fund the wallet with ₹10,000 and spend it on gold (@ 6000 → 1.666666 g).
 * Returns the purchase row id (what commissions.deposit_id points at).
 */
async function buyGold(userId: string): Promise<string> {
  await fundWallet(userId, "10000.00");
  const purchase = await createPurchase({
    userId, product: "investment", metal: "gold", amountInr: "10000.00",
  });
  return purchase.id;
}

async function setSetting(key: string, jsonValue: string): Promise<void> {
  await pool.query(`UPDATE settings SET value = $1::jsonb WHERE key = $2`, [jsonValue, key]);
}

async function setCapDaily(cap: string | null): Promise<void> {
  await pool.query(
    `UPDATE referral_rules SET cap_daily = $1::numeric WHERE name = 'Default Unilevel'`,
    [cap]
  );
}

/** Disable ledger immutability triggers so teardown can DELETE rows. */
async function disableLedgerTriggers(): Promise<void> {
  await pool.query("ALTER TABLE wallet_ledger DISABLE TRIGGER USER");
  await pool.query("ALTER TABLE metal_ledger  DISABLE TRIGGER USER");
}
async function enableLedgerTriggers(): Promise<void> {
  await pool.query("ALTER TABLE wallet_ledger ENABLE TRIGGER USER");
  await pool.query("ALTER TABLE metal_ledger  ENABLE TRIGGER USER");
}

/** Removes everything the given users own, including any purchase rows. */
async function cleanupAll(userIds: string[]): Promise<void> {
  if (userIds.length === 0) return;
  await disableLedgerTriggers();
  try {
    const deps = `(SELECT id FROM deposits WHERE user_id = ANY($1::uuid[]))`;
    await pool.query(`DELETE FROM commissions            WHERE deposit_id IN ${deps}`, [userIds]);
    await pool.query(`DELETE FROM deposit_status_history WHERE deposit_id IN ${deps}`, [userIds]);
    await pool.query(`DELETE FROM audit_logs             WHERE entity_id  IN ${deps}`, [userIds]);
    await pool.query(`DELETE FROM deposits               WHERE user_id = ANY($1::uuid[])`, [userIds]);
    await pool.query(`DELETE FROM wallet_ledger   WHERE user_id = ANY($1::uuid[])`, [userIds]);
    await pool.query(`DELETE FROM metal_ledger    WHERE user_id = ANY($1::uuid[])`, [userIds]);
    await pool.query(`DELETE FROM holdings        WHERE user_id = ANY($1::uuid[])`, [userIds]);
    await pool.query(`DELETE FROM wallet_balances WHERE user_id = ANY($1::uuid[])`, [userIds]);
    await pool.query(`DELETE FROM notifications WHERE user_id      = ANY($1::uuid[])`, [userIds]);
    await pool.query(`DELETE FROM users           WHERE id      = ANY($1::uuid[])`, [userIds]);
  } finally {
    await enableLedgerTriggers();
  }
}

// ── Fix #1: Cap bypass via rule supersede ──────────────────────────────────────

describe("Fix #1 — daily cap total carries across a rule version publish", () => {
  let sponsor: string, depositor: string;
  let dep1: string, dep2 = "";
  let ruleV2Id: string | null = null;

  beforeEach(async () => {
    vi.mocked(getLatestPrices).mockReturnValue(freshPrices());
    sponsor   = await insertUser(null);
    depositor = await insertUser(sponsor);
    // Daily cap ₹600; L1 raw commission = 5% × ₹10000 = ₹500.
    // Two purchases would total ₹1000 raw > ₹600 daily cap.
    await setCapDaily("600.00");
  });

  afterEach(async () => {
    // Clean up commissions first (they FK-reference rule v2), then delete rule v2.
    await cleanupAll([depositor, sponsor]);
    if (ruleV2Id) {
      await pool.query(`DELETE FROM referral_rule_levels WHERE rule_id = $1`, [ruleV2Id]);
      await pool.query(`DELETE FROM referral_rules       WHERE id      = $1`, [ruleV2Id]);
      ruleV2Id = null;
    }
    await setCapDaily(null); // restore seeded rule
  });

  it("counts commissions under rule v1 against rule v2 daily cap (no per-version reset)", async () => {
    // --- Deposit 1 under rule v1: L1 earns ₹500 (daily cap ₹600; ₹100 remaining) ---
    dep1 = await buyGold(depositor);

    const c1 = await pool.query<{ amount_inr: string }>(
      `SELECT amount_inr FROM commissions WHERE deposit_id = $1 AND earner_id = $2`,
      [dep1, sponsor]
    );
    expect(c1.rows[0].amount_inr).toBe("500.00");

    // --- "Publish" rule v2 (same structure; newer effective_from) ---
    // Both rules remain active; the ORDER BY effective_from DESC in getActiveReferralRule
    // means v2 is selected for any creditedAt >= its effective_from.
    const v2 = await pool.query<{ id: string }>(
      `INSERT INTO referral_rules
         (name, mode, commission_basis, payout_form, min_deposit_to_qualify,
          qualifying_purchases, max_depth, sponsor_min_own_purchase,
          inactive_ancestor_behavior, cap_daily, effective_from, is_active)
       SELECT name || ' v2', mode, commission_basis, payout_form, min_deposit_to_qualify,
              qualifying_purchases, max_depth, sponsor_min_own_purchase,
              inactive_ancestor_behavior, cap_daily, now(), true
       FROM referral_rules WHERE name = 'Default Unilevel'
       RETURNING id`
    );
    ruleV2Id = v2.rows[0].id;
    await pool.query(
      `INSERT INTO referral_rule_levels (rule_id, level, percentage, enabled)
       SELECT $1, level, percentage, enabled FROM referral_rule_levels
       WHERE rule_id = (SELECT id FROM referral_rules WHERE name = 'Default Unilevel')`,
      [ruleV2Id]
    );

    // --- Deposit 2 under rule v2: cross-version cap sum must count v1 earnings ---
    dep2 = await buyGold(depositor);

    const c2 = await pool.query<{ amount_inr: string; rule_id: string }>(
      `SELECT amount_inr, rule_id FROM commissions WHERE deposit_id = $1 AND earner_id = $2`,
      [dep2, sponsor]
    );
    expect(c2.rows).toHaveLength(1);
    // The second purchase really was paid under rule v2
    expect(c2.rows[0].rule_id).toBe(ruleV2Id);
    // Fix:  cap sum includes v1 earnings (₹500) → remaining = ₹100 → earns ₹100
    // Bug:  cap sum scoped to v2 only (₹0) → remaining = ₹600 → earns ₹500
    expect(c2.rows[0].amount_inr).toBe("100.00");
  });
});

// ── Fix #2: IST timezone for cap windows ──────────────────────────────────────

describe("Fix #2 — cap window boundary is IST midnight, not UTC midnight", () => {
  let sponsor: string, depositor: string;
  let anchorDepId = "";  // completed purchase row used as FK for the seeded commission
  let newDepId = "";

  beforeEach(async () => {
    vi.mocked(getLatestPrices).mockReturnValue(freshPrices());
    sponsor   = await insertUser(null);
    depositor = await insertUser(sponsor);
    // Daily cap ₹600; L1 raw = ₹500. Seed ₹400 at IST-day start (always before UTC midnight).
    await setCapDaily("600.00");

    // Insert a completed purchase row as FK anchor (no ledger writes needed).
    const r = await pool.query<{ id: string }>(
      `INSERT INTO deposits (user_id, kind, product, metal, amount_inr, status, locked_rate, grams_credited)
       VALUES ($1, 'purchase', 'investment', 'gold', 10000.00, 'approved', 6000.0000, 1.666666)
       RETURNING id`,
      [depositor]
    );
    anchorDepId = r.rows[0].id;

    // Seed a commission at IST midnight today + 1 s.
    //
    // IST midnight today  =  UTC 18:30 yesterday  (IST = UTC+5:30).
    // earned_at           =  UTC 18:30:01 yesterday.
    //
    // This is:
    //   • ALWAYS >= IST-day window start (IST 00:00:01 today) → included by IST query
    //   • ALWAYS  < UTC-day window start (UTC 00:00 today)    → excluded by a UTC query
    //
    // The difference of +1 s from midnight avoids any clock-skew tie at the boundary.
    await pool.query(
      `INSERT INTO commissions
         (deposit_id, earner_id, source_user_id, level, rule_id, basis,
          amount_inr, payout_form, status, earned_at, wallet_ledger_id, metal_ledger_id)
       VALUES ($1, $2, $3, 1,
               (SELECT id FROM referral_rules WHERE name = 'Default Unilevel'),
               'amount_inr', '400.00', 'inr_wallet', 'earned',
               (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata')
                  AT TIME ZONE 'Asia/Kolkata' + interval '1 second'),
               NULL, NULL)`,
      [anchorDepId, sponsor, depositor]
    );
  });

  afterEach(async () => {
    await setCapDaily(null);
    await cleanupAll([depositor, sponsor]);
  });

  it("counts a commission earned after IST midnight (before UTC midnight) against today's IST cap", async () => {
    // Seeded: ₹400 commission in today's IST day.
    // IST-aware cap: ₹600 − ₹400 = ₹200 remaining → new purchase commission = min(₹500, ₹200) = ₹200
    // UTC-only cap (the bug): seeded ₹400 falls before UTC midnight → remaining = ₹600 → earns ₹500
    newDepId = await buyGold(depositor);

    const comm = await pool.query<{ amount_inr: string }>(
      `SELECT amount_inr FROM commissions WHERE deposit_id = $1 AND earner_id = $2`,
      [newDepId, sponsor]
    );
    expect(comm.rows).toHaveLength(1);
    expect(comm.rows[0].amount_inr).toBe("200.00");
  });
});

// ── Fix #3: Reversed commissions restore cap headroom ─────────────────────────

describe("Fix #3 — reversed commission does not permanently consume cap headroom", () => {
  let sponsor: string, depositor: string;
  let dep1 = "", dep2 = "";

  beforeEach(async () => {
    vi.mocked(getLatestPrices).mockReturnValue(freshPrices());
    sponsor   = await insertUser(null);
    depositor = await insertUser(sponsor);
    // Daily cap = ₹500 (exactly equal to the raw L1 commission per ₹10000 purchase)
    await setCapDaily("500.00");
  });

  afterEach(async () => {
    await setCapDaily(null);
    await cleanupAll([depositor, sponsor]);
  });

  it("restores cap headroom after a commission is reversed", async () => {
    // Purchase 1: sponsor hits the daily cap exactly
    dep1 = await buyGold(depositor);

    const c1 = await pool.query<{ amount_inr: string }>(
      `SELECT amount_inr FROM commissions WHERE deposit_id = $1 AND earner_id = $2`,
      [dep1, sponsor]
    );
    expect(c1.rows[0].amount_inr).toBe("500.00");

    // Simulate admin clawback: set commission status to 'reversed'
    await pool.query(
      `UPDATE commissions SET status = 'reversed' WHERE deposit_id = $1 AND earner_id = $2`,
      [dep1, sponsor]
    );

    // Purchase 2: cap headroom should be fully restored
    dep2 = await buyGold(depositor);

    const c2 = await pool.query<{ amount_inr: string }>(
      `SELECT amount_inr FROM commissions WHERE deposit_id = $1 AND earner_id = $2`,
      [dep2, sponsor]
    );
    expect(c2.rows).toHaveLength(1);
    // Fix: reversed commission excluded → cap used = ₹0 → earns ₹500 again
    // Bug: reversed commission counted → cap used = ₹500 → earns ₹0
    expect(c2.rows[0].amount_inr).toBe("500.00");
  });
});

// ── Fix #6: Rule max_depth governs ancestor walk depth ────────────────────────

describe("Fix #6 — ancestor walk uses rule.max_depth, not global referral.max_depth", () => {
  let l3: string, l2: string, l1: string, depositor: string;
  let depositId = "";

  beforeEach(async () => {
    vi.mocked(getLatestPrices).mockReturnValue(freshPrices());
    // Chain: L3 (root) → L2 → L1 → depositor — depth 3 matches rule.max_depth
    l3        = await insertUser(null);
    l2        = await insertUser(l3);
    l1        = await insertUser(l2);
    depositor = await insertUser(l1);
    // Set global max_depth = 2 (less than the seeded rule's max_depth = 3)
    await setSetting("referral.max_depth", "2");
  });

  afterEach(async () => {
    await setSetting("referral.max_depth", "3"); // restore seeded default
    await cleanupAll([depositor, l1, l2, l3]);
  });

  it("pays the L3 ancestor even when global max_depth is 2 (rule max_depth = 3 governs)", async () => {
    depositId = await buyGold(depositor);

    const comms = await pool.query<{ earner_id: string; level: number; amount_inr: string }>(
      `SELECT earner_id, level, amount_inr FROM commissions
       WHERE deposit_id = $1 ORDER BY level`,
      [depositId]
    );
    // Fix:  rule.max_depth=3 governs → all 3 levels walked → L3 earns ₹100
    // Bug:  global max_depth=2 governs → only 2 levels walked → L3 not fetched, earns nothing
    expect(comms.rows).toHaveLength(3);
    expect(comms.rows[2]).toMatchObject({ earner_id: l3, level: 3, amount_inr: "100.00" });
  });
});
