import { Decimal } from "../lib/money";
import { logger } from "../middleware/logger";
import type { PriceProvider, PriceTick } from "./types";
import { fetchYahooMetal } from "./yahooMetals";

/**
 * UniRateAPI provider (https://unirateapi.com) — Pro plan.
 *
 * One API key covers:
 *   /api/commodities/rates → XAU / XAG / XPT spot (Pro tier, 1,000/day cap).
 *   /api/rates from=USD   → USD/INR fiat FX (25,000/day cap).
 *   /api/rates from=USDT  → live USDT/INR direct market quote (25,000/day cap).
 *
 * Metal rates are returned as direct USD-per-troy-oz (e.g. XAU ≈ 4500).
 * One commodities call covers all three metals; result is memoised briefly within a tick.
 * FX changes slowly and is cached for an hour. USDT is cached at the same rate as metals.
 *
 * If /commodities/rates returns a non-OK response (including 429 daily-cap exhaustion),
 * metals automatically fall back to Yahoo Finance futures (GC=F / SI=F / PL=F) via the
 * shared yahooMetals module. The source field on the returned tick reflects the actual
 * origin so admins can see when the fallback is active.
 */
const BASE = "https://api.unirateapi.com/api";
const METALS_CACHE_MS = 30 * 1000; // share one commodities call across a tick
const FX_CACHE_MS     = 60 * 60 * 1000; // USD/INR refreshed hourly
const USDT_CACHE_MS   = 30 * 1000; // USDT/INR cached at the same rate as metals

type RatesEnvelope = {
  rates?: Record<string, number>;
  all_conversions?: { rates?: Record<string, number> };
  all_commodities?: { rates?: Record<string, number> };
};

/** Pull the rates map out regardless of which envelope UniRate returns. */
function ratesOf(data: RatesEnvelope): Record<string, number> {
  return (
    data.rates ??
    data.all_conversions?.rates ??
    data.all_commodities?.rates ??
    {}
  );
}

export class UniRateProvider implements PriceProvider {
  readonly name = "unirate";

  private readonly apiKey: string;

  // Resolved-value caches (dedupe across ticks)
  private metals: { xau: string; xag: string; xpt: string } | null = null;
  private metalsAt = 0;
  private cachedUsdInr: string | null = null;
  private fxAt = 0;
  private cachedUsdtInr: string | null = null;
  private usdtAt = 0;

  // In-flight promise caches (single-flight dedup within a tick)
  // priceTick() fires all four assets with Promise.all, so without this
  // every tick would burst 3× /commodities/rates + 4× /rates?from=USD + 1×
  // /rates?from=USDT before any resolved value is available to short-circuit.
  private metalsInFlight: Promise<{ xau: string; xag: string; xpt: string } | null> | null = null;
  private usdInrInFlight: Promise<string> | null = null;
  private usdtInrInFlight: Promise<string> | null = null;

  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }

  private async getJson(path: string): Promise<RatesEnvelope> {
    const res = await fetch(`${BASE}${path}`, {
      redirect: "follow",
      headers: { Accept: "application/json" },
    });
    if (!res.ok) {
      // Log rate-limit headers so we can distinguish a burst cap (Retry-After)
      // from an exhausted daily/monthly quota (RateLimit-Reset).
      const retryAfter    = res.headers.get("Retry-After");
      const rateLimitRem  = res.headers.get("X-RateLimit-Remaining");
      const rateLimitReset = res.headers.get("X-RateLimit-Reset");
      logger.warn(
        { status: res.status, retryAfter, rateLimitRem, rateLimitReset },
        `UniRate ${path.split("?")[0]} error`
      );
      // 403 here almost always means the key is not on the Pro tier that the
      // commodities (metals) endpoint requires.
      throw new Error(`UniRate ${path.split("?")[0]} error: ${res.status}`);
    }
    return res.json() as Promise<RatesEnvelope>;
  }

  /**
   * XAU/XAG/XPT spot prices from UniRate Pro. Memoised across ticks; single-flight within a tick.
   * Returns null if the Pro endpoint is unavailable (e.g. daily cap exhausted — caller falls back
   * to Yahoo Finance via fetchYahooMetal).
   */
  private async metalsRates(): Promise<{ xau: string; xag: string; xpt: string } | null> {
    // 1. Resolved cache hit (across ticks)
    if (this.metals && Date.now() - this.metalsAt < METALS_CACHE_MS) return this.metals;
    // 2. In-flight dedup (within a tick — multiple concurrent callers share one request)
    if (this.metalsInFlight) return this.metalsInFlight;

    const key = encodeURIComponent(this.apiKey);
    this.metalsInFlight = this.getJson(`/commodities/rates?api_key=${key}&from=USD`)
      .then((data) => {
        const rates = ratesOf(data);
        if (rates.XAU == null || rates.XAG == null || rates.XPT == null) {
          throw new Error(
            "UniRate: XAU/XAG/XPT missing from commodities response (Pro tier required)"
          );
        }
        // UniRate returns direct USD-per-troy-oz prices (e.g. XAU ≈ 4500).
        this.metals = {
          xau: String(rates.XAU),
          xag: String(rates.XAG),
          xpt: String(rates.XPT),
        };
        this.metalsAt = Date.now();
        return this.metals;
      })
      .catch((err) => {
        // Any failure (429 daily cap, 403 tier mismatch, network) → return null so callers
        // can fall back to Yahoo. The warning is already logged in getJson() for non-OK responses.
        logger.warn({ err: err instanceof Error ? err.message : err }, "UniRate metals unavailable — will use Yahoo fallback");
        return null;
      })
      .finally(() => {
        this.metalsInFlight = null;
      });

    return this.metalsInFlight;
  }

  private async fetchUsdInr(): Promise<string> {
    // 1. Resolved cache hit (across ticks)
    if (this.cachedUsdInr && Date.now() - this.fxAt < FX_CACHE_MS) return this.cachedUsdInr;
    // 2. In-flight dedup (within a tick)
    if (this.usdInrInFlight) return this.usdInrInFlight;

    const key = encodeURIComponent(this.apiKey);
    this.usdInrInFlight = this.getJson(`/rates?api_key=${key}&from=USD`)
      .then((data) => {
        const inr = ratesOf(data).INR;
        if (inr == null) throw new Error("UniRate: INR rate missing from rates response");
        this.cachedUsdInr = new Decimal(String(inr)).toDecimalPlaces(4).toFixed(4);
        this.fxAt = Date.now();
        logger.debug({ usdInr: this.cachedUsdInr }, "UniRate FX refreshed");
        return this.cachedUsdInr;
      })
      .finally(() => {
        this.usdInrInFlight = null;
      });

    return this.usdInrInFlight;
  }

  /** Direct USDT→INR quote via /api/rates?from=USDT (Pro tier). */
  private async fetchUsdtInr(): Promise<string> {
    // 1. Resolved cache hit (across ticks)
    if (this.cachedUsdtInr && Date.now() - this.usdtAt < USDT_CACHE_MS) return this.cachedUsdtInr;
    // 2. In-flight dedup (within a tick)
    if (this.usdtInrInFlight) return this.usdtInrInFlight;

    const key = encodeURIComponent(this.apiKey);
    this.usdtInrInFlight = this.getJson(`/rates?api_key=${key}&from=USDT`)
      .then((data) => {
        const inr = ratesOf(data).INR;
        if (inr == null) throw new Error("UniRate: INR rate missing from USDT rates response");
        this.cachedUsdtInr = new Decimal(String(inr)).toDecimalPlaces(4).toFixed(4);
        this.usdtAt = Date.now();
        logger.debug({ usdtInr: this.cachedUsdtInr }, "UniRate USDT/INR refreshed");
        return this.cachedUsdtInr;
      })
      .finally(() => {
        this.usdtInrInFlight = null;
      });

    return this.usdtInrInFlight;
  }

  async fetchGold(): Promise<PriceTick> {
    const [metals, usdInr] = await Promise.all([this.metalsRates(), this.fetchUsdInr()]);
    if (metals) {
      return { metal: "gold", spotUsdPerOz: metals.xau, usdInr, source: "unirate", sourceTimestamp: new Date() };
    }
    // UniRate Pro metals unavailable (quota exhausted etc.) — fall back to Yahoo Finance
    const { price, ts } = await fetchYahooMetal("gold");
    return { metal: "gold", spotUsdPerOz: price, usdInr, source: "yahoo", sourceTimestamp: ts };
  }

  async fetchSilver(): Promise<PriceTick> {
    const [metals, usdInr] = await Promise.all([this.metalsRates(), this.fetchUsdInr()]);
    if (metals) {
      return { metal: "silver", spotUsdPerOz: metals.xag, usdInr, source: "unirate", sourceTimestamp: new Date() };
    }
    const { price, ts } = await fetchYahooMetal("silver");
    return { metal: "silver", spotUsdPerOz: price, usdInr, source: "yahoo", sourceTimestamp: ts };
  }

  async fetchPlatinum(): Promise<PriceTick> {
    const [metals, usdInr] = await Promise.all([this.metalsRates(), this.fetchUsdInr()]);
    if (metals) {
      return { metal: "platinum", spotUsdPerOz: metals.xpt, usdInr, source: "unirate", sourceTimestamp: new Date() };
    }
    const { price, ts } = await fetchYahooMetal("platinum");
    return { metal: "platinum", spotUsdPerOz: price, usdInr, source: "yahoo", sourceTimestamp: ts };
  }

  /**
   * USDT/INR: uses a direct market quote from UniRate (/api/rates?from=USDT).
   * This is a real aggregated rate, NOT a derived 1-USD peg.
   * spotUsdPerOz is stored as "1.0000" for schema compliance (NOT NULL).
   */
  async fetchUsdt(): Promise<PriceTick> {
    const [usdtInr, usdInr] = await Promise.all([
      this.fetchUsdtInr(),
      this.fetchUsdInr(),
    ]);
    return {
      metal: "usdt",
      spotUsdPerOz: "1.0000",
      usdInr,
      source: "unirate",
      sourceTimestamp: new Date(),
      inrPerUnitDirect: usdtInr,
    };
  }
}
