import crypto from "crypto";
import sharp from "sharp";
import { fromBuffer as fileTypeFromBuffer } from "file-type";
import { tx } from "../../db/tx";
import { AppError } from "../../middleware/errorHandler";
import { config } from "../../config/env";
import { uploadToS3 } from "../../lib/storage";
import { getSettingNumber, getSettingValue } from "../../queries/settings";
import { insertUploadedFile } from "../../queries/files";
import {
  findActiveKycDocByType,
  insertKycDocument,
  type KycDocRow,
} from "../../queries/kyc";

export type KycDocType = "pan" | "aadhaar" | "bank_proof" | "other";

export interface SubmitKycInput {
  userId: string;
  docType: KycDocType;
  file: Express.Multer.File;
}

/**
 * Submit (or re-submit) a KYC document for the logged-in user.
 *
 * Re-submission policy — a user may only submit a doc_type that is not already
 * pending or approved:
 *   - existing pending  → 409 (already under review)
 *   - existing approved → 409 (already verified)
 *   - rejected / none   → allowed
 *
 * Mirrors the deposit proof pipeline (depositService.attachProof): magic-byte
 * MIME validation, size check, sharp re-encode (strips EXIF), sha256, private
 * S3 upload, then uploaded_files + kyc_documents inserts in one transaction.
 *
 * Images only for now — PAN/Aadhaar/bank proofs must be photos/scans, not PDFs,
 * because the pipeline re-encodes through sharp.
 */
export async function submitKyc(input: SubmitKycInput): Promise<KycDocRow> {
  // Validate MIME via magic bytes (don't trust the browser-supplied type)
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
    const image = sharp(input.file.buffer).rotate();
    const meta = await image.metadata();
    width = meta.width ?? null;
    height = meta.height ?? null;
    processed = await image.jpeg({ quality: 85, progressive: true }).toBuffer();
  } catch {
    throw new AppError(400, "INVALID_IMAGE", "Could not process the uploaded image");
  }

  const sha256 = crypto.createHash("sha256").update(processed).digest("hex");

  if (!config.AWS_S3_BUCKET) {
    throw new AppError(
      503,
      "STORAGE_NOT_CONFIGURED",
      "File storage is not configured. Please try again later."
    );
  }

  const storedName = `kyc/${input.userId}/${Date.now()}-${input.docType}.jpg`;
  await uploadToS3(processed, storedName, "image/jpeg");

  return tx(async (client) => {
    // Guard re-submission inside the tx so concurrent submits can't both pass
    const active = await findActiveKycDocByType(client, input.userId, input.docType);
    if (active) {
      throw new AppError(
        409,
        active.status === "approved" ? "KYC_ALREADY_VERIFIED" : "KYC_ALREADY_PENDING",
        active.status === "approved"
          ? "This document type is already verified."
          : "This document type is already under review."
      );
    }

    const fileRow = await insertUploadedFile(client, {
      ownerId: input.userId,
      kind: "kyc",
      storedName,
      originalName: input.file.originalname,
      mime: "image/jpeg",
      byteSize: processed.length,
      sha256,
      width,
      height,
    });

    return insertKycDocument(client, {
      userId: input.userId,
      docType: input.docType,
      fileId: fileRow.id,
    });
  });
}

async function getAllowedMimes(): Promise<string[]> {
  const val = await getSettingValue("deposit.screenshot_allowed_types");
  return Array.isArray(val) ? (val as string[]) : ["image/jpeg", "image/png", "image/webp"];
}
