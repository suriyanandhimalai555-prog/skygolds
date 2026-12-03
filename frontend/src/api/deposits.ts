import { api, ApiError, apiBase } from "./client";
import { getToken } from "../lib/authToken";
import type {
  DepositConfig,
  DepositRow,
  DepositStatus,
  UserDepositDetail,
  PagedResponse,
} from "../types";

export async function getDepositConfig(): Promise<DepositConfig> {
  return api.get<DepositConfig>("/deposits/config");
}

export interface CreateDepositPayload {
  metal: "gold" | "silver" | "platinum" | "usdt";
  amount_inr: string; // numeric string, 2dp
  utr: string;
}

export async function createDeposit(payload: CreateDepositPayload): Promise<DepositRow> {
  return api.post<DepositRow>("/deposits", payload);
}

/**
 * Upload a screenshot as proof for a deposit.
 * Uses raw fetch + FormData (not api.post) so the browser sets the correct
 * multipart Content-Type with boundary automatically.
 */
export async function uploadDepositProof(
  depositId: string,
  file: File
): Promise<DepositRow> {
  const form = new FormData();
  form.append("file", file);

  const token = getToken();
  const res = await fetch(`${apiBase()}/deposits/${depositId}/proof`, {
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

  return res.json() as Promise<DepositRow>;
}

export async function listDeposits(
  limit = 20,
  offset = 0,
  status?: DepositStatus
): Promise<PagedResponse<DepositRow>> {
  const qs = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  if (status) qs.set("status", status);
  return api.get<PagedResponse<DepositRow>>(`/deposits?${qs.toString()}`);
}

export async function getDeposit(id: string): Promise<UserDepositDetail> {
  return api.get<UserDepositDetail>(`/deposits/${id}`);
}

export async function cancelDeposit(id: string): Promise<DepositRow> {
  return api.post<DepositRow>(`/deposits/${id}/cancel`);
}
