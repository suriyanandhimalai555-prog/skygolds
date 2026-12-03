/**
 * Admin-assisted password reset service.
 *
 * Flow:
 *   1. User POSTs /auth/forgot-password → requestPasswordReset → inserts a row.
 *      The user identifies the account by username or mobile number.
 *      Always returns { ok: true } regardless of whether the account exists (no enumeration).
 *   2. Super-admin sees the queue at GET /admin/password-resets.
 *   3. Admin POSTs /admin/password-resets/:id/resolve with a new_password →
 *      resolvePasswordReset → hashes + writes in one tx.
 *   4. Admin contacts user out-of-band with the new password.
 *
 * NEVER write a password or hash to audit_logs.
 */
import argon2 from "argon2";
import { tx } from "../../db/tx";
import { AppError } from "../../middleware/errorHandler";
import { findUserByLoginIdentifier } from "./authService";
import { setPasswordHash } from "../../queries/users";
import {
  insertPasswordResetRequest,
  lockPasswordResetRequest,
  setPasswordResetResolved,
  setPasswordResetRejected,
} from "../../queries/passwordResets";
import { passwordSchema } from "./passwordPolicy";
import type { AdminPasswordResetRow, PasswordResetRequestRow } from "../../types";

// Argon2 params — identical to authService.ts
const ARGON2_OPTS = {
  type: argon2.argon2id,
  memoryCost: 65536,
  timeCost: 3,
  parallelism: 4,
} as const;

// ── Local audit helper ─────────────────────────────────────────────────────────
async function auditLog(
  client: Parameters<typeof setPasswordResetResolved>[0],
  actorId: string,
  action: string,
  requestId: string,
  oldValue: unknown,
  newValue: unknown,
  ip: string | undefined
): Promise<void> {
  await client.query(
    `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, old_value, new_value, ip)
     VALUES ($1, $2, 'password_reset_request', $3, $4::jsonb, $5::jsonb, $6)`,
    [
      actorId,
      action,
      requestId,
      JSON.stringify(oldValue),
      JSON.stringify(newValue),
      ip ?? null,
    ]
  );
}

// ── requestPasswordReset ───────────────────────────────────────────────────────

export interface RequestPasswordResetInput {
  /** Username or mobile number, as typed. */
  identifier: string;
  note?: string;
  ip?: string;
}

/**
 * Submit a reset request. Always succeeds — never reveals whether the account
 * exists (no account enumeration).
 */
export async function requestPasswordReset(
  input: RequestPasswordResetInput
): Promise<void> {
  const user = await findUserByLoginIdentifier(input.identifier);
  // Insert regardless — admin still sees attempts for unknown accounts.
  // The `email` column holds whatever identifier the requester typed.
  await insertPasswordResetRequest({
    userId: user?.id ?? null,
    email: input.identifier.trim(),
    note: input.note,
    ip: input.ip,
  });
  // Intentionally returns void — caller always responds { ok: true }
}

// ── resolvePasswordReset ───────────────────────────────────────────────────────

export interface ResolvePasswordResetInput {
  requestId: string;
  newPassword: string;
  adminId: string;
  ip?: string;
}

export async function resolvePasswordReset(
  input: ResolvePasswordResetInput
): Promise<PasswordResetRequestRow> {
  // Validate password policy before entering the tx (fast-fail)
  const parseResult = passwordSchema.safeParse(input.newPassword);
  if (!parseResult.success) {
    const msg = parseResult.error.errors.map((e) => e.message).join("; ");
    throw new AppError(400, "INVALID_PASSWORD", msg);
  }

  const newHash = await argon2.hash(input.newPassword, ARGON2_OPTS);

  return tx(async (client) => {
    const req = await lockPasswordResetRequest(client, input.requestId);
    if (!req) {
      throw new AppError(404, "NOT_FOUND", "Password reset request not found");
    }

    // Idempotent: return as-is if already resolved
    if (req.status === "resolved") return req;

    if (req.status !== "pending") {
      throw new AppError(
        409,
        "RESET_NOT_PENDING",
        `Request is already ${req.status}`
      );
    }

    if (!req.user_id) {
      throw new AppError(
        422,
        "NO_MATCHING_USER",
        "This request has no matching user account — it can only be rejected"
      );
    }

    await setPasswordHash(client, req.user_id, newHash);

    const updated = await setPasswordResetResolved(client, req.id, input.adminId);

    await auditLog(
      client,
      input.adminId,
      "resolve_password_reset",
      req.id,
      { status: "pending" },
      { status: "resolved", reset: true }, // never log the hash
      input.ip
    );

    return updated;
  });
}

// ── rejectPasswordReset ────────────────────────────────────────────────────────

export interface RejectPasswordResetInput {
  requestId: string;
  reason?: string;
  adminId: string;
  ip?: string;
}

export async function rejectPasswordReset(
  input: RejectPasswordResetInput
): Promise<PasswordResetRequestRow> {
  return tx(async (client) => {
    const req = await lockPasswordResetRequest(client, input.requestId);
    if (!req) {
      throw new AppError(404, "NOT_FOUND", "Password reset request not found");
    }

    if (req.status === "rejected") return req; // idempotent

    if (req.status !== "pending") {
      throw new AppError(
        409,
        "RESET_NOT_PENDING",
        `Request is already ${req.status}`
      );
    }

    const updated = await setPasswordResetRejected(client, req.id, input.adminId);

    await auditLog(
      client,
      input.adminId,
      "reject_password_reset",
      req.id,
      { status: "pending" },
      { status: "rejected", reason: input.reason ?? null },
      input.ip
    );

    return updated;
  });
}

// Re-export list types for use in routes
export type { AdminPasswordResetRow };
