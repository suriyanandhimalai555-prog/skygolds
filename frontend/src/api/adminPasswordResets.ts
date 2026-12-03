import { api } from "./client";
import type { AdminPasswordResetRow, PasswordResetStatus, PagedResponse } from "../types";

export interface ListPasswordResetsParams {
  status?: PasswordResetStatus;
  limit?: number;
  offset?: number;
}

export async function listPasswordResets(
  params: ListPasswordResetsParams = {}
): Promise<PagedResponse<AdminPasswordResetRow>> {
  const qs = new URLSearchParams();
  if (params.status) qs.set("status", params.status);
  if (params.limit != null) qs.set("limit", String(params.limit));
  if (params.offset != null) qs.set("offset", String(params.offset));
  const q = qs.toString();
  return api.get<PagedResponse<AdminPasswordResetRow>>(
    `/admin/password-resets${q ? `?${q}` : ""}`
  );
}

export async function resolvePasswordReset(
  id: string,
  new_password: string
): Promise<AdminPasswordResetRow> {
  return api.post<AdminPasswordResetRow>(`/admin/password-resets/${id}/resolve`, {
    new_password,
  });
}

export async function rejectPasswordReset(
  id: string,
  reason?: string
): Promise<AdminPasswordResetRow> {
  return api.post<AdminPasswordResetRow>(`/admin/password-resets/${id}/reject`, {
    reason,
  });
}
