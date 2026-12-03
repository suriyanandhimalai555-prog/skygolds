/**
 * Admin password-reset queue — super_admin only.
 *
 * GET  /admin/password-resets         — paginated list
 * POST /admin/password-resets/:id/resolve — set new password for the user
 * POST /admin/password-resets/:id/reject  — dismiss the request
 */
import { Router, Request, Response } from "express";
import { z } from "zod";
import { requireRole } from "../middleware/auth";
import {
  listPasswordResetRequests,
  countPasswordResetRequests,
} from "../queries/passwordResets";
import {
  resolvePasswordReset,
  rejectPasswordReset,
} from "../services/auth/passwordResetService";
import { passwordSchema } from "../services/auth/passwordPolicy";

const router = Router();
const canManage = requireRole("super_admin");

// ── GET / — paginated list ────────────────────────────────────────────────────
router.get("/", canManage, async (req: Request, res: Response, next) => {
  try {
    const limitRaw = Math.min(Number(req.query.limit ?? 20), 100);
    const limit = isNaN(limitRaw) || limitRaw < 1 ? 20 : limitRaw;
    const offsetRaw = Number(req.query.offset ?? 0);
    const offset = isNaN(offsetRaw) || offsetRaw < 0 ? 0 : offsetRaw;
    const status = typeof req.query.status === "string" ? req.query.status : undefined;

    const [rows, total] = await Promise.all([
      listPasswordResetRequests({ status, limit, offset }),
      countPasswordResetRequests({ status }),
    ]);

    res.json({ data: rows, page: { limit, offset, total } });
  } catch (err) {
    next(err);
  }
});

// ── POST /:id/resolve ─────────────────────────────────────────────────────────
const resolveSchema = z.object({
  new_password: passwordSchema,
});

router.post("/:id/resolve", canManage, async (req: Request, res: Response, next) => {
  try {
    const { new_password } = resolveSchema.parse(req.body);
    const result = await resolvePasswordReset({
      requestId: String(req.params.id),
      newPassword: new_password,
      adminId: req.session.userId!,
      ip: req.ip,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// ── POST /:id/reject ──────────────────────────────────────────────────────────
const rejectSchema = z.object({
  reason: z.string().max(1000).optional(),
});

router.post("/:id/reject", canManage, async (req: Request, res: Response, next) => {
  try {
    const { reason } = rejectSchema.parse(req.body);
    const result = await rejectPasswordReset({
      requestId: String(req.params.id),
      reason,
      adminId: req.session.userId!,
      ip: req.ip,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

export default router;
