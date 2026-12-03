import { Router } from "express";
import { requireRole } from "../middleware/auth";
import { AppError } from "../middleware/errorHandler";
import {
  getReportSummary,
  exportCsv,
  type ExportType,
} from "../services/reports/reportService";

const router = Router();
const canView = requireRole("verifier", "super_admin");

const EXPORT_TYPES: ExportType[] = ["deposits", "withdrawals", "commissions"];

function parseRange(q: Record<string, unknown>): { from?: string; to?: string } {
  const from = typeof q.from === "string" && q.from ? q.from : undefined;
  const to = typeof q.to === "string" && q.to ? q.to : undefined;
  return { from, to };
}

// ── GET /admin/reports/summary?from=&to= ──────────────────────────────────────
router.get("/summary", canView, async (req, res, next) => {
  try {
    const summary = await getReportSummary(parseRange(req.query));
    res.json(summary);
  } catch (err) {
    next(err);
  }
});

// ── GET /admin/reports/export?type=deposits&from=&to= ─────────────────────────
router.get("/export", canView, async (req, res, next) => {
  try {
    const type = String(req.query.type ?? "") as ExportType;
    if (!EXPORT_TYPES.includes(type)) {
      throw new AppError(400, "INVALID_TYPE", `type must be one of: ${EXPORT_TYPES.join(", ")}`);
    }
    const { filename, csv, truncated } = await exportCsv(type, parseRange(req.query));
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    // Signal when the 10,000-row cap truncated the result so the client can warn.
    if (truncated) res.setHeader("X-Export-Truncated", "true");
    res.send(csv);
  } catch (err) {
    next(err);
  }
});

export default router;
