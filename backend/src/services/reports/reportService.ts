import {
  getDepositTotals,
  getWithdrawalTotals,
  getCommissionTotals,
  getUserTotals,
  getHoldingsTotals,
  listDepositExportRows,
  listWithdrawalExportRows,
  listCommissionExportRows,
  type RangeParams,
  type ExportRow,
} from "../../queries/reports";
import type { ReportSummary } from "../../types";

/** Hard cap on CSV export rows — honors the "no unbounded list" rule (CLAUDE.md). */
export const EXPORT_ROW_CAP = 10_000;

export type ExportType = "deposits" | "withdrawals" | "commissions";

// ── Summary ────────────────────────────────────────────────────────────────────

export async function getReportSummary(range: RangeParams): Promise<ReportSummary> {
  const [deposits, withdrawals, commissions, users, holdings] = await Promise.all([
    getDepositTotals(range),
    getWithdrawalTotals(range),
    getCommissionTotals(range),
    getUserTotals(range),
    getHoldingsTotals(),
  ]);

  return {
    range: { from: range.from ?? null, to: range.to ?? null },
    deposits,
    withdrawals,
    commissions,
    users,
    holdings,
  };
}

// ── CSV export ─────────────────────────────────────────────────────────────────

const EXPORT_COLUMNS: Record<ExportType, string[]> = {
  deposits: ["id", "user_email", "metal", "amount_inr", "status", "grams_credited", "utr", "created_at"],
  withdrawals: ["id", "user_email", "kind", "metal", "amount_inr", "grams", "status", "payout_ref", "created_at"],
  commissions: ["id", "earner_email", "source_email", "level", "basis", "amount_inr", "grams", "payout_form", "status", "created_at"],
};

/** Quote a single CSV cell if it contains a comma, quote, or newline. */
function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const s = value instanceof Date ? value.toISOString() : String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function toCsv(columns: string[], rows: ExportRow[]): string {
  const header = columns.join(",");
  const body = rows.map((row) => columns.map((c) => csvCell(row[c])).join(",")).join("\n");
  return body ? `${header}\n${body}\n` : `${header}\n`;
}

export async function exportCsv(
  type: ExportType,
  range: RangeParams
): Promise<{ filename: string; csv: string; truncated: boolean }> {
  // Fetch cap+1 so we can detect (and signal) when the hard cap truncated the set,
  // then serialise only the capped slice. A silent truncation on a financial
  // export would be a reconciliation hazard, so callers are told via a header.
  let rows: ExportRow[];
  if (type === "deposits") rows = await listDepositExportRows(range, EXPORT_ROW_CAP + 1);
  else if (type === "withdrawals") rows = await listWithdrawalExportRows(range, EXPORT_ROW_CAP + 1);
  else rows = await listCommissionExportRows(range, EXPORT_ROW_CAP + 1);

  const truncated = rows.length > EXPORT_ROW_CAP;
  if (truncated) rows = rows.slice(0, EXPORT_ROW_CAP);

  const stamp = new Date().toISOString().slice(0, 10);
  return { filename: `${type}-${stamp}.csv`, csv: toCsv(EXPORT_COLUMNS[type], rows), truncated };
}
