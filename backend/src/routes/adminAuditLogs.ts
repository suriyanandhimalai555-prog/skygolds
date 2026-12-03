import { Router } from "express";
import { requireRole } from "../middleware/auth";
import { listAuditLogs, getAuditMeta } from "../queries/auditLogs";

const router = Router();
const canView = requireRole("verifier", "super_admin");

// ── GET /admin/audit-logs/meta — distinct actions + entity types ──────────────
// Declared before "/" is irrelevant here (distinct paths), but kept first for clarity.
router.get("/meta", canView, async (_req, res, next) => {
  try {
    const meta = await getAuditMeta();
    res.json(meta);
  } catch (err) {
    next(err);
  }
});

// ── GET /admin/audit-logs — paginated, filterable list ────────────────────────
router.get("/", canView, async (req, res, next) => {
  try {
    const limitRaw = Math.min(Number(req.query.limit ?? 20), 100);
    const limit = isNaN(limitRaw) || limitRaw < 1 ? 20 : limitRaw;
    const offsetRaw = Number(req.query.offset ?? 0);
    const offset = isNaN(offsetRaw) || offsetRaw < 0 ? 0 : offsetRaw;

    const action = (req.query.action as string) || undefined;
    const entityType = (req.query.entity_type as string) || undefined;
    const actorId = (req.query.actor_id as string) || undefined;
    const from = (req.query.from as string) || undefined;
    const to = (req.query.to as string) || undefined;

    const { rows, total } = await listAuditLogs({
      limit,
      offset,
      action,
      entityType,
      actorId,
      from,
      to,
    });

    res.json({ data: rows, page: { limit, offset, total } });
  } catch (err) {
    next(err);
  }
});

export default router;
