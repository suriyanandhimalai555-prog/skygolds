import { Router } from "express";
import { z } from "zod";
import { requireRole } from "../middleware/auth";
import { AppError } from "../middleware/errorHandler";
import {
  listDepositsAdmin,
  countDepositsAdmin,
  findAdminDepositById,
} from "../queries/adminDeposits";
import { approveDeposit, rejectDeposit } from "../services/deposits/approvalService";
import { getSignedDownloadUrl } from "../lib/storage";
import { config } from "../config/env";
import type { DepositStatus, Metal } from "../types";

const router = Router();
const canManageDeposits = requireRole("verifier", "super_admin");

// ── GET /admin/deposits — paginated queue with filters ────────────────────────

router.get("/", canManageDeposits, async (req, res, next) => {
  try {
    const limitRaw = Math.min(Number(req.query.limit ?? 20), 100);
    const limit = isNaN(limitRaw) || limitRaw < 1 ? 20 : limitRaw;
    const offsetRaw = Number(req.query.offset ?? 0);
    const offset = isNaN(offsetRaw) || offsetRaw < 0 ? 0 : offsetRaw;

    const status = req.query.status as DepositStatus | undefined;
    const metal = req.query.metal as Metal | undefined;

    const [rows, total] = await Promise.all([
      listDepositsAdmin({ status, metal, limit, offset }),
      countDepositsAdmin({ status, metal }),
    ]);

    res.json({ data: rows, page: { limit, offset, total } });
  } catch (err) {
    next(err);
  }
});

// ── GET /admin/deposits/:id — detail with optional signed proof URL ────────────

router.get("/:id", canManageDeposits, async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const dep = await findAdminDepositById(id);
    if (!dep) throw new AppError(404, "NOT_FOUND", "Deposit not found");

    let proofUrl: string | null = null;
    if (dep.proof_stored_name && config.AWS_S3_BUCKET) {
      try {
        proofUrl = await getSignedDownloadUrl(dep.proof_stored_name, 900);
      } catch {
        // S3 unavailable; return null so the UI can show a placeholder
      }
    }

    res.json({ ...dep, proof_url: proofUrl });
  } catch (err) {
    next(err);
  }
});

// ── POST /admin/deposits/:id/approve ─────────────────────────────────────────

router.post("/:id/approve", canManageDeposits, async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const actorId = req.session.userId!;
    const actorIp = req.ip;

    const updated = await approveDeposit(id, actorId, actorIp);
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

// ── POST /admin/deposits/:id/reject ──────────────────────────────────────────

const rejectSchema = z.object({
  reason: z.string().min(1, "Reason is required").max(1000),
});

router.post("/:id/reject", canManageDeposits, async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const actorId = req.session.userId!;
    const actorIp = req.ip;

    const { reason } = rejectSchema.parse(req.body);
    const updated = await rejectDeposit(id, actorId, reason, actorIp);
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

export default router;
