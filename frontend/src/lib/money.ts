/**
 * Frontend money formatting helpers.
 * All amounts come from the API as strings; parse with Decimal before displaying.
 * NEVER use Number() or parseFloat() on monetary values.
 */
import Decimal from "decimal.js";

Decimal.set({ precision: 28, rounding: Decimal.ROUND_HALF_UP });

export { Decimal }; 

/** Format INR for display: e.g. "₹1,23,456.78" */
export function formatINRDisplay(value: string | number | Decimal): string {
  const d = new Decimal(String(value));
  const parts = d.toFixed(2).split(".");
  // Indian comma format: last 3 digits then groups of 2
  const intPart = parts[0].replace(/^(-?)(\d+)$/, (_, sign, n) => {
    if (n.length <= 3) return sign + n;
    const last3 = n.slice(-3);
    const rest = n.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
    return sign + rest + "," + last3;
  });
  return `₹${intPart}.${parts[1]}`;
}

/** Format grams for display: e.g. "1.234567 g" */
export function formatGramsDisplay(value: string | number | Decimal, symbol?: string): string {
  const d = new Decimal(String(value));
  return `${d.toFixed(6)} ${symbol ?? "g"}`;
}

/** Strip trailing zeros and show up to 6dp */
export function formatGramsShort(value: string | number | Decimal): string {
  const d = new Decimal(String(value));
  // Remove trailing zeros but keep at least 2dp
  const str = d.toFixed(6).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, ".00");
  return str;
}

/** Parse a string amount from the API safely */
export function parseDecimal(value: string | number | undefined | null): Decimal {
  if (value == null) return new Decimal(0);
  return new Decimal(String(value));
}

/**
 * Estimate grams from an INR amount at the live buy_price.
 * Floors to 6 decimal places — mirrors the backend calcGrams rule.
 * DISPLAY ONLY: the authoritative grams are computed on the server at approval.
 */
export function calcGramsEstimate(
  amountInr: string | number | Decimal,
  buyPrice: string | number | Decimal
): Decimal {
  const amount = new Decimal(String(amountInr));
  const price = new Decimal(String(buyPrice));
  if (price.isZero()) return new Decimal(0);
  return amount.dividedBy(price).toDecimalPlaces(6, Decimal.ROUND_DOWN);
}
