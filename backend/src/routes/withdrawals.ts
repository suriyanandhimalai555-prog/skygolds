import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth";
import { AppError } from "../middleware/errorHandler";
import { listUserWithdrawals, countUserWithdrawals } from "../queries/withdrawals";
import {
  getWithdrawalConfig,
  requestWithdrawal,
  requestSellBack,
  cancelWithdrawal,
} from "../services/withdrawals/withdrawalService";

const router = Router();
router.use(requireAuth);

const WITHDRAWAL_STATUSES = ["pending", "approved", "rejected", "paid", "cancelled"] as const;

// ── GET /withdrawals/config ───────────────────────────────────────────────────
router.get("/config", async (req, res, next) => {
  try {
    res.json(await getWithdrawalConfig(req.session.userId!));
  } catch (err) {
    next(err);
  }
});

// ── GET /withdrawals — member's own, paginated, optional status (default all) ──
router.get("/", async (req, res, next) => {
  try {
    const limitRaw = parseInt(String(req.query.limit ?? "20"), 10);
    const offsetRaw = parseInt(String(req.query.offset ?? "0"), 10);
    const limit = Math.min(Math.max(1, isNaN(limitRaw) ? 20 : limitRaw), 100);
    const offset = Math.max(0, isNaN(offsetRaw) ? 0 : offsetRaw);

    const statusRaw = req.query.status as string | undefined;
    const status = WITHDRAWAL_STATUSES.includes(statusRaw as never) ? statusRaw : undefined;

    const [data, total] = await Promise.all([
      listUserWithdrawals(req.session.userId!, limit, offset, status),
      countUserWithdrawals(req.session.userId!, status),
    ]);
    res.json({ data, page: { limit, offset, total } });
  } catch (err) {
    next(err);
  }
});

// ── POST /withdrawals — request a withdrawal ──────────────────────────────────
const createSchema = z
  .object({
    amount_inr: z
      .string()
      .regex(/^\d+(\.\d{1,2})?$/, "amount_inr must be a numeric string with up to 2 decimals"),
  })
  .strict();

router.post("/", async (req, res, next) => {
  try {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid request body", parsed.error.flatten());
    }
    const withdrawal = await requestWithdrawal({
      userId: req.session.userId!,
      amountInr: parsed.data.amount_inr,
    });
    res.status(201).json(withdrawal);
  } catch (err) {
    next(err);
  }
});

// ── POST /withdrawals/sell-back — sell metal holdings at the live price ───────
const sellBackSchema = z
  .object({
    metal: z.enum(["gold", "silver", "platinum", "usdt"]),
    amount_inr: z
      .string()
      .regex(/^\d+(\.\d{1,2})?$/, "amount_inr must be a numeric string with up to 2 decimals"),
  })
  .strict();

router.post("/sell-back", async (req, res, next) => {
  try {
    const parsed = sellBackSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid request body", parsed.error.flatten());
    }
    const withdrawal = await requestSellBack({
      userId: req.session.userId!,
      metal: parsed.data.metal,
      amountInr: parsed.data.amount_inr,
    });
    res.status(201).json(withdrawal);
  } catch (err) {
    next(err);
  }
});

// ── POST /withdrawals/:id/cancel ──────────────────────────────────────────────
router.post("/:id/cancel", async (req, res, next) => {
  try {
    const updated = await cancelWithdrawal(req.session.userId!, String(req.params.id));
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

export default router;
