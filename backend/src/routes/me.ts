import { Router, Request, Response } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth";
import { uploadRateLimit } from "../middleware/rateLimiter";
import { upload } from "../middleware/upload";
import { AppError } from "../middleware/errorHandler";
import { config } from "../config/env";
import { getSignedDownloadUrl } from "../lib/storage";
import { findUserById } from "../queries/users";
import { updateOwnProfile } from "../services/auth/authService";
import { listUserKycDocuments } from "../queries/kyc";
import { submitKyc, type KycDocType } from "../services/kyc/kycSubmitService";
import { queryOne, query } from "../db/query";

const router = Router();

router.use(requireAuth);

// ── GET /me — full profile ────────────────────────────────────────────────────
router.get("/", async (req: Request, res: Response) => {
  const user = await findUserById(req.session.userId!);
  if (!user) {
    res.status(404).json({ error: { code: "NOT_FOUND", message: "User not found" } });
    return;
  }
  const { password_hash, ...safe } = user;
  res.json({ user: safe });
});

// ── GET /me/dashboard — summary for the user dashboard ───────────────────────
router.get("/dashboard", async (req: Request, res: Response) => {
  const userId = req.session.userId!;

  // Holdings
  const holdingsResult = await query(
    `SELECT metal, grams, invested_inr FROM holdings WHERE user_id = $1`,
    [userId]
  );

  // Wallet balance
  const walletRow = await queryOne<{ balance_inr: string }>(
    `SELECT balance_inr FROM wallet_balances WHERE user_id = $1`,
    [userId]
  );

  // Total referral earnings (lifetime commissions credited to INR wallet)
  const earningsRow = await queryOne<{ total: string }>(
    `SELECT COALESCE(SUM(amount_inr), 0) AS total
     FROM wallet_ledger
     WHERE user_id = $1 AND entry_type = 'commission' AND direction = 'credit'`,
    [userId]
  );

  // Recent activity (last 5 deposits + last 5 wallet entries)
  const recentDeposits = await query(
    `SELECT id, metal, amount_inr, status, grams_credited, submitted_at
     FROM deposits
     WHERE user_id = $1 AND kind = 'topup'
     ORDER BY submitted_at DESC
     LIMIT 5`,
    [userId]
  );

  res.json({
    holdings: holdingsResult.rows,
    wallet_balance_inr: walletRow?.balance_inr ?? "0.00",
    total_referral_earnings_inr: earningsRow?.total ?? "0.00",
    recent_deposits: recentDeposits.rows,
  });
});

// ── PATCH /me/profile — update mutable profile fields (address, phone) ────────
const updateProfileSchema = z.object({
  address: z.string().max(500).nullable().optional(),
  phone: z.string().max(20).nullable().optional(),
});

router.patch("/profile", async (req: Request, res: Response, next) => {
  try {
    const parsed = updateProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid profile data", parsed.error.flatten());
    }

    await updateOwnProfile(req.session.userId!, parsed.data);

    const user = await findUserById(req.session.userId!);
    if (!user) {
      res.status(404).json({ error: { code: "NOT_FOUND", message: "User not found" } });
      return;
    }
    const { password_hash, ...safe } = user;
    res.json({ user: safe });
  } catch (err) {
    next(err);
  }
});

// ── GET /me/kyc — the user's own KYC documents (paginated, newest first) ──────
router.get("/kyc", async (req: Request, res: Response, next) => {
  try {
    const limitRaw = Number(req.query.limit ?? 20);
    const limit = isNaN(limitRaw) ? 20 : Math.min(Math.max(1, limitRaw), 100);
    const offsetRaw = Number(req.query.offset ?? 0);
    const offset = isNaN(offsetRaw) || offsetRaw < 0 ? 0 : offsetRaw;

    const { rows, total } = await listUserKycDocuments({
      userId: req.session.userId!,
      limit,
      offset,
    });

    // Presign file URLs so the user can view their own uploads — tolerate S3
    // being unconfigured (same pattern as adminKyc.ts).
    const data = await Promise.all(
      rows.map(async (row) => {
        let file_url: string | null = null;
        if (config.AWS_S3_BUCKET) {
          try {
            file_url = await getSignedDownloadUrl(row.stored_name, 900);
          } catch {
            /* S3 unavailable — return null */
          }
        }
        return { ...row, file_url };
      })
    );

    res.json({ data, page: { limit, offset, total } });
  } catch (err) {
    next(err);
  }
});

// ── POST /me/kyc — submit (or re-submit) a KYC document ──────────────────────
const submitKycSchema = z.object({
  doc_type: z.enum(["pan", "aadhaar", "bank_proof", "other"]),
});

router.post(
  "/kyc",
  uploadRateLimit,
  upload.single("file"),
  async (req: Request, res: Response, next) => {
    try {
      const parsed = submitKycSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(400, "VALIDATION_ERROR", "Invalid doc_type", parsed.error.flatten());
      }
      if (!req.file) {
        throw new AppError(400, "MISSING_FILE", "No file uploaded — send a 'file' multipart field");
      }

      const doc = await submitKyc({
        userId: req.session.userId!,
        docType: parsed.data.doc_type as KycDocType,
        file: req.file,
      });

      res.status(201).json(doc);
    } catch (err) {
      next(err);
    }
  }
);

export default router;
