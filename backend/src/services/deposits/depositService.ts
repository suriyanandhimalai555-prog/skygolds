import crypto from "crypto";
import sharp from "sharp";
import { fromBuffer as fileTypeFromBuffer } from "file-type";
import { tx } from "../../db/tx";
import { AppError } from "../../middleware/errorHandler";
import { config } from "../../config/env";
import { toDecimal, formatINRDisplay } from "../../lib/money";
import { uploadToS3 } from "../../lib/storage";
import {
  getSettingNumber,
  getSettingDecimal,
  getSettingValue,
} from "../../queries/settings";
import {
  createDeposit,
  insertStatusHistory,
  findDepositById,
  findDepositByUtr,
  listDepositsByUser,
  countDepositsByUser,
  attachProofToDeposit,
} from "../../queries/deposits";
import { insertUploadedFile } from "../../queries/files";
import type { DepositRow } from "../../types";

// ── Public types ──────────────────────────────────────────────────────────────

/** What the "Add money" form needs: limits and where to send the payment. */
export interface DepositConfig {
  limits: { min_inr: string; max_inr: string };
  payment_methods: string[];
  payment_details: Record<string, unknown>;
}

const TOPUP_MIN_FALLBACK = "100";
const TOPUP_MAX_FALLBACK = "2500000";

// ── getDepositConfig ──────────────────────────────────────────────────────────

export async function getDepositConfig(): Promise<DepositConfig> {
  const [minInr, maxInr, paymentMethodsRaw, paymentDetailsRaw] = await Promise.all([
    getSettingDecimal("deposit.min_topup_inr", TOPUP_MIN_FALLBACK),
    getSettingDecimal("deposit.max_topup_inr", TOPUP_MAX_FALLBACK),
    getSettingValue("deposit.payment_methods"),
    getSettingValue("deposit.payment_details"),
  ]);

  const paymentMethods = Array.isArray(paymentMethodsRaw)
    ? (paymentMethodsRaw as string[])
    : ["upi", "bank_transfer"];

  const paymentDetails =
    paymentDetailsRaw && typeof paymentDetailsRaw === "object"
      ? (paymentDetailsRaw as Record<string, unknown>)
      : {};

  return {
    limits: { min_inr: minInr.toFixed(), max_inr: maxInr.toFixed() },
    payment_methods: paymentMethods,
    payment_details: paymentDetails,
  };
}

// ── createDeposit ─────────────────────────────────────────────────────────────

export interface CreateDepositInput {
  userId: string;
  amountInr: string;
  utr: string;
}

/**
 * Submit a wallet top-up for review. Nothing is credited here — the wallet is
 * credited when an admin approves it (approvalService).
 */
export async function createUserDeposit(
  input: CreateDepositInput
): Promise<DepositRow> {
  // Fallbacks are only used if the settings row is missing.
  const [minInr, maxInr] = await Promise.all([
    getSettingDecimal("deposit.min_topup_inr", TOPUP_MIN_FALLBACK),
    getSettingDecimal("deposit.max_topup_inr", TOPUP_MAX_FALLBACK),
  ]);

  const amount = toDecimal(input.amountInr);

  if (amount.lessThan(minInr)) {
    throw new AppError(400, "AMOUNT_TOO_LOW", `Minimum deposit is ₹${formatINRDisplay(minInr)}`);
  }
  if (amount.greaterThan(maxInr)) {
    throw new AppError(400, "AMOUNT_TOO_HIGH", `Maximum deposit is ₹${formatINRDisplay(maxInr)}`);
  }

  // Check for duplicate UTR before tx (give nicer error than the constraint)
  const existing = await findDepositByUtr(input.utr.trim());
  if (existing) {
    throw new AppError(
      409,
      "DUPLICATE_UTR",
      "A deposit with this UTR / reference number already exists"
    );
  }

  return tx(async (client) => {
    const deposit = await createDeposit(client, {
      userId: input.userId,
      amountInr: amount.toFixed(2),
      utr: input.utr.trim(),
    });

    await insertStatusHistory(client, deposit.id, null, "pending", input.userId);

    return deposit;
  });
}

// ── attachProof ───────────────────────────────────────────────────────────────

export interface AttachProofInput {
  userId: string;
  depositId: string;
  file: Express.Multer.File;
}

export async function attachProof(input: AttachProofInput): Promise<DepositRow> {
  // Verify ownership + status
  const deposit = await findDepositById(input.depositId);
  if (!deposit || deposit.user_id !== input.userId || deposit.kind !== "topup") {
    throw new AppError(404, "NOT_FOUND", "Deposit not found");
  }
  if (deposit.status !== "pending") {
    throw new AppError(
      409,
      "DEPOSIT_NOT_PENDING",
      "Proof can only be attached to a pending deposit"
    );
  }

  // Validate MIME via magic bytes (don't trust browser MIME)
  const allowed = await getAllowedMimes();
  const detected = await fileTypeFromBuffer(input.file.buffer);
  const mime = detected?.mime ?? input.file.mimetype;
  if (!allowed.includes(mime)) {
    throw new AppError(
      400,
      "INVALID_FILE_TYPE",
      `File type not allowed. Accepted: ${allowed.join(", ")}`
    );
  }

  // Size check against setting
  const maxBytes = await getSettingNumber(
    "deposit.screenshot_max_bytes",
    10 * 1024 * 1024
  );
  if (input.file.size > maxBytes) {
    throw new AppError(
      400,
      "FILE_TOO_LARGE",
      `File exceeds the maximum size of ${Math.round(maxBytes / 1048576)} MB`
    );
  }

  // Re-encode with sharp (strips EXIF, normalises orientation)
  let processed: Buffer;
  let width: number | null = null;
  let height: number | null = null;
  try {
    const image = sharp(input.file.buffer).rotate(); // auto-orient from EXIF
    const meta = await image.metadata();
    width = meta.width ?? null;
    height = meta.height ?? null;
    processed = await image
      .jpeg({ quality: 85, progressive: true })
      .toBuffer();
  } catch {
    // If sharp can't process (e.g. corrupt file), still block
    throw new AppError(400, "INVALID_IMAGE", "Could not process the uploaded image");
  }

  // sha256 of the processed bytes
  const sha256 = crypto.createHash("sha256").update(processed).digest("hex");

  // S3 upload (fail fast if not configured, but don't cancel the deposit)
  if (!config.AWS_S3_BUCKET) {
    throw new AppError(
      503,
      "STORAGE_NOT_CONFIGURED",
      "File storage is not configured. Your deposit has been recorded — please re-upload your proof screenshot."
    );
  }

  const ext = "jpg";
  // Stored under the bucket's payment-proofs/ folder (KYC uses kyc/).
  const storedName = `payment-proofs/${deposit.id}/${Date.now()}-proof.${ext}`;

  await uploadToS3(processed, storedName, "image/jpeg");

  // All DB writes in one tx
  const updated = await tx(async (client) => {
    const fileRow = await insertUploadedFile(client, {
      ownerId: input.userId,
      kind: "deposit_proof",
      storedName,
      originalName: input.file.originalname,
      mime: "image/jpeg",
      byteSize: processed.length,
      sha256,
      width,
      height,
    });

    await attachProofToDeposit(client, deposit.id, fileRow.id);

    const dep = await client.queryOne<DepositRow>(
      `SELECT * FROM deposits WHERE id = $1`,
      [deposit.id]
    );
    if (!dep) throw new Error("deposit disappeared after proof attach");
    return dep;
  });

  return updated;
}

// ── listDeposits ──────────────────────────────────────────────────────────────

export async function listUserDeposits(
  userId: string,
  limit: number,
  offset: number,
  status?: string
): Promise<{ data: DepositRow[]; total: number }> {
  const [data, total] = await Promise.all([
    listDepositsByUser(userId, "topup", limit, offset, status),
    countDepositsByUser(userId, "topup", status),
  ]);
  return { data, total };
}

// ── cancelUserDeposit ───────────────────────────────────────────────────────────

/**
 * Cancel a pending deposit the member owns. Pending-only and ownership-checked.
 * Idempotent (returns the row if already cancelled); any other non-pending
 * status is a 409. Runs in a tx with FOR UPDATE so it can't race an admin
 * approval — whichever locks first wins, the other sees the new status.
 */
export async function cancelUserDeposit(
  userId: string,
  depositId: string
): Promise<DepositRow> {
  return tx(async (client) => {
    const dep = await client.queryOne<DepositRow>(
      `SELECT * FROM deposits WHERE id = $1 FOR UPDATE`,
      [depositId]
    );
    // Hide existence of other users' deposits behind a 404 (same as the read route)
    if (!dep || dep.user_id !== userId || dep.kind !== "topup") {
      throw new AppError(404, "NOT_FOUND", "Deposit not found");
    }
    if (dep.status === "cancelled") return dep; // idempotent
    if (dep.status !== "pending") {
      throw new AppError(409, "DEPOSIT_NOT_PENDING", `Deposit is ${dep.status}`);
    }

    const updated = await client.queryOne<DepositRow>(
      `UPDATE deposits SET status = 'cancelled', updated_at = now()
       WHERE id = $1 RETURNING *`,
      [depositId]
    );
    if (!updated) throw new Error("cancelUserDeposit: no row returned");

    await insertStatusHistory(client, depositId, "pending", "cancelled", userId);

    await client.query(
      `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, old_value, new_value, ip)
       VALUES ($1, 'cancel_deposit', 'deposit', $2, $3::jsonb, $4::jsonb, NULL)`,
      [
        userId,
        depositId,
        JSON.stringify({ status: "pending" }),
        JSON.stringify({ status: "cancelled" }),
      ]
    );

    return updated;
  });
}

// ── Helpers ───────────────────────────────────────────────────────────────────

async function getAllowedMimes(): Promise<string[]> {
  const val = await getSettingValue("deposit.screenshot_allowed_types");
  return Array.isArray(val) ? (val as string[]) : ["image/jpeg", "image/png", "image/webp"];
}
