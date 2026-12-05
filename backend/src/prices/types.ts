import type { Metal } from "../types";

export interface PriceTick {
  /** Platinum is no longer offered; providers keep the method but it is unused. */
  metal: Metal | "platinum";
  spotUsdPerOz: string;
  usdInr: string;
  source: string;
  sourceTimestamp: Date;
  /**
   * Present ONLY for USDT: the direct USDT→INR market quote.
   * When set, toSnapshot() uses this value as inr_per_gram_raw instead of
   * running the USD/oz → INR/gram derivation (÷31.1035 × usd_inr).
   * All other metals leave this undefined.
   */
  inrPerUnitDirect?: string;
}

export interface PriceProvider {
  readonly name: string;
  fetchGold(): Promise<PriceTick>;
  fetchSilver(): Promise<PriceTick>;
  fetchPlatinum(): Promise<PriceTick>;
  fetchUsdt(): Promise<PriceTick>;
}
