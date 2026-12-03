// Parameterized SQL only — no business logic.
import type { TxClient } from "../db/tx";
import type { MetalLedgerRow, WalletLedgerRow, HoldingRow, Metal, Direction } from "../types";

// ── Holdings ──────────────────────────────────────────────────────────────────

/**
 * Upsert a holdings row (creating it if absent) then immediately lock it with
 * FOR UPDATE.  Must be called inside a transaction.  Call for ALL affected
 * users in ascending user_id order before any ledger write to prevent
 * deadlocks.
 */
export async function ensureAndLockHolding(
  client: TxClient,
  userId: string,
  metal: Metal
): Promise<HoldingRow> {
  // INSERT … ON CONFLICT DO NOTHING materialises the row; the subsequent
  // SELECT … FOR UPDATE then acquires the lock.
  await client.query(
    `INSERT INTO holdings (user_id, metal, grams, invested_inr)
     VALUES ($1, $2, 0, 0)
     ON CONFLICT (user_id, metal) DO NOTHING`,
    [userId, metal]
  );
  const row = await client.queryOne<HoldingRow>(
    `SELECT * FROM holdings WHERE user_id = $1 AND metal = $2 FOR UPDATE`,
    [userId, metal]
  );
  if (!row) throw new Error(`ensureAndLockHolding: failed to lock holding for ${userId}/${metal}`);
  return row;
}

export async function updateHolding(
  client: TxClient,
  userId: string,
  metal: Metal,
  deltaGrams: string,
  deltaInvestedInr: string
): Promise<void> {
  await client.query(
    `UPDATE holdings
     SET grams        = grams        + $1::numeric,
         invested_inr = invested_inr + $2::numeric,
         updated_at   = now()
     WHERE user_id = $3 AND metal = $4`,
    [deltaGrams, deltaInvestedInr, userId, metal]
  );
}

// ── Wallet balances ────────────────────────────────────────────────────────────

export interface WalletBalanceRow {
  user_id: string;
  balance_inr: string;
}

/**
 * Upsert a wallet_balances row then lock it FOR UPDATE.
 * Must be called inside a transaction, in ascending user_id order.
 */
export async function ensureAndLockWalletBalance(
  client: TxClient,
  userId: string
): Promise<WalletBalanceRow> {
  await client.query(
    `INSERT INTO wallet_balances (user_id, balance_inr)
     VALUES ($1, 0)
     ON CONFLICT (user_id) DO NOTHING`,
    [userId]
  );
  const row = await client.queryOne<WalletBalanceRow>(
    `SELECT * FROM wallet_balances WHERE user_id = $1 FOR UPDATE`,
    [userId]
  );
  if (!row) throw new Error(`ensureAndLockWalletBalance: failed to lock wallet for ${userId}`);
  return row;
}

export async function updateWalletBalance(
  client: TxClient,
  userId: string,
  deltaInr: string
): Promise<void> {
  await client.query(
    `UPDATE wallet_balances
     SET balance_inr = balance_inr + $1::numeric,
         updated_at  = now()
     WHERE user_id = $2`,
    [deltaInr, userId]
  );
}

// ── Metal ledger ───────────────────────────────────────────────────────────────

export interface InsertMetalLedgerInput {
  userId: string;
  metal: Metal;
  entryType: string;
  direction: Direction;
  grams: string;
  balanceAfter: string;
  refType: string | null;
  refId: string | null;
}

export async function insertMetalLedger(
  client: TxClient,
  input: InsertMetalLedgerInput
): Promise<MetalLedgerRow> {
  const row = await client.queryOne<MetalLedgerRow>(
    `INSERT INTO metal_ledger
       (user_id, metal, entry_type, direction, grams, balance_after, ref_type, ref_id)
     VALUES ($1, $2, $3, $4, $5::numeric, $6::numeric, $7, $8)
     RETURNING *`,
    [
      input.userId,
      input.metal,
      input.entryType,
      input.direction,
      input.grams,
      input.balanceAfter,
      input.refType,
      input.refId,
    ]
  );
  if (!row) throw new Error("insertMetalLedger: no row returned");
  return row;
}

// ── Wallet ledger ─────────────────────────────────────────────────────────────

export interface InsertWalletLedgerInput {
  userId: string;
  entryType: string;
  direction: Direction;
  amountInr: string;
  balanceAfter: string;
  refType: string | null;
  refId: string | null;
}

export async function insertWalletLedger(
  client: TxClient,
  input: InsertWalletLedgerInput
): Promise<WalletLedgerRow> {
  const row = await client.queryOne<WalletLedgerRow>(
    `INSERT INTO wallet_ledger
       (user_id, entry_type, direction, amount_inr, balance_after, ref_type, ref_id)
     VALUES ($1, $2, $3, $4::numeric, $5::numeric, $6, $7)
     RETURNING *`,
    [
      input.userId,
      input.entryType,
      input.direction,
      input.amountInr,
      input.balanceAfter,
      input.refType,
      input.refId,
    ]
  );
  if (!row) throw new Error("insertWalletLedger: no row returned");
  return row;
}
