/**
 * Integration tests for the read-only wallet/ledger views (hits the real DB).
 * Seeds its own users + ledger rows; no shared seed state touched.
 */
import { describe, it, expect, afterEach } from "vitest";
import { pool } from "../db/pool";
import {
  getWalletSummary,
  listWalletLedger,
  countWalletLedger,
  listMetalLedger,
  countMetalLedger,
} from "../queries/wallet";

let seq = 0;
const userIds: string[] = [];

async function makeUser(): Promise<string> {
  const n = ++seq;
  const r = await pool.query<{ id: string }>(
    `INSERT INTO users (full_name, email, phone, password_hash, referral_code, role, is_active)
     VALUES ($1, $2, $3, '$argon2id$v=19$m=65536,t=3,p=4$test', $4, 'user', true)
     RETURNING id`,
    [`Wallet User ${n}`, `walletuser_${n}_${Date.now()}@example.test`,
     `95${String(n).padStart(8, "0")}`, `WLTREF${n}T${Date.now()}`]
  );
  const id = r.rows[0].id;
  userIds.push(id);
  return id;
}

async function wl(userId: string, entryType: string, direction: "credit" | "debit", amount: string, balanceAfter: string): Promise<void> {
  await pool.query(
    `INSERT INTO wallet_ledger (user_id, entry_type, direction, amount_inr, balance_after)
     VALUES ($1, $2, $3, $4::numeric, $5::numeric)`,
    [userId, entryType, direction, amount, balanceAfter]
  );
}
async function ml(userId: string, metal: string, entryType: string, direction: "credit" | "debit", grams: string, balanceAfter: string): Promise<void> {
  await pool.query(
    `INSERT INTO metal_ledger (user_id, metal, entry_type, direction, grams, balance_after)
     VALUES ($1, $2, $3, $4, $5::numeric, $6::numeric)`,
    [userId, metal, entryType, direction, grams, balanceAfter]
  );
}

afterEach(async () => {
  if (userIds.length === 0) return;
  await pool.query("ALTER TABLE wallet_ledger DISABLE TRIGGER USER");
  await pool.query("ALTER TABLE metal_ledger  DISABLE TRIGGER USER");
  try {
    await pool.query(`DELETE FROM wallet_ledger   WHERE user_id = ANY($1::uuid[])`, [userIds]);
    await pool.query(`DELETE FROM metal_ledger    WHERE user_id = ANY($1::uuid[])`, [userIds]);
    await pool.query(`DELETE FROM holdings        WHERE user_id = ANY($1::uuid[])`, [userIds]);
    await pool.query(`DELETE FROM wallet_balances WHERE user_id = ANY($1::uuid[])`, [userIds]);
    await pool.query(`DELETE FROM notifications WHERE user_id = ANY($1::uuid[])`, [userIds]);
    await pool.query(`DELETE FROM users           WHERE id = ANY($1::uuid[])`, [userIds]);
  } finally {
    await pool.query("ALTER TABLE wallet_ledger ENABLE TRIGGER USER");
    await pool.query("ALTER TABLE metal_ledger  ENABLE TRIGGER USER");
  }
  userIds.length = 0;
});

describe("getWalletSummary", () => {
  it("computes balance, total in/out, earnings and holds the ledger invariant", async () => {
    const u = await makeUser();
    // adjustment +10000, commission +500, withdrawal -3000  → balance 7500
    await wl(u, "adjustment", "credit", "10000.00", "10000.00");
    await wl(u, "commission", "credit", "500.00", "10500.00");
    await wl(u, "withdrawal", "debit", "3000.00", "7500.00");
    await pool.query(
      `INSERT INTO wallet_balances (user_id, balance_inr) VALUES ($1, 7500.00)
       ON CONFLICT (user_id) DO UPDATE SET balance_inr = 7500.00`, [u]);

    const s = await getWalletSummary(u);
    expect(s.total_in_inr).toBe("10500.00");   // 10000 + 500
    expect(s.total_out_inr).toBe("3000.00");
    expect(s.earnings_inr).toBe("500.00");      // commission only, not the adjustment
    expect(s.balance_inr).toBe("7500.00");

    // Invariant: ledger sum == maintained balance (CLAUDE.md)
    const net = Number(s.total_in_inr) - Number(s.total_out_inr);
    expect(net).toBeCloseTo(Number(s.balance_inr), 2);
  });

  it("returns zeros + empty holdings for a fresh user", async () => {
    const u = await makeUser();
    const s = await getWalletSummary(u);
    expect(s).toMatchObject({ balance_inr: "0.00", total_in_inr: "0", total_out_inr: "0", earnings_inr: "0" });
    expect(s.holdings).toEqual([]);
  });
});

describe("listWalletLedger", () => {
  it("is user-scoped, paginates newest-first, and filters by entry_type", async () => {
    const u = await makeUser();
    const other = await makeUser();
    await wl(u, "adjustment", "credit", "1000.00", "1000.00");
    await wl(u, "commission", "credit", "200.00", "1200.00");
    await wl(u, "withdrawal", "debit", "300.00", "900.00");
    await wl(other, "adjustment", "credit", "9999.00", "9999.00"); // must not leak

    expect(await countWalletLedger(u)).toBe(3);
    const all = await listWalletLedger(u, 20, 0);
    expect(all).toHaveLength(3);
    expect(all.every((r) => r.user_id === u)).toBe(true);
    // newest first
    expect(all[0].entry_type).toBe("withdrawal");

    const comm = await listWalletLedger(u, 20, 0, "commission");
    expect(comm).toHaveLength(1);
    expect(comm[0].entry_type).toBe("commission");
    expect(await countWalletLedger(u, "commission")).toBe(1);

    // pagination
    const page2 = await listWalletLedger(u, 2, 2);
    expect(page2).toHaveLength(1);
  });
});

describe("listMetalLedger", () => {
  it("filters by metal (per-metal running balance stays coherent)", async () => {
    const u = await makeUser();
    await ml(u, "gold", "deposit_credit", "credit", "1.500000", "1.500000");
    await ml(u, "gold", "commission", "credit", "0.050000", "1.550000");
    await ml(u, "silver", "deposit_credit", "credit", "10.000000", "10.000000");

    expect(await countMetalLedger(u, "gold")).toBe(2);
    expect(await countMetalLedger(u, "silver")).toBe(1);
    const gold = await listMetalLedger(u, 20, 0, "gold");
    expect(gold).toHaveLength(2);
    expect(gold.every((r) => r.metal === "gold")).toBe(true);
  });
});
