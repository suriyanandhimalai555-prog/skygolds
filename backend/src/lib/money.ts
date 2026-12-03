/**
 * money.ts — All monetary arithmetic uses decimal.js.
 * NEVER use Number(), parseFloat(), or + on financial values.
 * Money crosses the API as strings; parse and serialize here.
 */
import Decimal from "decimal.js";

// Precision config
Decimal.set({ precision: 28, rounding: Decimal.ROUND_HALF_UP });

export { Decimal };

/** Parse a money string / number from the DB or request body into Decimal. */
export function toDecimal(value: string | number): Decimal {
  return new Decimal(String(value));
}

/** Format INR to 2 decimal places (half-up) as a string for JSON transport. */
export function formatINR(value: Decimal | string | number): string {
  return new Decimal(String(value)).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
}

/**
 * Human-readable INR for messages, Indian digit grouping: 150000 → "1,50,000",
 * 1234.5 → "1,234.50". Decimals are shown only when non-zero. String-based — no floats.
 */
export function formatINRDisplay(value: Decimal | string | number): string {
  const fixed = new Decimal(String(value)).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
  const negative = fixed.startsWith("-");
  const [intPart, frac] = fixed.replace("-", "").split(".");
  let grouped = intPart;
  if (intPart.length > 3) {
    const last3 = intPart.slice(-3);
    const rest = intPart.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
    grouped = `${rest},${last3}`;
  }
  return `${negative ? "-" : ""}${grouped}${frac === "00" ? "" : "." + frac}`;
}

/** Format grams to 6 decimal places, FLOORED — user is never over-credited. */
export function formatGrams(value: Decimal | string | number): string {
  return new Decimal(String(value)).toDecimalPlaces(6, Decimal.ROUND_DOWN).toFixed(6);
}

/** Format a rate to 4 decimal places (half-up). */
export function formatRate(value: Decimal | string | number): string {
  return new Decimal(String(value)).toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toFixed(4);
}

/**
 * Calculate grams from an INR amount at a given rate.
 * Floors to 6 decimal places — the user is never over-credited.
 *
 * grams = floor6(amount_inr / locked_buy_rate)
 */
export function calcGrams(amountInr: Decimal | string, rate: Decimal | string): Decimal {
  const d = new Decimal(String(amountInr)).dividedBy(new Decimal(String(rate)));
  return d.toDecimalPlaces(6, Decimal.ROUND_DOWN);
}

/**
 * Apply spread to get the buy price.
 * buy = inr_per_gram * (1 + market_adjustment%) * (1 + buy_spread%)
 */
export function calcBuyPrice(
  inrPerGramRaw: Decimal | string,
  marketAdjustmentPct: Decimal | string,
  buySpreadPct: Decimal | string
): Decimal {
  const base = new Decimal(String(inrPerGramRaw));
  const adj = new Decimal(1).plus(new Decimal(String(marketAdjustmentPct)).dividedBy(100));
  const spread = new Decimal(1).plus(new Decimal(String(buySpreadPct)).dividedBy(100));
  return base.times(adj).times(spread).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
}

/**
 * Apply spread to get the sell price.
 * sell = inr_per_gram * (1 + market_adjustment%) * (1 - sell_spread%)
 */
export function calcSellPrice(
  inrPerGramRaw: Decimal | string,
  marketAdjustmentPct: Decimal | string,
  sellSpreadPct: Decimal | string
): Decimal {
  const base = new Decimal(String(inrPerGramRaw));
  const adj = new Decimal(1).plus(new Decimal(String(marketAdjustmentPct)).dividedBy(100));
  const spread = new Decimal(1).minus(new Decimal(String(sellSpreadPct)).dividedBy(100));
  return base.times(adj).times(spread).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
}

/**
 * Convert USD/oz to INR/gram.
 * inr_per_gram = spot_usd_per_oz / 31.1035 * usd_inr_rate
 */
export function convertUsdOzToInrGram(
  spotUsdPerOz: Decimal | string,
  usdInrRate: Decimal | string
): Decimal {
  const TROY_OZ_TO_GRAMS = new Decimal("31.1035");
  return new Decimal(String(spotUsdPerOz))
    .dividedBy(TROY_OZ_TO_GRAMS)
    .times(new Decimal(String(usdInrRate)))
    .toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
}

/** Compare two Decimals; throw if they differ by more than maxJumpPct%. */
export function assertNoPriceJump(
  previous: Decimal,
  current: Decimal,
  maxJumpPct: number
): void {
  if (previous.isZero()) return; // no previous price to compare
  const changePct = current.minus(previous).abs().dividedBy(previous).times(100);
  if (changePct.greaterThan(maxJumpPct)) {
    throw new PriceJumpError(
      `Price moved ${changePct.toFixed(2)}% which exceeds the ${maxJumpPct}% limit`
    );
  }
}

export class PriceJumpError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PriceJumpError";
  }
}
