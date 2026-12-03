/**
 * Regression tests for 5 fixes to commission cap and depth logic.
 *
 * Fix #1: Cap bypass via rule supersede — cap sums must span all rule versions
 * Fix #2: IST timezone for cap windows — windows must use IST midnight, not UTC
 * Fix #3: Reversed commissions restore cap headroom
 * Fix #6: Rule max_depth governs ancestor walk depth, not global setting
 * Fix #7: rate_locked_at preserved in at_submission mode
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { pool } from "../db/pool";
import { approveDeposit } from "../services/deposits/approvalService";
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
    platinum: null, usdt: null, broadcast_at: ts,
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

async function insertPendingDeposit(userId: string): Promise<string> {
  const n = ++seq;
  const r = await pool.query<{ id: string }>(
    `INSERT INTO deposits (user_id, metal, amount_inr, status, utr)
     VALUES ($1, 'gold', 10000.00, 'pending', $2)
     RETURNING id`,
    [userId, `UTR_FIX_${n}_${Date.now()}`]
  );
  return r.rows[0].id;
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

async function cleanupAll(userIds: string[], depositIds: string[]): Promise<void> {
  if (depositIds.length === 0 && userIds.length === 0) return;
  await disableLedgerTriggers();
  try {
    if (depositIds.length > 0) {
      await pool.query(`DELETE FROM commissions            WHERE deposit_id = ANY($1::uuid[])`, [depositIds]);
      await pool.query(`DELETE FROM deposit_status_history WHERE deposit_id = ANY($1::uuid[])`, [depositIds]);
      await pool.query(`DELETE FROM audit_logs             WHERE entity_id  = ANY($1::uuid[])`, [depositIds]);
      await pool.query(`DELETE FROM deposits               WHERE id         = ANY($1::uuid[])`, [depositIds]);
    }
    if (userIds.length > 0) {
      await pool.query(`DELETE FROM wallet_ledger   WHERE user_id = ANY($1::uuid[])`, [userIds]);
      await pool.query(`DELETE FROM metal_ledger    WHERE user_id = ANY($1::uuid[])`, [userIds]);
      await pool.query(`DELETE FROM holdings        WHERE user_id = ANY($1::uuid[])`, [userIds]);
      await pool.query(`DELETE FROM wallet_balances WHERE user_id = ANY($1::uuid[])`, [userIds]);
      await pool.query(`DELETE FROM notifications WHERE user_id      = ANY($1::uuid[])`, [userIds]);
      await pool.query(`DELETE FROM users           WHERE id      = ANY($1::uuid[])`, [userIds]);
    }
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
    // Two deposits would total ₹1000 raw > ₹600 daily cap.
    await setCapDaily("600.00");
  });

  afterEach(async () => {
    // Clean up commissions first (they FK-reference rule v2), then delete rule v2.
    await cleanupAll([depositor, sponsor], [dep1, dep2].filter(Boolean));
    if (ruleV2Id) {
      await pool.query(`DELETE FROM referral_rule_levels WHERE rule_id = $1`, [ruleV2Id]);
      await pool.query(`DELETE FROM referral_rules       WHERE id      = $1`, [ruleV2Id]);
      ruleV2Id = null;
    }
    await setCapDaily(null); // restore seeded rule
  });

  it("counts commissions under rule v1 against rule v2 daily cap (no per-version reset)", async () => {
    // --- Deposit 1 under rule v1: L1 earns ₹500 (daily cap ₹600; ₹100 remaining) ---
    dep1 = await insertPendingDeposit(depositor);
    await approveDeposit(dep1, sponsor);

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
    dep2 = await insertPendingDeposit(depositor);
    await approveDeposit(dep2, sponsor);

    const c2 = await pool.query<{ amount_inr: string }>(
      `SELECT amount_inr FROM commissions WHERE deposit_id = $1 AND earner_id = $2`,
      [dep2, sponsor]
    );
    expect(c2.rows).toHaveLength(1);
    // Fix:  cap sum includes v1 earnings (₹500) → remaining = ₹100 → earns ₹100
    // Bug:  cap sum scoped to v2 only (₹0) → remaining = ₹600 → earns ₹500
    expect(c2.rows[0].amount_inr).toBe("100.00");
  });
});

// ── Fix #2: IST timezone for cap windows ──────────────────────────────────────

describe("Fix #2 — cap window boundary is IST midnight, not UTC midnight", () => {
  let sponsor: string, depositor: string;
  let anchorDepId = "";  // approved deposit used as FK for the seeded commission
  let newDepId = "";

  beforeEach(async () => {
    vi.mocked(getLatestPrices).mockReturnValue(freshPrices());
    sponsor   = await insertUser(null);
    depositor = await insertUser(sponsor);
    // Daily cap ₹600; L1 raw = ₹500. Seed ₹400 at IST-day start (always before UTC midnight).
    await setCapDaily("600.00");

    // Insert an approved-status deposit as FK anchor (no ledger writes needed).
    const r = await pool.query<{ id: string }>(
      `INSERT INTO deposits (user_id, metal, amount_inr, status, utr)
       VALUES ($1, 'gold', 10000.00, 'approved', $2)
       RETURNING id`,
      [depositor, `UTR_IST_ANC_${Date.now()}`]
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
    await cleanupAll(
      [depositor, sponsor],
      [newDepId, anchorDepId].filter(Boolean)
    );
  });

  it("counts a commission earned after IST midnight (before UTC midnight) against today's IST cap", async () => {
    // Seeded: ₹400 commission in today's IST day.
    // IST-aware cap: ₹600 − ₹400 = ₹200 remaining → new deposit commission = min(₹500, ₹200) = ₹200
    // UTC-only cap (the bug): seeded ₹400 falls before UTC midnight → remaining = ₹600 → earns ₹500
    newDepId = await insertPendingDeposit(depositor);
    await approveDeposit(newDepId, sponsor);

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
    // Daily cap = ₹500 (exactly equal to the raw L1 commission per ₹10000 deposit)
    await setCapDaily("500.00");
  });

  afterEach(async () => {
    await setCapDaily(null);
    await cleanupAll([depositor, sponsor], [dep1, dep2].filter(Boolean));
  });

  it("restores cap headroom after a commission is reversed", async () => {
    // Deposit 1: sponsor hits the daily cap exactly
    dep1 = await insertPendingDeposit(depositor);
    await approveDeposit(dep1, sponsor);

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

    // Deposit 2: cap headroom should be fully restored
    dep2 = await insertPendingDeposit(depositor);
    await approveDeposit(dep2, sponsor);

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
    depositId = await insertPendingDeposit(depositor);
    // Set global max_depth = 2 (less than the seeded rule's max_depth = 3)
    await setSetting("referral.max_depth", "2");
  });

  afterEach(async () => {
    await setSetting("referral.max_depth", "3"); // restore seeded default
    await cleanupAll([depositor, l1, l2, l3], [depositId].filter(Boolean));
  });

  it("pays the L3 ancestor even when global max_depth is 2 (rule max_depth = 3 governs)", async () => {
    await approveDeposit(depositId, l1);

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

// ── Fix #7: rate_locked_at preserved in at_submission mode ────────────────────

describe("Fix #7 — rate_locked_at not overwritten in at_submission mode", () => {
  let userId = "";
  let depositId = "";

  beforeEach(async () => {
    vi.mocked(getLatestPrices).mockReturnValue(freshPrices());
    await setSetting("deposit.rate_lock_mode", '"at_submission"');
    userId = await insertUser(null);
  });

  afterEach(async () => {
    await setSetting("deposit.rate_lock_mode", '"at_approval"');
    await cleanupAll([userId], [depositId].filter(Boolean));
  });

  it("preserves the submission rate_locked_at and does not overwrite it with approval time", async () => {
    // Submission happened 30 minutes ago; rate was locked at ₹5000.
    const submissionTime = new Date(Date.now() - 30 * 60_000);
    const r = await pool.query<{ id: string }>(
      `INSERT INTO deposits (user_id, metal, amount_inr, status, utr, locked_rate, rate_locked_at)
       VALUES ($1, 'gold', 10000.00, 'pending', $2, '5000.0000', $3::timestamptz)
       RETURNING id`,
      [userId, `UTR_RTS_${Date.now()}`, submissionTime.toISOString()]
    );
    depositId = r.rows[0].id;

    const approvalStart = Date.now();
    const result = await approveDeposit(depositId, userId);

    // rate_locked_at must equal the submission timestamp, not the approval time.
    const lockedAt = new Date(result.rate_locked_at!).getTime();
    // Must be close to the submission time (within 5 s)
    expect(Math.abs(lockedAt - submissionTime.getTime())).toBeLessThan(5_000);
    // Must NOT be the approval time (approval is ≥ 30 min after submission)
    expect(lockedAt).toBeLessThan(approvalStart);
    // Also assert the locked_rate is the submission rate, not the cache price
    expect(result.locked_rate).toBe("5000.0000");
    // floor6(10000 / 5000) = 2.000000 (not 1.666666 from the ₹6000 cache price)
    expect(result.grams_credited).toBe("2.000000");
  });
});
