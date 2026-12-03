/**
 * Yahoo Finance COMEX futures — unofficial fallback for metal spot prices.
 *
 * Used by:
 *   HybridProvider  — primary metals source (free tier, no key required)
 *   UniRateProvider — automatic fallback when the Pro /commodities/rates
 *                     endpoint returns 429 (daily cap exhausted)
 *
 * Caveat: this endpoint is unofficial and unauthenticated. It has no SLA and
 * can change without notice. Use it as a fallback only; the licensed feed
 * (UniRate Pro) is always tried first in UniRateProvider.
 */

import { Decimal } from "../lib/money";

const YF_BASE = "https://query1.finance.yahoo.com/v8/finance/chart";
const UA      = "Mozilla/5.0 (compatible; GoldSilverPlatform/1.0)";
const CACHE_MS = 30 * 1000; // brief memo so concurrent callers within a tick share one result

/** COMEX futures symbols (close proxies for spot USD/oz). */
const YF_SYMBOL: Record<"gold" | "silver" | "platinum", string> = {
  gold:     "GC=F",
  silver:   "SI=F",
  platinum: "PL=F",
};

interface YfChart {
  chart: {
    result?: Array<{ meta?: { regularMarketPrice?: number; regularMarketTime?: number } }>;
  };
}

type MetalKey = "gold" | "silver" | "platinum";

/** Per-metal cache entry. */
interface Entry {
  price: string;
  ts:    Date;
  at:    number;
}

/** Module-level cache: persists across provider instances (intentional — both
 *  HybridProvider and UniRateProvider fallback share one Yahoo cache). */
const cache: Partial<Record<MetalKey, Entry>> = {};
const inFlight: Partial<Record<MetalKey, Promise<{ price: string; ts: Date }>>> = {};

/**
 * Fetch the USD-per-troy-oz spot price for a metal from Yahoo Finance.
 * Results are cached for CACHE_MS so multiple concurrent callers in a single
 * priceTick() share one HTTP request.
 */
export async function fetchYahooMetal(
  metal: MetalKey
): Promise<{ price: string; ts: Date }> {
  // 1. Resolved cache hit
  const c = cache[metal];
  if (c && Date.now() - c.at < CACHE_MS) return { price: c.price, ts: c.ts };

  // 2. In-flight dedup (concurrent callers within a tick)
  const flying = inFlight[metal];
  if (flying) return flying;

  const sym = encodeURIComponent(YF_SYMBOL[metal]);
  const promise = fetch(`${YF_BASE}/${sym}?interval=1d&range=1d`, {
    headers: { "User-Agent": UA, Accept: "application/json" },
  })
    .then(async (res) => {
      if (!res.ok) throw new Error(`Yahoo ${metal} error: ${res.status}`);
      const data = (await res.json()) as YfChart;
      const meta = data.chart?.result?.[0]?.meta;
      if (meta?.regularMarketPrice == null) {
        throw new Error(`Yahoo ${metal}: regularMarketPrice missing`);
      }
      const price = new Decimal(String(meta.regularMarketPrice))
        .toDecimalPlaces(4)
        .toFixed(4);
      const ts = meta.regularMarketTime
        ? new Date(meta.regularMarketTime * 1000)
        : new Date();
      cache[metal] = { price, ts, at: Date.now() };
      return { price, ts };
    })
    .finally(() => {
      delete inFlight[metal];
    });

  inFlight[metal] = promise;
  return promise;
}
