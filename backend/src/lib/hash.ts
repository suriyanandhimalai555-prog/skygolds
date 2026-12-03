import crypto from "crypto";

/** Compute a SHA-256 hex digest of a buffer. Used for screenshot duplicate detection. */
export function sha256(buf: Buffer): string {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

/** Generate a cryptographically random filename (no extension; caller appends). */
export function randomStoredName(): string {
  return crypto.randomBytes(32).toString("hex");
}

/** Brand prefix for all generated referral codes. */
export const REFERRAL_CODE_PREFIX = "AVG";

/**
 * Generate a short alphanumeric referral code, always prefixed with "AVG"
 * (e.g. "AVGK7P2Q"). `length` is the total code length; the random suffix is
 * `length - 3` chars from an unambiguous charset.
 */
export function generateReferralCode(length = 8): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no ambiguous chars
  const suffixLen = Math.max(4, length - REFERRAL_CODE_PREFIX.length);
  const bytes = crypto.randomBytes(suffixLen);
  let suffix = "";
  for (let i = 0; i < suffixLen; i++) {
    suffix += chars[bytes[i] % chars.length];
  }
  return REFERRAL_CODE_PREFIX + suffix;
}
