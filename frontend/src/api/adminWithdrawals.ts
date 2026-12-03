import { api } from "./client";
import type { AdminWithdrawalRow, WithdrawalStatus, PagedResponse } from "../types";

export interface ListAdminWithdrawalsParams {
  status?: WithdrawalStatus;
  limit?: number;
  offset?: number;
}

export async function listWithdrawalsAdmin(
  params: ListAdminWithdrawalsParams = {}
): Promise<PagedResponse<AdminWithdrawalRow>> {
  const qs = new URLSearchParams();
  if (params.status) qs.set("status", params.status);
  if (params.limit != null) qs.set("limit", String(params.limit));
  if (params.offset != null) qs.set("offset", String(params.offset));
  const q = qs.toString();
  return api.get<PagedResponse<AdminWithdrawalRow>>(`/admin/withdrawals${q ? `?${q}` : ""}`);
}

export async function approveWithdrawal(id: string): Promise<AdminWithdrawalRow> {
  return api.post<AdminWithdrawalRow>(`/admin/withdrawals/${id}/approve`);
}

export async function markWithdrawalPaid(id: string, payoutRef?: string): Promise<AdminWithdrawalRow> {
  return api.post<AdminWithdrawalRow>(`/admin/withdrawals/${id}/mark-paid`, { payout_ref: payoutRef });
}

export async function rejectWithdrawal(id: string, reason: string): Promise<AdminWithdrawalRow> {
  return api.post<AdminWithdrawalRow>(`/admin/withdrawals/${id}/reject`, { reason });
}
