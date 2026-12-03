import { Decimal } from "../lib/money";
import { logger } from "../middleware/logger";
import type { PriceProvider, PriceTick } from "./types";
import { fetchYahooMetal } from "./yahooMetals";

/**
 * Free-tier hybrid provider — no paid plan required.
 *   metals (XAU/XAG/XPT spot, USD/oz) ← Yahoo Finance (via shared yahooMetals module)
 *   USD/INR                             ← UniRate /api/rates (free tier)
 *   USDT/INR                            ← fallback to usd_inr (1 USDT ≈ 1 USD)
 *
 * Use this while the UniRate key is on the free plan (metals there are Pro-only).
 * Switch to UniRateProvider once upgraded (set UNIRATE_PRO=true).
 */
const UNIRATE_BASE = "https://api.unirateapi.com/api";
const FX_CACHE_MS = 60 * 60 * 1000; // USD/INR refreshed hourly

interface RatesEnvelope {
  rates?: Record<string, number>;
  all_conversions?: { rates?: Record<string, number> };
}

export class HybridProvider implements PriceProvider {
  readonly name = "hybrid(yahoo+unirate)";

  private readonly uniRateKey: string;
  private cachedUsdInr: string | null = null;
  private fxAt = 0;
  // In-flight dedup: priceTick() fires all four assets concurrently, so without
  // this each tick would fan out multiple /rates?from=USD calls.
  private usdInrInFlight: Promise<string> | null = null;

  constructor(uniRateKey: string) {
    this.uniRateKey = uniRateKey;
  }

  private async fetchUsdInr(): Promise<string> {
    // 1. Resolved cache hit (across ticks)
    if (this.cachedUsdInr && Date.now() - this.fxAt < FX_CACHE_MS) return this.cachedUsdInr;
    // 2. In-flight dedup (within a tick)
    if (this.usdInrInFlight) return this.usdInrInFlight;

    const key = encodeURIComponent(this.uniRateKey);
    this.usdInrInFlight = fetch(`${UNIRATE_BASE}/rates?api_key=${key}&from=USD`, {
      headers: { Accept: "application/json" },
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`UniRate FX error: ${res.status}`);
        const data = (await res.json()) as RatesEnvelope;
        const inr = (data.rates ?? data.all_conversions?.rates ?? {}).INR;
        if (inr == null) throw new Error("UniRate: INR rate missing");
        this.cachedUsdInr = new Decimal(String(inr)).toDecimalPlaces(4).toFixed(4);
        this.fxAt = Date.now();
        logger.debug({ usdInr: this.cachedUsdInr }, "Hybrid FX refreshed");
        return this.cachedUsdInr;
      })
      .finally(() => {
        this.usdInrInFlight = null;
      });

    return this.usdInrInFlight;
  }

  private async tick(metal: "gold" | "silver" | "platinum"): Promise<PriceTick> {
    const [{ price, ts }, usdInr] = await Promise.all([
      fetchYahooMetal(metal),
      this.fetchUsdInr(),
    ]);
    return { metal, spotUsdPerOz: price, usdInr, source: "yahoo+unirate", sourceTimestamp: ts };
  }

  fetchGold(): Promise<PriceTick>     { return this.tick("gold"); }
  fetchSilver(): Promise<PriceTick>   { return this.tick("silver"); }
  fetchPlatinum(): Promise<PriceTick> { return this.tick("platinum"); }

  /**
   * USDT has no Yahoo source in the hybrid provider.
   * Falls back to 1 USDT ≈ 1 USD using the already-fetched USD/INR rate.
   */
  async fetchUsdt(): Promise<PriceTick> {
    const usdInr = await this.fetchUsdInr();
    return {
      metal: "usdt",
      spotUsdPerOz: "1.0000",
      usdInr,
      source: "yahoo+unirate",
      sourceTimestamp: new Date(),
      inrPerUnitDirect: usdInr, // 1 USDT ≈ 1 USD ≈ usdInr INR
    };
  }
}
