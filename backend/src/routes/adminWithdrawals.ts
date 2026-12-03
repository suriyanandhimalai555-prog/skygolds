import { Router } from "express";
import { z } from "zod";
import { requireRole } from "../middleware/auth";
import { AppError } from "../middleware/errorHandler";
import {
  listWithdrawalsAdmin,
  countWithdrawalsAdmin,
  findAdminWithdrawalById,
} from "../queries/withdrawals";
import {
  approveWithdrawal,
  markWithdrawalPaid,
  rejectWithdrawal,
} from "../services/withdrawals/withdrawalService";
import type { WithdrawalStatus } from "../types";

const router = Router();
const canManage = requireRole("verifier", "super_admin");

// ── GET /admin/withdrawals — paginated queue with filter ──────────────────────
router.get("/", canManage, async (req, res, next) => {
  try {
    const limitRaw = Math.min(Number(req.query.limit ?? 20), 100);
    const limit = isNaN(limitRaw) || limitRaw < 1 ? 20 : limitRaw;
    const offsetRaw = Number(req.query.offset ?? 0);
    const offset = isNaN(offsetRaw) || offsetRaw < 0 ? 0 : offsetRaw;
    const status = req.query.status as WithdrawalStatus | undefined;

    const [rows, total] = await Promise.all([
      listWithdrawalsAdmin({ status, limit, offset }),
      countWithdrawalsAdmin({ status }),
    ]);
    res.json({ data: rows, page: { limit, offset, total } });
  } catch (err) {
    next(err);
  }
});

// ── GET /admin/withdrawals/:id ────────────────────────────────────────────────
router.get("/:id", canManage, async (req, res, next) => {
  try {
    const w = await findAdminWithdrawalById(String(req.params.id));
    if (!w) throw new AppError(404, "NOT_FOUND", "Withdrawal not found");
    res.json(w);
  } catch (err) {
    next(err);
  }
});

// ── POST /admin/withdrawals/:id/approve ───────────────────────────────────────
router.post("/:id/approve", canManage, async (req, res, next) => {
  try {
    res.json(await approveWithdrawal(String(req.params.id), req.session.userId!, req.ip));
  } catch (err) {
    next(err);
  }
});

// ── POST /admin/withdrawals/:id/mark-paid ─────────────────────────────────────
const markPaidSchema = z.object({ payout_ref: z.string().max(200).optional() }).strict();
router.post("/:id/mark-paid", canManage, async (req, res, next) => {
  try {
    const { payout_ref } = markPaidSchema.parse(req.body ?? {});
    res.json(await markWithdrawalPaid(String(req.params.id), req.session.userId!, payout_ref ?? null, req.ip));
  } catch (err) {
    next(err);
  }
});

// ── POST /admin/withdrawals/:id/reject ────────────────────────────────────────
const rejectSchema = z.object({ reason: z.string().min(1, "Reason is required").max(1000) });
router.post("/:id/reject", canManage, async (req, res, next) => {
  try {
    const { reason } = rejectSchema.parse(req.body);
    res.json(await rejectWithdrawal(String(req.params.id), req.session.userId!, reason, req.ip));
  } catch (err) {
    next(err);
  }
});

export default router;
