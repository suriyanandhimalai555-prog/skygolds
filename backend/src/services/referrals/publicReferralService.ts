import { findSponsorByReferralCode } from "../../queries/users";

/**
 * Mask a full name to "FirstName L." for public display.
 * - "SANJAYVANAN S G" → "Sanjayvanan G."
 * - "John Smith"      → "John S."
 * - "Alice"           → "Alice"  (single token — no initial to append)
 */
export function maskSponsorName(full_name: string): string {
  const tokens = full_name.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return "";

  const firstName =
    tokens[0].charAt(0).toUpperCase() + tokens[0].slice(1).toLowerCase();

  if (tokens.length === 1) return firstName;

  const lastInitial = tokens[tokens.length - 1].charAt(0).toUpperCase();
  return `${firstName} ${lastInitial}.`;
}

export interface ResolveReferralResult {
  valid: true;
  sponsor_name: string;
}

export interface ResolveReferralInvalid {
  valid: false;
}

/**
 * Resolve a referral code to a masked sponsor name for public display
 * (used on the registration page to confirm who referred a new user).
 *
 * Returns null for unknown codes and inactive sponsors so callers see
 * the same `valid: false` response for both cases — no information leak
 * about account existence.
 */
export async function resolveReferralCode(
  rawCode: string
): Promise<ResolveReferralResult | ResolveReferralInvalid> {
  const code = rawCode.trim().toUpperCase();

  const sponsor = await findSponsorByReferralCode(code);

  if (!sponsor || !sponsor.is_active) {
    return { valid: false };
  }

  return {
    valid: true,
    sponsor_name: maskSponsorName(sponsor.full_name),
  };
}
