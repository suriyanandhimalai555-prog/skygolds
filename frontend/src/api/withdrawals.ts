import { api } from "./client";
import type {
  WithdrawalRow,
  WithdrawalConfig,
  WithdrawalStatus,
  Metal,
  PagedResponse,
} from "../types";

export async function getWithdrawalConfig(): Promise<WithdrawalConfig> {
  return api.get<WithdrawalConfig>("/withdrawals/config");
}

export async function listWithdrawals(
  limit = 20,
  offset = 0,
  status?: WithdrawalStatus
): Promise<PagedResponse<WithdrawalRow>> {
  const qs = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  if (status) qs.set("status", status);
  return api.get<PagedResponse<WithdrawalRow>>(`/withdrawals?${qs.toString()}`);
}

export async function createWithdrawal(amountInr: string): Promise<WithdrawalRow> {
  return api.post<WithdrawalRow>("/withdrawals", { amount_inr: amountInr });
}

export async function createSellBack(metal: Metal, amountInr: string): Promise<WithdrawalRow> {
  return api.post<WithdrawalRow>("/withdrawals/sell-back", { metal, amount_inr: amountInr });
}

export async function cancelWithdrawal(id: string): Promise<WithdrawalRow> {
  return api.post<WithdrawalRow>(`/withdrawals/${id}/cancel`);
}
