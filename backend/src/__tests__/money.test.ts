import { describe, it, expect } from "vitest";
import {
  calcGrams,
  calcBuyPrice,
  calcSellPrice,
  convertUsdOzToInrGram,
  formatGrams,
  formatINR,
  assertNoPriceJump,
  PriceJumpError,
  Decimal,
} from "../lib/money";

describe("money.ts — unit tests", () => {
  describe("calcGrams", () => {
    it("floors to 6 decimal places (never over-credits)", () => {
      // 10000 INR / 6250 rate = 1.6 grams exactly
      expect(calcGrams("10000", "6250").toString()).toBe("1.6");
    });

    it("floors fractional grams (does not round up)", () => {
      // 10001 / 6250 = 1.60016; floor to 6dp = 1.600160
      const result = calcGrams("10001", "6250");
      expect(result.toFixed(6)).toBe("1.600160");
    });

    it("handles large amounts without floating point error", () => {
      // 500000 / 6250 = 80.0 exactly
      expect(calcGrams("500000", "6250").toFixed(6)).toBe("80.000000");
    });

    it("1 paisa precision: 0.01 / 6250 floors to 0 (not negative)", () => {
      const result = calcGrams("0.01", "6250");
      expect(result.greaterThanOrEqualTo(0)).toBe(true);
      expect(result.toFixed(6)).toBe("0.000001");
    });
  });

  describe("convertUsdOzToInrGram", () => {
    it("converts USD/oz to INR/gram correctly", () => {
      // gold at $2000/oz, USD/INR = 83
      // 2000 / 31.1035 * 83 ≈ 5337.3...
      const result = convertUsdOzToInrGram("2000", "83");
      expect(result.greaterThan(5000)).toBe(true);
      expect(result.lessThan(6000)).toBe(true);
    });
  });

  describe("calcBuyPrice / calcSellPrice", () => {
    it("buy price with 2% market_adjustment and 2% buy_spread", () => {
      const raw = new Decimal("5000"); // INR/gram
      const buy = calcBuyPrice(raw, "2", "2");
      // 5000 * 1.02 * 1.02 = 5202.00
      expect(buy.toFixed(2)).toBe("5202.00");
    });

    it("sell price is lower than buy price", () => {
      const raw = new Decimal("5000");
      const buy = calcBuyPrice(raw, "2", "2");
      const sell = calcSellPrice(raw, "2", "2");
      expect(sell.lessThan(buy)).toBe(true);
    });

    it("zero spreads return the raw price", () => {
      const raw = new Decimal("5000");
      expect(calcBuyPrice(raw, "0", "0").toFixed(4)).toBe("5000.0000");
      expect(calcSellPrice(raw, "0", "0").toFixed(4)).toBe("5000.0000");
    });
  });

  describe("assertNoPriceJump", () => {
    it("allows a 4% jump when limit is 5%", () => {
      expect(() =>
        assertNoPriceJump(new Decimal("5000"), new Decimal("5200"), 5)
      ).not.toThrow();
    });

    it("throws PriceJumpError for a 6% jump with limit 5%", () => {
      expect(() =>
        assertNoPriceJump(new Decimal("5000"), new Decimal("5300"), 5)
      ).toThrowError(PriceJumpError);
    });

    it("skips the check when previous is zero", () => {
      expect(() =>
        assertNoPriceJump(new Decimal("0"), new Decimal("9999"), 5)
      ).not.toThrow();
    });
  });

  describe("formatGrams", () => {
    it("floors (does not round up)", () => {
      expect(formatGrams("1.1234567")).toBe("1.123456"); // floor, not 1.123457
    });
  });

  describe("formatINR", () => {
    it("rounds half-up to 2dp", () => {
      expect(formatINR("10000.005")).toBe("10000.01");
      expect(formatINR("10000.004")).toBe("10000.00");
    });
  });
});

describe("formatINRDisplay", () => {
  it("uses Indian digit grouping and hides zero paise", async () => {
    const { formatINRDisplay } = await import("../lib/money");
    expect(formatINRDisplay("100")).toBe("100");
    expect(formatINRDisplay("1000")).toBe("1,000");
    expect(formatINRDisplay("150000")).toBe("1,50,000");
    expect(formatINRDisplay("12345678.5")).toBe("1,23,45,678.50");
    expect(formatINRDisplay("-2500")).toBe("-2,500");
  });
});
