import { describe, it, expect, vi } from "vitest";
import { FakeProvider } from "../prices/fakeProvider";
import { convertUsdOzToInrGram, calcBuyPrice, calcSellPrice, assertNoPriceJump, PriceJumpError, toDecimal } from "../lib/money";

describe("FakeProvider", () => {
  it("returns gold price with expected fields", async () => {
    const p = new FakeProvider();
    const tick = await p.fetchGold();
    expect(tick.metal).toBe("gold");
    expect(parseFloat(tick.spotUsdPerOz)).toBeGreaterThan(0);
    expect(parseFloat(tick.usdInr)).toBeGreaterThan(0);
    expect(tick.source).toBe("fake");
    expect(tick.sourceTimestamp).instanceOf(Date);
  });

  it("returns silver price with expected fields", async () => {
    const p = new FakeProvider();
    const tick = await p.fetchSilver();
    expect(tick.metal).toBe("silver");
    expect(parseFloat(tick.spotUsdPerOz)).toBeGreaterThan(0);
    expect(tick.source).toBe("fake");
  });

  it("gold and silver prices differ", async () => {
    const p = new FakeProvider();
    const [gold, silver] = await Promise.all([p.fetchGold(), p.fetchSilver()]);
    expect(parseFloat(gold.spotUsdPerOz)).not.toEqual(parseFloat(silver.spotUsdPerOz));
  });

  it("produces oscillating prices across ticks", async () => {
    const p = new FakeProvider();
    const ticks = await Promise.all(
      Array.from({ length: 5 }, () => p.fetchGold())
    );
    const prices = ticks.map((t) => parseFloat(t.spotUsdPerOz));
    // Not all the same
    expect(new Set(prices).size).toBeGreaterThan(1);
  });
});

describe("Price conversion pipeline", () => {
  const USD_INR = "83.0";
  const GOLD_USD_OZ = "2350.0";
  const SILVER_USD_OZ = "28.0";

  it("converts gold USD/oz to INR/gram", () => {
    const inrPerGram = convertUsdOzToInrGram(GOLD_USD_OZ, USD_INR);
    // 2350 / 31.1035 * 83 = ~6271
    expect(inrPerGram.toNumber()).toBeCloseTo(6271, 0);
  });

  it("converts silver USD/oz to INR/gram", () => {
    const inrPerGram = convertUsdOzToInrGram(SILVER_USD_OZ, USD_INR);
    // 28 / 31.1035 * 83 = ~74.72
    expect(inrPerGram.toNumber()).toBeCloseTo(74.72, 0);
  });

  it("applies buy spread (2%) to raw price", () => {
    const raw = convertUsdOzToInrGram(GOLD_USD_OZ, USD_INR);
    const buy = calcBuyPrice(raw, "0", "2");
    // buy > raw
    expect(buy.greaterThan(raw)).toBe(true);
    // buy ≈ raw * 1.02
    expect(buy.dividedBy(raw).toNumber()).toBeCloseTo(1.02, 3);
  });

  it("applies sell spread (2%) to raw price — sell < raw", () => {
    const raw = convertUsdOzToInrGram(GOLD_USD_OZ, USD_INR);
    const sell = calcSellPrice(raw, "0", "2");
    expect(sell.lessThan(raw)).toBe(true);
    expect(sell.dividedBy(raw).toNumber()).toBeCloseTo(0.98, 3);
  });

  it("buy price > sell price", () => {
    const raw = convertUsdOzToInrGram(GOLD_USD_OZ, USD_INR);
    const buy = calcBuyPrice(raw, "0", "2");
    const sell = calcSellPrice(raw, "0", "2");
    expect(buy.greaterThan(sell)).toBe(true);
  });

  it("applies market_adjustment before spread", () => {
    const raw = convertUsdOzToInrGram(GOLD_USD_OZ, USD_INR);
    const buy0 = calcBuyPrice(raw, "0", "2");   // no adjustment
    const buy5 = calcBuyPrice(raw, "5", "2");   // 5% market adjustment
    // With 5% adjustment, price should be higher
    expect(buy5.greaterThan(buy0)).toBe(true);
  });
});

describe("assertNoPriceJump", () => {
  it("passes when price change is within limit", () => {
    const prev = toDecimal("6000");
    const curr = toDecimal("6200"); // 3.33% change
    expect(() => assertNoPriceJump(prev, curr, 5)).not.toThrow();
  });

  it("throws PriceJumpError when price jumps too much", () => {
    const prev = toDecimal("6000");
    const curr = toDecimal("6400"); // 6.67% change > 5% limit
    expect(() => assertNoPriceJump(prev, curr, 5)).toThrow(PriceJumpError);
  });

  it("passes when previous is zero (no baseline to compare)", () => {
    const prev = toDecimal("0");
    const curr = toDecimal("6000");
    expect(() => assertNoPriceJump(prev, curr, 5)).not.toThrow();
  });

  it("checks absolute change (down spike also triggers)", () => {
    const prev = toDecimal("6000");
    const curr = toDecimal("5640"); // -6% drop
    expect(() => assertNoPriceJump(prev, curr, 5)).toThrow(PriceJumpError);
  });
});
