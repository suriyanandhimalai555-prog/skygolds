// Parameterized SQL only — read-only wallet/ledger views for the member's own data.
import { query, queryOne } from "../db/query";
import { getUserWalletBalance, getUserHoldings } from "./users";
import type { WalletLedgerRow, MetalLedgerRow, HoldingRow, Metal } from "../types";

export interface WalletSummary {
  balance_inr: string;
  total_in_inr: string;
  total_out_inr: string;
  earnings_inr: string;
  holdings: HoldingRow[];
}

export async function getWalletSummary(userId: string): Promise<WalletSummary> {
  const [balance, sums, earnings, holdings] = await Promise.all([
    getUserWalletBalance(userId),
    queryOne<{ total_in: string; total_out: string }>(
      `SELECT
         COALESCE(SUM(amount_inr) FILTER (WHERE direction = 'credit'), 0)::text AS total_in,
         COALESCE(SUM(amount_inr) FILTER (WHERE direction = 'debit'),  0)::text AS total_out
       FROM wallet_ledger WHERE user_id = $1`,
      [userId]
    ),
    queryOne<{ total: string }>(
      `SELECT COALESCE(SUM(amount_inr), 0)::text AS total
       FROM wallet_ledger
       WHERE user_id = $1 AND entry_type = 'commission' AND direction = 'credit'`,
      [userId]
    ),
    getUserHoldings(userId),
  ]);

  return {
    balance_inr: balance ?? "0.00",
    total_in_inr: sums?.total_in ?? "0",
    total_out_inr: sums?.total_out ?? "0",
    earnings_inr: earnings?.total ?? "0",
    holdings,
  };
}

// ── Wallet (INR) ledger ──────────────────────────────────────────────────────

export async function listWalletLedger(
  userId: string,
  limit: number,
  offset: number,
  entryType?: string
): Promise<WalletLedgerRow[]> {
  const res = await query<WalletLedgerRow>(
    `SELECT * FROM wallet_ledger
     WHERE user_id = $1 ${entryType ? "AND entry_type = $4" : ""}
     ORDER BY posted_at DESC
     LIMIT $2 OFFSET $3`,
    entryType ? [userId, limit, offset, entryType] : [userId, limit, offset]
  );
  return res.rows;
}

export async function countWalletLedger(userId: string, entryType?: string): Promise<number> {
  const row = await queryOne<{ total: string }>(
    `SELECT COUNT(*)::int AS total FROM wallet_ledger
     WHERE user_id = $1 ${entryType ? "AND entry_type = $2" : ""}`,
    entryType ? [userId, entryType] : [userId]
  );
  return Number(row?.total ?? 0);
}

// ── Metal (grams) ledger ─────────────────────────────────────────────────────

export async function listMetalLedger(
  userId: string,
  limit: number,
  offset: number,
  metal?: Metal
): Promise<MetalLedgerRow[]> {
  const res = await query<MetalLedgerRow>(
    `SELECT * FROM metal_ledger
     WHERE user_id = $1 ${metal ? "AND metal = $4" : ""}
     ORDER BY posted_at DESC
     LIMIT $2 OFFSET $3`,
    metal ? [userId, limit, offset, metal] : [userId, limit, offset]
  );
  return res.rows;
}

export async function countMetalLedger(userId: string, metal?: Metal): Promise<number> {
  const row = await queryOne<{ total: string }>(
    `SELECT COUNT(*)::int AS total FROM metal_ledger
     WHERE user_id = $1 ${metal ? "AND metal = $2" : ""}`,
    metal ? [userId, metal] : [userId]
  );
  return Number(row?.total ?? 0);
}
