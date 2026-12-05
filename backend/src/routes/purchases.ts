import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth";
import { depositRateLimit } from "../middleware/rateLimiter";
import { AppError } from "../middleware/errorHandler";
import {
  getPurchaseConfig,
  createPurchase,
  listUserPurchases,
  INVESTMENT_ASSETS,
} from "../services/purchases/purchaseService";

const router = Router();

// ── GET /purchases/config — catalogue, limits, prices, wallet balance ─────────
router.get("/config", requireAuth, async (req, res, next) => {
  try {
    res.json(await getPurchaseConfig(req.session.userId!));
  } catch (err) {
    next(err);
  }
});

// ── GET /purchases — the member's own purchases (paginated, newest first) ─────
router.get("/", requireAuth, async (req, res, next) => {
  try {
    const limitRaw = parseInt(String(req.query.limit ?? "20"), 10);
    const offsetRaw = parseInt(String(req.query.offset ?? "0"), 10);
    const limit = Math.min(Math.max(1, isNaN(limitRaw) ? 20 : limitRaw), 100);
    const offset = Math.max(0, isNaN(offsetRaw) ? 0 : offsetRaw);

    const { data, total } = await listUserPurchases(req.session.userId!, limit, offset);
    res.json({ data, page: { limit, offset, total } });
  } catch (err) {
    next(err);
  }
});

// ── POST /purchases — buy with wallet money ───────────────────────────────────
// The body never carries a price or a total: the server prices everything from
// its own cache. Coins/bars send a size and a count; investments send an amount.
const purchaseSchema = z.discriminatedUnion("product", [
  z
    .object({
      product: z.enum(["gold_coin", "silver_coin", "gold_bar", "silver_bar"]),
      unit_weight: z.string().regex(/^\d+(\.\d{1,6})?$/, "unit_weight must be a decimal string"),
      quantity: z.number().int().min(1),
    })
    .strict(),
  z
    .object({
      product: z.literal("investment"),
      metal: z.enum(INVESTMENT_ASSETS),
      amount_inr: z
        .string()
        .regex(/^\d+(\.\d{1,2})?$/, "amount_inr must be a numeric string with up to 2 decimal places"),
    })
    .strict(),
]);

router.post("/", requireAuth, depositRateLimit, async (req, res, next) => {
  try {
    const parsed = purchaseSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid request body", parsed.error.flatten());
    }
    const body = parsed.data;
    const userId = req.session.userId!;

    const purchase =
      body.product === "investment"
        ? await createPurchase({
            userId,
            product: "investment",
            metal: body.metal,
            amountInr: body.amount_inr,
            ip: req.ip,
          })
        : await createPurchase({
            userId,
            product: body.product,
            unitWeight: body.unit_weight,
            quantity: body.quantity,
            ip: req.ip,
          });

    res.status(201).json(purchase);
  } catch (err) {
    next(err);
  }
});

export default router;
