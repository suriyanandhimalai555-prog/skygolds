import { tx } from "../../db/tx";
import { AppError } from "../../middleware/errorHandler";
import {
  findKycDocById,
  reviewKycDocument,
  markUserKycVerified,
  type KycDocRow,
} from "../../queries/kyc";
import { notifyKycReviewed } from "../notifications/notificationService";

/**
 * Approve or reject a KYC document.
 * Runs entirely inside a transaction:
 *   - Locks the row with FOR UPDATE (prevents concurrent review of the same doc)
 *   - Updates status + reviewer fields
 *   - On approval, marks the user kyc_verified_at if not already set
 *   - Writes an audit_logs entry
 *
 * Idempotent: if the document is already reviewed, returns it unchanged.
 */
export async function reviewKyc(
  docId: string,
  actorId: string,
  decision: "approved" | "rejected",
  reason: string | null,
  actorIp: string | undefined
): Promise<KycDocRow> {
  return tx(async (client) => {
    // Lock the row to prevent concurrent reviews
    const locked = await client.queryOne<KycDocRow>(
      `SELECT k.*, u.full_name, u.email, f.original_name, f.stored_name, f.mime
       FROM kyc_documents k
       JOIN users u ON u.id = k.user_id
       JOIN uploaded_files f ON f.id = k.file_id
       WHERE k.id = $1
       FOR UPDATE`,
      [docId]
    );

    if (!locked) {
      throw new AppError(404, "NOT_FOUND", "KYC document not found");
    }

    // Idempotent: if already reviewed, return as-is
    if (locked.status !== "pending") {
      return locked;
    }

    // Apply the review
    const updated = await reviewKycDocument(client, {
      id: docId,
      status: decision,
      reason,
      reviewerId: actorId,
    });

    if (!updated) {
      // Should not happen given the FOR UPDATE lock, but guard defensively
      throw new AppError(409, "CONFLICT", "Document was already reviewed by another actor");
    }

    // On approval, stamp the user's kyc_verified_at (idempotent — only sets if NULL)
    if (decision === "approved") {
      await markUserKycVerified(client, locked.user_id);
    }

    await notifyKycReviewed(client, { id: docId, user_id: locked.user_id }, decision, reason);

    // Inline audit log — matches the pattern in approvalService.ts
    await client.query(
      `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, old_value, new_value, ip)
       VALUES ($1, 'review_kyc', 'kyc_document', $2, $3::jsonb, $4::jsonb, $5)`,
      [
        actorId,
        docId,
        JSON.stringify({ status: locked.status }),
        JSON.stringify({ status: updated.status, review_reason: updated.review_reason }),
        actorIp ?? null,
      ]
    );

    // Return the full joined row for the API response
    return { ...locked, ...updated };
  });
}
