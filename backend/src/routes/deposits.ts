import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth";
import { depositRateLimit, uploadRateLimit } from "../middleware/rateLimiter";
import { upload } from "../middleware/upload";
import { AppError } from "../middleware/errorHandler";
import { config } from "../config/env";
import { getSignedDownloadUrl } from "../lib/storage";
import { findDepositById } from "../queries/deposits";
import { findFileById } from "../queries/files";
import {
  getDepositConfig,
  createUserDeposit,
  attachProof,
  listUserDeposits,
  cancelUserDeposit,
} from "../services/deposits/depositService";

const DEPOSIT_STATUSES = ["pending", "approved", "rejected", "cancelled", "reversed"] as const;

const router = Router();

// ── GET /deposits/config ──────────────────────────────────────────────────────
// Must come before /:id to avoid "config" being matched as an id
router.get("/config", requireAuth, async (req, res, next) => {
  try {
    const config = await getDepositConfig();
    res.json(config);
  } catch (err) {
    next(err);
  }
});

// ── GET /deposits ─────────────────────────────────────────────────────────────
router.get("/", requireAuth, async (req, res, next) => {
  try {
    const limitRaw = parseInt(String(req.query.limit ?? "20"), 10);
    const offsetRaw = parseInt(String(req.query.offset ?? "0"), 10);
    const limit = Math.min(Math.max(1, isNaN(limitRaw) ? 20 : limitRaw), 100);
    const offset = Math.max(0, isNaN(offsetRaw) ? 0 : offsetRaw);

    // Member history view: absent/invalid status means ALL statuses (unlike the
    // admin queue, which defaults to pending).
    const statusRaw = req.query.status as string | undefined;
    const status = DEPOSIT_STATUSES.includes(statusRaw as never) ? statusRaw : undefined;

    const { data, total } = await listUserDeposits(
      req.session.userId!,
      limit,
      offset,
      status
    );

    res.json({
      data,
      page: { limit, offset, total },
    });
  } catch (err) {
    next(err);
  }
});

// ── POST /deposits ────────────────────────────────────────────────────────────
const createDepositSchema = z
  .object({
    metal: z.enum(["gold", "silver", "platinum", "usdt"]),
    amount_inr: z
      .string()
      .regex(/^\d+(\.\d{1,2})?$/, "amount_inr must be a numeric string with up to 2 decimal places"),
    utr: z
      .string()
      .trim()
      .min(6, "UTR must be at least 6 characters")
      .max(64, "UTR must be at most 64 characters"),
  })
  .strict();

router.post("/", requireAuth, depositRateLimit, async (req, res, next) => {
  try {
    const parsed = createDepositSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid request body", parsed.error.flatten());
    }

    const deposit = await createUserDeposit({
      userId: req.session.userId!,
      metal: parsed.data.metal,
      amountInr: parsed.data.amount_inr,
      utr: parsed.data.utr,
    });

    res.status(201).json(deposit);
  } catch (err) {
    next(err);
  }
});

// ── POST /deposits/:id/proof ──────────────────────────────────────────────────
router.post(
  "/:id/proof",
  requireAuth,
  uploadRateLimit,
  upload.single("file"),
  async (req, res, next) => {
    try {
      if (!req.file) {
        throw new AppError(400, "MISSING_FILE", "No file uploaded — send a 'file' multipart field");
      }

      const deposit = await attachProof({
        userId: req.session.userId!,
        depositId: String(req.params.id),
        file: req.file,
      });

      res.json(deposit);
    } catch (err) {
      next(err);
    }
  }
);

// ── POST /deposits/:id/cancel ───────────────────────────────────────────────────
router.post("/:id/cancel", requireAuth, async (req, res, next) => {
  try {
    const updated = await cancelUserDeposit(req.session.userId!, String(req.params.id));
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

// ── GET /deposits/:id ─────────────────────────────────────────────────────────
router.get("/:id", requireAuth, async (req, res, next) => {
  try {
    const deposit = await findDepositById(String(req.params.id));
    if (!deposit || deposit.user_id !== req.session.userId) {
      throw new AppError(404, "NOT_FOUND", "Deposit not found");
    }

    // Presign the member's own proof screenshot — tolerate S3 being unconfigured
    // (same pattern as adminKyc / adminDeposits).
    let proof_url: string | null = null;
    const has_proof = !!deposit.proof_file_id;
    if (has_proof && config.AWS_S3_BUCKET) {
      const file = await findFileById(deposit.proof_file_id!);
      if (file) {
        try {
          proof_url = await getSignedDownloadUrl(file.stored_name, 900);
        } catch {
          // S3 unavailable — leave null so the UI shows a placeholder
        }
      }
    }

    res.json({ ...deposit, proof_url, has_proof });
  } catch (err) {
    next(err);
  }
});

export default router;
