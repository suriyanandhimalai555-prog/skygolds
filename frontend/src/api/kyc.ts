import { api, ApiError, apiBase } from "./client";
import { getToken } from "../lib/authToken";
import type { KycDocRow, PagedResponse, User } from "../types";

export type KycDocType = "pan" | "aadhaar" | "bank_proof" | "other";

/** Full profile for the logged-in user (includes kyc_verified_at). */
export async function getMe(): Promise<{ user: User }> {
  return api.get<{ user: User }>("/me");
}

/** The logged-in user's own KYC documents, newest first. */
export async function listMyKyc(limit = 20, offset = 0): Promise<PagedResponse<KycDocRow>> {
  return api.get<PagedResponse<KycDocRow>>(`/me/kyc?limit=${limit}&offset=${offset}`);
}

/**
 * Submit (or re-submit) a KYC document.
 * Uses raw fetch + FormData (not api.post) so the browser sets the correct
 * multipart Content-Type with boundary — mirrors uploadDepositProof.
 */
export async function submitKyc(docType: KycDocType, file: File): Promise<KycDocRow> {
  const form = new FormData();
  form.append("doc_type", docType);
  form.append("file", file);

  const token = getToken();
  const res = await fetch(`${apiBase()}/me/kyc`, {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: form,
  });

  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    let code = "UNKNOWN";
    try {
      const err = (await res.json()) as { error: { code: string; message: string } };
      message = err.error.message;
      code = err.error.code;
    } catch {
      /* ignore */
    }
    throw new ApiError(res.status, code, message);
  }

  return res.json() as Promise<KycDocRow>;
}
