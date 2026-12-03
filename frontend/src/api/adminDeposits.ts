import { api } from "./client";
import type { AdminDepositRow, DepositStatus, Metal, PagedResponse } from "../types";

export interface ListDepositsAdminParams {
  status?: DepositStatus;
  metal?: Metal;
  limit?: number;
  offset?: number;
}

export async function listDepositsAdmin(
  params: ListDepositsAdminParams = {}
): Promise<PagedResponse<AdminDepositRow>> {
  const qs = new URLSearchParams();
  if (params.status) qs.set("status", params.status);
  if (params.metal) qs.set("metal", params.metal);
  if (params.limit != null) qs.set("limit", String(params.limit));
  if (params.offset != null) qs.set("offset", String(params.offset));
  const q = qs.toString();
  return api.get<PagedResponse<AdminDepositRow>>(`/admin/deposits${q ? `?${q}` : ""}`);
}

export async function getAdminDeposit(id: string): Promise<AdminDepositRow> {
  return api.get<AdminDepositRow>(`/admin/deposits/${id}`);
}

export async function approveAdminDeposit(id: string): Promise<AdminDepositRow> {
  return api.post<AdminDepositRow>(`/admin/deposits/${id}/approve`);
}

export async function rejectAdminDeposit(
  id: string,
  reason: string
): Promise<AdminDepositRow> {
  return api.post<AdminDepositRow>(`/admin/deposits/${id}/reject`, { reason });
}
