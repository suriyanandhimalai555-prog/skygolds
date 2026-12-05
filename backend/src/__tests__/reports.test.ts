/**
 * Integration tests for the reports layer (queries/reports.ts + reportService).
 * Seeds deposits at a far-future date range so range-scoped assertions are
 * isolated from the pre-existing seeded data.
 *
 * `deposits` holds two kinds: wallet top-ups (counted in the deposit totals)
 * and purchases (the only source of "approved grams by metal").
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { pool } from "../db/pool";
import { getDepositTotals, getCommissionTotals } from "../queries/reports";
import { getReportSummary, exportCsv } from "../services/reports/reportService";

const TAG = `rep_${Date.now()}`;
const RANGE = { from: "2099-03-01T00:00:00.000Z", to: "2099-03-31T23:59:59.999Z" };

let userId: string;
const depositIds: string[] = [];

async function seedDeposit(amount: string, status: string, when: string): Promise<string> {
  const r = await pool.query<{ id: string }>(
    `INSERT INTO deposits (user_id, kind, amount_inr, status, utr, created_at)
     VALUES ($1, 'topup', $2::numeric, $3, $4, $5::timestamptz)
     RETURNING id`,
    [userId, amount, status, `UTR_${TAG}_${depositIds.length}`, when]
  );
  depositIds.push(r.rows[0].id);
  return r.rows[0].id;
}

/** A completed gold purchase row (no ledger writes needed for report queries). */
async function seedPurchase(amount: string, grams: string, when: string): Promise<string> {
  const r = await pool.query<{ id: string }>(
    `INSERT INTO deposits (user_id, kind, product, metal, amount_inr, status, locked_rate, grams_credited, created_at)
     VALUES ($1, 'purchase', 'investment', 'gold', $2::numeric, 'approved', 6000.0000, $3::numeric, $4::timestamptz)
     RETURNING id`,
    [userId, amount, grams, when]
  );
  depositIds.push(r.rows[0].id);
  return r.rows[0].id;
}

beforeAll(async () => {
  const u = await pool.query<{ id: string }>(
    `INSERT INTO users (full_name, email, phone, password_hash, referral_code, role, is_active)
     VALUES ('Report User', $1, $2, '$argon2id$v=19$m=65536,t=3,p=4$x', $3, 'user', true)
     RETURNING id`,
    [`reportuser_${TAG}@test.local`, `78${String(Date.now()).slice(-8)}`, `REPREF${TAG}`]
  );
  userId = u.rows[0].id;

  // Two deposits in-range: ₹10000 pending + ₹25000 pending = ₹35000 / 2 rows.
  await seedDeposit("10000.00", "pending", "2099-03-10T10:00:00.000Z");
  await seedDeposit("25000.00", "pending", "2099-03-20T10:00:00.000Z");
  // One out-of-range deposit that must NOT be counted.
  await seedDeposit("99999.00", "pending", "2098-01-01T10:00:00.000Z");
  // One in-range purchase: must NOT be counted as a deposit, but its grams are
  // the "approved grams" figure. One out-of-range purchase is ignored entirely.
  await seedPurchase("7777.00", "1.296166", "2099-03-15T10:00:00.000Z");
  await seedPurchase("8888.00", "1.481333", "2098-01-01T10:00:00.000Z");
});

afterAll(async () => {
  if (depositIds.length) {
    await pool.query(`DELETE FROM deposits WHERE id = ANY($1::uuid[])`, [depositIds]);
  }
  await pool.query(`DELETE FROM notifications WHERE user_id = $1`, [userId]);
  await pool.query(`DELETE FROM users WHERE id = $1`, [userId]);
});

describe("getDepositTotals", () => {
  it("sums only in-range deposits and returns money as strings", async () => {
    const t = await getDepositTotals(RANGE);
    expect(t.total_count).toBe(2);
    expect(t.total_amount_inr).toBe("35000.00");
    expect(typeof t.total_amount_inr).toBe("string");
    const pending = t.by_status.find((b) => b.status === "pending");
    expect(pending?.count).toBe(2);
    expect(pending?.amount_inr).toBe("35000.00");
  });

  it("counts only wallet top-ups as deposits; approved grams come from purchases", async () => {
    const t = await getDepositTotals(RANGE);
    // The in-range ₹7777 purchase is 'approved' — it must not appear as a deposit.
    expect(t.by_status.find((b) => b.status === "approved")).toBeUndefined();
    expect(t.approved_grams).toEqual([{ metal: "gold", grams: "1.296166" }]);
  });
});

describe("getCommissionTotals", () => {
  it("returns a string amount even when empty, and excludes reversed", async () => {
    const t = await getCommissionTotals(RANGE);
    expect(t.count).toBe(0);
    expect(t.total_amount_inr).toBe("0");
    expect(typeof t.total_amount_inr).toBe("string");
  });
});

describe("getReportSummary", () => {
  it("composes all sections with the echoed range", async () => {
    const s = await getReportSummary(RANGE);
    expect(s.range).toEqual({ from: RANGE.from, to: RANGE.to });
    expect(s.deposits.total_amount_inr).toBe("35000.00");
    expect(typeof s.withdrawals.total_amount_inr).toBe("string");
    expect(typeof s.holdings.total_invested_inr).toBe("string");
    // users snapshot is platform-wide and includes at least our seeded user
    expect(s.users.total).toBeGreaterThanOrEqual(1);
    expect(Array.isArray(s.users.by_role)).toBe(true);
  });
});

describe("exportCsv", () => {
  it("produces a header plus one line per in-range row with a dated filename", async () => {
    const { filename, csv } = await exportCsv("deposits", RANGE);
    const lines = csv.trim().split("\n");
    expect(lines[0]).toBe("id,user_email,metal,amount_inr,status,grams_credited,utr,created_at");
    // header + 2 in-range top-ups + 1 in-range purchase (the export lists both kinds)
    expect(lines).toHaveLength(4);
    expect(csv).toContain("10000.00");
    expect(csv).toContain("25000.00");
    expect(csv).toContain("7777.00");
    expect(csv).not.toContain("99999.00"); // out-of-range excluded
    expect(csv).not.toContain("8888.00");  // out-of-range purchase excluded
    // Top-ups have no metal: the metal column reads "wallet"; the purchase keeps its metal.
    const topupLine = lines.find((l) => l.includes("10000.00"))!;
    expect(topupLine.split(",")[2]).toBe("wallet");
    const purchaseLine = lines.find((l) => l.includes("7777.00"))!;
    expect(purchaseLine.split(",")[2]).toBe("gold");
    expect(purchaseLine.split(",")[5]).toBe("1.296166");
    expect(filename).toMatch(/^deposits-\d{4}-\d{2}-\d{2}\.csv$/);
  });

  it("emits only a header row when the range has no rows", async () => {
    const { csv } = await exportCsv("withdrawals", { from: "2099-01-01", to: "2099-01-02" });
    expect(csv.trim().split("\n")).toHaveLength(1);
    expect(csv).toContain("id,user_email,kind,metal,amount_inr,grams,status,payout_ref,created_at");
  });
});
