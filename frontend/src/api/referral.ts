import { api } from "./client";

export interface ResolveReferralResponse {
  valid: boolean;
  sponsor_name?: string;
}

/**
 * Resolve a referral code to sponsor info for the registration page.
 * Returns `{ valid: true, sponsor_name }` on success or `{ valid: false }`.
 * Never throws — network failures are treated as invalid.
 */
export async function resolveReferral(code: string): Promise<ResolveReferralResponse> {
  return api.get<ResolveReferralResponse>(
    `/public/referral/${encodeURIComponent(code.trim().toUpperCase())}`
  );
}
