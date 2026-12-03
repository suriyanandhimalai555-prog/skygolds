import { Router } from "express";
import { z } from "zod";
import { requireRole } from "../middleware/auth";
import { getSignedDownloadUrl } from "../lib/storage";
import { config } from "../config/env";
import { listKycDocuments, findKycDocById } from "../queries/kyc";
import { reviewKyc } from "../services/kyc/kycReviewService";
import { AppError } from "../middleware/errorHandler";

const router = Router();
const canManageKyc = requireRole("verifier", "super_admin");

// ── GET /admin/kyc — paginated KYC document queue ─────────────────────────────

router.get("/", canManageKyc, async (req, res, next) => {
  try {
    const limitRaw = Math.min(Number(req.query.limit ?? 20), 100);
    const limit = isNaN(limitRaw) || limitRaw < 1 ? 20 : limitRaw;
    const offsetRaw = Number(req.query.offset ?? 0);
    const offset = isNaN(offsetRaw) || offsetRaw < 0 ? 0 : offsetRaw;

    const statusRaw = req.query.status as string | undefined;
    const status =
      statusRaw === "approved" || statusRaw === "rejected" || statusRaw === "pending"
        ? statusRaw
        : "pending"; // default to pending queue

    const { rows, total } = await listKycDocuments({ status, limit, offset });

    // Presign file URLs — tolerate S3 being unconfigured (same as adminDeposits.ts)
    const rowsWithUrls = await Promise.all(
      rows.map(async (row) => {
        let file_url: string | null = null;
        if (config.AWS_S3_BUCKET) {
          try {
            file_url = await getSignedDownloadUrl(row.stored_name, 900);
          } catch {
            // S3 unavailable — return null so the UI can show a placeholder
          }
        }
        return { ...row, file_url };
      })
    );

    res.json({ data: rowsWithUrls, page: { limit, offset, total } });
  } catch (err) {
    next(err);
  }
});

// ── GET /admin/kyc/:id — single KYC document with signed URL ──────────────────

router.get("/:id", canManageKyc, async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const doc = await findKycDocById(id);
    if (!doc) throw new AppError(404, "NOT_FOUND", "KYC document not found");

    let file_url: string | null = null;
    if (config.AWS_S3_BUCKET) {
      try {
        file_url = await getSignedDownloadUrl(doc.stored_name, 900);
      } catch {
        // S3 unavailable
      }
    }

    res.json({ ...doc, file_url });
  } catch (err) {
    next(err);
  }
});

// ── POST /admin/kyc/:id/review ────────────────────────────────────────────────

const reviewSchema = z
  .object({
    decision: z.enum(["approved", "rejected"]),
    reason: z.string().max(1000).optional(),
  })
  .refine(
    (data) => data.decision !== "rejected" || (!!data.reason && data.reason.trim().length > 0),
    { message: "Reason is required when rejecting a KYC document", path: ["reason"] }
  );

router.post("/:id/review", canManageKyc, async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const actorId = req.session.userId!;
    const actorIp = req.ip;

    const { decision, reason } = reviewSchema.parse(req.body);
    const updated = await reviewKyc(id, actorId, decision, reason ?? null, actorIp);
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

export default router;
