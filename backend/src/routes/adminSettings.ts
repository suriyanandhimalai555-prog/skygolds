import { Router, Request, Response } from "express";
import { z } from "zod";
import { pool } from "../db/pool";
import { requireRole } from "../middleware/auth";
import { reloadPriceSettings } from "../services/prices/priceService";
import { refreshMaintenanceFlag } from "../middleware/maintenance";
import type { SettingRow } from "../types";

const router = Router();

// ── GET /admin/settings?grp=price ─────────────────────────────────────────────
router.get("/", requireRole("verifier", "super_admin"), async (req: Request, res: Response) => {
  const grp = typeof req.query.grp === "string" ? req.query.grp : undefined;

  const result = await pool.query<SettingRow>(
    `SELECT id, key, value, value_type, grp, description, updated_by, changed_at
     FROM settings
     WHERE deleted_at IS NULL ${grp ? "AND grp = $1" : ""}
     ORDER BY grp, key`,
    grp ? [grp] : []
  );

  res.json({ data: result.rows });
});

// ── PATCH /admin/settings/:key ────────────────────────────────────────────────
const patchSchema = z
  .object({
    value: z.unknown(),
  })
  .strict();

router.patch(
  "/:key",
  requireRole("super_admin"),
  async (req: Request, res: Response) => {
    const key = String(req.params.key);
    const { value } = patchSchema.parse(req.body);

    // Fetch the existing row to validate type + record history
    const existing = await pool.query<SettingRow>(
      "SELECT * FROM settings WHERE key = $1 AND deleted_at IS NULL",
      [key]
    );

    if (!existing.rows.length) {
      res.status(404).json({ error: { code: "NOT_FOUND", message: `Setting '${key}' not found` } });
      return;
    }

    const row = existing.rows[0];
    const oldValue = row.value;

    // Type-validate the incoming value
    const validated = validateSettingValue(value, row.value_type);
    if (validated === null) {
      res.status(400).json({
        error: {
          code: "INVALID_VALUE",
          message: `Value must be a valid ${row.value_type}`,
        },
      });
      return;
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      await client.query(
        `UPDATE settings
         SET value = $1::jsonb, updated_by = $2, changed_at = now(), updated_at = now()
         WHERE key = $3`,
        [JSON.stringify(validated), req.session.userId, key]
      );

      await client.query(
        `INSERT INTO settings_history (setting_key, old_value, new_value, actor_id, changed_at)
         VALUES ($1, $2::jsonb, $3::jsonb, $4, now())`,
        [key, JSON.stringify(oldValue), JSON.stringify(validated), req.session.userId]
      );

      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }

    // Reload derived caches when a relevant key changed
    if (key.startsWith("price.")) {
      await reloadPriceSettings();
    }
    if (key === "general.maintenance_mode") {
      await refreshMaintenanceFlag();
    }

    res.json({ key, value: validated });
  }
);

// ── GET /admin/settings/history?key=price.buy_spread_percent ─────────────────
router.get(
  "/history",
  requireRole("verifier", "super_admin"),
  async (req: Request, res: Response) => {
    const key = typeof req.query.key === "string" ? req.query.key : undefined;
    // Garbage / negative / non-integer input falls back to defaults instead of
    // reaching SQL as NaN. limit is capped at 200.
    const limit = Math.min(z.coerce.number().int().min(1).catch(50).parse(req.query.limit ?? 50), 200);
    const offset = z.coerce.number().int().min(0).catch(0).parse(req.query.offset ?? 0);

    const result = await pool.query(
      `SELECT h.id, h.setting_key, h.old_value, h.new_value, h.changed_at,
              u.email AS actor_email
       FROM settings_history h
       LEFT JOIN users u ON u.id = h.actor_id
       ${key ? "WHERE h.setting_key = $3" : ""}
       ORDER BY h.changed_at DESC
       LIMIT $1 OFFSET $2`,
      key ? [limit, offset, key] : [limit, offset]
    );

    const countRes = await pool.query(
      `SELECT COUNT(*)::int AS total FROM settings_history ${key ? "WHERE setting_key = $1" : ""}`,
      key ? [key] : []
    );

    res.json({
      data: result.rows,
      page: { limit, offset, total: countRes.rows[0].total },
    });
  }
);

// ── Helpers ───────────────────────────────────────────────────────────────────
function validateSettingValue(
  value: unknown,
  type: string
): number | string | boolean | unknown | null {
  if (type === "number") {
    const n = Number(value);
    return isNaN(n) ? null : n;
  }
  if (type === "string") {
    return typeof value === "string" ? value : String(value);
  }
  if (type === "bool") {
    if (typeof value === "boolean") return value;
    if (value === "true" || value === 1) return true;
    if (value === "false" || value === 0) return false;
    return null;
  }
  if (type === "json") {
    try {
      JSON.stringify(value); // just verify it's serializable
      return value;
    } catch {
      return null;
    }
  }
  return null;
}

export default router;
