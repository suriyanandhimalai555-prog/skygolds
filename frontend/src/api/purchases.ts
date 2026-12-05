import { api } from "./client";
import type { DepositRow, Metal, PagedResponse, PieceProduct, PurchaseConfig } from "../types";

export async function getPurchaseConfig(): Promise<PurchaseConfig> {
  return api.get<PurchaseConfig>("/purchases/config");
}

/**
 * A purchase never carries a price or a total — the server prices it from its
 * own cache and debits the wallet. Coins/bars send a size and a count;
 * investments send a rupee amount.
 */
export type CreatePurchasePayload =
  | { product: PieceProduct; unit_weight: string; quantity: number }
  | { product: "investment"; metal: Metal; amount_inr: string };

export async function createPurchase(payload: CreatePurchasePayload): Promise<DepositRow> {
  return api.post<DepositRow>("/purchases", payload);
}

export async function listPurchases(limit = 20, offset = 0): Promise<PagedResponse<DepositRow>> {
  const qs = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  return api.get<PagedResponse<DepositRow>>(`/purchases?${qs.toString()}`);
}
