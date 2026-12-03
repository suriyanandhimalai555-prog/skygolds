import { Router, Request, Response } from "express";
import { z } from "zod";
import { resolveReferralCode } from "../services/referrals/publicReferralService";
import { resolveReferralRateLimit } from "../middleware/rateLimiter";

const router = Router();

const resolveParamSchema = z.object({
  code: z
    .string()
    .min(1)
    .max(32)
    .regex(/^[A-Za-z0-9]+$/, "Referral code must be alphanumeric"),
});

/**
 * GET /public/referral/:code
 *
 * Unauthenticated endpoint for the registration page to confirm a referral
 * code is valid and show the sponsor's masked name ("Firstname L.") before
 * the user submits the form.
 *
 * Responds 200 in all cases — the `valid` flag distinguishes outcomes so
 * the frontend state machine stays simple (no error-path handling needed).
 *
 * Rate-limited to 30 req / IP / 10 min to blunt enumeration.
 */
router.get(
  "/referral/:code",
  resolveReferralRateLimit,
  async (req: Request, res: Response) => {
    const params = resolveParamSchema.parse(req.params);
    const result = await resolveReferralCode(params.code);
    res.json(result);
  }
);

export default router;
