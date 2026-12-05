import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import {
  getWalletSummary,
  listWalletLedger,
  countWalletLedger,
  listMetalLedger,
  countMetalLedger,
} from "../queries/wallet";
import type { Metal } from "../types";

const router = Router();
router.use(requireAuth);

const WALLET_ENTRY_TYPES = ["deposit", "purchase", "commission", "sell_back", "withdrawal", "reversal", "adjustment"] as const;
const METALS = ["gold", "silver", "usdt", "diamond"] as const;

function parsePaging(q: Record<string, unknown>): { limit: number; offset: number } {
  const limitRaw = parseInt(String(q.limit ?? "20"), 10);
  const offsetRaw = parseInt(String(q.offset ?? "0"), 10);
  const limit = Math.min(Math.max(1, isNaN(limitRaw) ? 20 : limitRaw), 100);
  const offset = Math.max(0, isNaN(offsetRaw) ? 0 : offsetRaw);
  return { limit, offset };
}

// ── GET /wallet/summary ───────────────────────────────────────────────────────
router.get("/summary", async (req, res, next) => {
  try {
    res.json(await getWalletSummary(req.session.userId!));
  } catch (err) {
    next(err);
  }
});

// ── GET /wallet/ledger — INR wallet history (optional entry_type filter) ──────
router.get("/ledger", async (req, res, next) => {
  try {
    const userId = req.session.userId!;
    const { limit, offset } = parsePaging(req.query as Record<string, unknown>);
    const etRaw = req.query.entry_type as string | undefined;
    const entryType = WALLET_ENTRY_TYPES.includes(etRaw as never) ? etRaw : undefined;

    const [data, total] = await Promise.all([
      listWalletLedger(userId, limit, offset, entryType),
      countWalletLedger(userId, entryType),
    ]);
    res.json({ data, page: { limit, offset, total } });
  } catch (err) {
    next(err);
  }
});

// ── GET /wallet/metal-ledger — grams history (metal filter, defaults gold) ────
router.get("/metal-ledger", async (req, res, next) => {
  try {
    const userId = req.session.userId!;
    const { limit, offset } = parsePaging(req.query as Record<string, unknown>);
    const mRaw = req.query.metal as string | undefined;
    // balance_after is per-(user,metal), so this view is always scoped to one
    // metal; default to gold when unspecified.
    const metal: Metal = METALS.includes(mRaw as never) ? (mRaw as Metal) : "gold";

    const [data, total] = await Promise.all([
      listMetalLedger(userId, limit, offset, metal),
      countMetalLedger(userId, metal),
    ]);
    res.json({ data, page: { limit, offset, total }, metal });
  } catch (err) {
    next(err);
  }
});

export default router;
