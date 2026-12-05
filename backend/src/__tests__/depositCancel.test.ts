/**
 * Integration tests for member-initiated deposit cancellation
 * (cancelUserDeposit). Hits the real Postgres DB (DATABASE_URL from .env).
 *
 * Cancel touches no ledgers, so teardown is a plain FK-safe delete.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { pool } from "../db/pool";
import { cancelUserDeposit } from "../services/deposits/depositService";

let seq = 0;
async function insertUser(): Promise<string> {
  const n = ++seq;
  const r = await pool.query<{ id: string }>(
    `INSERT INTO users (full_name, email, phone, password_hash, referral_code, role, is_active)
     VALUES ($1, $2, $3, '$argon2id$v=19$m=65536,t=3,p=4$test', $4, 'user', true)
     RETURNING id`,
    [`Cancel User ${n}`, `canceluser_${n}_${Date.now()}@example.test`,
     `97${String(n).padStart(8, "0")}`, `CANCELREF${n}T${Date.now()}`]
  );
  return r.rows[0].id;
}

async function insertDeposit(userId: string, status = "pending"): Promise<string> {
  const n = ++seq;
  const r = await pool.query<{ id: string }>(
    `INSERT INTO deposits (user_id, kind, amount_inr, status, utr)
     VALUES ($1, 'topup', 10000.00, $2, $3)
     RETURNING id`,
    [userId, status, `UTR_CANCEL_${n}_${Date.now()}`]
  );
  return r.rows[0].id;
}

/** A completed wallet purchase row (kind = 'purchase'); no ledgers needed here. */
async function insertPurchaseRow(userId: string): Promise<string> {
  const r = await pool.query<{ id: string }>(
    `INSERT INTO deposits (user_id, kind, product, metal, amount_inr, status, locked_rate, grams_credited)
     VALUES ($1, 'purchase', 'investment', 'gold', 10000.00, 'approved', 6000.0000, 1.666666)
     RETURNING id`,
    [userId]
  );
  return r.rows[0].id;
}

describe("cancelUserDeposit", () => {
  let userId: string;
  let otherId: string;
  const depositIds: string[] = [];

  beforeEach(async () => {
    userId = await insertUser();
    otherId = await insertUser();
  });

  afterEach(async () => {
    await pool.query(`DELETE FROM deposit_status_history WHERE deposit_id = ANY($1::uuid[])`, [depositIds]);
    await pool.query(`DELETE FROM audit_logs           WHERE entity_id  = ANY($1::uuid[])`, [depositIds]);
    await pool.query(`DELETE FROM deposits             WHERE id         = ANY($1::uuid[])`, [depositIds]);
    await pool.query(`DELETE FROM notifications WHERE user_id = ANY($1::uuid[])`, [[userId, otherId]]);
    await pool.query(`DELETE FROM users                WHERE id = ANY($1::uuid[])`, [[userId, otherId]]);
    depositIds.length = 0;
  });

  it("cancels a pending deposit and records status history", async () => {
    const id = await insertDeposit(userId); depositIds.push(id);

    const result = await cancelUserDeposit(userId, id);
    expect(result.status).toBe("cancelled");

    const dep = await pool.query<{ status: string }>(`SELECT status FROM deposits WHERE id = $1`, [id]);
    expect(dep.rows[0].status).toBe("cancelled");

    const hist = await pool.query<{ from_status: string; to_status: string; actor_id: string }>(
      `SELECT from_status, to_status, actor_id FROM deposit_status_history WHERE deposit_id = $1`,
      [id]
    );
    expect(hist.rows).toHaveLength(1);
    expect(hist.rows[0]).toMatchObject({ from_status: "pending", to_status: "cancelled", actor_id: userId });
  });

  it("is idempotent — cancelling an already-cancelled deposit returns it, no new history", async () => {
    const id = await insertDeposit(userId); depositIds.push(id);
    await cancelUserDeposit(userId, id);
    const again = await cancelUserDeposit(userId, id);
    expect(again.status).toBe("cancelled");

    const hist = await pool.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM deposit_status_history WHERE deposit_id = $1`, [id]
    );
    expect(Number(hist.rows[0].cnt)).toBe(1);
  });

  it("rejects cancelling a non-pending deposit with 409", async () => {
    const id = await insertDeposit(userId, "approved"); depositIds.push(id);
    await expect(cancelUserDeposit(userId, id)).rejects.toMatchObject({
      statusCode: 409,
      code: "DEPOSIT_NOT_PENDING",
    });
    const dep = await pool.query<{ status: string }>(`SELECT status FROM deposits WHERE id = $1`, [id]);
    expect(dep.rows[0].status).toBe("approved");
  });

  it("returns 404 (not 403) when cancelling another user's deposit", async () => {
    const id = await insertDeposit(otherId); depositIds.push(id);
    await expect(cancelUserDeposit(userId, id)).rejects.toMatchObject({
      statusCode: 404,
      code: "NOT_FOUND",
    });
    const dep = await pool.query<{ status: string }>(`SELECT status FROM deposits WHERE id = $1`, [id]);
    expect(dep.rows[0].status).toBe("pending"); // untouched
  });

  it("returns 404 for a purchase row — only wallet top-ups can be cancelled", async () => {
    const id = await insertPurchaseRow(userId); depositIds.push(id);
    await expect(cancelUserDeposit(userId, id)).rejects.toMatchObject({
      statusCode: 404,
      code: "NOT_FOUND",
    });
    const dep = await pool.query<{ status: string }>(`SELECT status FROM deposits WHERE id = $1`, [id]);
    expect(dep.rows[0].status).toBe("approved"); // untouched
    const hist = await pool.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM deposit_status_history WHERE deposit_id = $1`, [id]
    );
    expect(hist.rows[0].cnt).toBe("0");
  });
});
