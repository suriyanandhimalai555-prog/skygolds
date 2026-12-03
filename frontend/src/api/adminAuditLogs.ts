import { api } from "./client";
import type { AuditLogRow, AuditMeta, PagedResponse } from "../types";

export interface ListAuditLogsParams {
  action?: string;
  entity_type?: string;
  actor_id?: string;
  from?: string;
  to?: string;
  limit?: number;
  offset?: number;
}

export async function listAuditLogs(
  params: ListAuditLogsParams = {}
): Promise<PagedResponse<AuditLogRow>> {
  const qs = new URLSearchParams();
  if (params.action) qs.set("action", params.action);
  if (params.entity_type) qs.set("entity_type", params.entity_type);
  if (params.actor_id) qs.set("actor_id", params.actor_id);
  if (params.from) qs.set("from", params.from);
  if (params.to) qs.set("to", params.to);
  if (params.limit != null) qs.set("limit", String(params.limit));
  if (params.offset != null) qs.set("offset", String(params.offset));
  const q = qs.toString();
  return api.get<PagedResponse<AuditLogRow>>(`/admin/audit-logs${q ? `?${q}` : ""}`);
}

export async function getAuditMeta(): Promise<AuditMeta> {
  return api.get<AuditMeta>("/admin/audit-logs/meta");
}
