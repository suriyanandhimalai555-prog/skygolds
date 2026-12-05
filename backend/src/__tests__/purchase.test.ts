/**
 * Integration tests for the wallet-first buying flow (migration 010):
 *
 *   top-up approval → INR wallet        (approvalService.approveDeposit)
 *   wallet → metal + commissions        (purchaseService.createPurchase)
 *   lock-in on sell-back                (withdrawalService.requestSellBack)
 *
 * Hits the real Postgres DB (DATABASE_URL); the price service is mocked, so the
 * buy/sell rates below are the only prices the services can see.
 * All money / grams assertions are decimal strings — never Number().
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { pool } from "../db/pool";
import { approveDeposit } from "../services/deposits/approvalService";
import { createPurchase } from "../services/purchases/purchaseService";
import { requestSellBack } from "../services/withdrawals/withdrawalService";
import type { PriceBroadcast } from "../types";

vi.mock("../services/prices/priceService", () => ({ getLatestPrices: vi.fn() }));
import { getLatestPrices } from "../services/prices/priceService";

// ── Price helpers ──────────────────────────────────────────────────────────────

const GOLD_BUY = "6000.0000";
const GOLD_SELL = "5880.0000";
const DIAMOND_BUY = "55000.0000";

function prices(opts: { stale?: boolean; goldBuy?: string; diamond?: boolean } = {}): PriceBroadcast {
  const ts = new Date().toISOString();
  const snap = (metal: "gold" | "silver" | "diamond", buy: string, sell: string, raw: string) => ({
    metal, buy_price: buy, sell_price: sell, inr_per_gram_raw: raw,
    fetched_at: ts, source: "fake", is_stale: opts.stale ?? false,
  });
  return {
    gold:    snap("gold", opts.goldBuy ?? GOLD_BUY, GOLD_SELL, "5882.3529"),
    silver:  snap("silver", "75.0000", "73.5000", "73.5294"),
    usdt:    null,
    diamond: opts.diamond ? snap("diamond", DIAMOND_BUY, "50000.0000", DIAMOND_BUY) : null,
    broadcast_at: ts,
  };
}

// ── Fixture helpers ────────────────────────────────────────────────────────────

let seq = 0;
const userIds: string[] = [];

async function newUser(parentId: string | null = null, kyc = false): Promise<string> {
  const n = ++seq;
  const r = await pool.query<{ id: string }>(
    `INSERT INTO users (full_name, email, phone, password_hash, referral_code, role, is_active, parent_id, kyc_verified_at)
     VALUES ($1, $2, $3, '$argon2id$v=19$m=65536,t=3,p=4$test', $4, 'user', true, $5, $6)
     RETURNING id`,
    [`Purchase User ${n}`, `purchaseuser_${n}_${Date.now()}@example.test`,
     `93${String(n).padStart(8, "0")}`, `PURREF${n}T${Date.now()}`, parentId, kyc ? new Date() : null]
  );
  userIds.push(r.rows[0].id);
  return r.rows[0].id;
}

/** A pending wallet top-up (kind = 'topup': no metal, UTR required). */
async function pendingTopup(userId: string, amountInr: string): Promise<string> {
  const r = await pool.query<{ id: string }>(
    `INSERT INTO deposits (user_id, kind, amount_inr, status, utr)
     VALUES ($1, 'topup', $2::numeric, 'pending', $3) RETURNING id`,
    [userId, amountInr, `UTR_PUR_${++seq}_${Date.now()}`]
  );
  return r.rows[0].id;
}

/** Put spendable INR straight into a wallet (balance row + matching ledger credit). */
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

async function wallet(userId: string): Promise<string | undefined> {
  const r = await pool.query<{ balance_inr: string }>(
    `SELECT balance_inr FROM wallet_balances WHERE user_id = $1`, [userId]);
  return r.rows[0]?.balance_inr;
}

async function holding(userId: string, metal: string): Promise<string | undefined> {
  const r = await pool.query<{ grams: string }>(
    `SELECT grams FROM holdings WHERE user_id = $1 AND metal = $2`, [userId, metal]);
  return r.rows[0]?.grams;
}

async function count(sql: string, params: unknown[]): Promise<string> {
  const r = await pool.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM ${sql}`, params);
  return r.rows[0].cnt;
}

/** Everything a failed purchase must leave untouched for `buyer` (and `upline`). */
async function expectNothingWritten(buyer: string, upline: string, walletBefore: string | undefined): Promise<void> {
  expect(await count(`deposits WHERE user_id = $1 AND kind = 'purchase'`, [buyer])).toBe("0");
  expect(await count(`metal_ledger WHERE user_id = ANY($1::uuid[])`, [[buyer, upline]])).toBe("0");
  expect(await count(`wallet_ledger WHERE user_id = ANY($1::uuid[]) AND entry_type IN ('purchase', 'commission')`, [[buyer, upline]])).toBe("0");
  expect(await count(`commissions WHERE source_user_id = $1`, [buyer])).toBe("0");
  expect(await count(`notifications WHERE user_id = ANY($1::uuid[])`, [[buyer, upline]])).toBe("0");
  expect(await count(`audit_logs WHERE actor_id = $1 AND action = 'purchase'`, [buyer])).toBe("0");
  expect(await wallet(buyer)).toBe(walletBefore);
  // The whole tx rolled back, including the zero-balance rows it creates to lock
  expect(await holding(buyer, "gold")).toBeUndefined();
  expect(await holding(upline, "gold")).toBeUndefined();
  expect(await wallet(upline)).toBeUndefined();
}

beforeEach(() => {
  vi.mocked(getLatestPrices).mockReturnValue(prices());
});

afterEach(async () => {
  if (userIds.length === 0) return;
  await pool.query("ALTER TABLE wallet_ledger DISABLE TRIGGER USER");
  await pool.query("ALTER TABLE metal_ledger  DISABLE TRIGGER USER");
  try {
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

// ── 1. Top-up approval ─────────────────────────────────────────────────────────

describe("top-up approval", () => {
  it("credits the wallet exactly once (double approve is idempotent) and pays no commission", async () => {
    const sponsor = await newUser();
    const member = await newUser(sponsor);
    const depId = await pendingTopup(member, "10000.00");

    const first = await approveDeposit(depId, sponsor);
    const second = await approveDeposit(depId, sponsor); // replay

    expect(first.status).toBe("approved");
    expect(second.id).toBe(first.id);
    expect(second.status).toBe("approved");
    // A top-up carries no metal, rate or grams
    expect(first).toMatchObject({ kind: "topup", metal: null, grams_credited: null, locked_rate: null });

    // Exactly one wallet_ledger row, with the right running balance
    const wl = await pool.query<{ entry_type: string; direction: string; amount_inr: string; balance_after: string; ref_type: string; ref_id: string }>(
      `SELECT entry_type, direction, amount_inr, balance_after, ref_type, ref_id
       FROM wallet_ledger WHERE user_id = $1`, [member]);
    expect(wl.rows).toHaveLength(1);
    expect(wl.rows[0]).toEqual({
      entry_type: "deposit", direction: "credit", amount_inr: "10000.00",
      balance_after: "10000.00", ref_type: "deposit", ref_id: depId,
    });
    expect(await wallet(member)).toBe("10000.00");

    // One status-history row and one audit row — the replay wrote neither
    expect(await count(`deposit_status_history WHERE deposit_id = $1`, [depId])).toBe("1");
    expect(await count(`audit_logs WHERE entity_id = $1 AND action = 'approve_deposit'`, [depId])).toBe("1");

    // No metal and no commission: the sponsor earns only when the member buys
    expect(await count(`metal_ledger WHERE user_id = $1`, [member])).toBe("0");
    expect(await holding(member, "gold")).toBeUndefined();
    expect(await count(`commissions WHERE deposit_id = $1 OR source_user_id = $2`, [depId, member])).toBe("0");
    expect(await count(`wallet_ledger WHERE user_id = $1`, [sponsor])).toBe("0");
    expect(await count(`notifications WHERE user_id = $1`, [sponsor])).toBe("0");
  });

  it("computes balance_after from the existing wallet balance on a later top-up", async () => {
    const member = await newUser();
    await approveDeposit(await pendingTopup(member, "10000.00"), member);
    const dep2 = await pendingTopup(member, "2500.50");
    await approveDeposit(dep2, member);

    const wl = await pool.query<{ amount_inr: string; balance_after: string }>(
      `SELECT amount_inr, balance_after FROM wallet_ledger WHERE user_id = $1 AND ref_id = $2`,
      [member, dep2]);
    expect(wl.rows).toEqual([{ amount_inr: "2500.50", balance_after: "12500.50" }]);
    expect(await wallet(member)).toBe("12500.50");
  });

  it("refuses to approve a purchase row (404) — only top-ups go through approval", async () => {
    const member = await newUser();
    await fundWallet(member, "10000.00");
    const purchase = await createPurchase({
      userId: member, product: "investment", metal: "gold", amountInr: "10000.00",
    });
    await expect(approveDeposit(purchase.id, member)).rejects.toMatchObject({
      statusCode: 404, code: "NOT_FOUND",
    });
    expect(await wallet(member)).toBe("0.00"); // not re-credited
  });
});

// ── 2. Investment purchase ─────────────────────────────────────────────────────

describe("investment purchase", () => {
  it("debits the wallet, credits floor6 grams, pays the upline and sets the lock-in", async () => {
    const l2 = await newUser();
    const l1 = await newUser(l2);
    const buyer = await newUser(l1);

    // Fund through the real top-up path so the two halves are tested end to end.
    await approveDeposit(await pendingTopup(buyer, "25000.00"), l1);
    expect(await wallet(buyer)).toBe("25000.00");

    const p = await createPurchase({
      userId: buyer, product: "investment", metal: "gold", amountInr: "10000.00",
    });

    // Purchase row: created already approved, no UTR, floor6(10000 / 6000) grams
    expect(p).toMatchObject({
      kind: "purchase", product: "investment", metal: "gold", status: "approved",
      amount_inr: "10000.00", locked_rate: GOLD_BUY, grams_credited: "1.666666",
      utr: null, quantity: null, unit_weight: null,
    });

    // Wallet debited by exactly the amount
    const debit = await pool.query<{ entry_type: string; direction: string; amount_inr: string; balance_after: string; ref_type: string }>(
      `SELECT entry_type, direction, amount_inr, balance_after, ref_type
       FROM wallet_ledger WHERE user_id = $1 AND ref_id = $2`, [buyer, p.id]);
    expect(debit.rows).toEqual([{
      entry_type: "purchase", direction: "debit", amount_inr: "10000.00",
      balance_after: "15000.00", ref_type: "deposit",
    }]);
    expect(await wallet(buyer)).toBe("15000.00");

    // Holding credited with the floored grams
    const ml = await pool.query<{ entry_type: string; direction: string; metal: string; grams: string; balance_after: string; ref_type: string }>(
      `SELECT entry_type, direction, metal, grams, balance_after, ref_type
       FROM metal_ledger WHERE user_id = $1 AND ref_id = $2`, [buyer, p.id]);
    expect(ml.rows).toEqual([{
      entry_type: "purchase", direction: "credit", metal: "gold", grams: "1.666666",
      balance_after: "1.666666", ref_type: "deposit",
    }]);
    expect(await holding(buyer, "gold")).toBe("1.666666");

    // Commissions hang off the purchase row: L1 5% = 500, L2 2% = 200
    const comms = await pool.query<{ earner_id: string; source_user_id: string; level: number; amount_inr: string; payout_form: string }>(
      `SELECT earner_id, source_user_id, level, amount_inr, payout_form
       FROM commissions WHERE deposit_id = $1 ORDER BY level`, [p.id]);
    expect(comms.rows).toEqual([
      { earner_id: l1, source_user_id: buyer, level: 1, amount_inr: "500.00", payout_form: "inr_wallet" },
      { earner_id: l2, source_user_id: buyer, level: 2, amount_inr: "200.00", payout_form: "inr_wallet" },
    ]);
    expect(await wallet(l1)).toBe("500.00");
    expect(await wallet(l2)).toBe("200.00");

    // Lock-in: locked_until = purchase time + purchase.lock_in_days (from settings)
    const lock = await pool.query<{ days: string; exact: boolean; fresh: boolean }>(
      `SELECT s.value #>> '{}' AS days,
              d.locked_until = d.credited_at + make_interval(days => (s.value #>> '{}')::int) AS exact,
              abs(extract(epoch FROM (now() - d.credited_at))) < 60 AS fresh
       FROM deposits d, settings s
       WHERE d.id = $1 AND s.key = 'purchase.lock_in_days'`, [p.id]);
    expect(lock.rows[0].days).toBe("180"); // seeded default this suite relies on
    expect(lock.rows[0].exact).toBe(true);
    expect(lock.rows[0].fresh).toBe(true);
    // …and from the caller's side: ≈ now + 180 days (2 h slack for clock/DST skew)
    const expected = Date.now() + 180 * 86_400_000;
    expect(Math.abs(new Date(p.locked_until!).getTime() - expected)).toBeLessThan(2 * 3_600_000);

    // Buyer notification + audit row
    expect(await count(`notifications WHERE user_id = $1 AND type = 'purchase_completed' AND ref_id = $2`, [buyer, p.id])).toBe("1");
    expect(await count(`audit_logs WHERE entity_id = $1 AND action = 'purchase' AND actor_id = $2`, [p.id, buyer])).toBe("1");
  });

  it("enforces the per-asset investment limits from settings", async () => {
    const buyer = await newUser();
    await fundWallet(buyer, "600000.00");
    // gold: min 1000, max 500000 (seeded defaults)
    await expect(
      createPurchase({ userId: buyer, product: "investment", metal: "gold", amountInr: "999.99" })
    ).rejects.toMatchObject({ statusCode: 400, code: "AMOUNT_TOO_LOW" });
    await expect(
      createPurchase({ userId: buyer, product: "investment", metal: "gold", amountInr: "500000.01" })
    ).rejects.toMatchObject({ statusCode: 400, code: "AMOUNT_TOO_HIGH" });
    expect(await wallet(buyer)).toBe("600000.00");
    expect(await count(`deposits WHERE user_id = $1`, [buyer])).toBe("0");
  });
});

// ── 3. Coins and bars ──────────────────────────────────────────────────────────

describe("coin purchase", () => {
  it("gold_coin 0.5 g × 2 credits 1.000000 g and charges ceil2(1 × buy_price)", async () => {
    // A rate with sub-paisa digits so rounding UP is observable:
    // 1 × 6000.1234 = 6000.1234 → ceil2 = 6000.13 (half-up would give 6000.12)
    vi.mocked(getLatestPrices).mockReturnValue(prices({ goldBuy: "6000.1234" }));
    const sponsor = await newUser();
    const buyer = await newUser(sponsor);
    await fundWallet(buyer, "7000.00");

    const p = await createPurchase({ userId: buyer, product: "gold_coin", unitWeight: "0.5", quantity: 2 });

    expect(p).toMatchObject({
      kind: "purchase", product: "gold_coin", metal: "gold", status: "approved",
      quantity: 2, unit_weight: "0.500000", grams_credited: "1.000000",
      locked_rate: "6000.1234", amount_inr: "6000.13",
    });
    expect(await holding(buyer, "gold")).toBe("1.000000");
    // 7000.00 − 6000.13
    expect(await wallet(buyer)).toBe("999.87");
    // L1 commission: floor2(5% × 6000.13) = floor2(300.0065) = 300.00
    const comm = await pool.query<{ amount_inr: string }>(
      `SELECT amount_inr FROM commissions WHERE deposit_id = $1 AND earner_id = $2`, [p.id, sponsor]);
    expect(comm.rows).toEqual([{ amount_inr: "300.00" }]);
  });

  it("at a whole-rupee rate, 0.5 g × 2 costs exactly 1 × buy_price", async () => {
    const buyer = await newUser();
    await fundWallet(buyer, "6000.00");
    const p = await createPurchase({ userId: buyer, product: "gold_coin", unitWeight: "0.5", quantity: 2 });
    expect(p.grams_credited).toBe("1.000000");
    expect(p.amount_inr).toBe("6000.00");
    expect(await wallet(buyer)).toBe("0.00");
  });

  it("rejects a weight that is not on sale with INVALID_WEIGHT and writes nothing", async () => {
    const sponsor = await newUser();
    const buyer = await newUser(sponsor);
    await fundWallet(buyer, "10000.00");

    await expect(
      createPurchase({ userId: buyer, product: "gold_coin", unitWeight: "0.7", quantity: 1 })
    ).rejects.toMatchObject({ statusCode: 400, code: "INVALID_WEIGHT" });
    // 20 g is a gold BAR size, not a gold coin size
    await expect(
      createPurchase({ userId: buyer, product: "gold_coin", unitWeight: "20", quantity: 1 })
    ).rejects.toMatchObject({ statusCode: 400, code: "INVALID_WEIGHT" });

    expect(await count(`deposits WHERE user_id = $1`, [buyer])).toBe("0");
    expect(await count(`metal_ledger WHERE user_id = $1`, [buyer])).toBe("0");
    expect(await wallet(buyer)).toBe("10000.00");
  });
});

// ── 4. Insufficient wallet ─────────────────────────────────────────────────────

describe("insufficient wallet", () => {
  it("fails with INSUFFICIENT_WALLET_BALANCE one paisa short and writes nothing", async () => {
    const sponsor = await newUser();
    const buyer = await newUser(sponsor);
    await fundWallet(buyer, "9999.99");

    await expect(
      createPurchase({ userId: buyer, product: "investment", metal: "gold", amountInr: "10000.00" })
    ).rejects.toMatchObject({ statusCode: 400, code: "INSUFFICIENT_WALLET_BALANCE" });

    await expectNothingWritten(buyer, sponsor, "9999.99");
    expect(await count(`wallet_ledger WHERE user_id = $1`, [buyer])).toBe("1"); // the funding row only
  });

  it("fails the same way for a member who has never had a wallet", async () => {
    const sponsor = await newUser();
    const buyer = await newUser(sponsor);

    await expect(
      createPurchase({ userId: buyer, product: "gold_coin", unitWeight: "1", quantity: 1 })
    ).rejects.toMatchObject({ statusCode: 400, code: "INSUFFICIENT_WALLET_BALANCE" });

    await expectNothingWritten(buyer, sponsor, undefined);
    expect(await count(`wallet_ledger WHERE user_id = $1`, [buyer])).toBe("0");
  });
});

// ── 5. Stale / missing price ───────────────────────────────────────────────────

describe("price guards", () => {
  it("fails with PRICE_STALE (503) and writes nothing when the price is stale", async () => {
    vi.mocked(getLatestPrices).mockReturnValue(prices({ stale: true }));
    const sponsor = await newUser();
    const buyer = await newUser(sponsor);
    await fundWallet(buyer, "10000.00");

    await expect(
      createPurchase({ userId: buyer, product: "investment", metal: "gold", amountInr: "10000.00" })
    ).rejects.toMatchObject({ statusCode: 503, code: "PRICE_STALE" });
    await expect(
      createPurchase({ userId: buyer, product: "gold_coin", unitWeight: "1", quantity: 1 })
    ).rejects.toMatchObject({ statusCode: 503, code: "PRICE_STALE" });

    await expectNothingWritten(buyer, sponsor, "10000.00");
  });

  it("fails with PRICE_UNAVAILABLE (503) when there is no price for the asset", async () => {
    const buyer = await newUser();
    await fundWallet(buyer, "10000.00");
    // The default mock has usdt: null
    await expect(
      createPurchase({ userId: buyer, product: "investment", metal: "usdt", amountInr: "10000.00" })
    ).rejects.toMatchObject({ statusCode: 503, code: "PRICE_UNAVAILABLE" });
    expect(await wallet(buyer)).toBe("10000.00");
    expect(await count(`deposits WHERE user_id = $1`, [buyer])).toBe("0");
  });
});

// ── 6. Lock-in on sell-back ────────────────────────────────────────────────────

describe("sell-back lock-in", () => {
  it("refuses to sell locked units (HOLDINGS_LOCKED), then allows it once locked_until has passed", async () => {
    const buyer = await newUser(null, true); // KYC-verified, so only the lock-in can block
    await fundWallet(buyer, "12000.00");
    const p = await createPurchase({
      userId: buyer, product: "investment", metal: "gold", amountInr: "12000.00",
    });
    expect(p.grams_credited).toBe("2.000000");
    expect(new Date(p.locked_until!).getTime()).toBeGreaterThan(Date.now());

    // Every gram is inside the lock-in window → nothing is sellable
    await expect(
      requestSellBack({ userId: buyer, metal: "gold", amountInr: "1000.00" })
    ).rejects.toMatchObject({ statusCode: 400, code: "HOLDINGS_LOCKED" });
    expect(await holding(buyer, "gold")).toBe("2.000000");
    expect(await count(`withdrawals WHERE user_id = $1`, [buyer])).toBe("0");
    expect(await count(`metal_ledger WHERE user_id = $1 AND entry_type = 'sell_back'`, [buyer])).toBe("0");

    // Lock-in expires
    await pool.query(`UPDATE deposits SET locked_until = now() - interval '1 minute' WHERE id = $1`, [p.id]);

    const w = await requestSellBack({ userId: buyer, metal: "gold", amountInr: "1000.00" });
    // grams sold = ceil6(1000 / 5880) = 0.170069
    expect(w).toMatchObject({
      kind: "sell_back", metal: "gold", status: "pending",
      amount_inr: "1000.00", grams: "0.170069", sell_rate: GOLD_SELL,
    });
    // 2.000000 − 0.170069
    expect(await holding(buyer, "gold")).toBe("1.829931");
  });

  it("only the still-locked purchase is held back when an older one has unlocked", async () => {
    const buyer = await newUser(null, true);
    await fundWallet(buyer, "12000.00");
    const older = await createPurchase({ userId: buyer, product: "investment", metal: "gold", amountInr: "6000.00" });
    await createPurchase({ userId: buyer, product: "investment", metal: "gold", amountInr: "6000.00" });
    await pool.query(`UPDATE deposits SET locked_until = now() - interval '1 minute' WHERE id = $1`, [older.id]);
    // Held 2 g: 1 g unlocked, 1 g locked. 1 g sells for 5880.00.

    // ₹5880.01 needs ceil6(5880.01 / 5880) = 1.000002 g > 1 sellable gram
    await expect(
      requestSellBack({ userId: buyer, metal: "gold", amountInr: "5880.01" })
    ).rejects.toMatchObject({ statusCode: 400, code: "HOLDINGS_LOCKED" });
    expect(await holding(buyer, "gold")).toBe("2.000000");

    // Exactly the unlocked gram is sellable
    const w = await requestSellBack({ userId: buyer, metal: "gold", amountInr: "5880.00" });
    expect(w.grams).toBe("1.000000");
    expect(await holding(buyer, "gold")).toBe("1.000000");
  });
});

// ── 7. Diamond VIP ─────────────────────────────────────────────────────────────

describe("diamond investment", () => {
  beforeEach(() => {
    vi.mocked(getLatestPrices).mockReturnValue(prices({ diamond: true }));
  });

  it("rejects an investment below the ₹100000 minimum with AMOUNT_TOO_LOW", async () => {
    const buyer = await newUser();
    await fundWallet(buyer, "200000.00");

    await expect(
      createPurchase({ userId: buyer, product: "investment", metal: "diamond", amountInr: "99999.99" })
    ).rejects.toMatchObject({ statusCode: 400, code: "AMOUNT_TOO_LOW" });

    expect(await count(`deposits WHERE user_id = $1`, [buyer])).toBe("0");
    expect(await holding(buyer, "diamond")).toBeUndefined();
    expect(await wallet(buyer)).toBe("200000.00");
  });

  it("₹100000 at 55000/ct credits floor6(100000 / 55000) = 1.818181 ct", async () => {
    const sponsor = await newUser();
    const buyer = await newUser(sponsor);
    await fundWallet(buyer, "100000.00");

    const p = await createPurchase({
      userId: buyer, product: "investment", metal: "diamond", amountInr: "100000.00",
    });

    expect(p).toMatchObject({
      kind: "purchase", product: "investment", metal: "diamond", status: "approved",
      amount_inr: "100000.00", locked_rate: DIAMOND_BUY, grams_credited: "1.818181",
      price_id: null, // diamond is admin-priced; there is no stored price row
    });
    expect(await holding(buyer, "diamond")).toBe("1.818181");
    expect(await holding(buyer, "gold")).toBeUndefined();
    expect(await wallet(buyer)).toBe("0.00");

    const ml = await pool.query<{ metal: string; entry_type: string; grams: string; balance_after: string }>(
      `SELECT metal, entry_type, grams, balance_after FROM metal_ledger WHERE user_id = $1`, [buyer]);
    expect(ml.rows).toEqual([
      { metal: "diamond", entry_type: "purchase", grams: "1.818181", balance_after: "1.818181" },
    ]);

    // Upline is paid on diamond purchases too: 5% of 100000
    const comm = await pool.query<{ amount_inr: string }>(
      `SELECT amount_inr FROM commissions WHERE deposit_id = $1 AND earner_id = $2`, [p.id, sponsor]);
    expect(comm.rows).toEqual([{ amount_inr: "5000.00" }]);
  });
});
