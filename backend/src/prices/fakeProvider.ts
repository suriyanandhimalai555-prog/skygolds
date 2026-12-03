import type { PriceProvider, PriceTick } from "./types";

// Deterministic fake provider for dev (no API key) and tests.
// Prices oscillate ±1% around realistic baselines so the dashboard shows live changes.
// Gold ~₹7200/g (≈ $2350/oz at $1=₹83), Silver ~₹90/g (≈ $28/oz at $1=₹83)
// Platinum ~₹2600/g (≈ $980/oz at $1=₹83), USDT ≈ ₹83/unit (1 USD at $1=₹83)
const GOLD_BASE_USD     = "2350";
const SILVER_BASE_USD   = "28";
const PLATINUM_BASE_USD = "980";
const FX_BASE           = "83.0";

export class FakeProvider implements PriceProvider {
  readonly name = "fake";

  private step = 0;

  private next(): number {
    return ++this.step;
  }

  private oscillate(base: string, amplitudePct: number): string {
    const n = this.next();
    const factor = 1 + (Math.sin(n * 0.2) * amplitudePct) / 100;
    return (parseFloat(base) * factor).toFixed(4);
  }

  async fetchGold(): Promise<PriceTick> {
    return {
      metal: "gold",
      spotUsdPerOz: this.oscillate(GOLD_BASE_USD, 1),
      usdInr: FX_BASE,
      source: "fake",
      sourceTimestamp: new Date(),
    };
  }

  async fetchSilver(): Promise<PriceTick> {
    return {
      metal: "silver",
      spotUsdPerOz: this.oscillate(SILVER_BASE_USD, 1.5),
      usdInr: FX_BASE,
      source: "fake",
      sourceTimestamp: new Date(),
    };
  }

  async fetchPlatinum(): Promise<PriceTick> {
    return {
      metal: "platinum",
      spotUsdPerOz: this.oscillate(PLATINUM_BASE_USD, 0.8),
      usdInr: FX_BASE,
      source: "fake",
      sourceTimestamp: new Date(),
    };
  }

  /** USDT ≈ 1 USD; returns a direct INR quote via inrPerUnitDirect. */
  async fetchUsdt(): Promise<PriceTick> {
    // Oscillate slightly around FX_BASE to simulate small USDT premium/discount
    const usdtInr = this.oscillate(FX_BASE, 0.3);
    return {
      metal: "usdt",
      spotUsdPerOz: "1.0000",
      usdInr: FX_BASE,
      source: "fake",
      sourceTimestamp: new Date(),
      inrPerUnitDirect: usdtInr,
    };
  }
}
