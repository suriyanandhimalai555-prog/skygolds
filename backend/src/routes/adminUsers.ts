import { Router } from "express";
import { requireRole } from "../middleware/auth";
import { AppError } from "../middleware/errorHandler";
import {
  listUsers,
  findUserById,
  getUserHoldings,
  getUserWalletBalance,
  findSponsor,
} from "../queries/users";
import type { Role } from "../types";

const router = Router();
const canViewUsers = requireRole("verifier", "super_admin");

// ── GET /admin/users — paginated list with filters ────────────────────────────

router.get("/", canViewUsers, async (req, res, next) => {
  try {
    const limitRaw = Math.min(Number(req.query.limit ?? 20), 100);
    const limit = isNaN(limitRaw) || limitRaw < 1 ? 20 : limitRaw;
    const offsetRaw = Number(req.query.offset ?? 0);
    const offset = isNaN(offsetRaw) || offsetRaw < 0 ? 0 : offsetRaw;

    const role = req.query.role as Role | undefined;
    const search = req.query.search as string | undefined;
    const activeRaw = req.query.active as string | undefined;
    const active =
      activeRaw === "true" ? true : activeRaw === "false" ? false : undefined;

    const { rows, total } = await listUsers({ limit, offset, role, search, active });

    res.json({ data: rows, page: { limit, offset, total } });
  } catch (err) {
    next(err);
  }
});

// ── GET /admin/users/:id — detail with holdings, balance, and sponsor ─────────

router.get("/:id", canViewUsers, async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const user = await findUserById(id);
    if (!user) throw new AppError(404, "NOT_FOUND", "User not found");

    // Strip sensitive fields before sending — never expose password_hash
    const { password_hash, commission_override, ...safeUser } = user;
    void password_hash;
    void commission_override;

    const [holdings, wallet_balance, sponsor] = await Promise.all([
      getUserHoldings(id),
      getUserWalletBalance(id),
      safeUser.parent_id ? findSponsor(safeUser.parent_id) : Promise.resolve(null),
    ]);

    res.json({ ...safeUser, holdings, wallet_balance, sponsor });
  } catch (err) {
    next(err);
  }
});

export default router;
