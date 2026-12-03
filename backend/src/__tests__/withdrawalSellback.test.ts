/**
 * Integration tests for metal sell-back withdrawals (hits the real DB; price
 * service mocked). Money model: hold metal at the locked sell rate on request;
 * reject/cancel refund the grams.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { pool } from "../db/pool";
import type { PriceBroadcast } from "../types";

vi.mock("../services/prices/priceService", () => ({ getLatestPrices: vi.fn() }));
import { getLatestPrices } from "../services/prices/priceService";
import {
  requestSellBack,
  cancelWithdrawal,
  approveWithdrawal,
  markWithdrawalPaid,
  rejectWithdrawal,
} from "../services/withdrawals/withdrawalService";
import { generateReferralCode } from "../lib/hash";

const SELL_RATE = "6000.0000";

function prices(stale = false): PriceBroadcast {
  const ts = new Date().toISOString();
  const snap = (metal: "gold" | "silver", sell: string) => ({
    metal, buy_price: sell, sell_price: sell, inr_per_gram_raw: sell,
    fetched_at: ts, source: "fake", is_stale: stale,
  });
  return {
    gold:     snap("gold",   SELL_RATE),
    silver:   snap("silver", "75.0000"),
    platinum: null,
    usdt:     null,
    broadcast_at: ts,
  };
}

let seq = 0;
const userIds: string[] = [];

async function makeUserWithGold(grams: string, kyc = true): Promise<string> {
  const n = ++seq;
  const r = await pool.query<{ id: string }>(
    `INSERT INTO users (full_name, email, phone, password_hash, referral_code, role, is_active, kyc_verified_at)
     VALUES ($1,$2,$3,'$argon2id$v=19$m=65536,t=3,p=4$test',$4,'user',true,$5) RETURNING id`,
    [`SB User ${n}`, `sbuser_${n}_${Date.now()}@example.test`, `94${String(n).padStart(8,"0")}`,
     `SBREF${n}T${Date.now()}`, kyc ? new Date() : null]
  );
  const id = r.rows[0].id;
  userIds.push(id);
  await pool.query(
    `INSERT INTO holdings (user_id, metal, grams, invested_inr) VALUES ($1,'gold',$2::numeric,10000)
     ON CONFLICT (user_id,metal) DO UPDATE SET grams=$2::numeric`, [id, grams]);
  await pool.query(
    `INSERT INTO metal_ledger (user_id, metal, entry_type, direction, grams, balance_after)
     VALUES ($1,'gold','deposit_credit','credit',$2::numeric,$2::numeric)`, [id, grams]);
  return id;
}

async function goldGrams(userId: string): Promise<string> {
  const r = await pool.query<{ grams: string }>(
    `SELECT grams FROM holdings WHERE user_id=$1 AND metal='gold'`, [userId]);
  return r.rows[0].grams;
}

beforeEach(() => { vi.mocked(getLatestPrices).mockReturnValue(prices(false)); });

afterEach(async () => {
  if (userIds.length === 0) return;
  await pool.query("ALTER TABLE metal_ledger DISABLE TRIGGER USER");
  await pool.query("ALTER TABLE wallet_ledger DISABLE TRIGGER USER");
  try {
    await pool.query(`DELETE FROM withdrawal_status_history WHERE withdrawal_id IN (SELECT id FROM withdrawals WHERE user_id = ANY($1::uuid[]))`, [userIds]);
    await pool.query(`DELETE FROM audit_logs WHERE entity_type='withdrawal' AND entity_id IN (SELECT id FROM withdrawals WHERE user_id = ANY($1::uuid[]))`, [userIds]);
    await pool.query(`DELETE FROM withdrawals   WHERE user_id = ANY($1::uuid[])`, [userIds]);
    await pool.query(`DELETE FROM metal_ledger   WHERE user_id = ANY($1::uuid[])`, [userIds]);
    await pool.query(`DELETE FROM wallet_ledger   WHERE user_id = ANY($1::uuid[])`, [userIds]);
    await pool.query(`DELETE FROM holdings        WHERE user_id = ANY($1::uuid[])`, [userIds]);
    await pool.query(`DELETE FROM wallet_balances WHERE user_id = ANY($1::uuid[])`, [userIds]);
    await pool.query(`DELETE FROM notifications WHERE user_id = ANY($1::uuid[])`, [userIds]);
    await pool.query(`DELETE FROM users           WHERE id = ANY($1::uuid[])`, [userIds]);
  } finally {
    await pool.query("ALTER TABLE metal_ledger ENABLE TRIGGER USER");
    await pool.query("ALTER TABLE wallet_ledger ENABLE TRIGGER USER");
  }
  userIds.length = 0;
});

describe("requestSellBack", () => {
  it("debits grams (ROUND_UP) and creates a sell_back pending with the locked rate", async () => {
    const u = await makeUserWithGold("1.000000");
    const w = await requestSellBack({ userId: u, metal: "gold", amountInr: "1200.00" });

    expect(w.kind).toBe("sell_back");
    expect(w.status).toBe("pending");
    expect(w.metal).toBe("gold");
    expect(w.amount_inr).toBe("1200.00");
    expect(w.sell_rate).toBe("6000.0000");
    expect(w.grams).toBe("0.200000"); // ceil6(1200 / 6000)
    expect(await goldGrams(u)).toBe("0.800000");

    const led = await pool.query<{ direction: string; grams: string }>(
      `SELECT direction, grams FROM metal_ledger WHERE user_id=$1 AND entry_type='sell_back'`, [u]);
    expect(led.rows[0]).toMatchObject({ direction: "debit", grams: "0.200000" });
  });

  it("rejects when holdings are insufficient (400)", async () => {
    const u = await makeUserWithGold("1.000000");
    await expect(requestSellBack({ userId: u, metal: "gold", amountInr: "10000.00" }))
      .rejects.toMatchObject({ statusCode: 400, code: "INSUFFICIENT_HOLDINGS" });
    expect(await goldGrams(u)).toBe("1.000000"); // untouched
  });

  it("blocks when the price is stale (503)", async () => {
    vi.mocked(getLatestPrices).mockReturnValue(prices(true));
    const u = await makeUserWithGold("1.000000");
    await expect(requestSellBack({ userId: u, metal: "gold", amountInr: "1000.00" }))
      .rejects.toMatchObject({ statusCode: 503, code: "PRICE_STALE" });
  });

  it("'sell all' at the floored max succeeds (no spurious INSUFFICIENT_HOLDINGS)", async () => {
    // holding 1.000000 g at an odd rate → floored max must be sellable
    vi.mocked(getLatestPrices).mockReturnValue({
      ...prices(false),
      gold: { metal: "gold", buy_price: "6000.0050", sell_price: "6000.0050",
        inr_per_gram_raw: "6000.0050", fetched_at: new Date().toISOString(), source: "fake", is_stale: false },
    });
    const u = await makeUserWithGold("1.000000");
    const max = "6000.00"; // floor2(1.000000 * 6000.0050) = 6000.00
    const w = await requestSellBack({ userId: u, metal: "gold", amountInr: max });
    expect(w.status).toBe("pending");
  });
});

describe("sell-back refunds", () => {
  it("cancel restores the grams", async () => {
    const u = await makeUserWithGold("1.000000");
    const w = await requestSellBack({ userId: u, metal: "gold", amountInr: "1200.00" });
    expect(await goldGrams(u)).toBe("0.800000");

    const c = await cancelWithdrawal(u, w.id);
    expect(c.status).toBe("cancelled");
    expect(await goldGrams(u)).toBe("1.000000");

    const rev = await pool.query<{ direction: string; grams: string }>(
      `SELECT direction, grams FROM metal_ledger WHERE user_id=$1 AND entry_type='reversal'`, [u]);
    expect(rev.rows[0]).toMatchObject({ direction: "credit", grams: "0.200000" });
  });

  it("admin reject restores grams; approve→paid leaves them debited", async () => {
    const u = await makeUserWithGold("2.000000");
    const admin = (await pool.query<{ id: string }>(`SELECT id FROM users WHERE role='super_admin' LIMIT 1`)).rows[0].id;

    const w1 = await requestSellBack({ userId: u, metal: "gold", amountInr: "1200.00" });
    await rejectWithdrawal(w1.id, admin, "bank details invalid");
    expect(await goldGrams(u)).toBe("2.000000"); // refunded

    const w2 = await requestSellBack({ userId: u, metal: "gold", amountInr: "600.00" });
    expect(await goldGrams(u)).toBe("1.900000");
    await approveWithdrawal(w2.id, admin);
    const paid = await markWithdrawalPaid(w2.id, admin, "UTR-SB-1");
    expect(paid.status).toBe("paid");
    expect(await goldGrams(u)).toBe("1.900000"); // grams stay sold
  });
});

describe("generateReferralCode", () => {
  it("always starts with AVG", () => {
    for (let i = 0; i < 20; i++) {
      const code = generateReferralCode();
      expect(code.startsWith("AVG")).toBe(true);
      expect(code.length).toBeGreaterThanOrEqual(7);
    }
  });
});
