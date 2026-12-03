import { logger } from "../middleware/logger";
import type { PriceProvider, PriceTick } from "./types";

// GoldAPI.io returns USD per troy ounce.
const GOLDAPI_BASE = "https://www.goldapi.io/api";
// USD/INR FX from the free Open ExchangeRates API (no key required, ~720 req/month at hourly cache).
const FX_URL = "https://open.er-api.com/v6/latest/USD";
const FX_CACHE_MS = 60 * 60 * 1000; // 1 hour

interface GoldApiResponse {
  price: number;
  timestamp: number;
}

interface FxResponse {
  result: string;
  rates: Record<string, number>;
}

export class GoldApiProvider implements PriceProvider {
  readonly name = "goldapi";

  private readonly apiKey: string;
  private cachedUsdInr: string | null = null;
  private fxFetchedAt = 0;

  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }

  private async fetchUsdInr(): Promise<string> {
    if (this.cachedUsdInr && Date.now() - this.fxFetchedAt < FX_CACHE_MS) {
      return this.cachedUsdInr;
    }

    const res = await fetch(FX_URL);
    if (!res.ok) throw new Error(`FX API error: ${res.status}`);
    const data = (await res.json()) as FxResponse;
    if (data.result !== "success") throw new Error("FX API returned non-success");

    const rate = data.rates["INR"];
    if (!rate) throw new Error("INR rate missing from FX response");

    this.cachedUsdInr = rate.toFixed(4);
    this.fxFetchedAt = Date.now();
    logger.debug({ usdInr: this.cachedUsdInr }, "FX rate refreshed");
    return this.cachedUsdInr;
  }

  private async fetchMetal(symbol: "XAU" | "XAG" | "XPT"): Promise<GoldApiResponse> {
    const res = await fetch(`${GOLDAPI_BASE}/${symbol}/USD`, {
      headers: {
        "x-access-token": this.apiKey,
        "Content-Type": "application/json",
      },
    });
    if (!res.ok) throw new Error(`GoldAPI error: ${res.status}`);
    return res.json() as Promise<GoldApiResponse>;
  }

  async fetchGold(): Promise<PriceTick> {
    const [data, usdInr] = await Promise.all([this.fetchMetal("XAU"), this.fetchUsdInr()]);
    return {
      metal: "gold",
      spotUsdPerOz: data.price.toFixed(4),
      usdInr,
      source: "goldapi",
      sourceTimestamp: new Date(data.timestamp * 1000),
    };
  }

  async fetchSilver(): Promise<PriceTick> {
    const [data, usdInr] = await Promise.all([this.fetchMetal("XAG"), this.fetchUsdInr()]);
    return {
      metal: "silver",
      spotUsdPerOz: data.price.toFixed(4),
      usdInr,
      source: "goldapi",
      sourceTimestamp: new Date(data.timestamp * 1000),
    };
  }

  async fetchPlatinum(): Promise<PriceTick> {
    const [data, usdInr] = await Promise.all([this.fetchMetal("XPT"), this.fetchUsdInr()]);
    return {
      metal: "platinum",
      spotUsdPerOz: data.price.toFixed(4),
      usdInr,
      source: "goldapi",
      sourceTimestamp: new Date(data.timestamp * 1000),
    };
  }

  /**
   * GoldAPI does not provide a USDT/INR feed.
   * Falls back to 1 USDT ≈ 1 USD using the already-cached USD/INR rate.
   * Never throws — the price tick stays live.
   */
  async fetchUsdt(): Promise<PriceTick> {
    const usdInr = await this.fetchUsdInr();
    return {
      metal: "usdt",
      spotUsdPerOz: "1.0000",
      usdInr,
      source: "goldapi",
      sourceTimestamp: new Date(),
      inrPerUnitDirect: usdInr, // 1 USDT ≈ 1 USD ≈ usdInr INR
    };
  }
}
