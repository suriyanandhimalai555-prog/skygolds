import { api } from "./client";
import type { KycDocRow, KycStatus, PagedResponse } from "../types";

export interface ListKycParams {
  status?: KycStatus;
  limit?: number;
  offset?: number;
}

export async function listKyc(
  params: ListKycParams = {}
): Promise<PagedResponse<KycDocRow>> {
  const qs = new URLSearchParams();
  if (params.status) qs.set("status", params.status);
  if (params.limit != null) qs.set("limit", String(params.limit));
  if (params.offset != null) qs.set("offset", String(params.offset));
  const q = qs.toString();
  return api.get<PagedResponse<KycDocRow>>(`/admin/kyc${q ? `?${q}` : ""}`);
}

export async function reviewKyc(
  id: string,
  decision: "approved" | "rejected",
  reason?: string
): Promise<KycDocRow> {
  return api.post<KycDocRow>(`/admin/kyc/${id}/review`, { decision, reason });
}
