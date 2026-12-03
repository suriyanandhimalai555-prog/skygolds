import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth";
import { AppError } from "../middleware/errorHandler";
import {
  listNotifications,
  countNotifications,
  markNotificationRead,
  markAllNotificationsRead,
} from "../queries/notifications";

const router = Router();
router.use(requireAuth);

function parsePaging(q: Record<string, unknown>): { limit: number; offset: number } {
  const limitRaw = parseInt(String(q.limit ?? "20"), 10);
  const offsetRaw = parseInt(String(q.offset ?? "0"), 10);
  const limit = Math.min(Math.max(1, isNaN(limitRaw) ? 20 : limitRaw), 100);
  const offset = Math.max(0, isNaN(offsetRaw) ? 0 : offsetRaw);
  return { limit, offset };
}

const idParam = z.object({ id: z.string().uuid() });

// ── GET /notifications?unread=1 — newest first, paginated ────────────────────
router.get("/", async (req, res, next) => {
  try {
    const userId = req.session.userId!;
    const { limit, offset } = parsePaging(req.query as Record<string, unknown>);
    const unreadOnly = req.query.unread === "1" || req.query.unread === "true";
    const [data, total, unread] = await Promise.all([
      listNotifications(userId, limit, offset, unreadOnly),
      countNotifications(userId, unreadOnly),
      countNotifications(userId, true),
    ]);
    res.json({ data, page: { limit, offset, total }, unread_count: unread });
  } catch (err) {
    next(err);
  }
});

// ── GET /notifications/unread-count — cheap poll for the bell badge ──────────
router.get("/unread-count", async (req, res, next) => {
  try {
    res.json({ unread_count: await countNotifications(req.session.userId!, true) });
  } catch (err) {
    next(err);
  }
});

// ── POST /notifications/read-all ─────────────────────────────────────────────
router.post("/read-all", async (req, res, next) => {
  try {
    const updated = await markAllNotificationsRead(req.session.userId!);
    res.json({ updated });
  } catch (err) {
    next(err);
  }
});

// ── POST /notifications/:id/read — 404 for unknown or someone else's ─────────
router.post("/:id/read", async (req, res, next) => {
  try {
    const parsed = idParam.safeParse(req.params);
    if (!parsed.success) throw new AppError(404, "NOT_FOUND", "Notification not found");
    const row = await markNotificationRead(req.session.userId!, parsed.data.id);
    if (!row) throw new AppError(404, "NOT_FOUND", "Notification not found");
    res.json(row);
  } catch (err) {
    next(err);
  }
});

export default router;
