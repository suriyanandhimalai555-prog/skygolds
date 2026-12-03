import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import { AppError } from "../middleware/errorHandler";
import { findUserById } from "../queries/users";
import {
  getDirectReferralCount,
  getDownlineCount,
  getReferralEarnings,
  getDirectChildren,
  isDescendantOf,
  listUserCommissions,
} from "../queries/referrals";

const router = Router();
router.use(requireAuth);

// Bound for walking the *membership* tree (downline count + subtree auth). This
// is deliberately NOT referral.max_depth — that setting bounds how deep
// COMMISSIONS reach, whereas a member may view/browse their entire network. A
// hard cap still protects Postgres from a pathological tree (per CLAUDE.md).
const TREE_SAFETY_DEPTH = 100;

function parsePaging(q: Record<string, unknown>): { limit: number; offset: number } {
  const limitRaw = Number(q.limit ?? 20);
  const limit = isNaN(limitRaw) ? 20 : Math.min(Math.max(1, limitRaw), 100);
  const offsetRaw = Number(q.offset ?? 0);
  const offset = isNaN(offsetRaw) || offsetRaw < 0 ? 0 : offsetRaw;
  return { limit, offset };
}

// ── GET /referrals/summary ──────────────────────────────────────────────────────
router.get("/summary", async (req, res, next) => {
  try {
    const userId = req.session.userId!;

    const [user, directCount, downlineCount, earnings] = await Promise.all([
      findUserById(userId),
      getDirectReferralCount(userId),
      getDownlineCount(userId, TREE_SAFETY_DEPTH),
      getReferralEarnings(userId),
    ]);
    if (!user) throw new AppError(404, "NOT_FOUND", "User not found");

    res.json({
      referral_code: user.referral_code,
      direct_count: directCount,
      downline_count: downlineCount,
      earnings_inr: earnings.inr,
      earnings_grams: earnings.grams, // [{ metal, grams }]
    });
  } catch (err) {
    next(err);
  }
});

// ── GET /referrals/downline?parentId=&limit=&offset= ─────────────────────────────
// Defaults to the caller's own direct children. A non-self parentId is only
// allowed if it falls within the caller's subtree (no browsing other branches).
router.get("/downline", async (req, res, next) => {
  try {
    const userId = req.session.userId!;
    const { limit, offset } = parsePaging(req.query as Record<string, unknown>);
    const parentId = (req.query.parentId as string | undefined) ?? userId;

    if (parentId !== userId) {
      const allowed = await isDescendantOf(userId, parentId, TREE_SAFETY_DEPTH);
      if (!allowed) {
        throw new AppError(403, "FORBIDDEN", "You can only view your own downline");
      }
    }

    const { rows, total } = await getDirectChildren({ parentId, limit, offset });
    res.json({ data: rows, page: { limit, offset, total } });
  } catch (err) {
    next(err);
  }
});

// ── GET /referrals/commissions?limit=&offset= ────────────────────────────────────
router.get("/commissions", async (req, res, next) => {
  try {
    const userId = req.session.userId!;
    const { limit, offset } = parsePaging(req.query as Record<string, unknown>);
    const { rows, total } = await listUserCommissions({ userId, limit, offset });
    res.json({ data: rows, page: { limit, offset, total } });
  } catch (err) {
    next(err);
  }
});

export default router;
