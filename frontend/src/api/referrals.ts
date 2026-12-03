import { api } from "./client";
import type {
  ReferralSummary,
  DownlineNode,
  CommissionRow,
  PagedResponse,
} from "../types";

export async function getReferralSummary(): Promise<ReferralSummary> {
  return api.get<ReferralSummary>("/referrals/summary");
}

export async function getDownline(
  parentId?: string,
  limit = 50,
  offset = 0
): Promise<PagedResponse<DownlineNode>> {
  const qs = new URLSearchParams();
  if (parentId) qs.set("parentId", parentId);
  qs.set("limit", String(limit));
  qs.set("offset", String(offset));
  return api.get<PagedResponse<DownlineNode>>(`/referrals/downline?${qs.toString()}`);
}

export async function listCommissions(
  limit = 20,
  offset = 0
): Promise<PagedResponse<CommissionRow>> {
  return api.get<PagedResponse<CommissionRow>>(
    `/referrals/commissions?limit=${limit}&offset=${offset}`
  );
}
