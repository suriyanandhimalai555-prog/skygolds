import { api } from "./client";
import type { AdminUserDetail, PagedResponse, Role, User } from "../types";

export interface ListUsersParams {
  search?: string;
  role?: Role;
  active?: boolean;
  limit?: number;
  offset?: number;
}

export async function listUsers(
  params: ListUsersParams = {}
): Promise<PagedResponse<User>> {
  const qs = new URLSearchParams();
  if (params.search) qs.set("search", params.search);
  if (params.role) qs.set("role", params.role);
  if (params.active !== undefined) qs.set("active", String(params.active));
  if (params.limit != null) qs.set("limit", String(params.limit));
  if (params.offset != null) qs.set("offset", String(params.offset));
  const q = qs.toString();
  return api.get<PagedResponse<User>>(`/admin/users${q ? `?${q}` : ""}`);
}

export async function getAdminUser(id: string): Promise<AdminUserDetail> {
  return api.get<AdminUserDetail>(`/admin/users/${id}`);
}
