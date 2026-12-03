import { Router } from "express";
import { z } from "zod";
import { requireRole } from "../middleware/auth";
import { AppError } from "../middleware/errorHandler";
import {
  listReferralRulesWithLevels,
  getReferralRuleWithLevels,
} from "../queries/referralRules";
import { createRuleVersion, deactivateRule } from "../services/referrals/referralRuleService";

const router = Router();
const canView = requireRole("verifier", "super_admin");
const canEdit = requireRole("super_admin");

const money2dp = z.string().regex(/^\d+(\.\d{1,2})?$/, "must be a numeric string with up to 2 decimals");
const pct = z.string().regex(/^\d+(\.\d{1,4})?$/, "must be a numeric string with up to 4 decimals");

const createSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    mode: z.enum(["unilevel", "binary"]).default("unilevel"),
    commission_basis: z.enum(["amount_inr", "grams"]),
    payout_form: z.enum(["inr_wallet", "metal_grams"]),
    min_deposit_to_qualify: money2dp.default("0"),
    qualifying_purchases: z.enum(["first_only", "every"]).default("every"),
    max_depth: z.number().int().min(1).max(50),
    sponsor_min_own_purchase: money2dp.default("0"),
    inactive_ancestor_behavior: z.enum(["skip", "roll_up"]).default("skip"),
    cap_per_deposit: money2dp.nullable().default(null),
    cap_daily: money2dp.nullable().default(null),
    cap_weekly: money2dp.nullable().default(null),
    cap_monthly: money2dp.nullable().default(null),
    effective_from: z.string().datetime({ offset: true }),
    levels: z
      .array(z.object({ level: z.number().int().min(1), percentage: pct }))
      .min(1),
  })
  .strict();

// ── GET /admin/referral-rules ─────────────────────────────────────────────────
router.get("/", canView, async (_req, res, next) => {
  try {
    const rules = await listReferralRulesWithLevels();
    res.json({ data: rules });
  } catch (err) {
    next(err);
  }
});

// ── GET /admin/referral-rules/:id ─────────────────────────────────────────────
router.get("/:id", canView, async (req, res, next) => {
  try {
    const rule = await getReferralRuleWithLevels(String(req.params.id));
    if (!rule) throw new AppError(404, "NOT_FOUND", "Referral rule not found");
    res.json(rule);
  } catch (err) {
    next(err);
  }
});

// ── POST /admin/referral-rules — create a new version (supersede) ──────────────
router.post("/", canEdit, async (req, res, next) => {
  try {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid rule", parsed.error.flatten());
    }
    const created = await createRuleVersion(parsed.data, req.session.userId!, req.ip);
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

// ── POST /admin/referral-rules/:id/deactivate ─────────────────────────────────
router.post("/:id/deactivate", canEdit, async (req, res, next) => {
  try {
    const updated = await deactivateRule(String(req.params.id), req.session.userId!, req.ip);
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

export default router;
