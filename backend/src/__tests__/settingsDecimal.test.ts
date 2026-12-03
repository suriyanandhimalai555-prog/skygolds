import { describe, it, expect, afterAll } from "vitest";
import { pool } from "../db/pool";
import { getSettingDecimal } from "../queries/settings";

const KEY = "withdrawal.min_amount_inr";

describe("getSettingDecimal", () => {
  let original: unknown;

  it("reads a money setting exactly, without float loss", async () => {
    const { rows } = await pool.query(`SELECT value FROM settings WHERE key = $1`, [KEY]);
    original = rows[0]?.value;
    await pool.query(`UPDATE settings SET value = $1::jsonb WHERE key = $2`, [JSON.stringify("0.30"), KEY]);
    const d = await getSettingDecimal(KEY, "100");
    expect(d.toFixed(2)).toBe("0.30");
    expect(d.minus("0.1").minus("0.2").isZero()).toBe(true);
  });

  it("falls back on a non-numeric value or a missing key", async () => {
    await pool.query(`UPDATE settings SET value = $1::jsonb WHERE key = $2`, [JSON.stringify("abc"), KEY]);
    expect((await getSettingDecimal(KEY, "100")).toFixed()).toBe("100");
    expect((await getSettingDecimal("no.such.key", "42")).toFixed()).toBe("42");
  });

  afterAll(async () => {
    if (original !== undefined) {
      await pool.query(`UPDATE settings SET value = $1::jsonb WHERE key = $2`, [JSON.stringify(original), KEY]);
    }
  });
});
