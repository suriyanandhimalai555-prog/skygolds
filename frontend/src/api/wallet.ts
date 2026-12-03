import { api } from "./client";
import type {
  WalletSummary,
  WalletLedgerRow,
  MetalLedgerRow,
  Metal,
  PagedResponse,
} from "../types";

export async function getWalletSummary(): Promise<WalletSummary> {
  return api.get<WalletSummary>("/wallet/summary");
}

export async function listWalletLedger(
  limit = 20,
  offset = 0,
  entryType?: string
): Promise<PagedResponse<WalletLedgerRow>> {
  const qs = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  if (entryType) qs.set("entry_type", entryType);
  return api.get<PagedResponse<WalletLedgerRow>>(`/wallet/ledger?${qs.toString()}`);
}

export async function listMetalLedger(
  limit = 20,
  offset = 0,
  metal: Metal = "gold"
): Promise<PagedResponse<MetalLedgerRow>> {
  const qs = new URLSearchParams({ limit: String(limit), offset: String(offset), metal });
  return api.get<PagedResponse<MetalLedgerRow>>(`/wallet/metal-ledger?${qs.toString()}`);
}
