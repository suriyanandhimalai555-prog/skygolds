import { api, apiBase, ApiError } from "./client";
import { getToken } from "../lib/authToken";
import type { ReportSummary } from "../types";

export interface ReportRangeParams {
  from?: string;
  to?: string;
}

export type ExportType = "deposits" | "withdrawals" | "commissions";

export async function getReportSummary(
  params: ReportRangeParams = {}
): Promise<ReportSummary> {
  const qs = new URLSearchParams();
  if (params.from) qs.set("from", params.from);
  if (params.to) qs.set("to", params.to);
  const q = qs.toString();
  return api.get<ReportSummary>(`/admin/reports/summary${q ? `?${q}` : ""}`);
}

/**
 * Download a CSV export. A plain <a href> cannot carry the Bearer token, so we
 * fetch with the Authorization header, turn the response into a Blob, and
 * trigger a download via a transient object URL.
 */
export async function downloadReportCsv(
  type: ExportType,
  params: ReportRangeParams = {}
): Promise<{ truncated: boolean }> {
  const qs = new URLSearchParams({ type });
  if (params.from) qs.set("from", params.from);
  if (params.to) qs.set("to", params.to);

  const token = getToken();
  const res = await fetch(`${apiBase()}/admin/reports/export?${qs.toString()}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });

  if (!res.ok) {
    let message = `Export failed (${res.status})`;
    try {
      const body = await res.json();
      message = body?.error?.message ?? message;
    } catch {
      /* non-JSON error body */
    }
    throw new ApiError(res.status, "EXPORT_FAILED", message);
  }

  const blob = await res.blob();
  const disposition = res.headers.get("Content-Disposition") ?? "";
  const match = /filename="?([^"]+)"?/.exec(disposition);
  const filename = match?.[1] ?? `${type}.csv`;

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);

  // Readable same-origin (dev proxy) / when the server exposes the header.
  return { truncated: res.headers.get("X-Export-Truncated") === "true" };
}
